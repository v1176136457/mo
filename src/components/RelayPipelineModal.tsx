import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Loader2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import {
  RelayStageSnapshot,
  clearRelayCheckpoint,
  formatFriendlyTaskError,
  loadRelayCheckpoint,
  pickFastFallbackModel,
  saveRelayCheckpoint,
} from '../checkpoints';
import {
  finishGenerationTask,
  startGenerationTask,
  updateGenerationTaskCheckpoint,
} from '../generationTasks';
import {
  AGENT_ROLE_OPTIONS,
  ANTI_AI_SKILL_OPTIONS,
  AgentRoleId,
  AgentRoleRoutingConfig,
  AntiAiSkillMode,
  Chapter,
  FREE_MODEL_OPTIONS,
  FreeModelId,
  Novel,
  StyleFusionCard,
  TaskDiagnosticInfo,
  ThinkingLevelOption,
  TokenUsageInfo,
  getModelMeta,
  normalizeThinkingLevel,
} from '../types';
import { saveNovelSnapshot } from '../outlineMatrix';
import {
  buildLayeredContext,
  computeAiStyleMetrics,
  computeTextHash,
  countWords,
  DEFAULT_CLICHE_LIST,
} from '../utils';

interface RelayPipelineModalProps {
  open: boolean;
  novel: Novel;
  activeChapter: Chapter;
  allChapters: Chapter[];
  fusionCard: StyleFusionCard | null;
  agentRouting: AgentRoleRoutingConfig;
  initialAntiAiMode: AntiAiSkillMode;
  onClose: () => void;
  onCommitChapter: (patch: { content: string; outline?: string }) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

type StageStatus = 'idle' | 'running' | 'paused' | 'done' | 'error';

interface StageState {
  status: StageStatus;
  model: FreeModelId;
  thinkingLevel: ThinkingLevelOption;
  outputText: string;
  error: string;
  elapsedMs: number;
  truncated?: boolean;
}

const STAGE_ORDER: AgentRoleId[] = ['architect', 'writer', 'reviewer'];

const STAGE_META: Record<
  AgentRoleId,
  { stepNo: string; title: string; subtitle: string; emptyHint: string }
> = {
  architect: {
    stepNo: '01',
    title: '架构师 · 细纲与伏笔校准',
    subtitle: '核查前文衔接、活跃伏笔与本章冲突节拍，输出可执行写作细纲',
    emptyHint: '点击「开始三角色接力」，架构师将先行核验设定并完善本章细纲。',
  },
  writer: {
    stepNo: '02',
    title: '执笔手 · 控字正文落笔',
    subtitle: '依据校准细纲与目标字数区间，直接写出高张力正文草稿',
    emptyHint: '等待第 01 步细纲完成后自动接力（亦可手动填写细纲后单独运行）。',
  },
  reviewer: {
    stepNo: '03',
    title: '审稿官 · 节奏校准与精修',
    subtitle: '按选定去 AI 味 Skill 校准句长离散度、段长与微动作限频，交付成稿',
    emptyHint: '等待第 02 步草稿完成后自动接力精修，并在底部输出前/后对比指标。',
  },
};

export function RelayPipelineModal({
  open,
  novel,
  activeChapter,
  allChapters,
  fusionCard,
  agentRouting,
  initialAntiAiMode,
  onClose,
  onCommitChapter,
  notify,
}: RelayPipelineModalProps) {
  const [selectedStage, setSelectedStage] = useState<AgentRoleId>('architect');
  const [wordMin, setWordMin] = useState(2100);
  const [wordMax, setWordMax] = useState(2300);
  const [antiAiMode, setAntiAiMode] = useState<AntiAiSkillMode>(
    initialAntiAiMode === 'default' ? 'fusion' : initialAntiAiMode
  );
  const [userGoal, setUserGoal] = useState('');
  const [applyOutline, setApplyOutline] = useState(true);
  const [runningPipeline, setRunningPipeline] = useState(false);
  const [restoredFromCheckpoint, setRestoredFromCheckpoint] = useState(false);

  const [stages, setStages] = useState<Record<AgentRoleId, StageState>>(() => ({
    architect: {
      status: 'idle',
      model: agentRouting.architect.model,
      thinkingLevel: agentRouting.architect.thinkingLevel,
      outputText: activeChapter.outline || '',
      error: '',
      elapsedMs: 0,
    },
    writer: {
      status: 'idle',
      model: agentRouting.writer.model,
      thinkingLevel: agentRouting.writer.thinkingLevel,
      outputText: '',
      error: '',
      elapsedMs: 0,
    },
    reviewer: {
      status: 'idle',
      model: agentRouting.reviewer.model,
      thinkingLevel: agentRouting.reviewer.thinkingLevel,
      outputText: '',
      error: '',
      elapsedMs: 0,
    },
  }));

  const abortRef = useRef<AbortController | null>(null);
  const pauseRequestedRef = useRef(false);
  const activeTaskIdRef = useRef<string | null>(null);
  const lastChapterIdRef = useRef<string>(activeChapter.id);
  const runningRef = useRef(false);
  runningRef.current = runningPipeline;
  const stagesRef = useRef(stages);
  stagesRef.current = stages;

  const activeKey = `${novel.id}::${activeChapter.id}`;
  const lastLoadedKeyRef = useRef<string>('');
  const sourceChapterHashRef = useRef<string>(computeTextHash(activeChapter.content || ''));

  const toSnapshot = (s: StageState): RelayStageSnapshot => ({
    status: s.status === 'paused' ? 'stopped' : s.status,
    outputText: s.outputText,
    errorMessage: s.error || undefined,
    model: s.model,
    thinkingLevel: s.thinkingLevel,
    truncated: Boolean(s.truncated),
  });

  const fromSnapshot = (s: RelayStageSnapshot): StageState => ({
    status: s.status === 'stopped' ? 'paused' : s.status,
    outputText: s.outputText || '',
    error: s.errorMessage || '',
    model: s.model,
    thinkingLevel: normalizeThinkingLevel(s.model, s.thinkingLevel),
    elapsedMs: 0,
    truncated: Boolean(s.truncated),
  });

  const persistStages = (nextStages: Record<AgentRoleId, StageState>, nextSelected?: AgentRoleId) => {
    const hasMeaningful = STAGE_ORDER.some(
      (r) =>
        nextStages[r].status === 'done' ||
        nextStages[r].status === 'error' ||
        nextStages[r].status === 'paused' ||
        (r !== 'architect' && nextStages[r].outputText.trim().length > 0) ||
        (r === 'architect' &&
          nextStages.architect.outputText.trim().length > 0 &&
          nextStages.architect.outputText.trim() !== (activeChapter.outline || '').trim())
    );
    if (!hasMeaningful) return;
    saveRelayCheckpoint({
      novelId: novel.id,
      chapterId: activeChapter.id,
      stages: {
        architect: toSnapshot(nextStages.architect),
        writer: toSnapshot(nextStages.writer),
        reviewer: toSnapshot(nextStages.reviewer),
      },
      selectedStage: nextSelected || selectedStage,
      updatedAt: Date.now(),
    });
  };

  // Restore saved checkpoint or reset stage snapshots when opening/switching chapter while idle
  useEffect(() => {
    if (!open) return;
    if (runningRef.current) return;
    if (lastLoadedKeyRef.current === activeKey) return;
    lastLoadedKeyRef.current = activeKey;
    lastChapterIdRef.current = activeChapter.id;
    sourceChapterHashRef.current = computeTextHash(activeChapter.content || '');
    pauseRequestedRef.current = false;

    const cp = loadRelayCheckpoint(novel.id, activeChapter.id);
    if (
      cp &&
      STAGE_ORDER.some(
        (r) =>
          cp.stages[r].outputText.trim().length > 0 ||
          cp.stages[r].status === 'error' ||
          cp.stages[r].status === 'stopped'
      )
    ) {
      setStages({
        architect: fromSnapshot(cp.stages.architect),
        writer: fromSnapshot(cp.stages.writer),
        reviewer: fromSnapshot(cp.stages.reviewer),
      });
      setSelectedStage(cp.selectedStage || 'architect');
      setRestoredFromCheckpoint(true);
    } else {
      setRestoredFromCheckpoint(false);
    }

    let cancelled = false;
    import('../checkpoints')
      .then((m) => m.hydrateRelayCheckpoint(novel.id, activeChapter.id))
      .then((idbCp) => {
        if (cancelled || runningRef.current || lastLoadedKeyRef.current !== activeKey || !idbCp) return;
        const hasContent = STAGE_ORDER.some(
          (r) =>
            idbCp.stages[r].outputText.trim().length > 0 ||
            idbCp.stages[r].status === 'error' ||
            idbCp.stages[r].status === 'stopped'
        );
        if (hasContent) {
          setStages({
            architect: fromSnapshot(idbCp.stages.architect),
            writer: fromSnapshot(idbCp.stages.writer),
            reviewer: fromSnapshot(idbCp.stages.reviewer),
          });
          setSelectedStage(idbCp.selectedStage || 'architect');
          setRestoredFromCheckpoint(true);
        }
      })
      .catch(() => {});

    if (cp) {
      return () => {
        cancelled = true;
      };
    }

    setSelectedStage('architect');
    setAntiAiMode(initialAntiAiMode === 'default' ? 'fusion' : initialAntiAiMode);
    setStages({
      architect: {
        status: 'idle',
        model: agentRouting.architect.model,
        thinkingLevel: agentRouting.architect.thinkingLevel,
        outputText: activeChapter.outline || '',
        error: '',
        elapsedMs: 0,
      },
      writer: {
        status: 'idle',
        model: agentRouting.writer.model,
        thinkingLevel: agentRouting.writer.thinkingLevel,
        outputText: '',
        error: '',
        elapsedMs: 0,
      },
      reviewer: {
        status: 'idle',
        model: agentRouting.reviewer.model,
        thinkingLevel: agentRouting.reviewer.thinkingLevel,
        outputText: '',
        error: '',
        elapsedMs: 0,
      },
    });
  }, [open, activeKey]);

  const clicheList = useMemo(() => {
    const extra = fusionCard?.bannedCliches || [];
    return Array.from(new Set([...DEFAULT_CLICHE_LIST, ...extra].map((s) => s.trim()).filter(Boolean)));
  }, [fusionCard]);

  const writerMetrics = useMemo(
    () => computeAiStyleMetrics(stages.writer.outputText, clicheList),
    [stages.writer.outputText, clicheList]
  );
  const reviewerMetrics = useMemo(
    () => computeAiStyleMetrics(stages.reviewer.outputText, clicheList),
    [stages.reviewer.outputText, clicheList]
  );

  const updateStage = (role: AgentRoleId, patch: Partial<StageState>) => {
    setStages((prev) => ({
      ...prev,
      [role]: { ...prev[role], ...patch },
    }));
  };

  const buildSnapshot = () => {
    const activeNum = activeChapter.chapterNumber;
    return {
      chapters: allChapters.slice(-24).map((c) => ({
        chapterNumber: c.chapterNumber,
        title: c.title,
        outline: c.outline,
        summary: c.summary,
        content:
          Math.abs(c.chapterNumber - activeNum) <= 2
            ? c.content.slice(0, 6500)
            : c.content.slice(0, 1200),
      })),
      worldBible: novel.worldBible.slice(0, 60).map((b) => ({
        category: b.category,
        name: b.name,
        description: b.description.slice(0, 360),
        status: b.status,
        resolved: b.resolved,
      })),
    };
  };

  const runSingleStage = async (role: AgentRoleId, signal: AbortSignal): Promise<boolean> => {
    const stageState = stagesRef.current[role];
    const startedAt = Date.now();
    setSelectedStage(role);
    updateStage(role, { status: 'running', error: '', outputText: '' });

    let acc = '';
    let stageFirstTokenMs: number | undefined;
    let stageThinkingChars = 0;
    let stageUsage: TokenUsageInfo | undefined;
    const mergeUsage = (u: TokenUsageInfo) => {
      stageUsage = u;
      if (activeTaskIdRef.current) {
        updateGenerationTaskCheckpoint(activeTaskIdRef.current, { usage: u });
      }
    };
    const handleStageThinking = (prefix: string) => ({ chars }: { chars: number }) => {
      stageThinkingChars = chars;
      if (activeTaskIdRef.current) {
        updateGenerationTaskCheckpoint(activeTaskIdRef.current, {
          thinkingChars: chars,
          stageLabel: `${prefix} · 思考中 ${chars} 字`,
        });
      }
    };
    const markFirstToken = () => {
      if (stageFirstTokenMs === undefined) {
        stageFirstTokenMs = Date.now() - startedAt;
      }
    };
    try {
      if (role === 'architect') {
        const instruction = `请以剧情架构师身份，为第 ${activeChapter.chapterNumber} 章《${activeChapter.title}》制定或校准可执行的结构化细纲。
${userGoal.trim() ? `作者本轮重点要求：${userGoal.trim()}\n` : ''}${activeChapter.outline.trim() ? `现有细纲初稿：\n${activeChapter.outline.trim()}\n` : ''}
请主动检索相关伏笔与邻章细纲，直接输出精炼可落笔的分场细纲（涵盖：开场钩子、3–4个推进节拍及细写/略写比例、必须照应的伏笔/人设锚点、章末悬念钩句）。不要附带多余寒暄。`;
        await api.assistantStream(
          {
            model: stageState.model,
            thinkingLevel: stageState.thinkingLevel,
            agentRole: 'architect',
            novel: {
              title: novel.title,
              categoryLine: novel.categoryLine,
              platform: novel.platform,
              synopsis: novel.synopsis,
              coreConflict: novel.coreConflict,
              goldenFinger: novel.goldenFinger,
            },
            activeChapter: {
              chapterNumber: activeChapter.chapterNumber,
              title: activeChapter.title,
              outline: activeChapter.outline,
              content: activeChapter.content,
            },
            messages: [{ role: 'user', content: instruction }],
            referencedItems: [],
            workspaceSnapshot: buildSnapshot(),
          },
          (delta) => {
            markFirstToken();
            acc += delta;
            updateStage('architect', { outputText: acc });
            if (activeTaskIdRef.current) {
              updateGenerationTaskCheckpoint(activeTaskIdRef.current, {
                stageLabel: '01/03 架构师 · 细纲校准中',
                model: stageState.model,
                outputText: acc,
                secondaryText: acc,
                firstTokenMs: stageFirstTokenMs,
                thinkingChars: stageThinkingChars || undefined,
              });
            }
          },
          signal,
          {
            onThinking: handleStageThinking('01/03 架构师'),
            onUsage: mergeUsage,
            onFallback: (info) => {
              if (activeTaskIdRef.current) {
                updateGenerationTaskCheckpoint(activeTaskIdRef.current, {
                  model: info.toModel as FreeModelId,
                  stageLabel: `01/03 架构师 · 自动切换 ${getModelMeta(info.toModel).shortLabel}`,
                });
              }
            },
          }
        );
      } else if (role === 'writer') {
        const packet = buildLayeredContext(novel, activeChapter, fusionCard);
        const outlineForWriter = stagesRef.current.architect.outputText.trim() || activeChapter.outline;
        await api.approveStream(
          {
            taskType: 'golden_opening',
            model: stageState.model,
            thinkingLevel: stageState.thinkingLevel,
            wordMin,
            wordMax,
            customInstruction: `请严格遵循以下由架构师校准后的本章细纲写出完整单章正文（只输出小说正文，不要章节标题前导语或分析）：\n${outlineForWriter}${userGoal.trim() ? `\n作者额外要求：${userGoal.trim()}` : ''}`,
            novel: {
              title: novel.title,
              channel: novel.channel,
              categoryLine: novel.categoryLine,
              platform: novel.platform,
              synopsis: novel.synopsis,
              goldenFinger: novel.goldenFinger,
              coreConflict: novel.coreConflict,
              worldRules: novel.worldRules,
              powerHierarchy: novel.powerHierarchy,
              styleStandard: novel.styleStandard,
            },
            activeChapter: {
              chapterNumber: activeChapter.chapterNumber,
              title: activeChapter.title,
              outline: outlineForWriter,
              content: '',
            },
            worldBible: packet.matchedBible.map((e) => ({
              category: e.category,
              name: e.name,
              description: e.description,
              status: e.status,
            })),
            foreshadowings: packet.openForeshadowings.map((f) => ({
              name: f.name,
              description: f.description,
              firstChapter: f.firstChapter,
            })),
            recentSummaries: packet.recentSummaries,
            previousTail: packet.previousTail,
            fusionCard,
          },
          (delta) => {
            markFirstToken();
            acc += delta;
            updateStage('writer', { outputText: acc });
            if (activeTaskIdRef.current) {
              updateGenerationTaskCheckpoint(activeTaskIdRef.current, {
                stageLabel: '02/03 执笔手 · 正文落笔中',
                model: stageState.model,
                outputText: acc,
                secondaryText: outlineForWriter,
                firstTokenMs: stageFirstTokenMs,
                thinkingChars: stageThinkingChars || undefined,
              });
            }
          },
          signal,
          {
            onThinking: handleStageThinking('02/03 执笔手'),
            onUsage: mergeUsage,
            onFallback: (info) => {
              if (activeTaskIdRef.current) {
                updateGenerationTaskCheckpoint(activeTaskIdRef.current, {
                  model: info.toModel as FreeModelId,
                  stageLabel: `02/03 执笔手 · 自动切换 ${getModelMeta(info.toModel).shortLabel}`,
                });
              }
            },
          }
        );
      } else {
        const draftToPolish = stagesRef.current.writer.outputText.trim();
        if (!draftToPolish) {
          throw new Error('第 02 步执笔手暂无草稿内容，请先运行执笔手。');
        }
        await api.polishStream(
          {
            text: draftToPolish,
            stylePreset: novel.platform || '去 AI 味',
            intensity: 'medium',
            polishSkillMode: antiAiMode,
            customNote: `尽量将终稿总字数稳控在 ${wordMin}–${wordMax} 字区间内，手机端单段不超过140纯汉字，保持所有剧情事实与人物对白不丢失。`,
            bannedCliches: clicheList,
            model: stageState.model,
            thinkingLevel: stageState.thinkingLevel,
          },
          (delta) => {
            markFirstToken();
            acc += delta;
            updateStage('reviewer', { outputText: acc });
            if (activeTaskIdRef.current) {
              updateGenerationTaskCheckpoint(activeTaskIdRef.current, {
                stageLabel: '03/03 审稿官 · 节奏精修中',
                model: stageState.model,
                outputText: acc,
                secondaryText: stagesRef.current.architect.outputText,
                firstTokenMs: stageFirstTokenMs,
                thinkingChars: stageThinkingChars || undefined,
              });
            }
          },
          signal,
          {
            onThinking: handleStageThinking('03/03 审稿官'),
            onUsage: mergeUsage,
            onFallback: (info) => {
              if (activeTaskIdRef.current) {
                updateGenerationTaskCheckpoint(activeTaskIdRef.current, {
                  model: info.toModel as FreeModelId,
                  stageLabel: `03/03 审稿官 · 自动切换 ${getModelMeta(info.toModel).shortLabel}`,
                });
              }
            },
          }
        );
      }

      if (!acc.trim()) {
        const emptyErr = new Error(
          `模型（${stageState.model}）本阶段未返回任何有效内容${stageThinkingChars > 0 ? `（仅产生 ${stageThinkingChars} 思考字）` : ''}，已暂停后续接力。`
        ) as Error & { diagnostic?: TaskDiagnosticInfo };
        emptyErr.diagnostic = {
          code: 'EMPTY_OUTPUT',
          summary: '上游未返回有效阶段产出',
          advice: '建议切换「Gemini Flash Lite」或「DeepSeek V4 Pro / Qwen4 Max」后点击重试本步。',
          firstTokenMs: stageFirstTokenMs,
        };
        throw emptyErr;
      }

      const doneStages: Record<AgentRoleId, StageState> = {
        ...stagesRef.current,
        [role]: {
          ...stagesRef.current[role],
          status: 'done',
          outputText: acc.trim(),
          error: '',
          elapsedMs: Date.now() - startedAt,
        },
      };
      stagesRef.current = doneStages;
      updateStage(role, {
        status: 'done',
        outputText: acc.trim(),
        error: '',
        elapsedMs: Date.now() - startedAt,
      });
      persistStages(doneStages, role);
      if (activeTaskIdRef.current) {
        updateGenerationTaskCheckpoint(
          activeTaskIdRef.current,
          {
            stageLabel: `${STAGE_META[role].stepNo}/03 ${AGENT_ROLE_OPTIONS.find((r) => r.id === role)?.label || role}已完成`,
            outputText: acc.trim(),
            secondaryText: doneStages.architect.outputText,
          },
          true
        );
      }
      return true;
    } catch (err) {
      const roleLabel = AGENT_ROLE_OPTIONS.find((r) => r.id === role)?.label || role;
      if (pauseRequestedRef.current) {
        const pausedStages: Record<AgentRoleId, StageState> = {
          ...stagesRef.current,
          [role]: {
            ...stagesRef.current[role],
            status: 'paused',
            outputText: acc.trim() || stagesRef.current[role].outputText,
            error: '',
            elapsedMs: Date.now() - startedAt,
          },
        };
        stagesRef.current = pausedStages;
        updateStage(role, {
          status: 'paused',
          outputText: acc.trim() || stagesRef.current[role].outputText,
          error: '',
          elapsedMs: Date.now() - startedAt,
        });
        persistStages(pausedStages, role);
        return false;
      }
      const diag = (err as { diagnostic?: TaskDiagnosticInfo }).diagnostic;
      const friendly = formatFriendlyTaskError(err, {
        stepLabel: `${STAGE_META[role].stepNo}. ${roleLabel}`,
      });
      const finalError =
        diag?.advice && !friendly.includes(diag.advice)
          ? `${friendly}（建议：${diag.advice}）`
          : `${friendly}（前置已完成环节产物已自动存档）`;
      const erroredStages: Record<AgentRoleId, StageState> = {
        ...stagesRef.current,
        [role]: {
          ...stagesRef.current[role],
          status: 'error',
          outputText: acc.trim() || stagesRef.current[role].outputText,
          error: finalError,
          elapsedMs: Date.now() - startedAt,
        },
      };
      stagesRef.current = erroredStages;
      updateStage(role, {
        status: 'error',
        outputText: acc.trim() || stagesRef.current[role].outputText,
        error: finalError,
        elapsedMs: Date.now() - startedAt,
      });
      persistStages(erroredStages, role);
      if (activeTaskIdRef.current) {
        finishGenerationTask(activeTaskIdRef.current, 'error', {
          outputText: acc || stagesRef.current.reviewer.outputText || stagesRef.current.writer.outputText,
          stageLabel: `${STAGE_META[role].stepNo}/03 阶段执行出错`,
          errorMessage: finalError,
          firstTokenMs: stageFirstTokenMs ?? diag?.firstTokenMs,
          thinkingChars: stageThinkingChars || undefined,
          usage: stageUsage,
          diagnostic: diag,
        });
        activeTaskIdRef.current = null;
      }
      return false;
    }
  };

  const handleRunFrom = async (
    startRole: AgentRoleId,
    autoChain: boolean,
    override?: { model: FreeModelId }
  ) => {
    if (runningPipeline) return;
    if (override?.model) {
      const nextThinking = normalizeThinkingLevel(
        override.model,
        stagesRef.current[startRole].thinkingLevel
      );
      stagesRef.current = {
        ...stagesRef.current,
        [startRole]: {
          ...stagesRef.current[startRole],
          model: override.model,
          thinkingLevel: nextThinking,
          error: '',
        },
      };
      updateStage(startRole, {
        model: override.model,
        thinkingLevel: nextThinking,
        error: '',
      });
    }
    lastChapterIdRef.current = activeChapter.id;
    sourceChapterHashRef.current = computeTextHash(activeChapter.content || '');
    setRunningPipeline(true);
    setRestoredFromCheckpoint(false);
    pauseRequestedRef.current = false;
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    const runTaskId = `relay_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    activeTaskIdRef.current = runTaskId;
    startGenerationTask(
      {
        id: runTaskId,
        kind: 'relay',
        title: `三角色接力 · 第 ${activeChapter.chapterNumber} 章`,
        novelId: novel.id,
        novelTitle: novel.title,
        chapterId: activeChapter.id,
        chapterNumber: activeChapter.chapterNumber,
        chapterTitle: activeChapter.title,
        model: stagesRef.current[startRole].model,
        stageLabel: `${STAGE_META[startRole].stepNo}/03 准备启动`,
        outputText:
          stagesRef.current.reviewer.outputText ||
          stagesRef.current.writer.outputText ||
          stagesRef.current.architect.outputText,
        secondaryText: stagesRef.current.architect.outputText || activeChapter.outline,
      },
      ctrl
    );

    const startIdx = STAGE_ORDER.indexOf(startRole);
    const list = autoChain ? STAGE_ORDER.slice(startIdx) : [startRole];
    let completedAll = true;

    try {
      for (const role of list) {
        if (pauseRequestedRef.current || ctrl.signal.aborted) {
          completedAll = false;
          break;
        }
        const ok = await runSingleStage(role, ctrl.signal);
        if (!ok) {
          completedAll = false;
          break;
        }
      }
      if (activeTaskIdRef.current === runTaskId) {
        const finalText =
          stagesRef.current.reviewer.outputText.trim() ||
          stagesRef.current.writer.outputText.trim() ||
          stagesRef.current.architect.outputText.trim();
        if (pauseRequestedRef.current || ctrl.signal.aborted) {
          finishGenerationTask(runTaskId, 'stopped', {
            outputText: finalText,
            secondaryText: stagesRef.current.architect.outputText,
            stageLabel: '已暂停，阶段成果已保留',
          });
        } else if (completedAll) {
          finishGenerationTask(runTaskId, 'completed', {
            outputText: finalText,
            secondaryText: stagesRef.current.architect.outputText,
            stageLabel: autoChain ? '三角色接力全部完成' : `${STAGE_META[startRole].stepNo}/03 单步完成`,
          });
          notify(`第 ${activeChapter.chapterNumber} 章接力流水线已完成，可回到流水线审阅采纳`, 'success');
        }
        activeTaskIdRef.current = null;
      }
    } finally {
      setRunningPipeline(false);
      abortRef.current = null;
    }
  };

  const handlePauseOrStop = () => {
    pauseRequestedRef.current = true;
    abortRef.current?.abort();
  };

  const finalProse = stages.reviewer.outputText.trim() || stages.writer.outputText.trim();
  const finalWords = countWords(finalProse);
  const inWordRange = finalWords >= wordMin && finalWords <= wordMax;
  const activeStageState = stages[selectedStage];
  const activeMeta = STAGE_META[selectedStage];

  const handleClearCheckpoint = () => {
    if (runningPipeline) return;
    clearRelayCheckpoint(novel.id, activeChapter.id);
    setRestoredFromCheckpoint(false);
    setSelectedStage('architect');
    setStages({
      architect: {
        status: 'idle',
        model: agentRouting.architect.model,
        thinkingLevel: agentRouting.architect.thinkingLevel,
        outputText: activeChapter.outline || '',
        error: '',
        elapsedMs: 0,
      },
      writer: {
        status: 'idle',
        model: agentRouting.writer.model,
        thinkingLevel: agentRouting.writer.thinkingLevel,
        outputText: '',
        error: '',
        elapsedMs: 0,
      },
      reviewer: {
        status: 'idle',
        model: agentRouting.reviewer.model,
        thinkingLevel: agentRouting.reviewer.thinkingLevel,
        outputText: '',
        error: '',
        elapsedMs: 0,
      },
    });
    notify('已清空本章接力断点存档', 'info');
  };

  const handleAdopt = () => {
    if (!finalProse) {
      notify('尚无可供写入的正文稿件。', 'info');
      return;
    }
    const usingReviewer = Boolean(stages.reviewer.outputText.trim());
    const proseTruncated = usingReviewer ? stages.reviewer.truncated : stages.writer.truncated;
    const outlineTruncated = applyOutline && stages.architect.truncated;
    if (proseTruncated || outlineTruncated) {
      notify('当前加载的是 localStorage 截断断点副本，请重跑该阶段后再写入以免损毁全章正文', 'error');
      return;
    }
    if (lastChapterIdRef.current !== activeChapter.id) {
      notify('目标章节已切换，已拦截跨章误写回，请切回原章或重新启动接力', 'error');
      return;
    }
    const liveHash = computeTextHash(activeChapter.content || '');
    if (activeChapter.content.trim() && liveHash !== sourceChapterHashRef.current) {
      saveNovelSnapshot(novel, `三角色接力覆盖前自动备份 · 第${activeChapter.chapterNumber}章`);
      notify('检测到该章正文在接力期间有改动，已为您自动留存回退快照后再写入', 'info');
    }
    onCommitChapter({
      content: finalProse,
      outline: applyOutline ? stages.architect.outputText.trim() || undefined : undefined,
    });
    clearRelayCheckpoint(novel.id, activeChapter.id);
    setRestoredFromCheckpoint(false);
    notify(`已将接力成稿（${finalWords} 字）写入第 ${activeChapter.chapterNumber} 章，支持随时撤销。`, 'success');
    onClose();
  };

  return (
    <div
      className={
        open
          ? 'fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4'
          : 'hidden'
      }
      role="dialog"
      aria-modal="true"
      aria-hidden={!open}
      aria-label="三角色自动接力流水线"
    >
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Workflow className="h-4 w-4 shrink-0 text-accent" />
            <div className="min-w-0">
              <h2 className="font-display-serif truncate text-base font-bold text-[var(--text-primary)]">
                三角色接力流水线 · 第 {activeChapter.chapterNumber} 章《{activeChapter.title}》
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                细纲校准 → 控字落笔 → 去 AI 味精修，支持后台继续、暂停、人工改稿或单独重跑
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (runningPipeline) {
                  notify('三角色接力已在后台继续运行，可随时从左下角任务条恢复', 'info');
                }
                onClose();
              }}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
              title="最小化到后台继续保留三阶段进度"
            >
              <Minimize2 className="h-3.5 w-3.5" />
              后台继续
            </button>

            <button
              type="button"
              onClick={() => {
                if (runningPipeline) {
                  notify('三角色接力已转入后台继续运行，如需中断请点击「暂停」', 'info');
                }
                onClose();
              }}
              className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
              aria-label="收起接力流水线"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Pipeline Config Strip */}
        <div className="flex flex-wrap items-center gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-5 py-2.5 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-[var(--text-muted)] whitespace-nowrap">目标字数</span>
            <input
              type="number"
              min={500}
              max={8000}
              step={100}
              value={wordMin}
              onChange={(e) => setWordMin(Math.max(300, Number(e.target.value) || 2100))}
              className="font-num w-18 rounded border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2 py-1 text-center text-xs"
            />
            <span className="text-[var(--text-muted)]">–</span>
            <input
              type="number"
              min={600}
              max={10000}
              step={100}
              value={wordMax}
              onChange={(e) => setWordMax(Math.max(wordMin + 100, Number(e.target.value) || 2300))}
              className="font-num w-18 rounded border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2 py-1 text-center text-xs"
            />
            <span className="text-[var(--text-muted)]">字</span>
          </div>

          <select
            value={antiAiMode}
            onChange={(e) => setAntiAiMode(e.target.value as AntiAiSkillMode)}
            className="rounded border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-xs"
            aria-label="审稿官精修 Skill"
          >
            {ANTI_AI_SKILL_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                审稿引擎：{opt.shortLabel}
              </option>
            ))}
          </select>

          <input
            type="text"
            value={userGoal}
            onChange={(e) => setUserGoal(e.target.value)}
            placeholder="可选本章目标，如：突出账本对质压迫感，留悬念钩子"
            className="focus-accent min-w-[200px] flex-1 rounded border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-xs"
          />

          <div className="flex items-center gap-2 shrink-0">
            {runningPipeline ? (
              <button
                type="button"
                onClick={handlePauseOrStop}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs font-medium whitespace-nowrap text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
              >
                <Pause className="h-3.5 w-3.5" />
                暂停
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleRunFrom('architect', true)}
                className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5" />
                开始全流程接力
              </button>
            )}
          </div>
        </div>

        {/* Restored Checkpoint Notice */}
        {restoredFromCheckpoint && !runningPipeline && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-accent-soft/60 px-5 py-2 text-xs">
            <span className="text-[var(--text-primary)]">
              已自动恢复本章上次接力断点存档，前置已完成环节产物均已保留。
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleRunFrom(selectedStage, true)}
                className="btn-accent inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap"
              >
                <Play className="h-3 w-3" />
                从「{AGENT_ROLE_OPTIONS.find((r) => r.id === selectedStage)?.label}」续跑
              </button>
              <button
                type="button"
                onClick={handleClearCheckpoint}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap"
              >
                <Trash2 className="h-3 w-3" />
                清空断点
              </button>
            </div>
          </div>
        )}

        {/* 3-Stage Stepper Tabs */}
        <div className="grid grid-cols-3 border-b border-[var(--border)] bg-[var(--surface-muted)]/40">
          {STAGE_ORDER.map((role) => {
            const meta = STAGE_META[role];
            const st = stages[role];
            const active = selectedStage === role;
            const roleLabel = AGENT_ROLE_OPTIONS.find((r) => r.id === role)?.label || role;
            const statusText =
              st.status === 'running'
                ? '执行中…'
                : st.status === 'done'
                  ? `已完成 · ${(st.elapsedMs / 1000).toFixed(1)}s`
                  : st.status === 'paused'
                    ? '已暂停'
                    : st.status === 'error'
                      ? '出错'
                      : '待执行';

            return (
              <button
                key={role}
                type="button"
                onClick={() => setSelectedStage(role)}
                className={`flex flex-col items-start gap-1 border-b-2 px-4 py-3 text-left transition-colors ${
                  active
                    ? 'border-[var(--primary)] bg-[var(--surface-elevated)]'
                    : 'border-transparent hover:bg-[var(--surface)]'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[var(--text-primary)] whitespace-nowrap">
                    <span className="font-num mr-1.5 text-accent">{meta.stepNo}.</span>
                    {roleLabel}
                  </span>
                  <span
                    className={`font-num text-[10px] whitespace-nowrap ${
                      st.status === 'running'
                        ? 'text-accent font-medium'
                        : st.status === 'done'
                          ? 'text-[var(--ok-text)]'
                          : st.status === 'error'
                            ? 'text-[var(--danger-text)]'
                            : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {st.status === 'running' && (
                      <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />
                    )}
                    {statusText}
                  </span>
                </div>
                <span className="text-[10px] text-[var(--text-muted)] truncate w-full">
                  {getModelMeta(st.model).shortLabel} ·{' '}
                  {st.outputText ? `${countWords(st.outputText)} 字` : '暂无内容'}
                </span>
              </button>
            );
          })}
        </div>

        {/* Active Stage Workspace */}
        <div className="flex min-h-0 flex-1 flex-col p-5 space-y-3 overflow-y-auto">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)]">{activeMeta.title}</h3>
              <p className="text-[11px] text-[var(--text-muted)]">{activeMeta.subtitle}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={activeStageState.model}
                disabled={runningPipeline}
                onChange={(e) => {
                  const nextModel = e.target.value as FreeModelId;
                  updateStage(selectedStage, {
                    model: nextModel,
                    thinkingLevel: normalizeThinkingLevel(nextModel, activeStageState.thinkingLevel),
                  });
                }}
                className="rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px] disabled:opacity-60"
                aria-label="当前步骤模型"
              >
                {FREE_MODEL_OPTIONS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.shortLabel}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={runningPipeline}
                onClick={() => handleRunFrom(selectedStage, false)}
                className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-[var(--text-primary)] hover:border-accent disabled:opacity-50"
              >
                <RotateCcw className="h-3 w-3 text-accent" />
                仅运行本步
              </button>

              {selectedStage !== 'reviewer' && (
                <button
                  type="button"
                  disabled={runningPipeline}
                  onClick={() => {
                    const nextIdx = STAGE_ORDER.indexOf(selectedStage) + 1;
                    handleRunFrom(STAGE_ORDER[nextIdx], true);
                  }}
                  className="inline-flex items-center gap-1 rounded bg-accent-soft px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap text-accent hover:opacity-90 disabled:opacity-50"
                >
                  <Play className="h-3 w-3" />
                  继续后续步骤
                </button>
              )}

              {runningPipeline && (
                <button
                  type="button"
                  onClick={handlePauseOrStop}
                  className="rounded border border-[var(--border-strong)] p-1 text-[var(--text-secondary)]"
                  title="中止当前生成"
                >
                  <Square className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          {(activeStageState.error || activeStageState.status === 'paused') && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs space-y-2 ${
                activeStageState.error ? 'tint-danger' : 'tint-warn'
              }`}
            >
              <div className="leading-relaxed">
                {activeStageState.error
                  ? `执行出错：${activeStageState.error}`
                  : '本环节已暂停，已生成内容及前置环节产物均已自动存档。'}
              </div>
              {!runningPipeline && (() => {
                const fastFallback = pickFastFallbackModel(activeStageState.model);
                return (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleRunFrom(selectedStage, true)}
                      className="btn-accent inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0"
                    >
                      <Play className="h-3 w-3" />
                      从本环节继续接力
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleRunFrom(selectedStage, true, { model: fastFallback })
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-accent whitespace-nowrap shrink-0"
                    >
                      <Zap className="h-3 w-3 text-accent" />
                      一键换快模重试（{getModelMeta(fastFallback).shortLabel}）
                    </button>
                  </div>
                );
              })()}
            </div>
          )}

