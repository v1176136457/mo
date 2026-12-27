import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  GitCompare,
  Layers,
  Loader2,
  Minimize2,
  Play,
  RotateCcw,
  Square,
  Trash2,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import {
  formatFriendlyTaskError,
  pickFastFallbackModel,
} from '../checkpoints';
import { useBatchPolishQueue } from '../hooks/useBatchPolishQueue';
import {
  buildPolishUndoSnapshot,
  type BatchApplyFeedback,
  type PolishUndoSnapshot,
} from '../services/polishQueueService';
import {
  finishGenerationTask,
  startGenerationTask,
  updateGenerationTaskCheckpoint,
} from '../generationTasks';
import { formatModelOptionLabel } from '../modelRouting';
import { OFFICIAL_WRITING_SKILLS } from '../skills';
import {
  FREE_MODEL_OPTIONS,
  FreeModelId,
  Novel,
  PLATFORM_OPTIONS,
  SkillRecommendationResult,
  StyleFusionCard,
  THINKING_LEVEL_OPTIONS,
  TaskDiagnosticInfo,
  ThinkingLevelOption,
  TokenUsageInfo,
  WritingSkill,
  getModelMeta,
  normalizeThinkingLevel,
} from '../types';
import {
  computeAiStyleMetrics,
  computeParagraphDiff,
  computeTextHash,
  countCliches,
  countWords,
  DEFAULT_CLICHE_LIST,
  getNovelChapters,
  scanAiClichesBySentence,
} from '../utils';
import { SkillMountBar } from './SkillMountBar';
import { PolishDiffComparePane } from './polish/PolishDiffComparePane';

const STORAGE_POLISH_SKILLS = 'moshu::polish_mounted_skills::v1';
const STORAGE_POLISH_AUTO_REC = 'moshu::polish_auto_recommend::v1';

interface PolishTaskContext {
  novelId?: string | null;
  novelTitle?: string;
  chapterId?: string | null;
  chapterNumber?: number | null;
  chapterTitle?: string;
}

export type { BatchApplyFeedback };

interface DeAiWorkspaceProps {
  novels?: Novel[];
  fusionCards?: StyleFusionCard[];
  skills?: WritingSkill[];
  onOpenSkillLibrary?: (focusSkillId?: string) => void;
  onResetSkillToDefault?: (skillId: string) => void;
  bannedCliches?: string[];
  initialTitle?: string;
  initialText?: string;
  initialChapterId?: string | null;
  initialTargetedFlags?: string;
  taskContext?: PolishTaskContext;
  defaultModel?: FreeModelId;
  recommendedModel?: FreeModelId;
  lightUtilityModel?: FreeModelId;
  defaultThinkingLevel?: ThinkingLevelOption;
  onApplyToChapter?: (text: string) => void;
  onApplyBatchToNovel?: (
    novelId: string,
    items: Array<{
      chapterId: string;
      content: string;
      expectedSourceHash?: string;
      forceOverwrite?: boolean;
    }>
  ) => BatchApplyFeedback | void;
  onUndoPolishSnapshot?: (snapshot: PolishUndoSnapshot) => void;
  onLoadingChange?: (loading: boolean) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
  compactHeader?: boolean;
}

