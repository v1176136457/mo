import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookMarked,
  Check,
  Copy,
  Edit3,
  Eye,
  FastForward,
  FilePlus2,
  Loader2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Send,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { SkillMountBar } from './SkillMountBar';
import { api } from '../api';
import {
  finishGenerationTask,
  startGenerationTask,
  updateGenerationTaskCheckpoint,
} from '../generationTasks';
import { formatModelOptionLabel, resolveSceneModelChoice } from '../modelRouting';
import { inferMasterOutlineVolumeHint } from '../outlineMatrix';
import {
  getDefaultTemplateForScene,
  getEffectiveVariables,
  getEnabledContextKeys,
} from '../prompts';
import {
  ApprovalTaskType,
  BIBLE_CATEGORY_LABEL,
  Chapter,
  FREE_MODEL_OPTIONS,
  FreeModelId,
  Novel,
  PromptScene,
  PromptTemplate,
  SceneModelRoutingConfig,
  SceneRouteKey,
  SkillRecommendationResult,
  StyleFusionCard,
  THINKING_LEVEL_OPTIONS,
  TaskDiagnosticInfo,
  ThinkingLevelOption,
  TokenUsageInfo,
  WritingSkill,
  WritingSkillStage,
  getModelMeta,
  normalizeThinkingLevel,
} from '../types';
import { saveNovelSnapshot } from '../outlineMatrix';
import {
  buildLayeredContext,
  computeAiStyleMetrics,
  computeEffectiveWordTarget,
  computeTextHash,
  countWords,
  getNovelChapters,
  parseChaptersFromDraft,
} from '../utils';

function sceneKeyForApprovalTask(task: ApprovalTaskType): SceneRouteKey {
  switch (task) {
    case 'master_outline':
      return 'world_outline';
    case 'batch_outline':
      return 'batch_outline';
    case 'golden_opening':
    case 'continue':
    case 'expand':
    case 'rewrite':
      return 'chapter_prose';
    case 'review':
    case 'deconstruct':
      return 'audit_logic';
    case 'ai_rate':
      return 'polish_deai';
    case 'comments':
    default:
      return 'light_utility';
  }
}

