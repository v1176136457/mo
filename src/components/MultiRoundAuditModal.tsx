import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  FileSearch,
  GitBranch,
  History,
  Info,
  Loader2,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import { EVIDENCE_LEVEL_LABEL } from '../auditCoverage';
import {
  clearAuditCheckpoint,
  downloadTextFile,
  exportAuditRoundsMarkdown,
  formatCleanRoundTitle,
  formatFriendlyTaskError,
  hydrateAuditCheckpoint,
  loadAuditCheckpoint,
  saveAuditCheckpoint,
} from '../checkpoints';
import {
  classifyTaskError,
  finishGenerationTask,
  startGenerationTask,
  updateGenerationTaskCheckpoint,
} from '../generationTasks';
import { ProviderAvailability, formatModelOptionLabel, pickStrongFallbackModels } from '../modelRouting';
import { applySyncedChangesToNovel, saveNovelSnapshot } from '../outlineMatrix';
import { computeNovelFingerprint } from '../utils';
import { OFFICIAL_WRITING_SKILLS } from '../skills';
import {
  FREE_MODEL_OPTIONS,
  FreeModelId,
  MultiRoundAuditFinding,
  MultiRoundAuditMode,
  MultiRoundAuditResult,
  MultiRoundAuditRound,
  Novel,
  SkillRecommendationResult,
  SyncedChangeItem,
  THINKING_LEVEL_OPTIONS,
  TaskDiagnosticInfo,
  ThinkingLevelOption,
  TokenUsageInfo,
  WritingSkill,
  getModelMeta,
  normalizeThinkingLevel,
} from '../types';
import { getNovelChapters, uid } from '../utils';
import { SkillMountBar } from './SkillMountBar';
import { SyncedChangesReviewList } from './SyncedChangesReviewList';