export function DeAiDiffWorkspace({
  novels = [],
  fusionCards = [],
  skills = OFFICIAL_WRITING_SKILLS,
  onOpenSkillLibrary,
  onResetSkillToDefault,
  bannedCliches,
  initialTitle = '',
  initialText = '',
  initialTargetedFlags = '',
  taskContext,
  defaultModel = 'glm-5.4',
  recommendedModel,
  lightUtilityModel = 'gemini-3.5-flash-lite',
  defaultThinkingLevel = 'auto',
  onApplyToChapter,
  onApplyBatchToNovel,
  onUndoPolishSnapshot,
  onLoadingChange,
  notify,
  compactHeader = false,
}: DeAiWorkspaceProps) {
  const effectiveSkills = skills.length > 0 ? skills : OFFICIAL_WRITING_SKILLS;
  const effectiveRecommended = recommendedModel || defaultModel;

  // Mode & queue configuration (for standalone batch studio vs modal single-chapter diff)
  const [writeTarget, setWriteTarget] = useState<'write_back' | 'diff_only'>('diff_only');
  const [polishMode, setPolishMode] = useState<'single' | 'batch'>('single');
  const [selectedNovelId, setSelectedNovelId] = useState<string | null>(() => novels[0]?.id ?? null);
  const [selectedSingleChapterId, setSelectedSingleChapterId] = useState<string>('');

  const [sourceText, setSourceText] = useState(initialText);
  const [resultText, setResultText] = useState('');
  const [stylePreset, setStylePreset] = useState<string>('去 AI 味');
  const [intensity, setIntensity] = useState<'light' | 'medium' | 'deep'>('medium');

  const [mountedSkillIds, setMountedSkillIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_POLISH_SKILLS);
      if (raw) {
        const parsed = JSON.parse(raw) as string[];
        const valid = new Set(effectiveSkills.map((s) => s.id));
        const kept = parsed.filter((id) => valid.has(id));
        if (kept.length > 0) return kept;
      }
    } catch {
      // ignore
    }
    if (effectiveSkills.some((s) => s.id === 'skill-master-polish')) {
      return ['skill-master-polish'];
    }
    return effectiveSkills.some((s) => s.id === 'skill-deai-fusion')
      ? ['skill-deai-fusion']
      : effectiveSkills.filter((s) => s.stage === 'polish').slice(0, 1).map((s) => s.id);
  });
  const [autoRecommend, setAutoRecommend] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_POLISH_AUTO_REC) === 'true';
    } catch {
      return false;
    }
  });
  const [skillRecommendation, setSkillRecommendation] =
    useState<SkillRecommendationResult | null>(null);
  const [recommendLoading, setRecommendLoading] = useState(false);

  const [showTargetedBox, setShowTargetedBox] = useState(Boolean(initialTargetedFlags.trim()));
  const [targetedFlags, setTargetedFlags] = useState(initialTargetedFlags);
  const [model, setModel] = useState<FreeModelId>(defaultModel);
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevelOption>(() =>
    normalizeThinkingLevel(defaultModel, defaultThinkingLevel)
  );
  const [customNote, setCustomNote] = useState('');
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [syncScroll, setSyncScroll] = useState(true);
  const [diffMode, setDiffMode] = useState(true);
  const [showSentenceAudit, setShowSentenceAudit] = useState(true);
  const [onlyFlaggedSentences, setOnlyFlaggedSentences] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_POLISH_SKILLS, JSON.stringify(mountedSkillIds));
    } catch {
      // ignore
    }
  }, [mountedSkillIds]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_POLISH_AUTO_REC, String(autoRecommend));
    } catch {
      // ignore
    }
  }, [autoRecommend]);

  // Keep local pickers aligned when scene/global default changes
  useEffect(() => {
    setModel(defaultModel);
    setThinkingLevel(normalizeThinkingLevel(defaultModel, defaultThinkingLevel));
  }, [defaultModel, defaultThinkingLevel]);

  const abortRef = useRef<AbortController | null>(null);
  const leftScrollRef = useRef<HTMLDivElement>(null);
  const rightScrollRef = useRef<HTMLDivElement>(null);
  const syncingRef = useRef(false);
  const lastInitialTitleRef = useRef<string>(initialTitle);
  const loadingRef = useRef(false);

  // Sync modal chapter content when switching chapter while idle
  useEffect(() => {
    if (!compactHeader) return;
    if (loadingRef.current) return;
    if (lastInitialTitleRef.current !== initialTitle) {
      lastInitialTitleRef.current = initialTitle;
      setSourceText(initialText);
      setResultText('');
    }
  }, [compactHeader, initialTitle, initialText]);

  useEffect(() => {
    if (initialTargetedFlags.trim()) {
      setTargetedFlags(initialTargetedFlags);
      setShowTargetedBox(true);
    }
  }, [initialTargetedFlags]);

  // Keep selectedNovelId valid
  useEffect(() => {
    if (novels.length === 0) return;
    if (!selectedNovelId || !novels.some((n) => n.id === selectedNovelId)) {
      setSelectedNovelId(novels[0].id);
    }
  }, [novels, selectedNovelId]);

  const activeNovel = useMemo(
    () => novels.find((n) => n.id === selectedNovelId) || novels[0] || null,
    [novels, selectedNovelId]
  );

  // Merge default cliché list with any explicit or picked novel's linked fusion card banned clichés
  const activeClicheList = useMemo(() => {
    const pickedCard = activeNovel?.fusionCardId
      ? fusionCards.find((c) => c.id === activeNovel.fusionCardId)
      : null;
    const extra = bannedCliches?.length ? bannedCliches : pickedCard?.bannedCliches || [];
    return Array.from(new Set([...DEFAULT_CLICHE_LIST, ...extra].map((s) => s.trim()).filter(Boolean)));
  }, [bannedCliches, activeNovel, fusionCards]);

  const mountedSkillPayloads = useMemo(() => {
    const idSet = new Set(mountedSkillIds);
    return effectiveSkills
      .filter((s) => idSet.has(s.id))
      .map((s) => ({ id: s.id, name: s.name, instruction: s.instruction }));
  }, [effectiveSkills, mountedSkillIds]);

  const legacyPolishSkillMode = useMemo(() => {
    if (
      mountedSkillIds.includes('skill-master-polish') ||
      mountedSkillIds.includes('skill-deai-fusion')
    ) {
      return 'fusion';
    }
    if (mountedSkillIds.some((id) => id.includes('anti-ai'))) return 'novel-anti-ai-polish';
    return 'default';
  }, [mountedSkillIds]);

  const runSkillRecommendation = async (sampleOverride?: string): Promise<string[]> => {
    setRecommendLoading(true);
    try {
      const sample = (sampleOverride ?? sourceText).trim().slice(0, 1800);
      const res = await api.recommendSkills({
        taskType: 'polish_deai',
        model: lightUtilityModel,
        novel: activeNovel
          ? {
              title: activeNovel.title,
              categoryLine: activeNovel.categoryLine,
              platform: activeNovel.platform,
              coreConflict: activeNovel.coreConflict,
              goldenFinger: activeNovel.goldenFinger,
              synopsis: activeNovel.synopsis,
              worldRules: activeNovel.worldRules,
            }
          : {
              title: initialTitle || '未命名正文消痕',
              platform: stylePreset,
            },
        chapter: {
          chapterNumber: taskContext?.chapterNumber || 1,
          title: initialTitle || '当前待消痕章节',
          excerpt: sample,
        },
        skills: effectiveSkills.map((s) => ({
          id: s.id,
          name: s.name,
          stage: s.stage,
          description: s.description,
          isFusionMaster: s.isFusionMaster,
          genreScope: s.genreScope,
        })),
        currentlyMountedIds: mountedSkillIds,
      });
      setSkillRecommendation(res);
      if (res.recommendedSkillIds.length > 0) {
        const valid = new Set(effectiveSkills.map((s) => s.id));
        const nextIds = res.recommendedSkillIds.filter((id) => valid.has(id));
        if (nextIds.length > 0) {
          setMountedSkillIds(nextIds);
          return nextIds;
        }
      }
      return mountedSkillIds;
    } catch (e) {
      notify(e instanceof Error ? e.message : 'AI 推荐消痕 Skill 失败', 'error');
      return mountedSkillIds;
    } finally {
      setRecommendLoading(false);
    }
  };

  const {
    selectedVolumeId,
    setSelectedVolumeId,
    startChapterNum,
    setStartChapterNum,
    endChapterNum,
    setEndChapterNum,
    batchCheckedIds,
    setBatchCheckedIds,
    batchQueue,
    setBatchQueue,
    activeQueueChapterId,
    setActiveQueueChapterId,
    batchRunning,
    restoredBatchAt,
    batchStopRequestedRef,
    draftableChapters,
    rangeChapters,
    selectedQueueItem,
    lastPolishUndo,
    setLastPolishUndo,
    handleApplyRangeSelection,
    handleRunBatch,
    handleClearBatchQueue,
    handleBatchWriteBackAll,
    handleWriteSingleQueueItem,
    handleRefreshQueueItemSource,
    handleUndoLastWriteBack,
  } = useBatchPolishQueue({
    compactHeader,
    activeNovel,
    selectedNovelId,
    polishMode,
    setPolishMode,
    writeTarget,
    setWriteTarget,
    model,
    setModel,
    thinkingLevel,
    setThinkingLevel,
    stylePreset,
    setStylePreset,
    intensity,
    setIntensity,
    targetedFlags,
    customNote,
    activeClicheList,
    mountedSkillPayloads,
    legacyPolishSkillMode,
    effectiveSkills,
    autoRecommend,
    runSkillRecommendation,
    setSourceText,
    setResultText,
    setError,
    abortRef,
    loadingRef,
    onApplyBatchToNovel,
    onUndoPolishSnapshot,
    notify,
  });

  loadingRef.current = loading || batchRunning;

  useEffect(() => {
    onLoadingChange?.(loading || batchRunning);
  }, [loading, batchRunning, onLoadingChange]);

  const sourceCliches = useMemo(
    () => countCliches(sourceText, activeClicheList),
    [sourceText, activeClicheList]
  );
  const resultCliches = useMemo(
    () => countCliches(resultText, activeClicheList),
    [resultText, activeClicheList]
  );

  const sentenceAudit = useMemo(
    () => scanAiClichesBySentence(sourceText, activeClicheList),
    [sourceText, activeClicheList]
  );
  const resultAudit = useMemo(
    () => scanAiClichesBySentence(resultText, activeClicheList),
    [resultText, activeClicheList]
  );
  const sourceMetrics = useMemo(
    () => computeAiStyleMetrics(sourceText, activeClicheList),
    [sourceText, activeClicheList]
  );
  const resultMetrics = useMemo(
    () => computeAiStyleMetrics(resultText, activeClicheList),
    [resultText, activeClicheList]
  );

  const handleFlagSentenceToNote = (sentenceText: string, matchedTerms: string[]) => {
    const snippet = sentenceText.slice(0, 26);
    const termHint = matchedTerms.length ? `（去掉「${matchedTerms.slice(0, 3).join('/')}」）` : '';
    const rule = `重点改写「${snippet}…」${termHint}`;
    setCustomNote((prev) => {
      if (prev.includes(snippet)) return prev;
      return prev.trim() ? `${prev.trim()}；${rule}` : rule;
    });
    notify('已将该句改写约束加入要求栏', 'info');
  };

  const diffRows = useMemo(() => {
    if (!resultText.trim()) return [];
    const rows = computeParagraphDiff(sourceText, resultText);
    return onlyChanged ? rows.filter((r) => r.changed) : rows;
  }, [sourceText, resultText, onlyChanged]);

  const changedCount = useMemo(() => {
    if (!resultText.trim()) return 0;
    return computeParagraphDiff(sourceText, resultText).filter((r) => r.changed).length;
  }, [sourceText, resultText]);

  const handleSyncScroll = (from: 'left' | 'right') => {
    if (!syncScroll || syncingRef.current) return;
    const srcEl = from === 'left' ? leftScrollRef.current : rightScrollRef.current;
    const dstEl = from === 'left' ? rightScrollRef.current : leftScrollRef.current;
    if (!srcEl || !dstEl) return;
    const ratio =
      srcEl.scrollTop / Math.max(1, srcEl.scrollHeight - srcEl.clientHeight);
    syncingRef.current = true;
    dstEl.scrollTop = ratio * (dstEl.scrollHeight - dstEl.clientHeight);
    requestAnimationFrame(() => {
      syncingRef.current = false;
    });
  };

  const handleRunSingle = async () => {
    setError('');
    setResultText('');
    setLoading(true);
    let activeSkillPayloads = mountedSkillPayloads;
    if (autoRecommend) {
      const recIds = await runSkillRecommendation(sourceText);
      const idSet = new Set(recIds);
      activeSkillPayloads = effectiveSkills
        .filter((s) => idSet.has(s.id))
        .map((s) => ({ id: s.id, name: s.name, instruction: s.instruction }));
    }

    const controller = new AbortController();
    abortRef.current = controller;

    const skillLabel =
      activeSkillPayloads.length > 0
        ? activeSkillPayloads.map((s) => s.name).slice(0, 2).join(' + ')
        : '通用白描去 AI 味';
    const pickedSingleChapter =
      !compactHeader && selectedSingleChapterId && activeNovel
        ? getNovelChapters(activeNovel).find((c) => c.id === selectedSingleChapterId)
        : null;

    const runTaskId = `polish_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    startGenerationTask(
      {
        id: runTaskId,
        kind: 'polish',
        title: initialTitle
          ? `消痕精修 · ${initialTitle}`
          : pickedSingleChapter
            ? `消痕精修 · 第${pickedSingleChapter.chapterNumber}章`
            : `消痕精修 · ${stylePreset}`,
        novelId: taskContext?.novelId ?? activeNovel?.id ?? null,
        novelTitle: taskContext?.novelTitle ?? activeNovel?.title ?? '',
        chapterId: taskContext?.chapterId ?? pickedSingleChapter?.id ?? null,
        chapterNumber: taskContext?.chapterNumber ?? pickedSingleChapter?.chapterNumber ?? null,
        chapterTitle: taskContext?.chapterTitle ?? pickedSingleChapter?.title ?? '',
        model,
        stageLabel: `${skillLabel} · 流式改写`,
        outputText: '',
        secondaryText: sourceText.slice(0, 12000),
      },
      controller
    );

    let acc = '';
    const runStartedAt = Date.now();
    let capturedFirstTokenMs: number | undefined;
    let capturedThinkingChars = 0;
    let capturedUsage: TokenUsageInfo | undefined;
    try {
      await api.polishStream(
        {
          text: sourceText,
          stylePreset,
          intensity,
          polishSkillMode: legacyPolishSkillMode,
          mountedSkills: activeSkillPayloads,
          targetedFlags: targetedFlags.trim(),
          customNote: customNote.trim(),
          bannedCliches: activeClicheList,
          model,
          thinkingLevel,
        },
        (delta) => {
          if (capturedFirstTokenMs === undefined) {
            capturedFirstTokenMs = Date.now() - runStartedAt;
          }
          acc += delta;
          setResultText(acc);
          updateGenerationTaskCheckpoint(runTaskId, {
            outputText: acc,
            firstTokenMs: capturedFirstTokenMs,
            thinkingChars: capturedThinkingChars || undefined,
          });
        },
        controller.signal,
        {
          onThinking: ({ chars }) => {
            capturedThinkingChars = chars;
            updateGenerationTaskCheckpoint(runTaskId, {
              thinkingChars: chars,
              stageLabel: `${skillLabel} · 思考中 ${chars} 字`,
            });
          },
          onUsage: (usage) => {
            capturedUsage = usage;
            updateGenerationTaskCheckpoint(runTaskId, { usage });
          },
          onFallback: (info) => {
            updateGenerationTaskCheckpoint(runTaskId, {
              model: info.toModel as FreeModelId,
              stageLabel: `${skillLabel} · 自动切换 ${getModelMeta(info.toModel).shortLabel}`,
            });
          },
        }
      );

      if (!acc.trim()) {
        const emptyErr = new Error(
          `模型（${model}）本次未返回任何精修内容${capturedThinkingChars > 0 ? `（仅产生 ${capturedThinkingChars} 思考字）` : ''}，未写回原文。`
        ) as Error & { diagnostic?: TaskDiagnosticInfo };
        emptyErr.diagnostic = {
          code: 'EMPTY_OUTPUT',
          summary: '上游未返回有效精修正文',
          advice: '建议切换「Gemini Flash Lite」或「DeepSeek V4 Pro / Qwen4 Max」后重试。',
          firstTokenMs: capturedFirstTokenMs,
        };
        throw emptyErr;
      }

      if (
        !compactHeader &&
        writeTarget === 'write_back' &&
        activeNovel &&
        pickedSingleChapter &&
        onApplyBatchToNovel
      ) {
        const expectedSourceHash = computeTextHash(pickedSingleChapter.content);
        const preSnap = buildPolishUndoSnapshot(
          activeNovel.id,
          getNovelChapters(activeNovel),
          [pickedSingleChapter.id],
          `单章自动写回 第${pickedSingleChapter.chapterNumber}章`
        );
        const applyFeedback = onApplyBatchToNovel(activeNovel.id, [
          {
            chapterId: pickedSingleChapter.id,
            content: acc,
            expectedSourceHash,
          },
        ]);
        const conflictOrMissing =
          applyFeedback &&
          (applyFeedback.staleIds.includes(pickedSingleChapter.id) ||
            applyFeedback.missingIds.includes(pickedSingleChapter.id));
        if (conflictOrMissing) {
          const reason = applyFeedback?.missingIds.includes(pickedSingleChapter.id)
            ? '目标章节已被删除或移动，无法直接写回'
            : '生成期间正文已在其他窗口被修改，为防覆盖已保留在对照区';
          finishGenerationTask(runTaskId, 'completed', {
            outputText: acc,
            stageLabel: `${skillLabel} · 检测到并发改动，待人工核对`,
            firstTokenMs: capturedFirstTokenMs,
            thinkingChars: capturedThinkingChars || undefined,
            usage: capturedUsage,
          });
          notify(reason, 'error');
        } else {
          if (preSnap) setLastPolishUndo(preSnap);
          finishGenerationTask(runTaskId, 'completed', {
            outputText: acc,
            stageLabel: `${skillLabel} · 已写回正文`,
            firstTokenMs: capturedFirstTokenMs,
            thinkingChars: capturedThinkingChars || undefined,
            usage: capturedUsage,
          });
          notify(`已完成第 ${pickedSingleChapter.chapterNumber} 章消痕并直接写回正文`, 'success');
        }
      } else {
        finishGenerationTask(runTaskId, 'completed', {
          outputText: acc,
          stageLabel: `${skillLabel} · 精修完成待对照`,
          firstTokenMs: capturedFirstTokenMs,
          thinkingChars: capturedThinkingChars || undefined,
          usage: capturedUsage,
        });
        notify(
          targetedFlags.trim()
            ? '已完成检测高亮定点微调，请对照差异写回'
            : 'AI 消痕精修完成，可对照高亮差异后写回正文',
          'success'
        );
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') {
        finishGenerationTask(runTaskId, 'stopped', {
          outputText: acc,
          stageLabel: '已停止消痕润色，保留部分输出',
          firstTokenMs: capturedFirstTokenMs,
          thinkingChars: capturedThinkingChars || undefined,
          usage: capturedUsage,
        });
        notify('已停止消痕润色', 'info');
      } else {
        const diag = (e as { diagnostic?: TaskDiagnosticInfo }).diagnostic;
        const friendly = formatFriendlyTaskError(e, { stepLabel: '单章 AI 消痕' });
        finishGenerationTask(runTaskId, 'error', {
          outputText: acc,
          errorMessage: friendly,
          firstTokenMs: capturedFirstTokenMs ?? diag?.firstTokenMs,
          thinkingChars: capturedThinkingChars || undefined,
          usage: capturedUsage,
          diagnostic: diag,
        });
        setError(diag?.advice && !friendly.includes(diag.advice) ? `${friendly}（建议：${diag.advice}）` : friendly);
      }
    } finally {
      setLoading(false);
      abortRef.current = null;
    }
  };

  const singleWriteChapter =
    !compactHeader && selectedSingleChapterId && activeNovel
      ? getNovelChapters(activeNovel).find((c) => c.id === selectedSingleChapterId) || null
      : null;

  const isStandaloneBatchUi = !compactHeader;

  return (
    <div className="space-y-4">
      {isStandaloneBatchUi && (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-[var(--text-primary)]">
              整卷批量消痕精修台
            </h1>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              多 Skill 动态组合与 AI 自动推荐，支持单章对照与整卷队列批量消痕（最多 20 章/批），双栏高亮核验后一键写回正文。
            </p>
          </div>
          {batchQueue.some((q) => q.status === 'done') && onApplyBatchToNovel && activeNovel && (
            <button
              type="button"
              disabled={batchRunning}
              onClick={handleBatchWriteBackAll}
              className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              将已完成 {batchQueue.filter((q) => q.status === 'done').length} 章批量写回正文
            </button>
          )}
        </div>
      )}

      {/* Main layout: Standalone has left config rail + right diff/queue studio */}
      <div className={isStandaloneBatchUi ? 'grid grid-cols-1 gap-4 xl:grid-cols-12' : 'space-y-4'}>
        {isStandaloneBatchUi && (
          <aside className="space-y-3 xl:col-span-4">
            {/* Write target + Mode + Novel/Volume selection */}
            <div className="surface-card rounded-xl p-4 space-y-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--text-muted)]">
                    写入目标
                  </label>
                  <select
                    value={writeTarget}
                    onChange={(e) => setWriteTarget(e.target.value as 'write_back' | 'diff_only')}
                    className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs"
                  >
                    <option value="diff_only">仅对照（核验后写回）</option>
                    <option value="write_back">完成后自动写入正文</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--text-muted)]">
                    作业模式
                  </label>
                  <div className="grid grid-cols-2 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setPolishMode('single')}
                      className={`rounded-md py-1 font-medium whitespace-nowrap transition-colors ${
                        polishMode === 'single'
                          ? 'bg-accent text-white'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      单章精修
                    </button>
                    <button
                      type="button"
                      onClick={() => setPolishMode('batch')}
                      className={`rounded-md py-1 font-medium whitespace-nowrap transition-colors ${
                        polishMode === 'batch'
                          ? 'bg-accent text-white'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      整卷批量
                    </button>
                  </div>
                </div>
              </div>

              {novels.length > 0 && (
                <div className="space-y-2 border-t border-[var(--border)] pt-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                        选择作品
                      </label>
                      <select
                        value={activeNovel?.id || ''}
                        onChange={(e) => {
                          setSelectedNovelId(e.target.value);
                          setSelectedVolumeId('all');
                          setSelectedSingleChapterId('');
                          setBatchQueue([]);
                        }}
                        className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs"
                      >
                        {novels.map((n) => (
                          <option key={n.id} value={n.id}>
                            《{n.title}》
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                        选择分卷
                      </label>
                      <select
                        value={selectedVolumeId}
                        onChange={(e) => {
                          setSelectedVolumeId(e.target.value);
                          setSelectedSingleChapterId('');
                        }}
                        className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs"
                      >
                        <option value="all">全部卷（{getNovelChapters(activeNovel!).filter((c) => c.content.trim()).length}章有正文）</option>
                        {activeNovel?.volumes.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.title}（{v.chapters.filter((c) => c.content.trim()).length}章有正文）
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {polishMode === 'single' ? (
                    <div>
                      <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                        载入章节（或直接在右侧粘贴文本）
                      </label>
                      <select
                        value={selectedSingleChapterId}
                        onChange={(e) => {
                          const chId = e.target.value;
                          setSelectedSingleChapterId(chId);
                          const ch = draftableChapters.find((c) => c.id === chId);
                          if (ch) {
                            setSourceText(ch.content);
                            setResultText('');
                          }
                        }}
                        className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs"
                      >
                        <option value="">自由粘贴文本 / 选择章节…</option>
                        {draftableChapters.map((c) => (
                          <option key={c.id} value={c.id}>
                            第{c.chapterNumber}章 {c.title}（{countWords(c.content)}字）
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-2.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="inline-flex items-center gap-1 font-semibold text-[var(--text-primary)]">
                          <Layers className="h-3.5 w-3.5 text-accent" />
                          批量章节范围（最多 20 章/批）
                        </span>
                        <span className="font-num text-accent">
                          已选 {batchCheckedIds.length} 章
                        </span>
                      </div>

                      {draftableChapters.length === 0 ? (
                        <p className="py-2 text-[11px] text-[var(--text-muted)]">
                          当前分卷暂无正文草稿可消痕，请先在写作台生成或撰写正文。
                        </p>
                      ) : (
                        <>
                          <div className="grid grid-cols-2 gap-2">
                            <select
                              value={startChapterNum}
                              onChange={(e) => {
                                const next = Number(e.target.value);
                                setStartChapterNum(next);
                                handleApplyRangeSelection(next, endChapterNum);
                              }}
                              className="rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-1 text-[11px]"
                            >
                              {draftableChapters.map((c) => (
                                <option key={c.id} value={c.chapterNumber}>
                                  起：第{c.chapterNumber}章 {c.title}
                                </option>
                              ))}
                            </select>
                            <select
                              value={endChapterNum}
                              onChange={(e) => {
                                const next = Number(e.target.value);
                                setEndChapterNum(next);
                                handleApplyRangeSelection(startChapterNum, next);
                              }}
                              className="rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-1 text-[11px]"
                            >
                              {draftableChapters.map((c) => (
                                <option key={c.id} value={c.chapterNumber}>
                                  止：第{c.chapterNumber}章 {c.title}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
                            {rangeChapters.map((ch) => {
                              const checked = batchCheckedIds.includes(ch.id);
                              return (
                                <label
                                  key={ch.id}
                                  className="flex cursor-pointer items-center justify-between gap-2 rounded px-1.5 py-1 text-[11px] hover:bg-[var(--surface-muted)]"
                                >
                                  <span className="flex min-w-0 items-center gap-1.5">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={(e) => {
                                        if (e.target.checked) {
                                          if (batchCheckedIds.length >= 20) {
                                            notify('单批最多选择 20 章', 'info');
                                            return;
                                          }
                                          setBatchCheckedIds((prev) => [...prev, ch.id]);
                                        } else {
                                          setBatchCheckedIds((prev) =>
                                            prev.filter((id) => id !== ch.id)
                                          );
                                        }
                                      }}
                                      className="accent-[var(--accent)]"
                                    />
                                    <span className="truncate text-[var(--text-primary)]">
                                      第{ch.chapterNumber}章 {ch.title}
                                    </span>
                                  </span>
                                  <span className="font-num shrink-0 text-[var(--text-muted)]">
                                    {countWords(ch.content)}字
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Skill Mount & AI Recommendation */}
            <SkillMountBar
              compact
              title="消痕精修 Skill 挂件"
              skills={effectiveSkills}
              preferredStages={['polish', 'dialogue']}
              mountedIds={mountedSkillIds}
              onToggle={(id) =>
                setMountedSkillIds((prev) =>
                  prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
                )
              }
              onSetMountedIds={setMountedSkillIds}
              recommendation={skillRecommendation}
              recommendLoading={recommendLoading}
              onTriggerRecommend={() => runSkillRecommendation()}
              autoRecommend={autoRecommend}
              onToggleAutoRecommend={setAutoRecommend}
              onOpenSkillLibrary={onOpenSkillLibrary}
              onResetSkillToDefault={onResetSkillToDefault}
            />

            {/* Engine Params & Model Selector */}
            <div className="surface-card rounded-xl p-4 space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={stylePreset}
                  onChange={(e) => setStylePreset(e.target.value)}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs"
                >
                  <option value="去 AI 味">通用去 AI 味</option>
                  {PLATFORM_OPTIONS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
                <select
                  value={intensity}
                  onChange={(e) => setIntensity(e.target.value as 'light' | 'medium' | 'deep')}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs"
                >
                  <option value="light">轻度（微调套话）</option>
                  <option value="medium">中度（打碎总结腔）</option>
                  <option value="deep">深度（手打节奏）</option>
                </select>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <select
                  value={model}
                  onChange={(e) => {
                    const nextModel = e.target.value as FreeModelId;
                    setModel(nextModel);
                    setThinkingLevel((prev) => normalizeThinkingLevel(nextModel, prev));
                  }}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs"
                  aria-label="选择消痕模型"
                >
                  {FREE_MODEL_OPTIONS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {formatModelOptionLabel(m.id, effectiveRecommended)}
                    </option>
                  ))}
                </select>
                <select
                  value={thinkingLevel}
                  onChange={(e) =>
                    setThinkingLevel(
                      normalizeThinkingLevel(model, e.target.value as ThinkingLevelOption)
                    )
                  }
                  disabled={getModelMeta(model).supportedThinkingLevels.length <= 1}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs disabled:opacity-60"
                  aria-label="选择消痕思考档位"
                >
                  {THINKING_LEVEL_OPTIONS.map((opt) => {
                    const supported = getModelMeta(model).supportedThinkingLevels.includes(opt.id);
                    return (
                      <option key={opt.id} value={opt.id} disabled={!supported}>
                        思考:{opt.shortLabel}{!supported ? '(不支持)' : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              <input
                type="text"
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
                placeholder="附加精修约束，如：多用短句对白、严禁删减伏笔…"
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs"
              />

              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowTargetedBox((v) => !v)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                    showTargetedBox || targetedFlags.trim()
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-[var(--border-strong)] text-[var(--text-secondary)]'
                  }`}
                >
                  {targetedFlags.trim() ? '定点微调 · 已填' : '粘贴检测标红句定点改'}
                </button>
              </div>

              {showTargetedBox && (
                <textarea
                  rows={3}
                  value={targetedFlags}
                  onChange={(e) => setTargetedFlags(e.target.value)}
                  placeholder="粘贴朱雀或其他 AI 检测标红句，系统仅针对这些位置自然化重塑…"
                  className="focus-accent w-full resize-y rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-2 text-xs"
                />
              )}

              <div className="flex items-center gap-2 pt-1">
                {polishMode === 'batch' ? (
                  <button
                    type="button"
                    disabled={batchRunning || batchCheckedIds.length === 0}
                    onClick={() => handleRunBatch({ mode: 'fresh' })}
                    className="btn-accent flex flex-1 items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap"
                  >
                    {batchRunning ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    {batchRunning
                      ? '批量队列运行中…'
                      : `启动批量消痕 (${batchCheckedIds.length} 章)`}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={loading || !sourceText.trim()}
                    onClick={handleRunSingle}
                    className="btn-accent flex flex-1 items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap"
                  >
                    {loading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Wand2 className="h-3.5 w-3.5" />
                    )}
                    {loading ? '正在消痕…' : '开始 AI 消痕'}
                  </button>
                )}

                {(loading || batchRunning) && (
                  <button
                    type="button"
                    onClick={() => {
                      batchStopRequestedRef.current = true;
                      abortRef.current?.abort();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] px-3 py-2 text-xs"
                  >
                    <Square className="h-3 w-3" />
                    停止
                  </button>
                )}
              </div>
            </div>
          </aside>
        )}

        {/* Right Workspace (or full width in modal compact mode) */}
        <div className={isStandaloneBatchUi ? 'space-y-3 xl:col-span-8' : 'space-y-4'}>
          {!isStandaloneBatchUi && (
            <div className="space-y-2.5">
              <SkillMountBar
                compact
                title="消痕精修 Skill 挂件"
                skills={effectiveSkills}
                preferredStages={['polish', 'dialogue']}
                mountedIds={mountedSkillIds}
                onToggle={(id) =>
                  setMountedSkillIds((prev) =>
                    prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
                  )
                }
                onSetMountedIds={setMountedSkillIds}
                recommendation={skillRecommendation}
                recommendLoading={recommendLoading}
                onTriggerRecommend={() => runSkillRecommendation()}
                autoRecommend={autoRecommend}
                onToggleAutoRecommend={setAutoRecommend}
                onOpenSkillLibrary={onOpenSkillLibrary}
                onResetSkillToDefault={onResetSkillToDefault}
              />

              {/* Compact Controls Bar */}
              <div className="surface-card flex flex-wrap items-center gap-2.5 rounded-xl p-3.5">
                <select
                  value={stylePreset}
                  onChange={(e) => setStylePreset(e.target.value)}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs"
                >
                  <option value="去 AI 味">通用去 AI 味</option>
                  {PLATFORM_OPTIONS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>

                <select
                  value={intensity}
                  onChange={(e) => setIntensity(e.target.value as 'light' | 'medium' | 'deep')}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs"
                >
                  <option value="light">轻度/快速（微调套话）</option>
                  <option value="medium">中度消痕（打碎总结腔）</option>
                  <option value="deep">深度重构（手打节奏）</option>
                </select>

                <button
                  type="button"
                  onClick={() => setShowTargetedBox((v) => !v)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    showTargetedBox || targetedFlags.trim()
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {targetedFlags.trim() ? '定点微调 · 已填' : '检测报告定点微调'}
                </button>

                <select
                  value={model}
                  onChange={(e) => {
                    const nextModel = e.target.value as FreeModelId;
                    setModel(nextModel);
                    setThinkingLevel((prev) => normalizeThinkingLevel(nextModel, prev));
                  }}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs"
                  aria-label="选择消痕模型"
                >
                  {FREE_MODEL_OPTIONS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {formatModelOptionLabel(m.id, effectiveRecommended)}
                    </option>
                  ))}
                </select>

                <select
                  value={thinkingLevel}
                  onChange={(e) =>
                    setThinkingLevel(
                      normalizeThinkingLevel(model, e.target.value as ThinkingLevelOption)
                    )
                  }
                  disabled={getModelMeta(model).supportedThinkingLevels.length <= 1}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2 py-1.5 text-xs disabled:opacity-60"
                  aria-label="选择消痕思考档位"
                >
                  {THINKING_LEVEL_OPTIONS.map((opt) => {
                    const supported = getModelMeta(model).supportedThinkingLevels.includes(opt.id);
                    return (
                      <option key={opt.id} value={opt.id} disabled={!supported}>
                        思考:{opt.shortLabel}{!supported ? '(不支持)' : ''}
                      </option>
                    );
                  })}
                </select>

                <input
                  type="text"
                  value={customNote}
                  onChange={(e) => setCustomNote(e.target.value)}
                  placeholder="可选要求，如：多用短句对白"
                  className="focus-accent min-w-[160px] flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs"
                />

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={loading || !sourceText.trim()}
                    onClick={handleRunSingle}
                    className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold whitespace-nowrap"
                  >
                    {loading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Wand2 className="h-3.5 w-3.5" />
                    )}
                    {loading ? '正在消痕...' : '开始 AI 消痕'}
                  </button>
                  {loading && (
                    <button
                      type="button"
                      onClick={() => abortRef.current?.abort()}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs"
                    >
                      <Square className="h-3 w-3" />
                      停止
                    </button>
                  )}
                </div>

                {showTargetedBox && (
                  <div className="w-full space-y-1.5 border-t border-[var(--border)] pt-2.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-medium text-[var(--text-secondary)]">
                        粘贴朱雀或其他检测工具标红的高亮片段（留空则走全篇精修）
                      </span>
                      {targetedFlags.trim() && (
                        <button
                          type="button"
                          onClick={() => setTargetedFlags('')}
                          className="text-[var(--text-muted)] hover:underline whitespace-nowrap"
                        >
                          清空
                        </button>
                      )}
                    </div>
                    <textarea
                      rows={3}
                      value={targetedFlags}
                      onChange={(e) => setTargetedFlags(e.target.value)}
                      placeholder="一行一段或直接粘贴标红句，系统将仅针对这些位置做最小范围自然化重塑……"
                      className="focus-accent w-full resize-y rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-2.5 text-xs leading-relaxed"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Batch Queue Progress Strip */}
          {isStandaloneBatchUi && batchQueue.length > 0 && (() => {
            const doneCount = batchQueue.filter(
              (q) => q.status === 'done' || q.status === 'applied'
            ).length;
            const errorCount = batchQueue.filter((q) => q.status === 'error').length;
            const unfinishedCount = batchQueue.filter(
              (q) => q.status === 'pending' || q.status === 'error'
            ).length;
            const fastFallback = pickFastFallbackModel(model);
            return (
              <div className="surface-card rounded-xl p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-semibold text-[var(--text-primary)] whitespace-nowrap">
                      批量队列状态（点击任意章查看双栏对照）
                    </span>
                    <span className="font-num text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                      已完成 {doneCount} / {batchQueue.length} 章
                      {errorCount > 0 ? ` · 失败 ${errorCount} 章` : ''}
                    </span>
                    {restoredBatchAt && (
                      <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent whitespace-nowrap">
                        已自动恢复上次断点存档
                      </span>
                    )}
                  </div>
                  {!batchRunning && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {unfinishedCount > 0 && (
                        <button
                          type="button"
                          onClick={() => handleRunBatch({ mode: 'resume_remaining' })}
                          className="btn-accent inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0"
                        >
                          <Play className="h-3 w-3" />
                          继续未完成 ({unfinishedCount}章)
                        </button>
                      )}
                      {errorCount > 0 && (
                        <button
                          type="button"
                          onClick={() => handleRunBatch({ mode: 'retry_failed' })}
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-accent whitespace-nowrap shrink-0"
                        >
                          <RotateCcw className="h-3 w-3 text-accent" />
                          仅重试失败 ({errorCount}章)
                        </button>
                      )}
                      {unfinishedCount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            handleRunBatch({
                              mode: 'resume_remaining',
                              overrideModel: fastFallback,
                            })
                          }
                          className="tint-warn inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium hover:opacity-90 whitespace-nowrap shrink-0"
                          title={`切换至 ${getModelMeta(fastFallback).shortLabel} 继续未完成章节`}
                        >
                          <Zap className="h-3 w-3" />
                          一键换快模继续（{getModelMeta(fastFallback).shortLabel}）
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleClearBatchQueue}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2 py-1 text-[11px] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="h-3 w-3" />
                        清空队列
                      </button>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {batchQueue.map((item) => {
                    const selected = activeQueueChapterId === item.chapterId;
                    const statusTone =
                      item.status === 'applied'
                        ? 'border-accent bg-accent text-white'
                        : item.status === 'done'
                          ? 'border-accent/50 bg-accent-soft text-accent'
                          : item.status === 'running'
                            ? 'border-amber-500/60 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                            : item.status === 'error'
                              ? 'tint-danger'
                              : 'border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]';
                    return (
                      <button
                        key={item.chapterId}
                        type="button"
                        onClick={() => {
                          setActiveQueueChapterId(item.chapterId);
                          setSourceText(item.sourceText);
                          setResultText(item.resultText);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] transition-all whitespace-nowrap shrink-0 ${statusTone} ${
                          selected ? 'ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--surface)]' : ''
                        }`}
                      >
                        {item.status === 'running' && <Loader2 className="h-3 w-3 animate-spin" />}
                        <span className="font-num font-semibold">第{item.chapterNumber}章</span>
                        <span className="font-num text-[10px] opacity-85">
                          {item.afterTrace !== undefined
                            ? `${item.beforeTrace}→${item.afterTrace}`
                            : item.status === 'pending'
                              ? '排队'
                              : item.status === 'error'
                                ? '出错'
                                : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {selectedQueueItem?.errorMsg && (
                  <div className="tint-danger flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11px] leading-relaxed">
                    <span>第 {selectedQueueItem.chapterNumber} 章提示：{selectedQueueItem.errorMsg}</span>
                    {selectedQueueItem.status === 'done' && (
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleRefreshQueueItemSource(selectedQueueItem)}
                          className="rounded border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2 py-0.5 font-medium text-[var(--text-primary)] hover:border-accent"
                        >
                          载入最新原文对照
                        </button>
                        {onApplyBatchToNovel && (
                          <button
                            type="button"
                            onClick={() => handleWriteSingleQueueItem(selectedQueueItem, true)}
                            className="btn-accent rounded px-2.5 py-0.5 font-semibold"
                          >
                            确认覆盖写回
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {selectedQueueItem && selectedQueueItem.status === 'done' && onApplyBatchToNovel && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2 text-[11px]">
                    <span className="text-[var(--text-secondary)]">
                      当前预览：第 {selectedQueueItem.chapterNumber} 章《{selectedQueueItem.chapterTitle}》
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {!selectedQueueItem.errorMsg && activeNovel && (() => {
                        const liveChap = getNovelChapters(activeNovel).find(
                          (c) => c.id === selectedQueueItem.chapterId
                        );
                        const drifted = Boolean(
                          liveChap &&
                            selectedQueueItem.sourceHash &&
                            computeTextHash(liveChap.content) !== selectedQueueItem.sourceHash
                        );
                        if (!drifted) return null;
                        return (
                          <button
                            type="button"
                            onClick={() => handleRefreshQueueItemSource(selectedQueueItem)}
                            className="rounded border border-amber-500/50 bg-amber-500/10 px-2.5 py-1 font-medium text-amber-700 dark:text-amber-300"
                          >
                            正文已改动 · 刷新左侧原文
                          </button>
                        );
                      })()}
                      <button
                        type="button"
                        onClick={() => handleWriteSingleQueueItem(selectedQueueItem)}
                        className="btn-accent inline-flex items-center gap-1 rounded-md px-3 py-1 font-semibold whitespace-nowrap shrink-0"
                      >
                        <Check className="h-3 w-3" />
                        仅写回此章
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Diff Options Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-4 text-[var(--text-secondary)]">
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={diffMode}
                  onChange={(e) => setDiffMode(e.target.checked)}
                  className="accent-[var(--primary)]"
                />
                <GitCompare className="h-3.5 w-3.5 text-accent" />
                段落改动高亮对照
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={onlyChanged}
                  onChange={(e) => setOnlyChanged(e.target.checked)}
                  className="accent-[var(--primary)]"
                />
                只看改动段落 {changedCount > 0 ? `(${changedCount})` : ''}
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={syncScroll}
                  onChange={(e) => setSyncScroll(e.target.checked)}
                  className="accent-[var(--primary)]"
                />
                双栏同步滚动
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={showSentenceAudit}
                  onChange={(e) => setShowSentenceAudit(e.target.checked)}
                  className="accent-[var(--primary)]"
                />
                逐句高亮体检
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!compactHeader &&
                lastPolishUndo &&
                activeNovel &&
                lastPolishUndo.novelId === activeNovel.id &&
                onUndoPolishSnapshot && (
                  <button
                    type="button"
                    onClick={() => handleUndoLastWriteBack()}
                    className="inline-flex items-center gap-1 rounded-md border border-amber-500/50 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    撤销上次写回（{lastPolishUndo.entries.length}章）
                  </button>
                )}
              {resultText && (
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(resultText);
                    notify('已复制消痕成稿', 'success');
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] px-3 py-1 text-xs hover:bg-[var(--surface-muted)]"
                >
                  <Copy className="h-3.5 w-3.5" />
                  复制成稿
                </button>
              )}
              {onApplyToChapter && resultText && !loading && (
                <button
                  type="button"
                  onClick={() => onApplyToChapter(resultText)}
                  className="btn-accent inline-flex items-center gap-1 rounded-md px-3.5 py-1 text-xs font-semibold"
                >
                  <Check className="h-3.5 w-3.5" />
                  写回本章正文
                </button>
              )}
              {!onApplyToChapter &&
                polishMode === 'single' &&
                singleWriteChapter &&
                activeNovel &&
                onApplyBatchToNovel &&
                resultText.trim() &&
                !loading && (
                  <button
                    type="button"
                    onClick={() => {
                      const preSnap = buildPolishUndoSnapshot(
                        activeNovel.id,
                        getNovelChapters(activeNovel),
                        [singleWriteChapter.id],
                        `单章写回 第${singleWriteChapter.chapterNumber}章`
                      );
                      const feedback = onApplyBatchToNovel(activeNovel.id, [
                        {
                          chapterId: singleWriteChapter.id,
                          content: resultText,
                          expectedSourceHash: computeTextHash(singleWriteChapter.content),
                        },
                      ]);
                      if (feedback?.staleIds.includes(singleWriteChapter.id)) {
                        notify('原章节内容已变动，已取消写回以免覆盖新改动', 'error');
                        return;
                      }
                      if (feedback?.missingIds.includes(singleWriteChapter.id)) {
                        notify('目标章节已不存在', 'error');
                        return;
                      }
                      if (preSnap) setLastPolishUndo(preSnap);
                      notify(`已将消痕成稿写回第 ${singleWriteChapter.chapterNumber} 章正文`, 'success');
                    }}
                    className="btn-accent inline-flex items-center gap-1 rounded-md px-3.5 py-1 text-xs font-semibold"
                  >
                    <Check className="h-3.5 w-3.5" />
                    写回第 {singleWriteChapter.chapterNumber} 章
                  </button>
                )}
            </div>
          </div>

          {error && (
            <div className="tint-danger rounded-lg border px-4 py-2.5 text-xs">
              {error}
            </div>
          )}

          {/* Local rhythm & Before/After comparison bar */}
          {sourceText.trim() && (
            <div className="surface-card flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl px-4 py-2.5 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-[var(--text-muted)]">本地痕迹指数</span>
                <span className="font-num font-semibold text-[var(--text-primary)]">
                  {sourceMetrics.localTraceScore}
                </span>
                {resultText.trim() && (
                  <>
                    <span className="text-[var(--text-muted)]">→</span>
                    <span
                      className={`font-num font-bold ${
                        resultMetrics.localTraceScore < sourceMetrics.localTraceScore
                          ? 'text-accent'
                          : resultMetrics.localTraceScore > sourceMetrics.localTraceScore
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-[var(--text-primary)]'
                      }`}
                    >
                      {resultMetrics.localTraceScore}
                    </span>
                    <span className="font-num text-[11px] text-[var(--text-muted)]">
                      ({resultMetrics.localTraceScore - sourceMetrics.localTraceScore > 0 ? '+' : ''}
                      {resultMetrics.localTraceScore - sourceMetrics.localTraceScore})
                    </span>
                  </>
                )}
              </div>

              <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                <span className="text-[var(--text-muted)]">套话句率</span>
                <span className="font-num">{sentenceAudit.hitRatePercent}%</span>
                {resultText.trim() && (
                  <span className="font-num text-accent">→ {resultAudit.hitRatePercent}%</span>
                )}
              </div>

              <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                <span className="text-[var(--text-muted)]">句长波动</span>
                <span className="font-num">{sourceMetrics.sentenceLenCv}</span>
                {resultText.trim() && (
                  <span className="font-num text-accent">→ {resultMetrics.sentenceLenCv}</span>
                )}
              </div>

              <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                <span className="text-[var(--text-muted)]">对白占比</span>
                <span className="font-num">{sourceMetrics.dialogueRatioPercent}%</span>
                {resultText.trim() && (
                  <span className="font-num text-accent">→ {resultMetrics.dialogueRatioPercent}%</span>
                )}
              </div>

              <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                <span className="text-[var(--text-muted)]">纯汉字</span>
                <span className="font-num">{sourceMetrics.pureChineseCount}</span>
                {resultText.trim() && (
                  <span className="font-num text-accent">→ {resultMetrics.pureChineseCount}</span>
                )}
              </div>

              <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                <span className="text-[var(--text-muted)]">&gt;140字大段</span>
                <span
                  className={`font-num ${
                    sourceMetrics.longParagraphCount > 0
                      ? 'text-amber-600 dark:text-amber-400'
                      : ''
                  }`}
                >
                  {sourceMetrics.longParagraphCount}
                </span>
                {resultText.trim() && (
                  <span className="font-num text-accent">→ {resultMetrics.longParagraphCount}</span>
                )}
              </div>

              <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                <span className="text-[var(--text-muted)]">过渡词</span>
                <span className="font-num">{sourceMetrics.transitionDensityPerK}/千字</span>
                {resultText.trim() && (
                  <span className="font-num text-accent">→ {resultMetrics.transitionDensityPerK}/千字</span>
                )}
              </div>

              <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                <span className="text-[var(--text-muted)]">微动作复读</span>
                <span className="font-num">{sourceMetrics.microActionRepeats.length}</span>
                {resultText.trim() && (
                  <span className="font-num text-accent">→ {resultMetrics.microActionRepeats.length}</span>
                )}
              </div>
            </div>
          )}

          <PolishDiffComparePane
            diffMode={diffMode}
            sourceText={sourceText}
            resultText={resultText}
            onChangeSourceText={setSourceText}
            onChangeResultText={setResultText}
            diffRows={diffRows}
            sourceCliches={sourceCliches}
            resultCliches={resultCliches}
            leftScrollRef={leftScrollRef}
            rightScrollRef={rightScrollRef}
            onSyncScroll={handleSyncScroll}
            loading={loading}
            batchRunning={batchRunning}
            showSentenceAudit={showSentenceAudit}
            onlyFlaggedSentences={onlyFlaggedSentences}
            onToggleOnlyFlaggedSentences={setOnlyFlaggedSentences}
            sentenceAudit={sentenceAudit}
            onFlagSentenceToNote={handleFlagSentenceToNote}
          />
        </div>
      </div>
    </div>
  );
}

interface PolishLabViewProps {
  novels?: Novel[];
  fusionCards?: StyleFusionCard[];
  skills?: WritingSkill[];
  onOpenSkillLibrary?: (focusSkillId?: string) => void;
  onResetSkillToDefault?: (skillId: string) => void;
  defaultModel?: FreeModelId;
  recommendedModel?: FreeModelId;
  lightUtilityModel?: FreeModelId;
  defaultThinkingLevel?: ThinkingLevelOption;
  onApplyBatchToNovel?: (
    novelId: string,
    items: Array<{
      chapterId: string;
      content: string;
      expectedSourceHash?: string;
      forceOverwrite?: boolean;
    }>
  ) => BatchApplyFeedback | void;
  onUndoPolishSnapshot?: (snapshot: PolishUndoSnapshot) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

export function PolishLabView({
  novels = [],
  fusionCards = [],
  skills = OFFICIAL_WRITING_SKILLS,
  onOpenSkillLibrary,
  onResetSkillToDefault,
  defaultModel = 'glm-5.4',
  recommendedModel,
  lightUtilityModel = 'gemini-3.5-flash-lite',
  defaultThinkingLevel = 'auto',
  onApplyBatchToNovel,
  onUndoPolishSnapshot,
  notify,
}: PolishLabViewProps) {
  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <DeAiDiffWorkspace
        novels={novels}
        fusionCards={fusionCards}
        skills={skills}
        onOpenSkillLibrary={onOpenSkillLibrary}
        onResetSkillToDefault={onResetSkillToDefault}
        defaultModel={defaultModel}
        recommendedModel={recommendedModel}
        lightUtilityModel={lightUtilityModel}
        defaultThinkingLevel={defaultThinkingLevel}
        onApplyBatchToNovel={onApplyBatchToNovel}
        onUndoPolishSnapshot={onUndoPolishSnapshot}
        notify={notify}
      />
    </div>
  );
}

interface DeAiDiffModalProps {
  open: boolean;
  chapterTitle: string;
  chapterContent: string;
  taskContext?: PolishTaskContext;
  bannedCliches?: string[];
  skills?: WritingSkill[];
  onOpenSkillLibrary?: (focusSkillId?: string) => void;
  onResetSkillToDefault?: (skillId: string) => void;
  defaultModel: FreeModelId;
  recommendedModel?: FreeModelId;
  lightUtilityModel?: FreeModelId;
  defaultThinkingLevel?: ThinkingLevelOption;
  onClose: () => void;
  onApplyToChapter: (text: string) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

export function DeAiDiffModal({
  open,
  chapterTitle,
  chapterContent,
  taskContext,
  bannedCliches,
  skills = OFFICIAL_WRITING_SKILLS,
  onOpenSkillLibrary,
  onResetSkillToDefault,
  defaultModel,
  recommendedModel,
  lightUtilityModel = 'gemini-3.5-flash-lite',
  defaultThinkingLevel = 'auto',
  onClose,
  onApplyToChapter,
  notify,
}: DeAiDiffModalProps) {
  const [isRunning, setIsRunning] = useState(false);

  return (
    <div
      className={
        open
          ? 'fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-5'
          : 'hidden'
      }
      role="dialog"
      aria-modal="true"
      aria-hidden={!open}
      aria-label="章节 AI 消痕高亮对照"
    >
      <div className="surface-card flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl shadow-2xl">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-6 py-4">
          <div className="flex items-center gap-2 min-w-0">
            <Wand2 className="h-4 w-4 shrink-0 text-accent" />
            <h2 className="truncate text-sm font-bold text-[var(--text-primary)]">
              AI 消痕高亮对照 · {chapterTitle}
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (isRunning) {
                  notify('消痕精修已在后台继续运行，可从左下角任务条恢复', 'info');
                }
                onClose();
              }}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
              title="最小化到后台继续保留消痕进度"
            >
              <Minimize2 className="h-3.5 w-3.5" />
              后台继续
            </button>
            <button
              type="button"
              onClick={() => {
                if (isRunning) {
                  notify('消痕精修已转入后台继续运行，如需终止请点击「停止」', 'info');
                }
                onClose();
              }}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
              aria-label="收起消痕对照窗口"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          <DeAiDiffWorkspace
            compactHeader
            skills={skills}
            onOpenSkillLibrary={onOpenSkillLibrary}
            onResetSkillToDefault={onResetSkillToDefault}
            bannedCliches={bannedCliches}
            initialTitle={chapterTitle}
            initialText={chapterContent}
            taskContext={taskContext}
            defaultModel={defaultModel}
            recommendedModel={recommendedModel}
            lightUtilityModel={lightUtilityModel}
            defaultThinkingLevel={defaultThinkingLevel}
            onLoadingChange={setIsRunning}
            onApplyToChapter={(nextText) => {
              onApplyToChapter(nextText);
              notify('已将消痕成稿写回当前章节', 'success');
              onClose();
            }}
            notify={notify}
          />
        </div>
      </div>
    </div>
  );
}