interface ApprovalModalProps {
  open: boolean;
  initialTaskType: ApprovalTaskType;
  novel: Novel;
  activeChapter: Chapter | null;
  fusionCard: StyleFusionCard | null;
  defaultModel: FreeModelId;
  defaultThinkingLevel?: ThinkingLevelOption;
  sceneRouting?: SceneModelRoutingConfig;
  agentarAvailable?: boolean;
  templates: PromptTemplate[];
  sceneDefaults: Partial<Record<PromptScene, string>>;
  templateVarOverrides: Record<string, Record<string, boolean>>;
  skills?: WritingSkill[];
  mountedSkillIds?: string[];
  onToggleMountSkill?: (skillId: string) => void;
  onSetMountedSkillIds?: (skillIds: string[]) => void;
  onOpenSkillLibrary?: (focusSkillId?: string) => void;
  onResetSkillToDefault?: (skillId: string) => void;
  onClose: () => void;
  onOpenPromptLibrary: (scene: PromptScene, onPicked: (tpl: PromptTemplate) => void) => void;
  onSaveMasterOutline: (outlineText: string) => void;
  onImportBatchOutlines: (
    chapters: Array<{ chapterNumber: number; title: string; outline: string }>
  ) => void;
  onImportGoldenChapters: (
    chapters: Array<{ chapterNumber: number; title: string; body: string }>
  ) => void;
  onApplyChapterProse: (
    chapterId: string,
    content: string,
    mode: 'replace' | 'append'
  ) => void;
  onUpdateChapterOutline: (chapterId: string, outline: string) => void;
  onSaveNote: (title: string, content: string) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

const TASK_META: Record<
  ApprovalTaskType,
  { label: string; scene: PromptScene; subtitle: string }
> = {
  master_outline: {
    label: '全书总大纲',
    scene: 'master_outline',
    subtitle: '规划分卷架构、核心动力与成长矩阵、力量体系表与卷末钩子',
  },
  batch_outline: {
    label: '批量细纲',
    scene: 'batch_outline',
    subtitle: '生成带逻辑控制台与起承转合的结构化细纲，支持一键解析写入目录',
  },
  golden_opening: {
    label: '黄金开篇',
    scene: 'golden_opening',
    subtitle: '一次性生成 1–5 章开篇正文，自动按章节切分写入目录',
  },
  continue: {
    label: '章节续写',
    scene: 'continue',
    subtitle: '结合本章细纲与长记忆上下文流式创作，支持追问局部微调后再写入正文',
  },
  expand: {
    label: '细节扩写',
    scene: 'continue',
    subtitle: '充实感官动作、人物对话潜台词与情绪张力，保持主线一致',
  },
  rewrite: {
    label: '换视角重写',
    scene: 'continue',
    subtitle: '重构叙事切入点与节奏推进，强化矛盾与章末钩子',
  },
  review: {
    label: '毒舌责编审稿',
    scene: 'review',
    subtitle: '从商业平台责编视角逐项诊断留存率、注水点与吃设定风险',
  },
  deconstruct: {
    label: '拆书分析',
    scene: 'deconstruct',
    subtitle: '拆解信息差控制、情绪曲线与可复用桥段公式',
  },
  comments: {
    label: '模拟读者神评',
    scene: 'review',
    subtitle: '预测本章段评爆点与高赞读者热评方向',
  },
  ai_rate: {
    label: 'AI 腔与痕迹体检',
    scene: 'polish',
    subtitle: '定位机械排比、总结腔与高频 AI 套话并给出示范改写',
  },
};

const STORAGE_AUTO_PREMOUNT_SKILLS = 'moshu_auto_premount_skills_v1';

export function ApprovalModal({
  open,
  initialTaskType,
  novel,
  activeChapter,
  fusionCard,
  defaultModel,
  defaultThinkingLevel = 'auto',
  sceneRouting,
  agentarAvailable = true,
  templates,
  sceneDefaults,
  templateVarOverrides,
  skills = [],
  mountedSkillIds = [],
  onToggleMountSkill,
  onSetMountedSkillIds,
  onOpenSkillLibrary,
  onResetSkillToDefault,
  onClose,
  onOpenPromptLibrary,
  onSaveMasterOutline,
  onImportBatchOutlines,
  onImportGoldenChapters,
  onApplyChapterProse,
  onUpdateChapterOutline,
  onSaveNote,
  notify,
}: ApprovalModalProps) {
  const [taskType, setTaskType] = useState<ApprovalTaskType>(initialTaskType);
  const [model, setModel] = useState<FreeModelId>(defaultModel);
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevelOption>(() =>
    normalizeThinkingLevel(defaultModel, defaultThinkingLevel)
  );
  const [selectedTemplate, setSelectedTemplate] = useState<PromptTemplate | null>(null);

  const [adaptiveVolumeMode, setAdaptiveVolumeMode] = useState(true);
  const [volumeCount, setVolumeCount] = useState(() => inferMasterOutlineVolumeHint(novel).volumeCount);
  const [chaptersPerVolume, setChaptersPerVolume] = useState(
    () => inferMasterOutlineVolumeHint(novel).chaptersPerVolume
  );
  const [startChapter, setStartChapter] = useState(1);
  const [endChapter, setEndChapter] = useState(5);
  const [wordMin, setWordMin] = useState(1800);
  const [wordMax, setWordMax] = useState(2300);

  const [outlineDraft, setOutlineDraft] = useState(activeChapter?.outline || '');
  const [customInstruction, setCustomInstruction] = useState('');
  const [followUpInput, setFollowUpInput] = useState('');

  const [draft, setDraft] = useState('');
  const [editOutputMode, setEditOutputMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [errorAdvice, setErrorAdvice] = useState('');
  const [thinkingChars, setThinkingChars] = useState(0);
  const [firstTokenMs, setFirstTokenMs] = useState<number | undefined>(undefined);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [isTruncated, setIsTruncated] = useState(false);
  const [finishReason, setFinishReason] = useState<string | undefined>(undefined);
  const [lastUsage, setLastUsage] = useState<TokenUsageInfo | null>(null);
  const [conflictConfirm, setConflictConfirm] = useState<{
    chapterId: string;
    chapterNumber: number;
    liveWords: number;
    livePreview: string;
    draftWords: number;
    draftPreview: string;
  } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const sourceChapterSnapshotRef = useRef<{ id: string | null; contentHash: string }>({
    id: activeChapter?.id ?? null,
    contentHash: activeChapter ? computeTextHash(activeChapter.content || '') : '',
  });
  const activeTaskIdRef = useRef<string | null>(null);
  const activeRunKeyRef = useRef<string | null>(null);
  const loadingRef = useRef(false);
  loadingRef.current = loading;
  const draftRef = useRef('');
  draftRef.current = draft;
  const userManualModelRef = useRef(false);

  const activeSceneChoice = useMemo(
    () =>
      resolveSceneModelChoice(
        sceneRouting,
        sceneKeyForApprovalTask(taskType),
        defaultModel,
        defaultThinkingLevel,
        agentarAvailable
      ),
    [sceneRouting, taskType, defaultModel, defaultThinkingLevel, agentarAvailable]
  );

  const lightUtilityChoice = useMemo(
    () =>
      resolveSceneModelChoice(
        sceneRouting,
        'light_utility',
        defaultModel,
        defaultThinkingLevel,
        agentarAvailable
      ),
    [sceneRouting, defaultModel, defaultThinkingLevel, agentarAvailable]
  );

  // AI plot-based Skill pre-mounting state & cache (default OFF to avoid unrequested API calls)
  const [autoPreMountSkills, setAutoPreMountSkills] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_AUTO_PREMOUNT_SKILLS) === 'true';
    } catch {
      return false;
    }
  });
  const [skillRecommendLoading, setSkillRecommendLoading] = useState(false);
  const [skillRecommendError, setSkillRecommendError] = useState('');
  const [skillStrategyNote, setSkillStrategyNote] = useState('');
  const [aiRecommendedIds, setAiRecommendedIds] = useState<string[]>([]);
  const [aiSkillReasons, setAiSkillReasons] = useState<Record<string, string>>({});
  const recommendCacheRef = useRef<Map<string, SkillRecommendationResult>>(new Map());
  const manualAdjustedKeysRef = useRef<Set<string>>(new Set());

  const allChapters = useMemo(() => getNovelChapters(novel), [novel]);
  const latestRef = useRef({
    templates,
    sceneDefaults,
    defaultModel,
    defaultThinkingLevel,
    sceneRouting,
    agentarAvailable,
    allChapters,
    activeChapter,
  });
  latestRef.current = {
    templates,
    sceneDefaults,
    defaultModel,
    defaultThinkingLevel,
    sceneRouting,
    agentarAvailable,
    allChapters,
    activeChapter,
  };

  useEffect(() => {
    if (!open) return;
    const {
      templates: latestTemplates,
      sceneDefaults: latestDefaults,
      defaultModel: latestModel,
      defaultThinkingLevel: latestThinking,
      sceneRouting: latestSceneRouting,
      agentarAvailable: latestAgentarReady,
      allChapters: latestChapters,
      activeChapter: latestChapter,
    } = latestRef.current;

    const incomingKey = `${novel.id}:${latestChapter?.id || 'book'}:${initialTaskType}`;
    // Preserve in-flight generation or completed draft for the same context when reopening from background dock
    if (loadingRef.current) {
      return;
    }
    if (draftRef.current.trim().length > 0 && activeRunKeyRef.current === incomingKey) {
      return;
    }

    userManualModelRef.current = false;
    const initialChoice = resolveSceneModelChoice(
      latestSceneRouting,
      sceneKeyForApprovalTask(initialTaskType),
      latestModel,
      latestThinking,
      latestAgentarReady
    );

    setTaskType(initialTaskType);
    setModel(initialChoice.model);
    setThinkingLevel(initialChoice.thinkingLevel);
    setErrorMsg('');
    setIsTruncated(false);
    setFinishReason(undefined);
    setConflictConfirm(null);
    setDraft('');
    setEditOutputMode(false);
    setFollowUpInput('');
    const volHint = inferMasterOutlineVolumeHint(novel);
    setVolumeCount(volHint.volumeCount);
    setChaptersPerVolume(volHint.chaptersPerVolume);
    setOutlineDraft(latestChapter?.outline || '');
    sourceChapterSnapshotRef.current = {
      id: latestChapter?.id ?? null,
      contentHash: latestChapter ? computeTextHash(latestChapter.content || '') : '',
    };

    const nextNum = latestChapters.reduce((m, c) => Math.max(m, c.chapterNumber), 0) + 1;
    if (initialTaskType === 'batch_outline') {
      setStartChapter(nextNum);
      setEndChapter(nextNum + 4);
    } else if (initialTaskType === 'golden_opening') {
      setStartChapter(1);
      setEndChapter(3);
    }

    const matchingScene = TASK_META[initialTaskType].scene;
    const defaultTpl = getDefaultTemplateForScene(
      latestTemplates,
      matchingScene,
      latestDefaults
    );
    setSelectedTemplate(defaultTpl);
    if (defaultTpl?.wordMin) setWordMin(defaultTpl.wordMin);
    if (defaultTpl?.wordMax) setWordMax(defaultTpl.wordMax);
  }, [open, initialTaskType, activeChapter?.id, novel.id]);

  const plotContextKey = `${novel.id}:${activeChapter?.id || 'book'}:${taskType}`;

  const preferredSkillStages = useMemo<WritingSkillStage[] | undefined>(() => {
    if (taskType === 'master_outline') return ['worldview', 'outline'];
    if (taskType === 'batch_outline') return ['outline', 'plot', 'character'];
    if (taskType === 'golden_opening') return ['opening', 'plot', 'dialogue'];
    if (taskType === 'continue' || taskType === 'expand' || taskType === 'rewrite') {
      return ['plot', 'dialogue', 'character', 'polish'];
    }
    return undefined;
  }, [taskType]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_AUTO_PREMOUNT_SKILLS, String(autoPreMountSkills));
    } catch {
      // ignore
    }
  }, [autoPreMountSkills]);

  const applyRecommendation = useCallback(
    (res: SkillRecommendationResult, shouldUpdateMounted: boolean) => {
      const reasonMap: Record<string, string> = {};
      for (const r of res.reasons || []) {
        if (r?.skillId && r?.reason) {
          reasonMap[r.skillId] = r.reason;
        }
      }
      setAiRecommendedIds(res.recommendedSkillIds || []);
      setAiSkillReasons(reasonMap);
      setSkillStrategyNote(res.strategyNote || '');
      if (shouldUpdateMounted && onSetMountedSkillIds && res.recommendedSkillIds.length > 0) {
        onSetMountedSkillIds(res.recommendedSkillIds);
      }
    },
    [onSetMountedSkillIds]
  );

  const runSkillRecommendation = useCallback(
    async (force = false) => {
      if (!skills.length || !onSetMountedSkillIds) return;
      setSkillRecommendError('');

      if (!force) {
        const cached = recommendCacheRef.current.get(plotContextKey);
        if (cached) {
          const allowOverwrite = !manualAdjustedKeysRef.current.has(plotContextKey);
          applyRecommendation(cached, allowOverwrite);
          return;
        }
      } else {
        manualAdjustedKeysRef.current.delete(plotContextKey);
      }

      setSkillRecommendLoading(true);
      try {
        const result = await api.recommendSkills({
          taskType,
          model: lightUtilityChoice.model,
          novel: {
            title: novel.title,
            categoryLine: novel.categoryLine,
            platform: novel.platform,
            coreConflict: novel.coreConflict,
            goldenFinger: novel.goldenFinger,
            synopsis: novel.synopsis,
          },
          chapter: activeChapter
            ? {
                chapterNumber: activeChapter.chapterNumber,
                title: activeChapter.title,
                outline: outlineDraft || activeChapter.outline,
                excerpt: activeChapter.content.slice(-800),
              }
            : null,
          skills: skills.map((s) => ({
            id: s.id,
            name: s.name,
            stage: s.stage,
            description: s.description,
            isFusionMaster: s.isFusionMaster,
            genreScope: s.genreScope,
          })),
          currentlyMountedIds: mountedSkillIds,
        });
        recommendCacheRef.current.set(plotContextKey, result);
        const allowOverwrite = force || !manualAdjustedKeysRef.current.has(plotContextKey);
        applyRecommendation(result, allowOverwrite);
        if (force && result.recommendedSkillIds.length > 0) {
          notify(`已按剧情预挂 ${result.recommendedSkillIds.length} 枚 Skill，可自由点击增减`, 'success');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Skill 剧情匹配失败，可手动点选';
        setSkillRecommendError(msg);
      } finally {
        setSkillRecommendLoading(false);
      }
    },
    [
      activeChapter,
      applyRecommendation,
      lightUtilityChoice.model,
      mountedSkillIds,
      notify,
      novel.categoryLine,
      novel.coreConflict,
      novel.goldenFinger,
      novel.platform,
      novel.synopsis,
      novel.title,
      onSetMountedSkillIds,
      outlineDraft,
      plotContextKey,
      skills,
      taskType,
    ]
  );

  const recommendFnRef = useRef(runSkillRecommendation);
  recommendFnRef.current = runSkillRecommendation;

  useEffect(() => {
    if (!open || !autoPreMountSkills) return;
    if (!skills.length || !onSetMountedSkillIds) return;
    if (manualAdjustedKeysRef.current.has(plotContextKey)) return;
    const timer = window.setTimeout(() => {
      void recommendFnRef.current(false);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [open, autoPreMountSkills, plotContextKey, skills.length, onSetMountedSkillIds]);

  const contextPacket = useMemo(() => {
    if (!activeChapter) return null;
    return buildLayeredContext(novel, { ...activeChapter, outline: outlineDraft }, fusionCard);
  }, [novel, activeChapter, outlineDraft, fusionCard]);

  const existingChapterWords = useMemo(
    () => (activeChapter ? countWords(activeChapter.content) : 0),
    [activeChapter]
  );

  const wordBudget = useMemo(
    () =>
      computeEffectiveWordTarget({
        taskType,
        wordMin,
        wordMax: Math.max(wordMin, wordMax),
        existingChapterWords,
      }),
    [taskType, wordMin, wordMax, existingChapterWords]
  );

  const parsedBatchChapters = useMemo(() => {
    if (taskType !== 'batch_outline' && taskType !== 'golden_opening') return [];
    return parseChaptersFromDraft(draft, startChapter);
  }, [draft, taskType, startChapter]);

  const draftWords = useMemo(() => countWords(draft), [draft]);
  const draftMetrics = useMemo(() => computeAiStyleMetrics(draft), [draft]);

  const meta = TASK_META[taskType];
  const sceneTemplates = templates
    .filter((t) => t.scene === meta.scene)
    .sort((a, b) => (b.isFusionMaster ? 1 : 0) - (a.isFusionMaster ? 1 : 0));

  const effectiveVars = getEffectiveVariables(selectedTemplate, templateVarOverrides);
  const enabledContextKeys = getEnabledContextKeys(selectedTemplate, templateVarOverrides);
  const hasKey = (k: string) => enabledContextKeys.includes(k as typeof enabledContextKeys[number]);
  const skippedLabels = effectiveVars.filter((v) => !v.enabled).map((v) => v.label);

  const handleRun = async (
    followUpText?: string,
    adjustMode?: 'precision_expand' | 'precision_trim',
    options?: { continueFromDraft?: boolean }
  ) => {
    const isContinueFromDraft = Boolean(options?.continueFromDraft && draft.trim());
    setErrorMsg('');
    setIsTruncated(false);
    setFinishReason(undefined);
    setLoading(true);
    const controller = new AbortController();
    abortRef.current = controller;
    sourceChapterSnapshotRef.current = {
      id: activeChapter?.id ?? null,
      contentHash: activeChapter ? computeTextHash(activeChapter.content || '') : '',
    };

    const baseDraft = isContinueFromDraft ? draft : '';
    const prevText = isContinueFromDraft || followUpText ? draft : '';
    const prevWords = prevText ? countWords(prevText) : 0;
    setErrorAdvice('');
    setThinkingChars(0);
    setFirstTokenMs(undefined);
    setLastUsage(null);
    if (!isContinueFromDraft) {
      setDraft('');
    }

    const runStartedAt = Date.now();
    let capturedFirstTokenMs: number | undefined;
    let capturedThinkingChars = 0;
    let capturedUsage: TokenUsageInfo | undefined;
    let streamTruncated = false;
    let streamFinishReason: string | undefined;

    const runTaskId = `approval_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    activeTaskIdRef.current = runTaskId;
    activeRunKeyRef.current = `${novel.id}:${activeChapter?.id || 'book'}:${taskType}`;
    startGenerationTask(
      {
        id: runTaskId,
        kind: 'approval',
        title: isContinueFromDraft
          ? `${meta.label}（断点续写）`
          : followUpText
            ? `${meta.label}（追问微调）`
            : meta.label,
        novelId: novel.id,
        novelTitle: novel.title,
        chapterId: activeChapter?.id ?? null,
        chapterNumber: activeChapter?.chapterNumber ?? null,
        chapterTitle: activeChapter?.title || '',
        model,
        stageLabel: isContinueFromDraft
          ? '从断点无缝续写中'
          : activeChapter
            ? `第 ${activeChapter.chapterNumber} 章 · 流式生成`
            : '全书级流式生成',
        outputText: baseDraft,
        secondaryText: outlineDraft || undefined,
        inputSnapshot: activeChapter
          ? {
              chapterId: activeChapter.id,
              chapterContentHash: computeTextHash(activeChapter.content || ''),
            }
          : undefined,
      },
      controller
    );

    const templateInstruction = selectedTemplate
      ? `[${selectedTemplate.name}]\n${selectedTemplate.content}`
      : '';

    const mountedSkills = skills
      .filter((s) => mountedSkillIds.includes(s.id))
      .map((s) => ({ name: s.name, instruction: s.instruction }));

    let acc = baseDraft;
    let deltaOnly = '';
    try {
      await api.approveStream(
        {
          taskType,
          model,
          thinkingLevel,
          promptTemplateContent: templateInstruction.trim(),
          customInstruction: customInstruction.trim(),
          followUpInstruction: followUpText?.trim() || '',
          previousDraft: prevText,
          continueFromDraft: isContinueFromDraft,
          adaptiveVolumeMode,
          volumeCount: adaptiveVolumeMode ? undefined : volumeCount,
          chaptersPerVolume: adaptiveVolumeMode ? undefined : chaptersPerVolume,
          startChapter,
          endChapter: Math.max(startChapter, endChapter),
          wordMin,
          wordMax: Math.max(wordMin, wordMax),
          existingChapterWords: activeChapter ? existingChapterWords : undefined,
          previousDraftWords: prevWords > 0 ? prevWords : undefined,
          lengthAdjustMode: adjustMode,
          enabledContextKeys,
          mountedSkills,
          novel: {
            title: novel.title,
            categoryLine: hasKey('genre') ? novel.categoryLine : '',
            genres: hasKey('genre') ? novel.genres : [],
            platform: hasKey('platform') ? novel.platform : '',
            targetWordCountWan: novel.targetWordCountWan,
            synopsis: hasKey('protagonist') ? novel.synopsis : '',
            goldenFinger: hasKey('goldenFinger') ? novel.goldenFinger : '',
            coreConflict: hasKey('coreConflict') ? novel.coreConflict : '',
            worldRules: hasKey('worldview') ? novel.worldRules : '',
            powerHierarchy: hasKey('worldview') ? novel.powerHierarchy : '',
            masterOutline: hasKey('masterOutline') ? novel.masterOutline : '',
          },
          activeChapter: activeChapter
            ? {
                chapterNumber: activeChapter.chapterNumber,
                title: activeChapter.title,
                outline: hasKey('chapterOutline') ? outlineDraft : '',
                content:
                  taskType === 'master_outline' ||
                  taskType === 'batch_outline' ||
                  taskType === 'golden_opening'
                    ? ''
                    : taskType === 'continue'
                      ? activeChapter.content.slice(-2200)
                      : activeChapter.content,
              }
            : null,
          worldBible: hasKey('bible')
            ? (contextPacket?.matchedBible || novel.worldBible.slice(0, 14)).map((e) => ({
                category: BIBLE_CATEGORY_LABEL[e.category],
                name: e.name,
                description: e.description,
                status: e.status,
              }))
            : [],
          foreshadowings: hasKey('foreshadow')
            ? (
                contextPacket?.openForeshadowings ||
                novel.worldBible.filter((e) => e.category === 'foreshadow' && !e.resolved)
              ).map((f) => ({
                name: f.name,
                description: f.description,
                firstChapter: f.firstChapter,
              }))
            : [],
          recentSummaries: hasKey('recentSummaries') ? contextPacket?.recentSummaries || [] : [],
          previousTail: hasKey('recentSummaries') ? contextPacket?.previousTail || '' : '',
          fusionCard: hasKey('fusionStyle') ? fusionCard : null,
        },
        (delta) => {
          if (capturedFirstTokenMs === undefined) {
            capturedFirstTokenMs = Date.now() - runStartedAt;
            setFirstTokenMs(capturedFirstTokenMs);
          }
          deltaOnly += delta;
          acc = baseDraft + deltaOnly;
          setDraft(acc);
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
            setThinkingChars(chars);
            updateGenerationTaskCheckpoint(runTaskId, {
              thinkingChars: chars,
              stageLabel: `深度思考中 · 已生成 ${chars} 思考字`,
            });
          },
          onUsage: (usage) => {
            capturedUsage = usage;
            setLastUsage(usage);
            updateGenerationTaskCheckpoint(runTaskId, { usage });
          },
          onFallback: (info) => {
            updateGenerationTaskCheckpoint(runTaskId, {
              model: info.toModel as FreeModelId,
              stageLabel: `已自动降级至 ${info.toModel} 继续生成`,
            });
          },
          onDone: ({ finishReason: fr, truncated }) => {
            streamFinishReason = fr;
            streamTruncated = Boolean(truncated);
          },
        }
      );
      if (!deltaOnly.trim()) {
        const emptyErr = new Error(
          `模型（${model}）本次未返回任何${isContinueFromDraft ? '续写' : '正文'}内容${capturedThinkingChars > 0 ? `（仅产生 ${capturedThinkingChars} 思考字）` : ''}，未执行写回。`
        ) as Error & { diagnostic?: TaskDiagnosticInfo };
        emptyErr.diagnostic = {
          code: 'EMPTY_OUTPUT',
          summary: '上游未返回有效正文内容',
          advice:
            '当前模型可能处于高峰拥堵、隐式思考超时或返回空结果。建议切换「Gemini Flash Lite（高额快写）」或「DeepSeek V4 Pro / Qwen4 Max」后重试。',
          firstTokenMs: capturedFirstTokenMs,
        };
        throw emptyErr;
      }
      if (followUpText) setFollowUpInput('');
      setFinishReason(streamFinishReason);
      setIsTruncated(streamTruncated);
      finishGenerationTask(runTaskId, 'completed', {
        outputText: acc,
        stageLabel: streamTruncated ? '输出可能未完整，建议点击续写' : '已生成，等待审阅写回',
        firstTokenMs: capturedFirstTokenMs,
        thinkingChars: capturedThinkingChars || undefined,
        usage: capturedUsage,
      });
      if (streamTruncated) {
        notify(`${meta.label}触及长度上限已截断，请点击「从断点继续生成」无缝接写`, 'info');
      } else {
        notify(`${meta.label}${isContinueFromDraft ? '续写' : '生成'}完成，可打开审批台审阅写回`, 'success');
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') {
        if (acc.trim()) setIsTruncated(true);
        finishGenerationTask(runTaskId, 'stopped', {
          outputText: acc,
          stageLabel: '已手动停止，保留当前输出',
          firstTokenMs: capturedFirstTokenMs,
          thinkingChars: capturedThinkingChars || undefined,
          usage: capturedUsage,
        });
        notify('已停止生成，保留当前输出。', 'info');
      } else {
        const msg = e instanceof Error ? e.message : '生成失败';
        const diag = (e as { diagnostic?: TaskDiagnosticInfo }).diagnostic;
        if (acc.trim()) setIsTruncated(true);
        setErrorAdvice(diag?.advice || '');
        finishGenerationTask(runTaskId, 'error', {
          outputText: acc,
          errorMessage: msg,
          firstTokenMs: capturedFirstTokenMs ?? diag?.firstTokenMs,
          thinkingChars: capturedThinkingChars || undefined,
          usage: capturedUsage,
          diagnostic: diag,
        });
        setErrorMsg(msg);
        notify(msg, 'error');
      }
    } finally {
      setLoading(false);
      abortRef.current = null;
      if (activeTaskIdRef.current === runTaskId) {
        activeTaskIdRef.current = null;
      }
    }
  };

  const handleCommitPrimary = (proseMode: 'replace' | 'append' = 'replace') => {
    if (!draft.trim()) return;
    if (taskType === 'master_outline') {
      onSaveMasterOutline(draft);
      notify('已保存为全书总大纲', 'success');
      onClose();
      return;
    }
    if (taskType === 'batch_outline') {
      const items = parsedBatchChapters.map((c) => ({
        chapterNumber: c.chapterNumber,
        title: c.title,
        outline: c.body,
      }));
      onImportBatchOutlines(items);
      notify(`已解析并导入 ${items.length} 章细纲`, 'success');
      onClose();
      return;
    }
    if (taskType === 'golden_opening') {
      const items = parsedBatchChapters;
      onImportGoldenChapters(items);
      notify(`已将 ${items.length} 章黄金开篇写入目录`, 'success');
      onClose();
      return;
    }
    if (
      (taskType === 'continue' || taskType === 'expand' || taskType === 'rewrite') &&
      activeChapter
    ) {
      if (
        sourceChapterSnapshotRef.current.id &&
        sourceChapterSnapshotRef.current.id !== activeChapter.id
      ) {
        notify('当前打开的章节已切换，为防止误覆盖已拦截写回', 'error');
        return;
      }
      const liveHash = computeTextHash(activeChapter.content || '');
      if (
        proseMode === 'replace' &&
        activeChapter.content.trim() &&
        sourceChapterSnapshotRef.current.contentHash &&
        sourceChapterSnapshotRef.current.contentHash !== liveHash
      ) {
        setConflictConfirm({
          chapterId: activeChapter.id,
          chapterNumber: activeChapter.chapterNumber,
          liveWords: countWords(activeChapter.content),
          livePreview: activeChapter.content.trim().slice(0, 140),
          draftWords: countWords(draft),
          draftPreview: draft.trim().slice(0, 140),
        });
        return;
      }
      if (proseMode === 'replace' && activeChapter.content.trim()) {
        saveNovelSnapshot(novel, `审批台写回前自动备份 · 第${activeChapter.chapterNumber}章`);
      }
      setConflictConfirm(null);
      onApplyChapterProse(activeChapter.id, draft, proseMode);
      notify(proseMode === 'append' ? '已追加到本章末尾' : '已写入当前章节正文', 'success');
      onClose();
      return;
    }
    // Analysis tasks -> save to notes
    onSaveNote(
      `${meta.label}${activeChapter ? ` · 第${activeChapter.chapterNumber}章` : ''}`,
      draft
    );
    notify('已保存到作品「写作笔记」', 'success');
    onClose();
  };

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
      aria-label="墨枢创作审批台"
    >
      <div className="surface-card flex h-[92vh] w-[96vw] max-w-[1440px] flex-col overflow-hidden rounded-2xl shadow-2xl">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-6 py-3.5">
          <div className="flex items-center gap-3">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] text-accent">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <div className="flex flex-wrap items-baseline gap-2">
                <h2 className="font-display-serif text-base font-bold text-[var(--text-primary)]">
                  创作审批台 · {meta.label}
                </h2>
                <span className="text-xs text-[var(--text-muted)]">《{novel.title}》</span>
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">{meta.subtitle}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={taskType}
              onChange={(e) => {
                const nextTask = e.target.value as ApprovalTaskType;
                setTaskType(nextTask);
                if (!userManualModelRef.current) {
                  const nextChoice = resolveSceneModelChoice(
                    sceneRouting,
                    sceneKeyForApprovalTask(nextTask),
                    defaultModel,
                    defaultThinkingLevel,
                    agentarAvailable
                  );
                  setModel(nextChoice.model);
                  setThinkingLevel(nextChoice.thinkingLevel);
                }
                const nextScene = TASK_META[nextTask].scene;
                const nextTpl = getDefaultTemplateForScene(
                  templates,
                  nextScene,
                  sceneDefaults
                );
                setSelectedTemplate(nextTpl);
                if (nextTpl?.wordMin) setWordMin(nextTpl.wordMin);
                if (nextTpl?.wordMax) setWordMax(nextTpl.wordMax);
              }}
              className="focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs font-medium"
              aria-label="切换审批任务类型"
            >
              {(Object.keys(TASK_META) as ApprovalTaskType[]).map((k) => (
                <option key={k} value={k}>
                  {TASK_META[k].label}
                </option>
              ))}
            </select>

            <div className="flex items-center divide-x divide-[var(--border)] overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)]">
              <select
                value={model}
                onChange={(e) => {
                  const nextModel = e.target.value as FreeModelId;
                  userManualModelRef.current = true;
                  setModel(nextModel);
                  setThinkingLevel((prev) => normalizeThinkingLevel(nextModel, prev));
                }}
                className="max-w-[235px] truncate rounded-l-lg bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] focus:outline-none"
                aria-label="选择免费 AI 模型"
              >
                {FREE_MODEL_OPTIONS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {formatModelOptionLabel(m.id, activeSceneChoice.recommendedModel)}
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
                className="rounded-r-lg bg-[var(--surface-elevated)] px-2 py-1.5 text-xs font-medium text-[var(--text-secondary)] focus:outline-none disabled:opacity-60"
                aria-label="选择思考档位"
                title="按当前模型自动灰显不支持的思考档位"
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

            <button
              type="button"
              onClick={() => {
                if (loading) {
                  notify('审批生成已转入后台继续运行，可从左下角任务条随时恢复', 'info');
                }
                onClose();
              }}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
              title="最小化到后台继续保留草稿与生成流"
            >
              <Minimize2 className="h-3.5 w-3.5" />
              后台继续
            </button>

            <button
              type="button"
              onClick={() => {
                if (loading) {
                  notify('审批生成已转入后台继续运行，如需终止请点击「停止」', 'info');
                }
                onClose();
              }}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
              aria-label="收起窗口"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Main split body */}
        <div className="flex flex-1 flex-col overflow-hidden lg:flex-row">
          {/* LEFT: Config & Parameters (collapsible on desktop for maximum reading room) */}
          <div
            className={`${
              leftCollapsed ? 'hidden lg:hidden' : 'flex'
            } w-full shrink-0 flex-col overflow-hidden border-b border-[var(--border)] bg-[var(--surface)] lg:w-[340px] lg:border-b-0 lg:border-r`}
          >
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {/* Template picker */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-semibold text-[var(--text-secondary)]">
                    提示词模板
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenPromptLibrary(meta.scene, (picked) => {
                        setSelectedTemplate(picked);
                        if (picked.wordMin) setWordMin(picked.wordMin);
                        if (picked.wordMax) setWordMax(picked.wordMax);
                      })
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                  >
                    <BookMarked className="h-3 w-3" />
                    打开完整提示词库
                  </button>
                </div>
                <select
                  value={selectedTemplate?.id || ''}
                  onChange={(e) => {
                    const found = templates.find((t) => t.id === e.target.value) || null;
                    setSelectedTemplate(found);
                    if (found?.wordMin) setWordMin(found.wordMin);
                    if (found?.wordMax) setWordMax(found.wordMax);
                  }}
                  className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
                >
                  <option value="">默认官方标准规则</option>
                  {sceneTemplates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                  {templates
                    .filter((t) => t.scene !== meta.scene)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        [{TASK_META[t.scene as ApprovalTaskType]?.label || t.scene}] {t.name}
                      </option>
                    ))}
                </select>
                {selectedTemplate && (
                  <div className="mt-1.5 space-y-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                    <p>{selectedTemplate.description}</p>
                    {effectiveVars.length > 0 && (
                      <p className="font-num text-[var(--text-secondary)]">
                        实际注入 {effectiveVars.filter((v) => v.enabled).length}/{effectiveVars.length} 项上下文
                        {skippedLabels.length > 0 ? ` · 已裁剪 ${skippedLabels.join('、')}` : ' · 全量注入'}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Task-specific controls */}
              {taskType === 'master_outline' && (() => {
                const volHint = inferMasterOutlineVolumeHint(novel);
                return (
                  <div className="space-y-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/35 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-semibold text-[var(--text-primary)]">
                          分卷体量规划
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          参考基准：{volHint.sourceLabel} · 目标 {novel.targetWordCountWan || 100} 万字
                        </p>
                      </div>
                      <div className="inline-flex rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setAdaptiveVolumeMode(true)}
                          className={`whitespace-nowrap rounded px-2 py-1 font-medium transition-colors ${
                            adaptiveVolumeMode
                              ? 'bg-[var(--accent)] text-white'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          按内容自适应
                        </button>
                        <button
                          type="button"
                          onClick={() => setAdaptiveVolumeMode(false)}
                          className={`whitespace-nowrap rounded px-2 py-1 font-medium transition-colors ${
                            !adaptiveVolumeMode
                              ? 'bg-[var(--accent)] text-white'
                              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          手动指定
                        </button>
                      </div>
                    </div>
                    {adaptiveVolumeMode ? (
                      <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                        不锁死初始卷数：将根据当前总纲、已调整设定与目标字数灵活决定总卷数与单卷章数，并同步对齐分卷目录小节。
                      </p>
                    ) : (
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                            目标总卷数
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={50}
                            value={volumeCount}
                            onChange={(e) =>
                              setVolumeCount(Math.max(1, Math.min(50, Number(e.target.value) || volHint.volumeCount)))
                            }
                            className="font-num w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                            单卷预计章数
                          </label>
                          <input
                            type="number"
                            min={10}
                            max={300}
                            value={chaptersPerVolume}
                            onChange={(e) =>
                              setChaptersPerVolume(
                                Math.max(10, Math.min(300, Number(e.target.value) || volHint.chaptersPerVolume))
                              )
                            }
                            className="font-num w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {(taskType === 'batch_outline' || taskType === 'golden_opening') && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--text-muted)]">起始章号</label>
                    <input
                      type="number"
                      min={1}
                      value={startChapter}
                      onChange={(e) => setStartChapter(Math.max(1, Number(e.target.value) || 1))}
                      className="font-num w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--text-muted)]">结束章号</label>
                    <input
                      type="number"
                      min={startChapter}
                      value={endChapter}
                      onChange={(e) =>
                        setEndChapter(Math.max(startChapter, Number(e.target.value) || startChapter))
                      }
                      className="font-num w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs"
                    />
                  </div>
                  {endChapter - startChapter + 1 > 8 && (
                    <p className="col-span-2 text-[11px] leading-relaxed text-amber-600 dark:text-amber-400">
                      当前共 {endChapter - startChapter + 1} 章，单次已拉满 65,536 输出上限；如遇中断可点右侧「从断点继续生成」。
                    </p>
                  )}
                </div>
              )}

              {(taskType === 'golden_opening' ||
                taskType === 'continue' ||
                taskType === 'expand' ||
                taskType === 'rewrite') && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-[11px] text-[var(--text-muted)]">字数下限</label>
                      <input
                        type="number"
                        step={100}
                        min={400}
                        max={8000}
                        value={wordMin}
                        onChange={(e) => setWordMin(Math.max(400, Number(e.target.value) || 1800))}
                        className="font-num w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[var(--text-muted)]">字数上限</label>
                      <input
                        type="number"
                        step={100}
                        min={wordMin}
                        max={10000}
                        value={wordMax}
                        onChange={(e) =>
                          setWordMax(Math.max(wordMin, Number(e.target.value) || 2200))
                        }
                        className="font-num w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                  {taskType === 'continue' && activeChapter && existingChapterWords > 0 && (
                    <p className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/60 px-2.5 py-1.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                      {wordBudget.mode === 'incremental_gap' ? (
                        <>
                          当前章已有 <span className="font-num font-semibold">{existingChapterWords}</span> 字，目标整章{' '}
                          <span className="font-num">{wordBudget.chapterTargetMin}–{wordBudget.chapterTargetMax}</span> 字 → 本次将仅补写剩余缺口{' '}
                          <span className="font-num font-semibold text-accent">
                            {wordBudget.targetMin}–{wordBudget.targetMax}
                          </span>{' '}
                          字。
                        </>
                      ) : (
                        <>
                          当前章已有 <span className="font-num font-semibold">{existingChapterWords}</span> 字（已达设定下限），本次将紧接结尾新写{' '}
                          <span className="font-num font-semibold text-accent">
                            {wordBudget.targetMin}–{wordBudget.targetMax}
                          </span>{' '}
                          字。
                        </>
                      )}
                    </p>
                  )}
                </div>
              )}

              {(taskType === 'continue' || taskType === 'expand' || taskType === 'rewrite') &&
                activeChapter && (
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-xs font-semibold text-[var(--text-secondary)]">
                        第 {activeChapter.chapterNumber} 章细纲（审批前可修改）
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateChapterOutline(activeChapter.id, outlineDraft);
                          notify('已同步细纲修改到章节', 'info');
                        }}
                        className="text-[11px] text-accent hover:underline"
                      >
                        存回细纲
                      </button>
                    </div>
                    <textarea
                      rows={5}
                      value={outlineDraft}
                      onChange={(e) => setOutlineDraft(e.target.value)}
                      placeholder="写明出场角色、本场矛盾、反转与章末钩子……"
                      className="focus-accent w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-2.5 text-xs leading-relaxed"
                    />
                  </div>
                )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
                  本轮补充要求（可选）
                </label>
                <textarea
                  rows={3}
                  value={customInstruction}
                  onChange={(e) => setCustomInstruction(e.target.value)}
                  placeholder="例如：不要突然降智，突出主角嘴硬心细与算账细节；结尾留下门外敲门悬念……"
                  className="focus-accent w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-2.5 text-xs leading-relaxed"
                />
              </div>

              {skills.length > 0 && onToggleMountSkill && (
                <div className="border-t border-[var(--border)] pt-3.5">
                  <SkillMountBar
                    compact
                    title="叠加 Skill"
                    skills={skills}
                    preferredStages={preferredSkillStages}
                    mountedIds={mountedSkillIds}
                    onToggle={(id) => {
                      manualAdjustedKeysRef.current.add(plotContextKey);
                      onToggleMountSkill(id);
                    }}
                    onSetMountedIds={
                      onSetMountedSkillIds
                        ? (ids) => {
                            manualAdjustedKeysRef.current.add(plotContextKey);
                            onSetMountedSkillIds(ids);
                          }
                        : undefined
                    }
                    recommendation={
                      skillStrategyNote
                        ? {
                            recommendedSkillIds: aiRecommendedIds,
                            strategyNote: skillStrategyNote,
                            reasons: Object.entries(aiSkillReasons).map(([skillId, reason]) => ({
                              skillId,
                              reason,
                            })),
                          }
                        : null
                    }
                    recommendLoading={skillRecommendLoading}
                    onTriggerRecommend={
                      onSetMountedSkillIds ? () => void runSkillRecommendation(true) : undefined
                    }
                    autoRecommend={autoPreMountSkills}
                    onToggleAutoRecommend={setAutoPreMountSkills}
                    onOpenSkillLibrary={onOpenSkillLibrary}
                    onResetSkillToDefault={onResetSkillToDefault}
                  />
                  {skillRecommendError && (
                    <p className="mt-1.5 text-[11px] text-amber-600 dark:text-amber-400">
                      自动预挂未成功（{skillRecommendError}），当前保留手动勾选状态。
                    </p>
                  )}
                </div>
              )}

              {contextPacket && (
                <div className="space-y-1 border-t border-[var(--border)] pt-3 text-[11px] text-[var(--text-secondary)]">
                  <p className="font-semibold text-[var(--text-primary)]">自动挂载的上下文记忆</p>
                  <p className="font-num text-[var(--text-muted)]">
                    设定 {contextPacket.matchedBible.length} 条 · 待收伏笔{' '}
                    {contextPacket.openForeshadowings.length} 条 · 摘要{' '}
                    {contextPacket.recentSummaries.length} 章 · 尾段{' '}
                    {contextPacket.previousTail ? `${countWords(contextPacket.previousTail)} 字` : '无'}
                  </p>
                </div>
              )}
            </div>

            <div className="shrink-0 flex gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-5 py-3.5">
              <button
                type="button"
                disabled={loading}
                onClick={() => handleRun()}
                className="btn-accent flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2.5 text-xs font-semibold whitespace-nowrap"
              >
                {loading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {loading ? '正在流式推演...' : `开始生成${meta.label}`}
              </button>
              {loading && (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] px-3 text-xs"
                >
                  <Square className="h-3 w-3" />
                  停止
                </button>
              )}
            </div>
          </div>

          {/* RIGHT: Stream Result + Follow-up + Commit */}
          <div className="flex min-w-0 flex-1 flex-col bg-[var(--surface-elevated)]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-5 py-2.5 text-xs">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <button
                  type="button"
                  onClick={() => setLeftCollapsed((v) => !v)}
                  className="hidden lg:inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  title={leftCollapsed ? '展开左侧参数栏' : '收起左侧参数栏（扩宽预览）'}
                  aria-label={leftCollapsed ? '展开左侧参数栏' : '收起左侧参数栏'}
                >
                  {leftCollapsed ? (
                    <PanelLeftOpen className="h-3.5 w-3.5" />
                  ) : (
                    <PanelLeftClose className="h-3.5 w-3.5" />
                  )}
                </button>
                <span className="font-semibold text-[var(--text-primary)] whitespace-nowrap">
                  审批输出预览
                </span>
                <span className="font-num text-[var(--text-muted)] whitespace-nowrap">
                  {draftWords.toLocaleString('zh-CN')} 字
                </span>
                {loading && draftWords === 0 && thinkingChars > 0 && (
                  <span className="font-num text-[11px] text-amber-600 dark:text-amber-400 whitespace-nowrap">
                    · 思考中 {thinkingChars} 字
                  </span>
                )}
                {firstTokenMs !== undefined && (
                  <span className="font-num text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                    · 首字 {(firstTokenMs / 1000).toFixed(1)}s
                  </span>
                )}
                {lastUsage?.totalTokens !== undefined && (
                  <span className="font-num text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                    · {lastUsage.totalTokens.toLocaleString('zh-CN')} Token
                    {lastUsage.reasoningTokens ? `（含思考 ${lastUsage.reasoningTokens}）` : ''}
                  </span>
                )}
                {parsedBatchChapters.length > 0 && (
                  <span className="font-num text-accent whitespace-nowrap">
                    · 已识别 {parsedBatchChapters.length} 章
                  </span>
                )}
                {isTruncated && !loading && (
                  <span className="inline-flex items-center gap-1 font-medium text-amber-600 dark:text-amber-400 whitespace-nowrap">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    可能未输出完整{finishReason ? ` (${finishReason})` : ''}
                  </span>
                )}
                {!loading &&
                  draftWords > 0 &&
                  (taskType === 'continue' || taskType === 'expand' || taskType === 'rewrite') &&
                  (() => {
                    const targetMid = Math.round((wordBudget.targetMin + wordBudget.targetMax) / 2);
                    if (draftWords < wordBudget.targetMin) {
                      const addHint = Math.max(60, targetMid - draftWords);
                      return (
                        <span className="inline-flex items-center gap-2">
                          <span className="font-num text-[11px] text-amber-600 dark:text-amber-400">
                            偏短 · 差 {wordBudget.targetMin - draftWords} 字
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void handleRun(
                                '按目标区间精准补足缺口字数，仅在现有冲突或对话间隙补充实质动作细节与潜台词，严禁二次起描与注水，写完原章末钩立刻停笔。',
                                'precision_expand'
                              )
                            }
                            className="rounded-md border border-accent/40 bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent hover:opacity-90"
                          >
                            精准补足 +{addHint} 字
                          </button>
                        </span>
                      );
                    }
                    if (draftWords > wordBudget.targetMax) {
                      const cutHint = Math.max(60, draftWords - targetMid);
                      return (
                        <span className="inline-flex items-center gap-2">
                          <span className="font-num text-[11px] text-rose-600 dark:text-rose-400">
                            超长 · 多 {draftWords - wordBudget.targetMax} 字
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void handleRun(
                                '保留全部关键剧情事件、道具交待与章末钩子，仅砍除重复起描、冗余修饰与总结腔，使成稿精准回落目标字数区间。',
                                'precision_trim'
                              )
                            }
                            className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:opacity-90"
                          >
                            精准精简 -{cutHint} 字
                          </button>
                        </span>
                      );
                    }
                    return (
                      <span className="font-num text-[11px] text-accent">
                        ✓ 命中目标区间 ({wordBudget.targetMin}–{wordBudget.targetMax})
                      </span>
                    );
                  })()}
                {!loading &&
                  draftWords > 0 &&
                  taskType === 'golden_opening' &&
                  parsedBatchChapters.length > 0 &&
                  (() => {
                    const chapAvg = Math.round(draftWords / Math.max(1, parsedBatchChapters.length));
                    const safeMax = Math.max(wordMin, wordMax);
                    const totalMid = Math.round(((wordMin + safeMax) / 2) * parsedBatchChapters.length);
                    if (chapAvg < wordMin) {
                      return (
                        <span className="inline-flex items-center gap-2">
                          <span className="font-num text-[11px] text-amber-600 dark:text-amber-400">
                            均章 {chapAvg} 字 · 偏短
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void handleRun(
                                '按每章设定区间精准补足偏短章节的具体动作与对白细节，严禁注水与破坏章末钩子。',
                                'precision_expand'
                              )
                            }
                            className="rounded-md border border-accent/40 bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent hover:opacity-90"
                          >
                            精准补足 +{Math.max(80, totalMid - draftWords)} 字
                          </button>
                        </span>
                      );
                    }
                    if (chapAvg > safeMax) {
                      return (
                        <span className="inline-flex items-center gap-2">
                          <span className="font-num text-[11px] text-rose-600 dark:text-rose-400">
                            均章 {chapAvg} 字 · 超长
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void handleRun(
                                '保留全部章节主线冲突、道具交待与章末钩子，删减重复起描与冗余修饰，使各章精准回落设定区间。',
                                'precision_trim'
                              )
                            }
                            className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:opacity-90"
                          >
                            精准精简 -{Math.max(80, draftWords - totalMid)} 字
                          </button>
                        </span>
                      );
                    }
                    return (
                      <span className="font-num text-[11px] text-accent">
                        ✓ 均章 {chapAvg} 字（命中 {wordMin}–{safeMax}）
                      </span>
                    );
                  })()}
                {!loading &&
                  draftWords >= 200 &&
                  (draftMetrics.longParagraphCount > 0 || draftMetrics.microActionRepeats.length > 0) && (
                    <span className="font-num text-[11px] text-[var(--text-muted)]">
                      {[
                        draftMetrics.longParagraphCount > 0
                          ? `>140字大段 ${draftMetrics.longParagraphCount}`
                          : '',
                        draftMetrics.microActionRepeats.length > 0
                          ? `复读:${draftMetrics.microActionRepeats[0].phrase}×${draftMetrics.microActionRepeats[0].count}`
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditOutputMode((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                >
                  {editOutputMode ? (
                    <>
                      <Eye className="h-3 w-3" />
                      阅读模式
                    </>
                  ) : (
                    <>
                      <Edit3 className="h-3 w-3" />
                      手动微调结果
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={!draft}
                  onClick={() => {
                    navigator.clipboard?.writeText(draft);
                    notify('已复制审批输出内容', 'success');
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-40"
                >
                  <Copy className="h-3 w-3" />
                  复制
                </button>
              </div>
            </div>

            {errorMsg && (
              <div className="tint-danger mx-5 mt-3 rounded-lg border px-4 py-2.5 text-xs flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div>{errorMsg}</div>
                  {errorAdvice && (
                    <div className="text-[11px] opacity-85">建议：{errorAdvice}</div>
                  )}
                </div>
                {draft.trim() && !loading && (
                  <button
                    type="button"
                    onClick={() => void handleRun(undefined, undefined, { continueFromDraft: true })}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 whitespace-nowrap shrink-0"
                  >
                    <FastForward className="h-3.5 w-3.5" />
                    从断点继续生成
                  </button>
                )}
              </div>
            )}

            <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-8">
              {!draft && !loading ? (
                <div className="flex h-full flex-col items-center justify-center text-center text-xs text-[var(--text-muted)]">
                  <Sparkles className="h-8 w-8 opacity-40" />
                  <p className="mt-3 font-medium text-[var(--text-primary)]">
                    确认左侧参数后，点击“开始生成{meta.label}”
                  </p>
                  <p className="mt-1 max-w-md leading-relaxed">
                    生成完成后支持在下方输入追问进行定点修改，满意后再一键写入总纲、章节目录或当前正文。
                  </p>
                </div>
              ) : editOutputMode ? (
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  className="paper-prose-surface font-prose-serif mx-auto block h-full min-h-[380px] w-full max-w-[68ch] resize-none rounded-lg border border-[var(--border)] p-4 text-[15px] leading-[1.9] focus:outline-none"
                />
              ) : (
                <div
                  className={`font-prose-serif mx-auto max-w-[68ch] whitespace-pre-wrap text-[15px] leading-[1.95] text-[var(--text-primary)] ${
                    loading ? 'streaming-cursor' : ''
                  }`}
                >
                  {draft}
                </div>
              )}
            </div>

            {/* Bottom Follow-up & Commit Bar */}
            <div className="space-y-3 border-t border-[var(--border)] bg-[var(--surface)] px-5 py-3.5">
              {/* Follow-up refinement bar */}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={followUpInput}
                  disabled={loading || !draft.trim()}
                  onChange={(e) => setFollowUpInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && followUpInput.trim() && draft.trim() && !loading) {
                      handleRun(followUpInput);
                    }
                  }}
                  placeholder="不满意某处？输入追问定点微调，例如：把第三段对话改成冷幽默反讽 / 结尾钩子更惊悚一点"
                  className="focus-accent flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs disabled:opacity-50"
                />
                <button
                  type="button"
                  disabled={loading || !draft.trim() || !followUpInput.trim()}
                  onClick={() => handleRun(followUpInput)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-accent bg-accent-soft px-3.5 py-2 text-xs font-semibold text-accent whitespace-nowrap disabled:opacity-45"
                >
                  <Send className="h-3.5 w-3.5" />
                  追问微调
                </button>
              </div>

              {conflictConfirm && activeChapter && conflictConfirm.chapterId === activeChapter.id && (
                <div className="tint-warn rounded-xl border p-3 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      版本冲突提醒：第 {conflictConfirm.chapterNumber} 章正文在生成期间已有外部修改
                    </span>
                    <span className="font-num text-[11px] text-[var(--text-muted)]">
                      当前线上 {conflictConfirm.liveWords} 字 vs 本次成稿 {conflictConfirm.draftWords} 字
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-[11px]">
                    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)]/75 p-2">
                      <div className="font-semibold text-[var(--text-muted)]">线上最新正文开头</div>
                      <p className="mt-1 line-clamp-2 text-[var(--text-secondary)]">
                        {conflictConfirm.livePreview}
                      </p>
                    </div>
                    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)]/75 p-2">
                      <div className="font-semibold text-accent">审批台生成稿开头</div>
                      <p className="mt-1 line-clamp-2 text-[var(--text-primary)]">
                        {conflictConfirm.draftPreview}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConflictConfirm(null)}
                      className="rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      取消写回
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConflictConfirm(null);
                        onApplyChapterProse(activeChapter.id, draft, 'append');
                        notify('已追加到本章末尾，保留线上新稿', 'success');
                        onClose();
                      }}
                      className="rounded-md border border-accent/50 bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-accent hover:bg-accent-soft"
                    >
                      改为追加到末尾
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        saveNovelSnapshot(
                          novel,
                          `审批台冲突覆盖备份 · 第${activeChapter.chapterNumber}章`
                        );
                        setConflictConfirm(null);
                        onApplyChapterProse(activeChapter.id, draft, 'replace');
                        notify('已自动创建版本快照并覆盖写入本章正文', 'success');
                        onClose();
                      }}
                      className="btn-accent rounded-md px-3 py-1 text-[11px] font-semibold"
                    >
                      备份旧稿并确认覆盖
                    </button>
                  </div>
                </div>
              )}

              {/* Commit actions */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--text-muted)]">
                  {taskType === 'batch_outline' || taskType === 'golden_opening'
                    ? '系统会自动按 ### 第X章 格式拆解并同步至作品目录'
                    : '审批确认后才会真正修改当前作品内容'}
                </span>

                <div className="flex flex-wrap items-center gap-2">
                  {draft.trim() && !loading && (isTruncated || Boolean(errorMsg)) && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleRun(undefined, undefined, { continueFromDraft: true })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold whitespace-nowrap text-amber-700 dark:text-amber-300 hover:bg-amber-500/20"
                    >
                      <FastForward className="h-3.5 w-3.5" />
                      从断点继续生成
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={!draft.trim() || loading}
                    onClick={() => {
                      onSaveNote(
                        `${meta.label}草稿 · ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`,
                        draft
                      );
                      notify('已存入「写作笔记」备份', 'success');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs whitespace-nowrap text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-40"
                  >
                    <FilePlus2 className="h-3.5 w-3.5" />
                    存为笔记
                  </button>

                  {taskType === 'continue' && activeChapter && (
                    <button
                      type="button"
                      disabled={!draft.trim() || loading}
                      onClick={() => handleCommitPrimary('append')}
                      className="rounded-lg border border-accent px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap text-accent hover:bg-accent-soft disabled:opacity-40"
                    >
                      追加到本章末尾
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={!draft.trim() || loading}
                    onClick={() => handleCommitPrimary('replace')}
                    className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold whitespace-nowrap"
                  >
                    <Check className="h-3.5 w-3.5" />
                    {taskType === 'master_outline' && '保存为全书总大纲'}
                    {taskType === 'batch_outline' &&
                      `一键导入 ${parsedBatchChapters.length || ''} 章细纲`}
                    {taskType === 'golden_opening' &&
                      `写入目录 (${parsedBatchChapters.length || 1} 章)`}
                    {(taskType === 'continue' || taskType === 'expand' || taskType === 'rewrite') &&
                      '写入并覆盖本章正文'}
                    {(taskType === 'review' ||
                      taskType === 'deconstruct' ||
                      taskType === 'comments' ||
                      taskType === 'ai_rate') &&
                      '保存到写作笔记'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