interface MultiRoundAuditModalProps {
  open: boolean;
  novel: Novel;
  defaultModel: FreeModelId;
  recommendedModel?: FreeModelId;
  lightUtilityModel?: FreeModelId;
  defaultThinkingLevel?: ThinkingLevelOption;
  providerAvailability?: ProviderAvailability;
  skills?: WritingSkill[];
  onOpenSkillLibrary?: (focusSkillId?: string) => void;
  onResetSkillToDefault?: (skillId: string) => void;
  mountedSkillIds?: string[];
  onToggleMountSkill?: (skillId: string) => void;
  onSetMountedSkillIds?: (ids: string[]) => void;
  initialMode?: MultiRoundAuditMode;
  initialAuditScopeLayer?: 'upstream_only' | 'downstream_chapters' | 'full_pipeline';
  initialChapterRange?: [number, number];
  initialUpstreamHints?: string[];
  initialExternalReport?: string;
  initialCustomDirective?: string;
  focusTitle?: string;
  onClose: () => void;
  onApplyNovelChanges: (nextNovel: Novel, summaryLines: string[], snapshotLabel: string) => void;
  onJumpToChapter: (chapterNumber: number) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

const UPSTREAM_FOCUS_OPTIONS = [
  { id: 'worldRules', label: '世界观核心规则' },
  { id: 'powerHierarchy', label: '战力等级与代价账本' },
  { id: 'goldenFinger', label: '金手指/外挂机制' },
  { id: 'protagonistProfile', label: '主角身份/动机/升级线' },
  { id: 'worldBible', label: '六维设定与伏笔台账' },
  { id: 'masterOutline', label: '全书总大纲架构' },
];

const DEP_LEVEL_LABEL: Record<1 | 2 | 3 | 4 | 5, string> = {
  1: 'L1 核心档案',
  2: 'L2 六维设定',
  3: 'L3 全书总纲',
  4: 'L4 分卷卷纲',
  5: 'L5 章节细纲',
};

const FOCUS_OPTIONS = [
  { id: 'logic_timeline', label: '时间线与空间动线BUG' },
  { id: 'power_ledger', label: '战力数值与代价分账' },
  { id: 'character_ooc', label: '人物OOC与职能止点' },
  { id: 'foreshadow_causal', label: '因果链与伏笔埋复收' },
  { id: 'pacing_hooks', label: '主钩三连与爽点空窗' },
];

const SEVERITY_LABEL: Record<MultiRoundAuditFinding['severity'], string> = {
  high: '高危硬伤',
  medium: '逻辑隐患',
  low: '打磨建议',
};

const CATEGORY_LABEL: Record<MultiRoundAuditFinding['category'], string> = {
  timeline: '时间线',
  character: '角色',
  world_rule: '世界观',
  foreshadow: '伏笔',
  continuity: '连贯性',
  power_ledger: '数值代价',
  pacing: '节奏钩子',
};

export function MultiRoundAuditModal({
  open,
  novel,
  defaultModel,
  recommendedModel,
  lightUtilityModel = 'gemini-3.5-flash-lite',
  defaultThinkingLevel = 'auto',
  providerAvailability,
  skills = OFFICIAL_WRITING_SKILLS,
  onOpenSkillLibrary,
  onResetSkillToDefault,
  mountedSkillIds: mountedSkillIdsProp,
  onToggleMountSkill,
  onSetMountedSkillIds,
  initialMode = 'self_audit',
  initialAuditScopeLayer = 'upstream_only',
  initialChapterRange,
  initialUpstreamHints,
  initialExternalReport = '',
  initialCustomDirective = '',
  focusTitle,
  onClose,
  onApplyNovelChanges,
  onJumpToChapter,
  notify,
}: MultiRoundAuditModalProps) {
  const [mode, setMode] = useState<MultiRoundAuditMode>(initialMode);
  const [auditScopeLayer, setAuditScopeLayer] = useState<
    'upstream_only' | 'downstream_chapters' | 'full_pipeline'
  >(initialAuditScopeLayer);
  const [rounds, setRounds] = useState<1 | 2 | 3>(1);
  const [strictModel, setStrictModel] = useState(true);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [scope, setScope] = useState<'outlines_and_bible' | 'full_book' | 'chapter_range'>(
    initialChapterRange ? 'chapter_range' : 'outlines_and_bible'
  );
  const [startChapter, setStartChapter] = useState(initialChapterRange?.[0] ?? 1);
  const [endChapter, setEndChapter] = useState(initialChapterRange?.[1] ?? 96);
  const [focusAreas, setFocusAreas] = useState<string[]>(FOCUS_OPTIONS.map((f) => f.id));
  const [upstreamFocusHints, setUpstreamFocusHints] = useState<string[]>(
    initialUpstreamHints && initialUpstreamHints.length > 0
      ? initialUpstreamHints
      : ['worldRules', 'masterOutline']
  );
  const [externalReportText, setExternalReportText] = useState(initialExternalReport);
  const [customDirective, setCustomDirective] = useState(initialCustomDirective);

  const [model, setModel] = useState<FreeModelId>(defaultModel);
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevelOption>(() =>
    normalizeThinkingLevel(defaultModel, defaultThinkingLevel)
  );
  const [localSkillIds, setLocalSkillIds] = useState<string[]>([]);
  const mountedSkillIds = mountedSkillIdsProp ?? localSkillIds;
  const [skillRec, setSkillRec] = useState<SkillRecommendationResult | null>(null);
  const [skillRecLoading, setSkillRecLoading] = useState(false);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [liveRoundInfo, setLiveRoundInfo] = useState<{
    round: number;
    totalRounds: number;
    focus: string;
  } | null>(null);
  const [liveProgress, setLiveProgress] = useState<{
    stage: 'round' | 'upstream_patches' | 'chapter_patches';
    round?: number;
    batchIndex?: number;
    totalBatches?: number;
    batchRange?: [number, number];
    phase: 'thinking' | 'text';
    chars: number;
    preview?: string;
  } | null>(null);
  const [liveRounds, setLiveRounds] = useState<MultiRoundAuditRound[]>([]);
  const [totalUsage, setTotalUsage] = useState<TokenUsageInfo | null>(null);

  const [partialOverview, setPartialOverview] = useState('');
  const [partialFindings, setPartialFindings] = useState<MultiRoundAuditFinding[]>([]);
  const [upstreamChangesDone, setUpstreamChangesDone] = useState(false);
  const [upstreamChanges, setUpstreamChanges] = useState<SyncedChangeItem[]>([]);
  const [chapterChanges, setChapterChanges] = useState<SyncedChangeItem[]>([]);
  const [completedChapterBatches, setCompletedChapterBatches] = useState(0);
  const [totalChapterBatches, setTotalChapterBatches] = useState(0);
  const [failedModels, setFailedModels] = useState<FreeModelId[]>([]);

  const [result, setResult] = useState<MultiRoundAuditResult | null>(null);
  const [editableChanges, setEditableChanges] = useState<SyncedChangeItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [itemFailureReasons, setItemFailureReasons] = useState<Record<string, string>>({});
  const [lastAppliedBackup, setLastAppliedBackup] = useState<{
    preNovel: Novel;
    appliedCount: number;
    label: string;
  } | null>(null);
  const [resultTab, setResultTab] = useState<'changes' | 'findings'>('changes');
  const [hasSavedCheckpoint, setHasSavedCheckpoint] = useState(false);
  const [checkpointFingerprint, setCheckpointFingerprint] = useState<string | undefined>(undefined);
  const [resultFingerprint, setResultFingerprint] = useState<string | undefined>(undefined);

  const currentNovelFingerprint = useMemo(() => computeNovelFingerprint(novel), [novel]);
  const checkpointStale = Boolean(
    checkpointFingerprint && checkpointFingerprint !== currentNovelFingerprint
  );
  const resultStale = Boolean(
    resultFingerprint && resultFingerprint !== currentNovelFingerprint
  );

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!loading) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    setElapsedSec(0);
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [loading]);
  const activeTaskIdRef = useRef<string | null>(null);
  const liveRoundsRef = useRef<MultiRoundAuditRound[]>([]);
  liveRoundsRef.current = liveRounds;
  const partialOverviewRef = useRef('');
  partialOverviewRef.current = partialOverview;
  const partialFindingsRef = useRef<MultiRoundAuditFinding[]>([]);
  partialFindingsRef.current = partialFindings;
  const upstreamChangesDoneRef = useRef(false);
  upstreamChangesDoneRef.current = upstreamChangesDone;
  const upstreamChangesRef = useRef<SyncedChangeItem[]>([]);
  upstreamChangesRef.current = upstreamChanges;
  const chapterChangesRef = useRef<SyncedChangeItem[]>([]);
  chapterChangesRef.current = chapterChanges;
  const completedChapterBatchesRef = useRef(0);
  completedChapterBatchesRef.current = completedChapterBatches;
  const totalChapterBatchesRef = useRef(0);
  totalChapterBatchesRef.current = totalChapterBatches;
  const failedModelsRef = useRef<FreeModelId[]>([]);
  failedModelsRef.current = failedModels;

  const allChapters = useMemo(
    () => getNovelChapters(novel).sort((a, b) => a.chapterNumber - b.chapterNumber),
    [novel]
  );

  useEffect(() => {
    if (!open || loading) return;
    setModel(defaultModel);
    setThinkingLevel(normalizeThinkingLevel(defaultModel, defaultThinkingLevel));
    setMode(initialMode);
    setAuditScopeLayer(initialAuditScopeLayer);
    if (initialChapterRange) {
      setScope('chapter_range');
      setStartChapter(initialChapterRange[0]);
      setEndChapter(initialChapterRange[1]);
    } else if (initialAuditScopeLayer !== 'downstream_chapters') {
      setScope('outlines_and_bible');
    }
    if (initialUpstreamHints && initialUpstreamHints.length > 0) {
      setUpstreamFocusHints(initialUpstreamHints);
    }
    if (initialExternalReport) setExternalReportText(initialExternalReport);
    setCustomDirective(initialCustomDirective || '');

    const maxChapNum = Math.max(1, allChapters[allChapters.length - 1]?.chapterNumber || 96);

    const applySavedCp = (savedCp: ReturnType<typeof loadAuditCheckpoint>) => {
      const cpHasProgress = Boolean(
        savedCp &&
          (savedCp.completedRounds.length > 0 ||
            savedCp.upstreamChangesDone ||
            (savedCp.completedChapterBatches ?? 0) > 0)
      );
      const shouldAutoHydrate =
        cpHasProgress &&
        !initialCustomDirective &&
        initialAuditScopeLayer !== 'downstream_chapters' &&
        (initialMode !== 'upstream_cascade' || savedCp?.mode === 'upstream_cascade');

      if (shouldAutoHydrate && savedCp) {
        setHasSavedCheckpoint(true);
        setCheckpointFingerprint(savedCp.novelFingerprint);
        setMode(savedCp.mode || 'self_audit');
        setRounds(savedCp.rounds);
        setFocusAreas(savedCp.focusAreas.length > 0 ? savedCp.focusAreas : focusAreas);
        if (savedCp.upstreamFocusHints && savedCp.upstreamFocusHints.length > 0) {
          setUpstreamFocusHints(savedCp.upstreamFocusHints);
        }
        setScope(savedCp.scope);
        setStartChapter(savedCp.startChapter);
        setEndChapter(savedCp.endChapter);
        if (savedCp.customDirective) setCustomDirective(savedCp.customDirective);
        if (savedCp.externalReportText) setExternalReportText(savedCp.externalReportText);
        setModel(savedCp.model);
        setThinkingLevel(normalizeThinkingLevel(savedCp.model, savedCp.thinkingLevel));
        setLiveRounds(savedCp.completedRounds);
        setPartialOverview(savedCp.partialOverview || '');
        setPartialFindings(savedCp.partialFindings || []);
        setUpstreamChangesDone(Boolean(savedCp.upstreamChangesDone));
        setUpstreamChanges(savedCp.upstreamChanges || []);
        setChapterChanges(savedCp.chapterChanges || []);
        setCompletedChapterBatches(savedCp.completedChapterBatches || 0);
        setTotalChapterBatches(savedCp.totalChapterBatches || 0);
        setFailedModels(savedCp.failedModels || []);
        setErrorMsg(savedCp.errorMsg || '');
        setResult(null);
        setEditableChanges([]);
        setSelectedIds(new Set());
        setItemFailureReasons({});
        setLastAppliedBackup(null);
      } else {
        setHasSavedCheckpoint(cpHasProgress);
        setCheckpointFingerprint(savedCp?.novelFingerprint);
        setLiveRounds([]);
        setPartialOverview('');
        setPartialFindings([]);
        setUpstreamChangesDone(false);
        setUpstreamChanges([]);
        setChapterChanges([]);
        setCompletedChapterBatches(0);
        setTotalChapterBatches(0);
        setFailedModels([]);
        if (!initialChapterRange) {
          setEndChapter(maxChapNum);
        }
        if (
          initialCustomDirective ||
          initialMode === 'upstream_cascade' ||
          initialAuditScopeLayer === 'downstream_chapters'
        ) {
          setResult(null);
          setEditableChanges([]);
          setSelectedIds(new Set());
          setErrorMsg('');
        }
      }
    };

    const localCp = loadAuditCheckpoint(novel.id);
    applySavedCp(localCp);

    let active = true;
    void hydrateAuditCheckpoint(novel.id).then((idbCp) => {
      if (!active || !idbCp) return;
      if (!localCp || idbCp.updatedAt > localCp.updatedAt) {
        applySavedCp(idbCp);
      }
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, novel.id, initialMode, initialAuditScopeLayer, initialChapterRange?.[0], initialChapterRange?.[1], initialUpstreamHints, initialCustomDirective, initialExternalReport, defaultModel, defaultThinkingLevel]);

  const supportedLevels = useMemo(() => {
    const allowed = getModelMeta(model).supportedThinkingLevels;
    return THINKING_LEVEL_OPTIONS.filter((t) => allowed.includes(t.id));
  }, [model]);

  const strongFallbacks = useMemo(
    () =>
      pickStrongFallbackModels(model, {
        providerAvailability,
        failedModels,
        limit: 3,
      }),
    [model, providerAvailability, failedModels]
  );

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, loading, onClose]);

  if (!open) return null;

  const hasResumableProgress =
    !loading &&
    !result &&
    mode !== 'external_report' &&
    (liveRounds.length > 0 ||
      upstreamChangesDone ||
      completedChapterBatches > 0 ||
      partialFindings.length > 0);

  const resumeStageSummary = (() => {
    if (upstreamChangesDone && totalChapterBatches > 0) {
      return `已保留 L1–L4 上游定案（${upstreamChanges.length}项）及 ${completedChapterBatches}/${totalChapterBatches} 批章节补丁`;
    }
    if (upstreamChangesDone) {
      return `已保留 L1–L4 上游定案（${upstreamChanges.length}项）与 ${partialFindings.length} 项诊断`;
    }
    if (liveRounds.length > 0) {
      return `已保留前 ${liveRounds.length}/${rounds} 轮诊断纪要`;
    }
    return '';
  })();

  const resumeButtonLabel = (() => {
    if (
      upstreamChangesDone &&
      totalChapterBatches > 0 &&
      completedChapterBatches < totalChapterBatches
    ) {
      return `从第 ${completedChapterBatches + 1}/${totalChapterBatches} 批章节续跑`;
    }
    if (upstreamChangesDone) {
      return '接续生成下游章节补丁';
    }
    if (liveRounds.length >= rounds) {
      return '接续生成上游定案与补丁';
    }
    return `从第 ${liveRounds.length + 1} 轮断点续跑`;
  })();

  const handleToggleSkill = (skillId: string) => {
    if (onToggleMountSkill) {
      onToggleMountSkill(skillId);
      return;
    }
    setLocalSkillIds((prev) =>
      prev.includes(skillId) ? prev.filter((id) => id !== skillId) : [...prev, skillId]
    );
  };

  const handleSetSkillIds = (ids: string[]) => {
    if (onSetMountedSkillIds) {
      onSetMountedSkillIds(ids);
      return;
    }
    setLocalSkillIds(ids);
  };

  const handleRecommendSkills = async () => {
    setSkillRecLoading(true);
    try {
      const res = await api.recommendSkills({
        taskType: 'review',
        model: lightUtilityModel,
        novel: {
          title: novel.title,
          categoryLine: novel.categoryLine,
          platform: novel.platform,
          coreConflict: novel.coreConflict,
          goldenFinger: novel.goldenFinger,
          synopsis: novel.synopsis,
          worldRules: novel.worldRules,
        },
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
      setSkillRec(res);
      if (res.recommendedSkillIds.length > 0) {
        handleSetSkillIds(res.recommendedSkillIds);
        notify(`已匹配 ${res.recommendedSkillIds.length} 枚审修 Skill`, 'success');
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Skill 推荐失败', 'error');
    } finally {
      setSkillRecLoading(false);
    }
  };

  const toggleFocus = (id: string) => {
    setFocusAreas((prev) =>
      prev.includes(id)
        ? prev.length > 1
          ? prev.filter((x) => x !== id)
          : prev
        : [...prev, id]
    );
  };

  const toggleUpstreamHint = (id: string) => {
    setUpstreamFocusHints((prev) =>
      prev.includes(id)
        ? prev.length > 1
          ? prev.filter((x) => x !== id)
          : prev
        : [...prev, id]
    );
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleDiscardCheckpoint = () => {
    clearAuditCheckpoint(novel.id);
    setHasSavedCheckpoint(false);
    setCheckpointFingerprint(undefined);
    setLiveRounds([]);
    setLiveRoundInfo(null);
    setLiveProgress(null);
    setPartialOverview('');
    setPartialFindings([]);
    setUpstreamChangesDone(false);
    setUpstreamChanges([]);
    setChapterChanges([]);
    setCompletedChapterBatches(0);
    setTotalChapterBatches(0);
    setFailedModels([]);
    setErrorMsg('');
    setResult(null);
    setResultFingerprint(undefined);
    setEditableChanges([]);
    setSelectedIds(new Set());
    notify('已清空上次自审断点，可重新开始', 'info');
  };

  const applyCheckpointParamsOnly = (savedCp: NonNullable<ReturnType<typeof loadAuditCheckpoint>>) => {
    setMode(savedCp.mode || 'self_audit');
    setRounds(savedCp.rounds);
    setFocusAreas(savedCp.focusAreas.length > 0 ? savedCp.focusAreas : focusAreas);
    if (savedCp.upstreamFocusHints && savedCp.upstreamFocusHints.length > 0) {
      setUpstreamFocusHints(savedCp.upstreamFocusHints);
    }
    setScope(savedCp.scope);
    setStartChapter(savedCp.startChapter);
    setEndChapter(savedCp.endChapter);
    setCustomDirective(savedCp.customDirective || '');
    setExternalReportText(savedCp.externalReportText || '');
    setModel(savedCp.model);
    setThinkingLevel(normalizeThinkingLevel(savedCp.model, savedCp.thinkingLevel));
  };

  const handleRestoreCheckpoint = (paramsOnly = false) => {
    const savedCp = loadAuditCheckpoint(novel.id);
    if (
      !savedCp ||
      (savedCp.completedRounds.length === 0 &&
        !savedCp.upstreamChangesDone &&
        (savedCp.completedChapterBatches ?? 0) === 0)
    ) {
      notify('未找到可恢复的自审断点', 'info');
      return;
    }
    applyCheckpointParamsOnly(savedCp);
    if (paramsOnly) {
      setCheckpointFingerprint(undefined);
      setLiveRounds([]);
      setPartialOverview('');
      setPartialFindings([]);
      setUpstreamChangesDone(false);
      setUpstreamChanges([]);
      setChapterChanges([]);
      setCompletedChapterBatches(0);
      setTotalChapterBatches(0);
      setFailedModels([]);
      setErrorMsg('');
      setResult(null);
      notify('已恢复审查参数并丢弃旧版本中间结果，请点击「启动深度自审」按最新稿重跑', 'info');
      return;
    }
    setCheckpointFingerprint(savedCp.novelFingerprint);
    setLiveRounds(savedCp.completedRounds);
    setPartialOverview(savedCp.partialOverview || '');
    setPartialFindings(savedCp.partialFindings || []);
    setUpstreamChangesDone(Boolean(savedCp.upstreamChangesDone));
    setUpstreamChanges(savedCp.upstreamChanges || []);
    setChapterChanges(savedCp.chapterChanges || []);
    setCompletedChapterBatches(savedCp.completedChapterBatches || 0);
    setTotalChapterBatches(savedCp.totalChapterBatches || 0);
    setFailedModels(savedCp.failedModels || []);
    setErrorMsg(savedCp.errorMsg || '');
    setResult(null);
    const staleWarn =
      savedCp.novelFingerprint && savedCp.novelFingerprint !== currentNovelFingerprint;
    notify(
      staleWarn
        ? '已加载断点，但检测到当前书稿相对断点时已改动，建议按最新稿重审'
        : savedCp.upstreamChangesDone
          ? `已恢复断点存档（L1–L4 上游补丁已完成，已完 ${savedCp.completedChapterBatches || 0}/${savedCp.totalChapterBatches || '?'} 批章节）`
          : `已恢复第 ${savedCp.completedRounds.length} 轮自审存档，可直接续跑`,
      staleWarn ? 'info' : 'success'
    );
  };

  const handleCopyMinutes = async () => {
    const roundsToExport = result?.rounds || liveRounds;
    if (roundsToExport.length === 0) return;
    const md = exportAuditRoundsMarkdown(novel.title, roundsToExport, errorMsg || undefined);
    try {
      await navigator.clipboard.writeText(md);
      notify('已复制已完成轮次纪要（Markdown）', 'success');
    } catch {
      notify('复制失败，请使用「下载 MD」保存', 'error');
    }
  };

  const handleDownloadMinutes = () => {
    const roundsToExport = result?.rounds || liveRounds;
    if (roundsToExport.length === 0) return;
    const md = exportAuditRoundsMarkdown(novel.title, roundsToExport, errorMsg || undefined);
    const safeTitle = (novel.title || '未命名作品').replace(/[\\/:*?"<>|]/g, '_');
    downloadTextFile(`${safeTitle}_多轮自审纪要.md`, md);
    notify('已导出已完成轮次纪要 Markdown 文件', 'success');
  };

  const handleRun = async (opts?: { resume?: boolean; overrideModel?: FreeModelId }) => {
    if (mode === 'external_report' && !externalReportText.trim()) {
      notify('请先粘贴外部 AI 审查报告或责编修改意见', 'info');
      return;
    }

    const activeModel = opts?.overrideModel || model;
    const activeThinking = normalizeThinkingLevel(
      activeModel,
      opts?.overrideModel ? 'auto' : thinkingLevel
    );
    if (opts?.overrideModel) {
      setModel(activeModel);
      setThinkingLevel(activeThinking);
    }

    const canResumeState =
      Boolean(opts?.resume) &&
      mode !== 'external_report' &&
      (liveRounds.length > 0 ||
        upstreamChangesDone ||
        completedChapterBatches > 0 ||
        partialFindings.length > 0);
    const seedRounds: MultiRoundAuditRound[] = canResumeState ? [...liveRounds] : [];
    const collectedRoundsRef = { current: [...seedRounds] };

    const persistCheckpointNow = (
      failedRoundNum: number,
      errText: string,
      nextFailedModels: FreeModelId[] = failedModelsRef.current
    ) => {
      if (mode === 'external_report') return;
      const doneCount = collectedRoundsRef.current.length;
      if (
        doneCount === 0 &&
        !upstreamChangesDoneRef.current &&
        completedChapterBatchesRef.current === 0
      ) {
        return;
      }
      const cpFp = computeNovelFingerprint(novel);
      saveAuditCheckpoint({
        novelId: novel.id,
        novelFingerprint: cpFp,
        mode,
        rounds,
        focusAreas,
        upstreamFocusHints,
        scope,
        startChapter,
        endChapter,
        customDirective,
        externalReportText,
        model: activeModel,
        thinkingLevel: activeThinking,
        completedRounds: collectedRoundsRef.current,
        failedRound: failedRoundNum,
        partialOverview: partialOverviewRef.current,
        partialFindings: partialFindingsRef.current,
        upstreamChangesDone: upstreamChangesDoneRef.current,
        upstreamChanges: upstreamChangesRef.current,
        chapterChanges: chapterChangesRef.current,
        completedChapterBatches: completedChapterBatchesRef.current,
        totalChapterBatches: totalChapterBatchesRef.current,
        failedModels: nextFailedModels,
        errorMsg: errText,
        updatedAt: Date.now(),
      });
      setCheckpointFingerprint(cpFp);
      setHasSavedCheckpoint(true);
    };

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const taskId = uid('task');
    activeTaskIdRef.current = taskId;
    const startedAt = Date.now();
    let capturedUsage: TokenUsageInfo | undefined;
    let firstRoundMs: number | undefined;
    const startRoundNo = canResumeState ? Math.min(rounds, seedRounds.length + 1) : 1;

    setLoading(true);
    setErrorMsg('');
    setLiveProgress(null);
    setLiveRoundInfo({
      round: startRoundNo,
      totalRounds: rounds,
      focus: canResumeState
        ? upstreamChangesDone
          ? `接续 L5 章节补丁第 ${completedChapterBatches + 1} 批`
          : '从断点接续自上而下审查'
        : mode === 'upstream_cascade'
          ? '上游真值锚定与波及扫描初始化'
          : '正在初始化上下文',
    });
    if (!canResumeState) {
      setLiveRounds([]);
      setTotalUsage(null);
      setPartialOverview('');
      setPartialFindings([]);
      setUpstreamChangesDone(false);
      setUpstreamChanges([]);
      setChapterChanges([]);
      setCompletedChapterBatches(0);
      setTotalChapterBatches(0);
      setFailedModels([]);
      partialOverviewRef.current = '';
      partialFindingsRef.current = [];
      upstreamChangesDoneRef.current = false;
      upstreamChangesRef.current = [];
      chapterChangesRef.current = [];
      completedChapterBatchesRef.current = 0;
      totalChapterBatchesRef.current = 0;
      failedModelsRef.current = [];
      setResult(null);
      setEditableChanges([]);
      setSelectedIds(new Set());
      clearAuditCheckpoint(novel.id);
      setHasSavedCheckpoint(false);
    } else {
      setResult(null);
    }

    startGenerationTask(
      {
        id: taskId,
        kind: 'assistant',
        title:
          mode === 'external_report'
            ? `外部报告全书联改 · ${novel.title}`
            : mode === 'upstream_cascade'
              ? `上游变更下游波及巡检 · ${novel.title}`
              : canResumeState
                ? `断点续跑第 ${startRoundNo}/${rounds} 轮自审 · ${novel.title}`
                : `全书 ${rounds} 轮 AI 自审 · ${novel.title}`,
        novelId: novel.id,
        novelTitle: novel.title,
        chapterId: null,
        chapterNumber: null,
        chapterTitle: '',
        model: activeModel,
        stageLabel:
          mode === 'external_report'
            ? '解析外部报告中'
            : canResumeState && upstreamChangesDone
              ? `接续章节批 ${completedChapterBatches + 1}/${Math.max(1, totalChapterBatches)}`
              : `第 ${startRoundNo}/${rounds} 轮自审`,
        outputText: seedRounds[seedRounds.length - 1]?.summary || '',
      },
      ctrl
    );

    const mountedSkills = skills
      .filter((s) => mountedSkillIds.includes(s.id))
      .map((s) => ({ name: s.name, instruction: s.instruction }));

    try {
      const res = await api.multiRoundAudit(
        {
          mode,
          rounds,
          focusAreas,
          upstreamFocusHints: mode === 'upstream_cascade' ? upstreamFocusHints : undefined,
          externalReportText: mode === 'external_report' ? externalReportText : undefined,
          customDirective: customDirective.trim() || undefined,
          scope,
          startChapter,
          endChapter,
          mountedSkills,
          priorRounds: canResumeState ? seedRounds : undefined,
          resumeState: canResumeState
            ? {
                partialOverview: partialOverviewRef.current || undefined,
                partialFindings:
                  partialFindingsRef.current.length > 0 ? partialFindingsRef.current : undefined,
                upstreamChangesDone: upstreamChangesDoneRef.current,
                upstreamChanges:
                  upstreamChangesRef.current.length > 0 ? upstreamChangesRef.current : undefined,
                chapterChanges:
                  chapterChangesRef.current.length > 0 ? chapterChangesRef.current : undefined,
                completedChapterBatches: completedChapterBatchesRef.current,
              }
            : undefined,
          novel: {
            title: novel.title,
            categoryLine: novel.categoryLine,
            platform: novel.platform,
            tagline: novel.tagline,
            synopsis: novel.synopsis,
            goldenFinger: novel.goldenFinger,
            coreConflict: novel.coreConflict,
            worldRules: novel.worldRules,
            powerHierarchy: novel.powerHierarchy,
            protagonistIdentity: novel.protagonistProfile?.identity || '',
            upgradePath: novel.protagonistProfile?.upgradePath || '',
            masterOutline: novel.masterOutline,
          },
          volumes: novel.volumes.map((v) => ({
            title: v.title,
            arc: v.arc,
            chapterCount: v.chapters.length,
          })),
          chapters: allChapters.map((c) => ({
            chapterNumber: c.chapterNumber,
            title: c.title,
            outline: c.outline,
            summary: c.summary,
            excerpt: c.content ? c.content.slice(0, 400) : '',
          })),
          worldBible: novel.worldBible.map((b) => ({
            category: b.category,
            name: b.name,
            description: b.description,
            status: b.status,
            firstChapter: b.firstChapter,
            targetPayoff: b.targetPayoff,
            resolved: b.resolved,
          })),
          model: activeModel,
          thinkingLevel: activeThinking,
          strictModel,
          chapterBatchSize: 6,
          auditScopeLayer,
        },
        {
          onRoundStart: (info) => {
            setLiveRoundInfo(info);
            setLiveProgress(null);
            updateGenerationTaskCheckpoint(taskId, {
              stageLabel: `第 ${info.round}/${info.totalRounds} 轮 · ${formatCleanRoundTitle(info.round, info.focus).replace(/^第 \d+ 轮 · /, '')}`,
            });
          },
          onProgress: (info) => {
            setLiveProgress(info);
          },
          onRoundDone: (r) => {
            if (firstRoundMs === undefined) {
              firstRoundMs = Date.now() - startedAt;
            }
            const nextList = [
              ...collectedRoundsRef.current.filter((item) => item.round !== r.round),
              r,
            ].sort((a, b) => a.round - b.round);
            collectedRoundsRef.current = nextList;
            setLiveRounds(nextList);
            persistCheckpointNow(Math.min(rounds, nextList.length + 1), '');
            updateGenerationTaskCheckpoint(taskId, {
              firstTokenMs: firstRoundMs,
              outputText: r.summary,
            });
          },
          onStagePatchDone: (info) => {
            if (info.stage === 'upstream_patches') {
              const nextOv = info.overview || '';
              const nextFindings = info.findings || [];
              const nextUp = info.changes || [];
              const totalBatches = info.totalChapterBatches ?? 0;
              partialOverviewRef.current = nextOv;
              partialFindingsRef.current = nextFindings;
              upstreamChangesDoneRef.current = true;
              upstreamChangesRef.current = nextUp;
              totalChapterBatchesRef.current = totalBatches;
              setPartialOverview(nextOv);
              setPartialFindings(nextFindings);
              setUpstreamChangesDone(true);
              setUpstreamChanges(nextUp);
              setTotalChapterBatches(totalBatches);
              persistCheckpointNow(rounds, '');
              updateGenerationTaskCheckpoint(taskId, {
                stageLabel: `已定案 L1–L4 上游补丁（${nextUp.length} 项），准备生成 ${totalBatches} 批章节补丁`,
              });
            } else if (info.stage === 'chapter_patches') {
              const nextChs = [...chapterChangesRef.current, ...(info.changes || [])];
              const doneB = info.batchIndex ?? completedChapterBatchesRef.current + 1;
              const totB = info.totalBatches ?? totalChapterBatchesRef.current;
              chapterChangesRef.current = nextChs;
              completedChapterBatchesRef.current = doneB;
              if (totB > 0) totalChapterBatchesRef.current = totB;
              setChapterChanges(nextChs);
              setCompletedChapterBatches(doneB);
              if (totB > 0) setTotalChapterBatches(totB);
              persistCheckpointNow(rounds, '');
              updateGenerationTaskCheckpoint(taskId, {
                stageLabel: `已生成第 ${doneB}/${Math.max(1, totB)} 批章节补丁（${nextChs.length} 项）`,
              });
            }
          },
          onUsage: (u) => {
            capturedUsage = u;
            setTotalUsage(u);
            updateGenerationTaskCheckpoint(taskId, { usage: u });
          },
          onFallback: (info) => {
            updateGenerationTaskCheckpoint(taskId, {
              model: info.toModel as FreeModelId,
              stageLabel: `已自动降级至 ${info.toModel} 继续审校`,
            });
          },
        },
        ctrl.signal
      );

      setResult(res);
      setResultFingerprint(currentNovelFingerprint);
      setCheckpointFingerprint(undefined);
      const returnedChanges = res.changes || [];
      setEditableChanges(returnedChanges);
      // Never auto-check risky structural directory mutations by default
      const safeDefaultIds = returnedChanges
        .filter((c) => {
          if (c.target === 'volume' && c.action === 'add') return false;
          if (c.target === 'master_outline' && c.action === 'update') return false;
          return true;
        })
        .map((c) => c.id);
      setSelectedIds(new Set(safeDefaultIds));
      setResultTab((res.changes || []).length > 0 ? 'changes' : 'findings');
      clearAuditCheckpoint(novel.id);
      setHasSavedCheckpoint(false);
      setLiveProgress(null);

      finishGenerationTask(taskId, 'completed', {
        outputText: res.overview,
        stageLabel: `已完成 · ${res.findings.length} 项诊断 / ${res.changes.length} 项补丁`,
        firstTokenMs: firstRoundMs,
        usage: res.totalUsage || capturedUsage,
      });
      notify(
        `审查完成：发现 ${res.findings.length} 处问题，已生成 ${res.changes.length} 项自上而下联动修正补丁`,
        'success'
      );
    } catch (err) {
      const e = err as Error & { diagnostic?: TaskDiagnosticInfo };
      const doneRounds = collectedRoundsRef.current;
      const failedRoundNum = Math.min(rounds, doneRounds.length + 1);
      const stageDesc =
        upstreamChangesDoneRef.current && totalChapterBatchesRef.current > 0
          ? `已保留 L1–L4 上游补丁及 ${completedChapterBatchesRef.current}/${totalChapterBatchesRef.current} 批章节补丁`
          : upstreamChangesDoneRef.current
            ? `已保留 L1–L4 上游补丁与诊断总表`
            : doneRounds.length > 0
              ? `已完成的 ${doneRounds.length} 轮产物已自动存档`
              : '';

      if (e.name === 'AbortError' || ctrl.signal.aborted) {
        const hasAnyDone =
          doneRounds.length > 0 ||
          upstreamChangesDoneRef.current ||
          completedChapterBatchesRef.current > 0;
        if (mode !== 'external_report' && hasAnyDone) {
          const msg = `已在当前阶段手动暂停（${stageDesc}），可随时从断点精确续跑。`;
          setErrorMsg(msg);
          persistCheckpointNow(failedRoundNum, msg);
        }
        finishGenerationTask(taskId, 'stopped', {
          stageLabel: hasAnyDone ? `已暂停 · ${stageDesc}` : '已手动中止',
          usage: capturedUsage,
        });
        notify(
          hasAnyDone ? `已暂停，${stageDesc}，可随时续跑` : '已停止多轮自审',
          'info'
        );
      } else {
        const nextFailed = Array.from(new Set<FreeModelId>([...failedModelsRef.current, activeModel]));
        failedModelsRef.current = nextFailed;
        setFailedModels(nextFailed);

        const msg = formatFriendlyTaskError(e, {
          round: failedRoundNum,
          totalRounds: rounds,
          completedRounds: doneRounds.length,
          stepLabel: upstreamChangesDoneRef.current
            ? `L5 第 ${completedChapterBatchesRef.current + 1}/${Math.max(1, totalChapterBatchesRef.current)} 批章节补丁`
            : undefined,
          stageSummary: stageDesc || undefined,
        });
        setErrorMsg(msg);
        persistCheckpointNow(failedRoundNum, msg, nextFailed);
        finishGenerationTask(taskId, 'error', {
          errorMessage: msg,
          usage: capturedUsage,
          diagnostic: e.diagnostic || classifyTaskError(msg),
        });
      }
    } finally {
      setLoading(false);
      setLiveProgress(null);
      abortRef.current = null;
      if (activeTaskIdRef.current === taskId) {
        activeTaskIdRef.current = null;
      }
    }
  };

  const handleApplyChanges = () => {
    const chosen = editableChanges.filter((c) => selectedIds.has(c.id));
    if (chosen.length === 0) {
      notify('请至少勾选一项要应用的联动修正补丁', 'info');
      return;
    }
    const label =
      mode === 'external_report'
        ? `外部报告全书联改（${chosen.length}项）`
        : mode === 'upstream_cascade'
          ? `上游变更下游巡检联改（${chosen.length}项）`
          : `${rounds}轮AI自审全书联改（${chosen.length}项）`;
    const preApplySnapshot = JSON.parse(JSON.stringify(novel)) as Novel;
    saveNovelSnapshot(novel, label);
    const {
      nextNovel,
      appliedCount,
      missingIds,
      staleIds,
      ambiguousIds,
      failedItems,
      summaryLines,
    } = applySyncedChangesToNovel(novel, chosen);
    if (appliedCount === 0) {
      const reasonMap: Record<string, string> = {};
      for (const f of failedItems) reasonMap[f.id] = f.reason;
      setItemFailureReasons(reasonMap);
      const firstReason = failedItems[0]?.reason ? `（${failedItems[0].reason}）` : '';
      notify(`勾选的 ${chosen.length} 项补丁均未命中有效目标${firstReason}，请查看各卡片红框原因或微调后重试`, 'error');
      return;
    }
    onApplyNovelChanges(nextNovel, summaryLines, label);
    if (failedItems.length > 0) {
      const failedIdSet = new Set(failedItems.map((f) => f.id));
      const reasonMap: Record<string, string> = {};
      for (const f of failedItems) reasonMap[f.id] = f.reason;
      setItemFailureReasons(reasonMap);
      setLastAppliedBackup({ preNovel: preApplySnapshot, appliedCount, label });
      const breakdown = [
        staleIds.length ? `过期版本 ${staleIds.length}` : '',
        missingIds.length ? `目标缺失 ${missingIds.length}` : '',
        ambiguousIds.length ? `定位歧义 ${ambiguousIds.length}` : '',
      ]
        .filter(Boolean)
        .join('、');
      const preview = failedItems
        .slice(0, 2)
        .map((f) => `${f.title}：${f.reason}`)
        .join('；');
      setEditableChanges((prev) => prev.filter((c) => failedIdSet.has(c.id)));
      setSelectedIds(failedIdSet);
      notify(
        `已成功应用 ${appliedCount} 项，另有 ${failedItems.length} 项未应用已保留（${breakdown ? `${breakdown} · ` : ''}${preview}）`,
        'error'
      );
      return;
    }
    setItemFailureReasons({});
    onClose();
  };

  const handleRollbackLastAuditApply = () => {
    if (!lastAppliedBackup) return;
    const restored: Novel = {
      ...lastAppliedBackup.preNovel,
      revision: (novel.revision ?? 0) + 1,
      lastEditSource: 'rollback',
      updatedAt: Date.now(),
    };
    onApplyNovelChanges(restored, [`撤销 ${lastAppliedBackup.label}`], `撤销联改`);
    setLastAppliedBackup(null);
    notify(`已撤销上次已应用的 ${lastAppliedBackup.appliedCount} 项联改`, 'success');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-6 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-5 w-5 shrink-0 text-accent" />
              <h2 className="text-base font-bold text-[var(--text-primary)]">
                全书多轮 AI 自审与外部报告联动改写
              </h2>
              {focusTitle && (
                <span className="text-xs font-semibold text-accent">· {focusTitle}</span>
              )}
            </div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              同步扫描全书总纲、分卷卷纲、章节细纲与六维设定库；无论自审修复 BUG 还是导入外部报告，皆生成跨设定联动补丁并自动存档可回退。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-muted)] disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Switcher & Model Config */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface-muted)]/35 px-6 py-3">
          <div className="inline-flex flex-wrap rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-1">
            <button
              type="button"
              disabled={loading}
              onClick={() => setMode('self_audit')}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                mode === 'self_audit'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI 多轮递进自审
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => setMode('upstream_cascade')}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                mode === 'upstream_cascade'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <GitBranch className="h-3.5 w-3.5" />
              上游变更下游巡检
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => setMode('external_report')}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                mode === 'external_report'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              粘贴外部报告联改
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={model}
              onChange={(e) => {
                const m = e.target.value as FreeModelId;
                setModel(m);
                setThinkingLevel((p) => normalizeThinkingLevel(m, p));
              }}
              disabled={loading}
              className="focus-accent max-w-[220px] truncate rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs sm:max-w-[250px]"
            >
              {FREE_MODEL_OPTIONS.map((m) => (
                <option key={m.id} value={m.id}>
                  {formatModelOptionLabel(m.id, recommendedModel || defaultModel)}
                </option>
              ))}
            </select>
            <select
              value={thinkingLevel}
              onChange={(e) => setThinkingLevel(e.target.value as ThinkingLevelOption)}
              disabled={loading}
              className="focus-accent max-w-[140px] truncate rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs"
            >
              {supportedLevels.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        {model === 'gemini-3.5-flash-lite' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-6 py-2 text-[11px] text-amber-800 dark:text-amber-200">
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              提示：Flash Lite 为轻任务极速模型，用于全书多轮逻辑审校容易误报漏改；建议切换高能力推理模型后再开始。
            </span>
            {strongFallbacks[0] && (
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  const target = strongFallbacks[0];
                  setModel(target);
                  setThinkingLevel((p) => normalizeThinkingLevel(target, p));
                }}
                className="font-semibold underline hover:opacity-80 whitespace-nowrap"
              >
                切至 {getModelMeta(strongFallbacks[0]).shortLabel}
              </button>
            )}
          </div>
        )}

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {hasSavedCheckpoint &&
            !loading &&
            !result &&
            liveRounds.length === 0 &&
            !upstreamChangesDone &&
            completedChapterBatches === 0 && (
            <div className="tint-warn flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs">
              <div className="flex items-start gap-2">
                <History className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-medium">
                    检测到本书有未完成的多轮自审断点存档，可直接恢复并继续执行。
                  </p>
                  {checkpointStale && (
                    <p className="mt-1 text-[11px] text-amber-800 dark:text-amber-300">
                      注意：作品内容在保存断点后已被修改，建议「仅恢复参数并按最新稿重开」，避免补丁与新版冲突。
                    </p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {checkpointStale && (
                  <button
                    type="button"
                    onClick={() => handleRestoreCheckpoint(true)}
                    className="btn-accent inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap"
                  >
                    <Play className="h-3.5 w-3.5" />
                    仅恢复参数按新稿重审
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleRestoreCheckpoint(false)}
                  className={`${
                    checkpointStale
                      ? 'rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--text-primary)]'
                      : 'btn-accent'
                  } inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap`}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {checkpointStale ? '仍恢复旧断点' : '恢复断点存档'}
                </button>
                <button
                  type="button"
                  onClick={handleDiscardCheckpoint}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap"
                >
                  丢弃
                </button>
              </div>
            </div>
          )}

          {hasResumableProgress && checkpointStale && !loading && (
            <div className="tint-warn flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs">
              <span>
                版本提示：当前正在恢复的断点生成于上一版书稿，直接续跑可能因章节改动导致部分补丁校验跳过。
              </span>
              <button
                type="button"
                onClick={() => {
                  clearAuditCheckpoint(novel.id);
                  setCheckpointFingerprint(undefined);
                  void handleRun({ resume: false });
                }}
                className="btn-accent rounded-lg px-3 py-1 text-[11px] font-semibold whitespace-nowrap shrink-0"
              >
                按当前最新稿重开
              </button>
            </div>
          )}
          {/* Configuration panel */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 space-y-4">
            {auditScopeLayer === 'downstream_chapters' ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/30 bg-[var(--accent-soft)]/50 px-3 py-2 text-xs text-[var(--text-primary)]">
                <span className="font-semibold text-accent">
                  卷内上下游自审模式：已锁定 L1–L4（档案 / 设定 / 总纲 / 卷纲）为只读真值基准
                </span>
                <span className="font-num text-[11px] text-[var(--text-secondary)]">
                  仅审校并每 6 章分段产出第 {startChapter}–{endChapter} 章细纲联动补丁（绝不触碰总纲目录）
                </span>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs">
                <span className="font-semibold text-[var(--text-primary)]">补丁落点深度</span>
                <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-0.5">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => setAuditScopeLayer('upstream_only')}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                      auditScopeLayer === 'upstream_only'
                        ? 'bg-[var(--accent)] text-white font-semibold'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    仅到分卷卷纲 L1–L4（推荐·不改细纲）
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => setAuditScopeLayer('full_pipeline')}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                      auditScopeLayer === 'full_pipeline'
                        ? 'bg-[var(--accent)] text-white font-semibold'
                        : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    连带生成章节细纲 L5
                  </button>
                </div>
              </div>
            )}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="space-y-2 lg:col-span-5">
                <label className="block text-xs font-semibold text-[var(--text-primary)]">
                  扫描范围（当前共 {allChapters.length} 章 · {novel.worldBible.length} 条设定）
                </label>
                <div className="flex flex-wrap gap-2">
                  {[
                    { id: 'outlines_and_bible', label: '全书大纲 + 细纲 + 设定库' },
                    { id: 'full_book', label: '含章节正文节选深度扫' },
                    { id: 'chapter_range', label: '指定章序区间' },
                  ].map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      disabled={loading}
                      onClick={() =>
                        setScope(s.id as 'outlines_and_bible' | 'full_book' | 'chapter_range')
                      }
                      className={`whitespace-nowrap shrink-0 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                        scope === s.id
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-accent font-semibold'
                          : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
                {scope === 'chapter_range' && (
                  <div className="flex items-center gap-2 pt-1 text-xs">
                    <span>第</span>
                    <input
                      type="number"
                      min={1}
                      value={startChapter}
                      onChange={(e) => setStartChapter(Math.max(1, Number(e.target.value) || 1))}
                      className="focus-accent font-num w-20 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-1 text-xs"
                    />
                    <span>至</span>
                    <input
                      type="number"
                      min={startChapter}
                      value={endChapter}
                      onChange={(e) =>
                        setEndChapter(Math.max(startChapter, Number(e.target.value) || startChapter))
                      }
                      className="focus-accent font-num w-20 rounded border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-1 text-xs"
                    />
                    <span>章</span>
                  </div>
                )}
              </div>

              {mode === 'external_report' ? (
                <div className="space-y-1.5 lg:col-span-7">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-[var(--text-primary)]">
                      粘贴外部 AI 审查报告 / 责编审稿意见原文
                    </label>
                    <span className="font-num text-[11px] text-[var(--text-muted)]">
                      {externalReportText.length} 字
                    </span>
                  </div>
                  <textarea
                    rows={5}
                    value={externalReportText}
                    onChange={(e) => setExternalReportText(e.target.value)}
                    disabled={loading}
                    placeholder="把 Claude / GPT / Gemini 或人工责编发来的整段修改建议、BUG 列表、设定重构意见直接粘贴到这里，系统会自动按 L1→L5 从上至下产出联动补丁……"
                    className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] p-2.5 text-xs leading-relaxed"
                  />
                </div>
              ) : (
                <div className="space-y-2.5 lg:col-span-7">
                  {mode === 'upstream_cascade' && (
                    <div className="space-y-1.5 rounded-lg border border-accent/25 bg-[var(--accent-soft)]/35 p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-accent">
                          锚定我刚改动过的上游模块（以此为真值，严格 L1→L5 向下逐层核对波及项）
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {UPSTREAM_FOCUS_OPTIONS.map((opt) => {
                          const active = upstreamFocusHints.includes(opt.id);
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={loading}
                              onClick={() => toggleUpstreamHint(opt.id)}
                              className={`inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border px-2 py-1 text-[11px] ${
                                active
                                  ? 'border-[var(--accent)] bg-[var(--surface-elevated)] text-accent font-semibold'
                                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                              }`}
                            >
                              {active && <Check className="h-3 w-3" />}
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-[var(--text-primary)]">
                      {mode === 'upstream_cascade' ? '巡检深度与排查重点' : '自审轮数与审查重点'}
                    </label>
                    <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface)] p-0.5">
                      {([1, 2, 3] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          disabled={loading}
                          onClick={() => setRounds(r)}
                          className={`font-num whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-[11px] font-medium ${
                            rounds === r
                              ? 'bg-[var(--accent)] text-white font-semibold'
                              : 'text-[var(--text-secondary)]'
                          }`}
                        >
                          {r === 1 ? '1 轮直出（推荐·快）' : r === 2 ? '2 轮精巡' : '3 轮闭环深改'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px]">
                    <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-[var(--text-primary)]">
                      <input
                        type="checkbox"
                        checked={strictModel}
                        disabled={loading}
                        onChange={(e) => setStrictModel(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[var(--accent)]"
                      />
                      锁死所选模型（超时止损，绝不自动降级弱模型）
                    </label>
                    <span className="text-[var(--text-muted)]">
                      L5 细纲每 6 章分段产出
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {FOCUS_OPTIONS.map((f) => {
                      const active = focusAreas.includes(f.id);
                      return (
                        <button
                          key={f.id}
                          type="button"
                          disabled={loading}
                          onClick={() => toggleFocus(f.id)}
                          className={`inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-lg border px-2.5 py-1 text-[11px] ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-accent font-medium'
                              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                          }`}
                        >
                          {active && <Check className="h-3 w-3" />}
                          {f.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {skills.length > 0 && (
              <SkillMountBar
                compact
                title="审修规则挂载 Skill"
                skills={skills}
                preferredStages={['outline', 'plot', 'worldview', 'character']}
                mountedIds={mountedSkillIds}
                onToggle={handleToggleSkill}
                onSetMountedIds={handleSetSkillIds}
                recommendation={skillRec}
                recommendLoading={skillRecLoading}
                onTriggerRecommend={handleRecommendSkills}
                onOpenSkillLibrary={onOpenSkillLibrary}
                onResetSkillToDefault={onResetSkillToDefault}
              />
            )}

            <div className="flex flex-wrap items-center gap-3">
              <input
                type="text"
                value={customDirective}
                onChange={(e) => setCustomDirective(e.target.value)}
                disabled={loading}
                placeholder="补充约束或优先保底要求（可选，如：保留第3章核心反转；某角色必须在第一卷末离场，不得强行洗白）"
                className="focus-accent min-w-[260px] flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-xs"
              />
              {loading ? (
                <button
                  type="button"
                  onClick={handleStop}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300"
                >
                  <Square className="h-3.5 w-3.5" />
                  停止审查
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {hasResumableProgress && (
                    <button
                      type="button"
                      onClick={() => handleRun({ resume: true })}
                      className="btn-accent inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-4 py-2 text-xs font-semibold"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {resumeButtonLabel}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleRun({ resume: false })}
                    className={`${
                      hasResumableProgress
                        ? 'rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        : 'btn-accent rounded-lg px-5 py-2 text-xs font-semibold'
                    } inline-flex items-center gap-1.5 whitespace-nowrap shrink-0`}
                  >
                    <Play className="h-3.5 w-3.5" />
                    {mode === 'external_report'
                      ? '解析报告并生成全书补丁'
                      : hasResumableProgress
                        ? '重新开始'
                        : mode === 'upstream_cascade'
                          ? '启动自上而下波及巡检'
                          : `启动 ${rounds} 轮深度自审`}
                  </button>
                </div>
              )}
            </div>
          </div>

          {errorMsg && (
            <div className="tint-danger space-y-2.5 rounded-xl border px-4 py-3 text-xs">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-1">
                  <div className="leading-relaxed">{errorMsg}</div>
                  {resumeStageSummary && (
                    <div className="font-num text-[11px] opacity-85">
                      当前存档：{resumeStageSummary}（在上方更换任何模型后也可点断点续跑）
                    </div>
                  )}
                  {checkpointStale && hasResumableProgress && (
                    <div className="text-[11px] font-medium text-amber-800 dark:text-amber-200">
                      注意：作品内容自上次保存断点后已发生修改，续跑生成的结果与最新章节可能存在偏差，建议核实或点「重新开始」。
                    </div>
                  )}
                </div>
              </div>
              {!loading && (hasResumableProgress || strongFallbacks.length > 0) && (
                <div className="flex flex-wrap items-center gap-2 pl-6">
                  {hasResumableProgress && (
                    <button
                      type="button"
                      onClick={() => handleRun({ resume: true })}
                      className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {resumeButtonLabel}
                    </button>
                  )}
                  {strongFallbacks.map((mId, idx) => {
                    const shortLabel = getModelMeta(mId).label.split('（')[0];
                    return (
                      <button
                        key={mId}
                        type="button"
                        onClick={() =>
                          handleRun({ resume: hasResumableProgress, overrideModel: mId })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-accent whitespace-nowrap shrink-0"
                        title={`切换至高能力强模型 ${getModelMeta(mId).label} ${hasResumableProgress ? '从断点接续' : '重新发起'}`}
                      >
                        <Zap className="h-3.5 w-3.5 text-accent" />
                        {idx === 0 ? '推荐换 ' : '换 '}
                        {shortLabel}
                        {hasResumableProgress ? ' 续跑' : ' 重试'}
                      </button>
                    );
                  })}
                  {liveRounds.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={handleCopyMinutes}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
                      >
                        <Copy className="h-3 w-3" />
                        复制已审纪要
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadMinutes}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
                      >
                        <Download className="h-3 w-3" />
                        下载 MD
                      </button>
                    </>
                  )}
                  {hasResumableProgress && (
                    <button
                      type="button"
                      onClick={handleDiscardCheckpoint}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="h-3 w-3" />
                      清空断点
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Live / Completed Rounds Strip */}
          {(loading || liveRounds.length > 0 || upstreamChangesDone || result) && (
            <div className="space-y-3">
              {loading && (
                <div className="space-y-2 rounded-xl border border-accent/35 bg-[var(--accent-soft)]/60 px-4 py-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                      <Loader2 className="h-4 w-4 animate-spin text-accent shrink-0" />
                      <span>
                        {liveProgress?.stage === 'chapter_patches' && liveProgress.batchRange
                          ? `正在生成 L5 下游章节补丁（第 ${liveProgress.batchRange[0]}–${liveProgress.batchRange[1]} 章 · 第 ${liveProgress.batchIndex}/${liveProgress.totalBatches} 批）`
                          : liveProgress?.stage === 'upstream_patches'
                            ? '正在收口诊断并生成 L1–L4 上游定案补丁'
                            : liveRoundInfo
                              ? `正在执行 ${formatCleanRoundTitle(liveRoundInfo.round, liveRoundInfo.focus)}（共 ${liveRoundInfo.totalRounds} 轮）`
                              : '正在初始化上下文并发送首轮审查请求……'}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 font-num text-[11px] text-[var(--text-muted)]">
                      <span>已耗时 {elapsedSec}s</span>
                      {liveProgress && liveProgress.chars > 0 && (
                        <span>
                          流式接收：{liveProgress.phase === 'thinking' ? '深度推理 ' : '已吐出 '}
                          {liveProgress.chars.toLocaleString()} 字
                        </span>
                      )}
                      {totalUsage?.totalTokens && (
                        <span>累计 Token：{totalUsage.totalTokens.toLocaleString()}</span>
                      )}
                    </div>
                  </div>
                  {liveProgress?.preview && (
                    <p className="truncate rounded-lg border border-[var(--border)]/70 bg-[var(--surface)]/75 px-2.5 py-1 font-mono text-[10px] text-[var(--text-muted)]">
                      {liveProgress.preview}
                    </p>
                  )}
                  {!liveProgress?.chars && elapsedSec >= 18 && (
                    <p className="text-[11px] text-amber-800 dark:text-amber-200">
                      当前模型首字响应较慢（{elapsedSec}s）；{strictModel ? '已开启严格锁模，超时会保留断点止损，不会静默降级至 Flash Lite。' : '超时时仅尝试同级强模型，不会降级至 Flash Lite。'}也可点击「停止审查」后切换「1 轮直出」或 DeepSeek V4 Pro。
                    </p>
                  )}
                </div>
              )}

              {!result && upstreamChangesDone && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.05] px-4 py-2.5 text-xs">
                  <div className="flex items-center gap-2 text-emerald-800 dark:text-emerald-200">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span className="font-semibold">
                      已锁定 L1–L4 上游定案（{upstreamChanges.length} 项补丁 · {partialFindings.length} 条诊断）
                    </span>
                    {totalChapterBatches > 0 && (
                      <span className="font-num text-[11px] opacity-85">
                        · 下游章节补丁进度：{completedChapterBatches}/{totalChapterBatches} 批（已产出 {chapterChanges.length} 项）
                      </span>
                    )}
                  </div>
                </div>
              )}

              {(result?.rounds || liveRounds).length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-[var(--text-secondary)]">
                      已完成轮次纪要（{(result?.rounds || liveRounds).length}/{rounds} 轮 · 自动存档）
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleCopyMinutes}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline whitespace-nowrap"
                      >
                        <Copy className="h-3 w-3" />
                        复制纪要
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadMinutes}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline whitespace-nowrap"
                      >
                        <Download className="h-3 w-3" />
                        导出 MD
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    {(result?.rounds || liveRounds).map((r) => (
                      <div
                        key={`round-${r.round}`}
                        className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-num text-xs font-bold text-accent">
                            {formatCleanRoundTitle(r.round, r.focus)}
                          </span>
                          {r.durationMs ? (
                            <span className="font-num shrink-0 text-[11px] text-[var(--text-muted)]">
                              {(r.durationMs / 1000).toFixed(1)}s
                            </span>
                          ) : null}
                        </div>
                        {r.modelUsed && (
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span
                              className={`rounded border px-1.5 py-0.5 font-medium ${
                                r.modelUsed === 'gemini-3.5-flash-lite' || r.modelUsed !== model
                                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                                  : 'border-[var(--border)] bg-[var(--surface-muted)]/60 text-[var(--text-muted)]'
                              }`}
                            >
                              实际模型：{getModelMeta(r.modelUsed).shortLabel}
                              {r.modelUsed === 'gemini-3.5-flash-lite' ? '（低能力轻模型，请谨慎复核）' : ''}
                            </span>
                          </div>
                        )}
                        <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                          {r.summary}
                        </p>
                        {r.criticalIssues.length > 0 && (
                          <ul className="space-y-1 border-t border-[var(--border)] pt-2 text-[11px] text-[var(--text-primary)]">
                            {r.criticalIssues.slice(0, 4).map((iss, idx) => (
                              <li key={idx} className="flex items-start gap-1.5">
                                <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-amber-500" />
                                <span>{iss}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Final Results Tabs */}
          {result && (
            <div className="space-y-4">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/35 p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-primary)]">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    <span>全书总评与联动修复方案</span>
                    {result.coverage && (
                      <span className="font-num text-[11px] font-medium text-[var(--text-muted)]">
                        · 覆盖 {result.coverage.coveredChapters}/{result.coverage.totalChapters} 章
                        {result.coverage.coverageRate !== undefined
                          ? `（${result.coverage.coverageRate}%${result.coverage.runStatus === 'partial' ? ' · 局部完成' : ''}）`
                          : ''}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 font-num text-[11px] text-[var(--text-muted)]">
                    <span>发现问题 {result.findings.length} 处</span>
                    <span>联动补丁 {editableChanges.length} 项</span>
                    {result.totalUsage?.totalTokens && (
                      <span>总消耗 {result.totalUsage.totalTokens.toLocaleString()} tokens</span>
                    )}
                  </div>
                </div>
                {resultStale && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    提示：作品内容自本次审查完成后已有修改，建议核对后再应用剩余补丁。
                  </p>
                )}
                {result.coverage?.truncatedNote && (
                  <p className="text-[11px] text-[var(--text-muted)]">
                    扫描说明：{result.coverage.truncatedNote}
                  </p>
                )}
                <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                  {result.overview}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setResultTab('changes')}
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      resultTab === 'changes'
                        ? 'bg-[var(--accent)] text-white'
                        : 'border border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                    }`}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    联动修改补丁（{editableChanges.length}）
                  </button>
                  <button
                    type="button"
                    onClick={() => setResultTab('findings')}
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      resultTab === 'findings'
                        ? 'bg-[var(--accent)] text-white'
                        : 'border border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                    }`}
                  >
                    <FileSearch className="h-3.5 w-3.5" />
                    审查发现清单（{result.findings.length}）
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {lastAppliedBackup && (
                    <button
                      type="button"
                      onClick={handleRollbackLastAuditApply}
                      className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
                    >
                      <History className="h-3.5 w-3.5" />
                      撤销已应用的 {lastAppliedBackup.appliedCount} 项
                    </button>
                  )}
                  {editableChanges.length > 0 && (
                    <button
                      type="button"
                      onClick={handleApplyChanges}
                      disabled={selectedIds.size === 0}
                      className="btn-accent inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-4 py-1.5 text-xs font-semibold disabled:opacity-45"
                    >
                      <History className="h-3.5 w-3.5" />
                      一键同步应用并存档（{selectedIds.size} 项）
                    </button>
                  )}
                </div>
              </div>

              {resultStale && (
                <div className="tint-warn flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2 text-xs">
                  <span>
                    注意：此审校方案产生后作品又有新改动，应用时未通过内容指纹校验的过期条目会自动拦截保留。
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleRun({ resume: false })}
                    className="rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-accent whitespace-nowrap shrink-0"
                  >
                    基于最新稿重审
                  </button>
                </div>
              )}

              {resultTab === 'changes' ? (
                <SyncedChangesReviewList
                  changes={editableChanges}
                  selectedIds={selectedIds}
                  itemFailureReasons={itemFailureReasons}
                  onToggleId={(id) =>
                    setSelectedIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(id)) next.delete(id);
                      else next.add(id);
                      return next;
                    })
                  }
                  onSelectIds={(ids, checked) =>
                    setSelectedIds((prev) => {
                      const next = new Set(prev);
                      for (const id of ids) {
                        if (checked) next.add(id);
                        else next.delete(id);
                      }
                      return next;
                    })
                  }
                  onEditAfterValue={(id, nextVal) =>
                    setEditableChanges((prev) =>
                      prev.map((c) => (c.id === id ? { ...c, afterValue: nextVal } : c))
                    )
                  }
                  emptyText="本次审查未生成需要落盘的新增修改补丁。"
                />
              ) : (
                <div className="space-y-2.5">
                  {result.findings.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[var(--border-strong)] p-6 text-center text-xs text-[var(--text-muted)]">
                      未检出结构性问题。
                    </div>
                  ) : (
                    result.findings.map((f) => (
                      <div
                        key={f.id}
                        className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            {f.dependencyLevel && (
                              <span className="font-num text-[11px] font-bold text-accent">
                                [{DEP_LEVEL_LABEL[f.dependencyLevel]}]
                              </span>
                            )}
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                                f.severity === 'high'
                                  ? 'text-rose-700 dark:text-rose-300'
                                  : f.severity === 'medium'
                                    ? 'text-amber-700 dark:text-amber-300'
                                    : 'text-emerald-700 dark:text-emerald-300'
                              }`}
                            >
                              {f.severity === 'high' ? (
                                <AlertCircle className="h-3.5 w-3.5" />
                              ) : f.severity === 'medium' ? (
                                <AlertTriangle className="h-3.5 w-3.5" />
                              ) : (
                                <Info className="h-3.5 w-3.5" />
                              )}
                              {SEVERITY_LABEL[f.severity]}
                            </span>
                            <span className="text-[11px] text-[var(--text-muted)]">
                              [{CATEGORY_LABEL[f.category] || f.category}]
                            </span>
                            {f.evidenceLevel && (
                              <span className="text-[11px] text-[var(--text-secondary)]">
                                [{EVIDENCE_LEVEL_LABEL[f.evidenceLevel]}]
                              </span>
                            )}
                            <span className="text-xs font-bold text-[var(--text-primary)]">
                              {f.title}
                            </span>
                          </div>

                          {f.affectedChapters.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {f.affectedChapters.slice(0, 6).map((chapNum) => (
                                <button
                                  key={chapNum}
                                  type="button"
                                  onClick={() => {
                                    onJumpToChapter(chapNum);
                                    onClose();
                                  }}
                                  className="font-num whitespace-nowrap shrink-0 rounded border border-[var(--border-strong)] px-2 py-0.5 text-[11px] text-accent hover:bg-[var(--surface-muted)]"
                                >
                                  跳第 {chapNum} 章
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        {f.evidence && (
                          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                            问题依据：{f.evidence}
                          </p>
                        )}
                        {(f.upstreamTrigger ||
                          (f.downstreamImpacts && f.downstreamImpacts.length > 0)) && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]">
                            {f.upstreamTrigger && (
                              <span>
                                源头触发：
                                <span className="text-[var(--text-primary)]">
                                  {f.upstreamTrigger}
                                </span>
                              </span>
                            )}
                            {f.downstreamImpacts && f.downstreamImpacts.length > 0 && (
                              <span>连带波及：{f.downstreamImpacts.join(' · ')}</span>
                            )}
                          </div>
                        )}
                        {f.impactScope && (
                          <p className="text-[11px] text-[var(--text-muted)]">
                            波及范围：{f.impactScope}
                          </p>
                        )}
                        {f.suggestion && (
                          <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                            修复思路：{f.suggestion}
                          </p>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