          <textarea
            value={activeStageState.outputText}
            onChange={(e) => updateStage(selectedStage, { outputText: e.target.value })}
            placeholder={activeMeta.emptyHint}
            className="font-prose-serif focus-accent min-h-[290px] w-full flex-1 resize-y rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-[14px] leading-[1.85] text-[var(--text-primary)]"
          />

          {/* Rhythm Before/After Metric Strip */}
          {(stages.writer.outputText.trim() || stages.reviewer.outputText.trim()) && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-[var(--border)] pt-3 text-xs text-[var(--text-secondary)]">
              <span className="font-num">
                终稿字数：
                <strong className={inWordRange ? 'text-accent' : 'text-[var(--warn-text)]'}>
                  {finalWords} 字
                </strong>{' '}
                （目标 {wordMin}–{wordMax}）
              </span>
              {stages.reviewer.outputText.trim() && stages.writer.outputText.trim() && (
                <>
                  <span className="font-num">
                    痕迹指数：{writerMetrics.localTraceScore} →{' '}
                    <strong className="text-accent">{reviewerMetrics.localTraceScore}</strong>
                  </span>
                  <span className="font-num">
                    句长波动 CV：{writerMetrics.sentenceLenCv} →{' '}
                    <strong className="text-accent">{reviewerMetrics.sentenceLenCv}</strong>
                  </span>
                  <span className="font-num">
                    &gt;140字大段：{writerMetrics.longParagraphCount} →{' '}
                    <strong className="text-accent">{reviewerMetrics.longParagraphCount}</strong>
                  </span>
                  <span className="font-num">
                    微动作复读：{writerMetrics.microActionRepeats.length} →{' '}
                    <strong className="text-accent">{reviewerMetrics.microActionRepeats.length}</strong>
                  </span>
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer Commit Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] bg-[var(--surface)] px-5 py-3 text-xs">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={applyOutline}
              onChange={(e) => setApplyOutline(e.target.checked)}
              className="accent-[var(--primary)]"
            />
            <span>同步更新本章细纲为第 01 步校准结果</span>
            {activeChapter.content.trim().length > 0 && (
              <span className="text-[11px] text-[var(--warn-text)]">
                （当前已有正文，写入后可随时撤销）
              </span>
            )}
          </label>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[var(--border)] px-4 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
            >
              关闭
            </button>
            <button
              type="button"
              disabled={!finalProse || runningPipeline}
              onClick={handleAdopt}
              className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-5 py-1.5 text-xs font-semibold whitespace-nowrap disabled:opacity-45"
            >
              <Check className="h-3.5 w-3.5" />
              写入本章正文（{finalWords} 字）
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
