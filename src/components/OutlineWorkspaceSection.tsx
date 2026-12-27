import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Edit3,
  Eye,
  FileText,
  GitBranch,
  History,
  Layers,
  LayoutGrid,
  MessageSquarePlus,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Table2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { ProviderAvailability, resolveSceneModelChoice } from '../modelRouting';
import {
  extractChapterMatrix,
  hydrateNovelSnapshots,
  loadNovelSnapshots,
  removeMasterOutlineSectionResult,
  restoreNovelFromSnapshotSafe,
  runOutlineStructureGuardrails,
  sanitizeChapterMatrix,
  saveNovelSnapshot,
  syncMatrixToOutlineText,
} from '../outlineMatrix';
import { OFFICIAL_WRITING_SKILLS } from '../skills';
import {
  ApprovalTaskType,
  CHAPTER_STATUS_LABEL,
  Chapter,
  ChapterOutlineMatrix,
  ChapterStatus,
  FreeModelId,
  MultiRoundAuditMode,
  Novel,
  NovelSnapshotEntry,
  OUTLINE_HOOK_TYPES,
  SceneModelRoutingConfig,
  SkillRecommendationResult,
  ThinkingLevelOption,
  Volume,
  WritingSkill,
} from '../types';
import { getNovelChapters } from '../utils';
import { BrainstormFocusTarget, LocalBrainstormDrawer } from './LocalBrainstormDrawer';
import { MarkdownOutlineReader } from './MarkdownOutlineReader';
import { MultiRoundAuditModal } from './MultiRoundAuditModal';
import { SkillMountBar } from './SkillMountBar';
import { TenDimAuditPanel, TenDimFixLaunchRequest } from './TenDimAuditPanel';

const STORAGE_OUTLINE_SKILLS = 'moshu::outline_mounted_skills::v1';

interface OutlineWorkspaceSectionProps {
  novel: Novel;
  defaultModel: FreeModelId;
  defaultThinkingLevel?: ThinkingLevelOption;
  sceneRouting?: SceneModelRoutingConfig;
  agentarAvailable?: boolean;
  providerAvailability?: ProviderAvailability;
  skills?: WritingSkill[];
  onOpenSkillLibrary?: (focusSkillId?: string) => void;
  onResetSkillToDefault?: (skillId: string) => void;
  onUpdateNovel: (updater: (prev: Novel) => Novel) => void;
  onOpenApproval: (taskType: ApprovalTaskType) => void;
  onAddVolume: () => void;
  onJumpToChapterProse: (chapterId: string) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

export function OutlineWorkspaceSection({
  novel,
  defaultModel,
  defaultThinkingLevel = 'auto',
  sceneRouting,
  agentarAvailable = true,
  providerAvailability,
  skills = OFFICIAL_WRITING_SKILLS,
  onOpenSkillLibrary,
  onResetSkillToDefault,
  onUpdateNovel,
  onOpenApproval,
  onAddVolume,
  onJumpToChapterProse,
  notify,
}: OutlineWorkspaceSectionProps) {
  const [masterMode, setMasterMode] = useState<'reader' | 'raw'>('reader');
  const [matrixViewMode, setMatrixViewMode] = useState<'table' | 'cards'>('table');
  const [selectedVolumeId, setSelectedVolumeId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [hookFilter, setHookFilter] = useState<string>('all');
  const [showGuardrailDetails, setShowGuardrailDetails] = useState(false);

  // Slide-out chapter outline drawer
  const [drawerChapterId, setDrawerChapterId] = useState<string | null>(null);
  const [syncMatrixToText, setSyncMatrixToText] = useState(true);

  // Local AI Brainstorm drawer
  const [brainstormOpen, setBrainstormOpen] = useState(false);
  const [brainstormFocus, setBrainstormFocus] = useState<BrainstormFocusTarget | null>(null);

  // Multi-Round Self-Audit & Upstream Cascade Modal
  const [auditModalOpen, setAuditModalOpen] = useState(false);
  const [auditModalMode, setAuditModalMode] = useState<MultiRoundAuditMode>('self_audit');
  const [auditScopeLayerOverride, setAuditScopeLayerOverride] = useState<
    'upstream_only' | 'downstream_chapters' | 'full_pipeline'
  >('upstream_only');
  const [auditRangeOverride, setAuditRangeOverride] = useState<[number, number] | undefined>(undefined);
  const [upstreamHintsOverride, setUpstreamHintsOverride] = useState<string[] | undefined>(undefined);
  const [targetedAuditReq, setTargetedAuditReq] = useState<TenDimFixLaunchRequest | null>(null);

  const upstreamBaselineRef = useRef({
    novelId: novel.id,
    worldRules: novel.worldRules,
    powerHierarchy: novel.powerHierarchy,
    goldenFinger: novel.goldenFinger,
    masterOutline: novel.masterOutline,
    bibleHash: `${novel.worldBible.length}:${novel.worldBible.map((b) => `${b.name}:${b.description.length}`).join('|').slice(0, 400)}`,
  });

  if (upstreamBaselineRef.current.novelId !== novel.id) {
    upstreamBaselineRef.current = {
      novelId: novel.id,
      worldRules: novel.worldRules,
      powerHierarchy: novel.powerHierarchy,
      goldenFinger: novel.goldenFinger,
      masterOutline: novel.masterOutline,
      bibleHash: `${novel.worldBible.length}:${novel.worldBible.map((b) => `${b.name}:${b.description.length}`).join('|').slice(0, 400)}`,
    };
  }

  const upstreamDirtyHints = useMemo(() => {
    const base = upstreamBaselineRef.current;
    const dirty: string[] = [];
    if (novel.worldRules !== base.worldRules) dirty.push('worldRules');
    if (novel.powerHierarchy !== base.powerHierarchy) dirty.push('powerHierarchy');
    if (novel.goldenFinger !== base.goldenFinger) dirty.push('goldenFinger');
    const curBibleHash = `${novel.worldBible.length}:${novel.worldBible.map((b) => `${b.name}:${b.description.length}`).join('|').slice(0, 400)}`;
    if (curBibleHash !== base.bibleHash) dirty.push('worldBible');
    if (novel.masterOutline !== base.masterOutline) dirty.push('masterOutline');
    return dirty;
  }, [
    novel.worldRules,
    novel.powerHierarchy,
    novel.goldenFinger,
    novel.worldBible,
    novel.masterOutline,
  ]);

  // Outline-stage mounted skills & AI recommendation
  const [outlineSkillIds, setOutlineSkillIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_OUTLINE_SKILLS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === 'string');
      }
    } catch {
      // ignore
    }
    return [];
  });
  const [outlineSkillRec, setOutlineSkillRec] = useState<SkillRecommendationResult | null>(null);
  const [outlineSkillRecLoading, setOutlineSkillRecLoading] = useState(false);

  // Rollback Snapshot dropdown
  const [snapshotMenuOpen, setSnapshotMenuOpen] = useState(false);
  const [snapshotTick, setSnapshotTick] = useState(0);

  const auditChoice = useMemo(
    () =>
      resolveSceneModelChoice(
        sceneRouting,
        'audit_logic',
        defaultModel,
        defaultThinkingLevel,
        agentarAvailable
      ),
    [sceneRouting, defaultModel, defaultThinkingLevel, agentarAvailable]
  );
  const batchChoice = useMemo(
    () =>
      resolveSceneModelChoice(
        sceneRouting,
        'batch_outline',
        defaultModel,
        defaultThinkingLevel,
        agentarAvailable
      ),
    [sceneRouting, defaultModel, defaultThinkingLevel, agentarAvailable]
  );
  const lightChoice = useMemo(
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

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_OUTLINE_SKILLS, JSON.stringify(outlineSkillIds));
    } catch {
      // ignore
    }
  }, [outlineSkillIds]);

  const [hydratedSnapshots, setHydratedSnapshots] = useState<NovelSnapshotEntry[] | null>(null);

  useEffect(() => {
    let active = true;
    setHydratedSnapshots(null);
    hydrateNovelSnapshots(novel.id)
      .then((list) => {
        if (active) setHydratedSnapshots(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [novel.id, snapshotTick]);

  const snapshots: NovelSnapshotEntry[] = useMemo(
    () => hydratedSnapshots ?? loadNovelSnapshots(novel.id),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [novel.id, snapshotTick, hydratedSnapshots]
  );

  useEffect(() => {
    setSelectedVolumeId('all');
    setDrawerChapterId(null);
    setSnapshotMenuOpen(false);
  }, [novel.id]);

  const allChapters = useMemo(
    () => getNovelChapters(novel).sort((a, b) => a.chapterNumber - b.chapterNumber),
    [novel]
  );

  const guardrails = useMemo(() => runOutlineStructureGuardrails(novel), [novel]);

  const totalGuardrailWarnings =
    guardrails.hookStreaks.length +
    guardrails.payoffGaps.length +
    guardrails.foreshadowIssues.length;

  const visibleVolumes: Volume[] = useMemo(() => {
    if (selectedVolumeId === 'all') return novel.volumes;
    return novel.volumes.filter((v) => v.id === selectedVolumeId);
  }, [novel.volumes, selectedVolumeId]);

  const drawerChapterIdx = useMemo(
    () => (drawerChapterId ? allChapters.findIndex((c) => c.id === drawerChapterId) : -1),
    [allChapters, drawerChapterId]
  );
  const drawerChapter = drawerChapterIdx >= 0 ? allChapters[drawerChapterIdx] : null;
  const drawerMatrix = useMemo(
    () => (drawerChapter ? extractChapterMatrix(drawerChapter) : null),
    [drawerChapter]
  );

  const mountedOutlineSkills = useMemo(
    () => skills.filter((s) => outlineSkillIds.includes(s.id)),
    [skills, outlineSkillIds]
  );

  const toggleOutlineSkill = (skillId: string) => {
    setOutlineSkillIds((prev) =>
      prev.includes(skillId) ? prev.filter((id) => id !== skillId) : [...prev, skillId]
    );
  };

  const handleRecommendOutlineSkills = async () => {
    setOutlineSkillRecLoading(true);
    try {
      const res = await api.recommendSkills({
        taskType: 'master_outline',
        model: lightChoice.model,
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
        currentlyMountedIds: outlineSkillIds,
      });
      setOutlineSkillRec(res);
      if (res.recommendedSkillIds.length > 0) {
        setOutlineSkillIds(res.recommendedSkillIds);
        notify(`已匹配 ${res.recommendedSkillIds.length} 枚大纲规划 Skill`, 'success');
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : '大纲 Skill 推荐失败', 'error');
    } finally {
      setOutlineSkillRecLoading(false);
    }
  };

  const openBrainstorm = (target: BrainstormFocusTarget) => {
    setBrainstormFocus(target);
    setBrainstormOpen(true);
  };

  const handleApplySyncedNovel = (
    nextNovel: Novel,
    summaryLines: string[],
    snapshotLabel: string
  ) => {
    onUpdateNovel(() => nextNovel);
    setSnapshotTick((t) => t + 1);
    notify(
      `已同步写回 ${summaryLines.length} 项改动（已留存快照「${snapshotLabel}」，支持随时回退）`,
      'success'
    );
  };

  const handleRestoreSnapshot = async (snap: NovelSnapshotEntry) => {
    let targetSnap = snap;
    if (targetSnap.summaryOnly) {
      const hydrated = await hydrateNovelSnapshots(novel.id);
      const fullMatch = hydrated.find((s) => s.id === snap.id && !s.summaryOnly);
      if (fullMatch) {
        targetSnap = fullMatch;
      }
    }
    const res = restoreNovelFromSnapshotSafe(novel, targetSnap);
    if (!res.ok) {
      notify(res.reason, 'error');
      return;
    }
    onUpdateNovel(() => res.nextNovel);
    setSnapshotMenuOpen(false);
    setSnapshotTick((t) => t + 1);
    notify(`已回退至快照「${targetSnap.label}」`, 'success');
  };

  const updateDrawerChapter = (
    chapterId: string,
    patch: Partial<Chapter>,
    nextMatrixPatch?: Partial<ChapterOutlineMatrix>
  ) => {
    onUpdateNovel((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      volumes: prev.volumes.map((v) => ({
        ...v,
        chapters: v.chapters.map((c) => {
          if (c.id !== chapterId) return c;
          const baseMatrix = extractChapterMatrix(c);
          const mergedMatrix = nextMatrixPatch
            ? sanitizeChapterMatrix({
                functionTag: nextMatrixPatch.functionTag ?? baseMatrix.functionTag,
                coreEvent: nextMatrixPatch.coreEvent ?? baseMatrix.coreEvent,
                payoff: nextMatrixPatch.payoff ?? baseMatrix.payoff,
                hookType: nextMatrixPatch.hookType ?? (baseMatrix.hookType || baseMatrix.hookTypeRaw),
                hookNote: nextMatrixPatch.hookNote ?? baseMatrix.hookNote,
                trackerReadout: nextMatrixPatch.trackerReadout ?? baseMatrix.trackerReadout,
                foreshadowRefs: nextMatrixPatch.foreshadowRefs ?? baseMatrix.foreshadowRefs,
                chapterSpan: nextMatrixPatch.chapterSpan ?? baseMatrix.chapterSpan,
              })
            : c.matrix;

          const resolvedOutline =
            patch.outline !== undefined
              ? patch.outline
              : nextMatrixPatch && syncMatrixToText && mergedMatrix
                ? syncMatrixToOutlineText(c.outline, mergedMatrix)
                : c.outline;

          return {
            ...c,
            ...patch,
            outline: resolvedOutline,
            ...(mergedMatrix ? { matrix: mergedMatrix } : { matrix: undefined }),
            updatedAt: Date.now(),
          };
        }),
      })),
    }));
  };

  const filterChapterRow = (ch: Chapter): boolean => {
    const mat = extractChapterMatrix(ch);
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const hay = [
        `第${ch.chapterNumber}章`,
        ch.title,
        ch.outline,
        mat.functionTag,
        mat.coreEvent,
        mat.payoff,
        mat.hookTypeRaw,
        mat.trackerReadout,
        mat.foreshadowRefs.join(' '),
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }

    if (hookFilter === 'warnings') {
      return (
        Boolean(guardrails.chapterHookStreakMap[ch.id]) ||
        guardrails.chapterPayoffGapSet.has(ch.id) ||
        !ch.outline.trim()
      );
    }
    if (hookFilter !== 'all') {
      return mat.hookType === hookFilter;
    }
    return true;
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Top Action & Structure Guardrail Bar */}
        <div className="surface-card rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-accent" />
                <h1 className="text-sm font-bold text-[var(--text-primary)]">
                  大纲架构台 · 七栏矩阵与 AI 联动精修
                </h1>
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                支持分节阅读总纲、局部段落 AI 问答改写、全书多轮自审或导入外部报告批量联改。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Rollback Snapshot Menu */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setSnapshotMenuOpen((o) => !o)}
                  disabled={snapshots.length === 0}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-muted)] disabled:opacity-45"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span>回退快照</span>
                  <span className="font-num text-[11px] text-[var(--text-muted)]">
                    ({snapshots.length})
                  </span>
                </button>
                {snapshotMenuOpen && snapshots.length > 0 && (
                  <div className="absolute right-0 z-30 mt-1.5 w-80 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-2 shadow-xl">
                    <div className="flex items-center justify-between border-b border-[var(--border)] px-2 pb-1.5 mb-1">
                      <span className="text-[11px] font-semibold text-[var(--text-primary)]">
                        最近联改前保护快照（点击恢复）
                      </span>
                      <button
                        type="button"
                        onClick={() => setSnapshotMenuOpen(false)}
                        className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        关闭
                      </button>
                    </div>
                    <div className="max-h-60 space-y-1 overflow-y-auto">
                      {snapshots.map((snap) => (
                        <button
                          key={snap.id}
                          type="button"
                          onClick={() => handleRestoreSnapshot(snap)}
                          className="w-full rounded-lg border border-transparent px-2.5 py-2 text-left hover:border-[var(--border)] hover:bg-[var(--surface-muted)]"
                        >
                          <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                            {snap.label}
                          </p>
                          <p className="font-num mt-0.5 text-[10px] text-[var(--text-muted)]">
                            {new Date(snap.createdAt).toLocaleString('zh-CN')}
                          </p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  setTargetedAuditReq(null);
                  setAuditModalMode('upstream_cascade');
                  setUpstreamHintsOverride(
                    upstreamDirtyHints.length > 0
                      ? upstreamDirtyHints
                      : ['worldRules', 'masterOutline']
                  );
                  setAuditModalOpen(true);
                }}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors ${
                  upstreamDirtyHints.length > 0
                    ? 'border-accent bg-[var(--accent-soft)] text-accent'
                    : 'border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--text-primary)] hover:border-accent hover:text-accent'
                }`}
                title="已改动档案、设定或总纲后，自上而下排查对下游卷纲和细纲的联动影响"
              >
                <GitBranch className="h-3.5 w-3.5 text-accent" />
                <span>上游变更下游巡检</span>
                {upstreamDirtyHints.length > 0 && (
                  <span className="font-num text-[11px]">· {upstreamDirtyHints.length}处已改</span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setTargetedAuditReq(null);
                  setAuditModalMode('self_audit');
                  setUpstreamHintsOverride(undefined);
                  setAuditModalOpen(true);
                }}
                className="btn-accent inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-4 py-2 text-xs font-semibold"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                AI 多轮自审与外部报告联改
              </button>
            </div>
          </div>

          {/* Local Real-time Guardrails Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3 text-xs">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <span className="font-num text-[var(--text-secondary)]">
                细纲覆盖：<strong className="text-[var(--text-primary)]">{guardrails.outlinedChapters}</strong> / {guardrails.totalChapters} 章
              </span>
              <span
                className={`font-num inline-flex items-center gap-1 ${
                  guardrails.hookStreaks.length > 0
                    ? 'font-semibold text-amber-700 dark:text-amber-300'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                主钩三连预警：{guardrails.hookStreaks.length} 处
              </span>
              <span
                className={`font-num inline-flex items-center gap-1 ${
                  guardrails.payoffGaps.length > 0
                    ? 'font-semibold text-amber-700 dark:text-amber-300'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                爽点空窗预警：{guardrails.payoffGaps.length} 处
              </span>
              <span
                className={`font-num inline-flex items-center gap-1 ${
                  guardrails.foreshadowIssues.length > 0
                    ? 'font-semibold text-rose-700 dark:text-rose-300'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                伏笔时序异常：{guardrails.foreshadowIssues.length} 条
              </span>
              {guardrails.emptyOutlineChapters.length > 0 && (
                <span className="font-num text-[var(--text-muted)]">
                  待补细纲：{guardrails.emptyOutlineChapters.length} 章
                </span>
              )}
            </div>

            {totalGuardrailWarnings > 0 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setHookFilter(hookFilter === 'warnings' ? 'all' : 'warnings');
                  }}
                  className="whitespace-nowrap shrink-0 text-[11px] font-medium text-accent hover:underline"
                >
                  {hookFilter === 'warnings' ? '显示全部章节' : '仅筛选预警章'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowGuardrailDetails((v) => !v)}
                  className="whitespace-nowrap shrink-0 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:underline"
                >
                  {showGuardrailDetails ? '收起预警明细' : `查看 ${totalGuardrailWarnings} 条预警明细`}
                </button>
              </div>
            )}
          </div>

          {showGuardrailDetails && totalGuardrailWarnings > 0 && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/[0.05] p-3 space-y-1.5 text-[11px]">
              {guardrails.hookStreaks.map((w, i) => (
                <div key={`hs-${i}`} className="flex items-start gap-2 text-amber-800 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{w.message}</span>
                </div>
              ))}
              {guardrails.payoffGaps.map((w, i) => (
                <div key={`pg-${i}`} className="flex items-start gap-2 text-amber-800 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{w.message}</span>
                </div>
              ))}
              {guardrails.foreshadowIssues.map((w, i) => (
                <div key={`fi-${i}`} className="flex items-start gap-2 text-rose-700 dark:text-rose-300">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{w.message}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Ten-Dimension Single-Book Quantitative Self-Audit + Targeted AI Fix */}
        <TenDimAuditPanel
          novel={novel}
          recommendedModel={auditChoice.model}
          defaultThinkingLevel={auditChoice.thinkingLevel}
          mountedSkills={mountedOutlineSkills}
          onLaunchTargetedFix={(req) => {
            setTargetedAuditReq(req);
            setAuditModalOpen(true);
          }}
          notify={notify}
        />

        {/* Shared Outline/Plot/Worldview Skill Bar */}
        {skills.length > 0 && (
          <SkillMountBar
            title="大纲与卷纲挂载 Skill"
            subtitle="同步作用于十维体检、多轮自审与局部问答改写"
            skills={skills}
            preferredStages={['outline', 'plot', 'worldview', 'character']}
            mountedIds={outlineSkillIds}
            onToggle={toggleOutlineSkill}
            onSetMountedIds={setOutlineSkillIds}
            recommendation={outlineSkillRec}
            recommendLoading={outlineSkillRecLoading}
            onTriggerRecommend={handleRecommendOutlineSkills}
            onOpenSkillLibrary={onOpenSkillLibrary}
            onResetSkillToDefault={onResetSkillToDefault}
          />
        )}

        {/* Section 1: Master Outline (Section-Navigated Reader / Raw Markdown Toggle) */}
        <div className="surface-card space-y-4 rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[var(--text-primary)]">全书总大纲</h2>
              <p className="text-xs text-[var(--text-muted)]">
                分节查阅总纲蓝图、力量体系表与分卷规划；点击任意小节右上角「AI 问答改这节」可发散重构并联动全书。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-0.5">
                <button
                  type="button"
                  onClick={() => setMasterMode('reader')}
                  className={`inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-xs font-medium ${
                    masterMode === 'reader'
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  分节导航阅读
                </button>
                <button
                  type="button"
                  onClick={() => setMasterMode('raw')}
                  className={`inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-xs font-medium ${
                    masterMode === 'raw'
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <Code2 className="h-3.5 w-3.5" />
                  Markdown 源码编辑
                </button>
              </div>

              {novel.masterOutline.trim() && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setTargetedAuditReq(null);
                      setAuditModalMode('upstream_cascade');
                      setUpstreamHintsOverride(
                        upstreamDirtyHints.length > 0 ? upstreamDirtyHints : ['masterOutline']
                      );
                      setAuditModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-accent hover:text-accent"
                  >
                    <GitBranch className="h-3.5 w-3.5 text-accent" />
                    排查总纲变更波及下游
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      openBrainstorm({
                        kind: 'master_section',
                        heading: '全书总大纲全局微调',
                        content: novel.masterOutline.slice(0, 6000),
                      })
                    }
                    className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-lg border border-accent/40 bg-[var(--surface-elevated)] px-3 py-1.5 text-xs font-medium text-accent hover:bg-accent-soft"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                    AI 问答改总纲
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => onOpenApproval('master_outline')}
                className="btn-accent inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-3.5 py-1.5 text-xs font-semibold"
              >
                <Sparkles className="h-3.5 w-3.5" />
                AI 生成 / 推演总纲
              </button>
            </div>
          </div>

          {masterMode === 'reader' ? (
            <MarkdownOutlineReader
              markdown={novel.masterOutline}
              onAskAiSection={(sec) =>
                openBrainstorm({
                  kind: 'master_section',
                  heading: sec.heading,
                  content: sec.rawText,
                })
              }
              onDeleteSection={(sec) => {
                const res = removeMasterOutlineSectionResult(novel.masterOutline, sec.heading);
                if (!res.ok) {
                  notify(res.reason || '删除小节失败', 'error');
                  return;
                }
                saveNovelSnapshot(novel, `删除旧总纲子节「${sec.heading.slice(0, 18)}」`);
                setSnapshotTick((t) => t + 1);
                onUpdateNovel((p) => ({
                  ...p,
                  masterOutline: res.markdown,
                  updatedAt: Date.now(),
                }));
                notify(`已删除总纲子节「${sec.heading}」（已存档可回退）`, 'success');
              }}
              onSyncVolumePlan={(drift, planSec, relatedSubSections) => {
                const subListSummary = relatedSubSections
                  .map((s) => `- ${s.heading}`)
                  .join('\n');
                openBrainstorm({
                  kind: 'master_section',
                  heading: planSec.heading,
                  content: `${planSec.rawText}\n\n【当前下方旧目录子节（待对齐）】\n${subListSummary || '暂无'}`,
                  surroundingContext: `检测到分卷目录不一致：${drift.summary}。请根据本书最新实际规划的总卷数（不锁死初始设定），用 section_replace 同步重写「${planSec.heading}」并对齐或清理下方过时的 ### 第X卷 子节，确保目录导航、索引列表与每卷子节完全一致。`,
                });
              }}
              onGenerateOutline={() => onOpenApproval('master_outline')}
            />
          ) : (
            <textarea
              rows={14}
              value={novel.masterOutline}
              onChange={(e) =>
                onUpdateNovel((p) => ({
                  ...p,
                  masterOutline: e.target.value,
                  updatedAt: Date.now(),
                }))
              }
              placeholder="尚未生成全书总大纲，可点击右上角由 AI 规划分卷与成长体系表，或在此直接编辑 Markdown……"
              className="paper-prose-surface focus-accent w-full rounded-lg border border-[var(--border-strong)] p-3 font-mono text-xs leading-relaxed"
            />
          )}
        </div>

        {/* Section 2: Volumes & 7-Column Chapter Matrix */}
        <div className="surface-card space-y-4 rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[var(--text-primary)]">
                分卷卷纲与七栏章节细纲矩阵
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                点击任意章节行即可滑出结构化细纲抽屉编辑七栏矩阵字段或发起局部 AI 问答改写。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-0.5">
                <button
                  type="button"
                  onClick={() => setMatrixViewMode('table')}
                  className={`inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-xs font-medium ${
                    matrixViewMode === 'table'
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <Table2 className="h-3.5 w-3.5" />
                  七栏矩阵表
                </button>
                <button
                  type="button"
                  onClick={() => setMatrixViewMode('cards')}
                  className={`inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-xs font-medium ${
                    matrixViewMode === 'cards'
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  精简卡片
                </button>
              </div>
              <button
                type="button"
                onClick={onAddVolume}
                className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs hover:bg-[var(--surface-muted)]"
              >
                <Plus className="h-3.5 w-3.5" />
                新建分卷
              </button>
              <button
                type="button"
                onClick={() => {
                  const activeVol =
                    selectedVolumeId !== 'all'
                      ? novel.volumes.find((v) => v.id === selectedVolumeId)
                      : novel.volumes[0];
                  const volChs = (activeVol?.chapters || [])
                    .map((c) => c.chapterNumber)
                    .sort((a, b) => a - b);
                  const minCh = volChs[0] ?? 1;
                  const maxCh = volChs[volChs.length - 1] ?? Math.max(minCh, allChapters.length || 1);
                  setTargetedAuditReq({
                    title: activeVol ? `本卷上下游自审 · ${activeVol.title}` : '细纲矩阵上下游自审',
                    directive:
                      '以已定案的 L1 档案、L2 设定库、L3 全书总纲与 L4 本卷卷纲为只读真值基准，仅审查并对齐本区间 L5 章节细纲的时间线、伏笔回收、战力代价与主钩节奏；严禁改动总纲或新增分卷。',
                  });
                  setAuditModalMode('self_audit');
                  setAuditScopeLayerOverride('downstream_chapters');
                  setAuditRangeOverride([minCh, maxCh]);
                  setAuditModalOpen(true);
                }}
                disabled={allChapters.length === 0}
                className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-lg border border-accent/45 bg-[var(--accent-soft)]/50 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-[var(--accent-soft)] disabled:opacity-45"
                title="锁定 L1–L4 上游为只读真值，仅对该卷或矩阵章节细纲进行轻量上下游联动自审"
              >
                <GitBranch className="h-3.5 w-3.5" />
                卷内上下游自审
              </button>
              <button
                type="button"
                onClick={() => onOpenApproval('batch_outline')}
                className="btn-accent inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-lg px-3.5 py-1.5 text-xs font-semibold"
              >
                <Sparkles className="h-3.5 w-3.5" />
                批量生成细纲
              </button>
            </div>
          </div>

          {/* Volume tabs + Search/Hook Filter */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedVolumeId('all')}
                className={`whitespace-nowrap shrink-0 rounded-lg px-3 py-1 text-xs font-medium ${
                  selectedVolumeId === 'all'
                    ? 'bg-[var(--accent)] text-white'
                    : 'border border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                }`}
              >
                全部分卷（{novel.volumes.length}）
              </button>
              {novel.volumes.map((v, idx) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setSelectedVolumeId(v.id)}
                  className={`font-num whitespace-nowrap shrink-0 rounded-lg px-3 py-1 text-xs font-medium ${
                    selectedVolumeId === v.id
                      ? 'bg-[var(--accent)] text-white'
                      : 'border border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  {v.title || `第${idx + 1}卷`}（{v.chapters.length}）
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜章名 / 事件 / 伏笔 / 钩子…"
                  className="focus-accent w-48 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] py-1.5 pl-8 pr-2.5 text-xs"
                />
              </div>
              <select
                value={hookFilter}
                onChange={(e) => setHookFilter(e.target.value)}
                className="focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs"
              >
                <option value="all">全部主钩</option>
                {OUTLINE_HOOK_TYPES.map((ht) => (
                  <option key={ht} value={ht}>
                    主钩：{ht}
                  </option>
                ))}
                <option value="warnings">仅看结构预警 / 空细纲</option>
              </select>
            </div>
          </div>

          {/* Volume Cards */}
          <div className="space-y-5">
            {visibleVolumes.map((vol) => {
              const volIndex = novel.volumes.findIndex((x) => x.id === vol.id) + 1;
              const filteredChapters = [...vol.chapters]
                .sort((a, b) => a.chapterNumber - b.chapterNumber)
                .filter(filterChapterRow);

              return (
                <div
                  key={vol.id}
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]/60 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <Layers className="h-4 w-4 shrink-0 text-accent" />
                      <input
                        type="text"
                        value={vol.title}
                        onChange={(e) =>
                          onUpdateNovel((p) => ({
                            ...p,
                            volumes: p.volumes.map((v) =>
                              v.id === vol.id ? { ...v, title: e.target.value } : v
                            ),
                          }))
                        }
                        className="min-w-0 flex-1 bg-transparent text-sm font-bold text-[var(--text-primary)] focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-num text-xs text-[var(--text-muted)]">
                        {filteredChapters.length} / {vol.chapters.length} 章
                      </span>
                      <button
                        type="button"
                        disabled={vol.chapters.length === 0}
                        onClick={() => {
                          const nums = vol.chapters
                            .map((c) => c.chapterNumber)
                            .sort((a, b) => a - b);
                          setTargetedAuditReq({
                            title: `卷内上下游自审 · ${vol.title}`,
                            directive:
                              '以已定案的 L1–L4 上游为只读真值基准，仅审查并对齐本卷 L5 章节细纲，严禁修改总纲或新增空卷。',
                          });
                          setAuditModalMode('self_audit');
                          setAuditScopeLayerOverride('downstream_chapters');
                          setAuditRangeOverride([nums[0] ?? 1, nums[nums.length - 1] ?? 1]);
                          setAuditModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-accent hover:text-accent disabled:opacity-45"
                        title="仅按本卷细纲与已定案上游做轻量联动自审（每 6 章分段产出）"
                      >
                        <GitBranch className="h-3 w-3" />
                        卷内自审
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          openBrainstorm({
                            kind: 'volume',
                            volumeIndex: volIndex,
                            volumeTitle: vol.title,
                            content: vol.arc || '本卷暂无卷纲描述',
                            surroundingContext: vol.chapters
                              .slice(0, 12)
                              .map((c) => `第${c.chapterNumber}章《${c.title}》：${c.outline.slice(0, 100)}`)
                              .join('\n'),
                          })
                        }
                        className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-accent/40 px-2.5 py-1 text-[11px] font-medium text-accent hover:bg-accent-soft"
                      >
                        <MessageSquarePlus className="h-3 w-3" />
                        AI 问答改本卷
                      </button>
                    </div>
                  </div>

                  <textarea
                    rows={2}
                    value={vol.arc}
                    onChange={(e) =>
                      onUpdateNovel((p) => ({
                        ...p,
                        volumes: p.volumes.map((v) =>
                          v.id === vol.id ? { ...v, arc: e.target.value } : v
                        ),
                      }))
                    }
                    placeholder="本卷核心主线目标、主角关键成长与卷末高潮钩子……"
                    className="focus-accent w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs leading-relaxed"
                  />

                  {filteredChapters.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-[var(--border)] p-4 text-center text-xs text-[var(--text-muted)]">
                      {vol.chapters.length === 0
                        ? '本卷暂无章节，可点击「批量生成细纲」或在章节工坊新增章节。'
                        : '当前筛选条件下没有匹配的章节。'}
                    </div>
                  ) : matrixViewMode === 'table' ? (
                    <div className="overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--surface)]">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-[var(--border)] bg-[var(--surface-muted)]/60 text-[11px] font-semibold text-[var(--text-secondary)]">
                          <tr>
                            <th className="px-3 py-2.5 whitespace-nowrap">章序·章名</th>
                            <th className="px-3 py-2.5 whitespace-nowrap">功能标签</th>
                            <th className="px-3 py-2.5 min-w-[210px]">核心事件与伏笔</th>
                            <th className="px-3 py-2.5 min-w-[140px]">爽点落点</th>
                            <th className="px-3 py-2.5 whitespace-nowrap">主钩类型</th>
                            <th className="px-3 py-2.5 min-w-[120px]">状态 / 数值读数</th>
                            <th className="px-3 py-2.5 whitespace-nowrap text-right">操作</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border)]">
                          {filteredChapters.map((ch) => {
                            const mat = extractChapterMatrix(ch);
                            const hasHookStreak = Boolean(guardrails.chapterHookStreakMap[ch.id]);
                            const hasPayoffGap = guardrails.chapterPayoffGapSet.has(ch.id);

                            return (
                              <tr
                                key={ch.id}
                                onClick={() => setDrawerChapterId(ch.id)}
                                className="cursor-pointer transition-colors hover:bg-[var(--surface-muted)]/35"
                              >
                                <td className="px-3 py-2.5 align-top whitespace-nowrap">
                                  <div className="font-num font-bold text-[var(--text-primary)]">
                                    第 {ch.chapterNumber} 章
                                  </div>
                                  <div className="max-w-[140px] truncate text-[11px] text-[var(--text-secondary)]">
                                    {ch.title || '未命名'}
                                  </div>
                                  <div className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                                    {CHAPTER_STATUS_LABEL[ch.status]}
                                  </div>
                                </td>
                                <td className="px-3 py-2.5 align-top text-[11px] text-[var(--text-secondary)]">
                                  {mat.functionTag ? (
                                    <span className="font-medium text-[var(--text-primary)]">
                                      {mat.functionTag}
                                    </span>
                                  ) : (
                                    <span className="text-[var(--text-muted)]">—</span>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 align-top text-[11px] leading-relaxed text-[var(--text-secondary)]">
                                  <p className="line-clamp-2">
                                    {mat.coreEvent || (ch.outline ? ch.outline.slice(0, 90) : '暂无细纲')}
                                  </p>
                                  {mat.foreshadowRefs.length > 0 && (
                                    <div className="mt-1 flex flex-wrap gap-1.5 font-num text-[10px] text-accent">
                                      {mat.foreshadowRefs.map((ref) => (
                                        <span key={ref}>[{ref}]</span>
                                      ))}
                                    </div>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 align-top text-[11px] leading-relaxed">
                                  {mat.payoff ? (
                                    <span className="line-clamp-2 text-[var(--text-primary)]">
                                      {mat.payoff}
                                    </span>
                                  ) : hasPayoffGap ? (
                                    <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-300">
                                      <AlertTriangle className="h-3 w-3 shrink-0" />
                                      爽点空窗预警
                                    </span>
                                  ) : (
                                    <span className="text-[var(--text-muted)]">—</span>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 align-top text-[11px]">
                                  {mat.hookType || mat.hookTypeRaw ? (
                                    <div className="space-y-0.5">
                                      <div
                                        className={`font-semibold ${
                                          hasHookStreak
                                            ? 'text-amber-700 dark:text-amber-300'
                                            : 'text-[var(--text-primary)]'
                                        }`}
                                      >
                                        {mat.hookType || mat.hookTypeRaw}
                                        {hasHookStreak ? '（三连）' : ''}
                                      </div>
                                      {mat.hookNote && mat.hookNote !== mat.hookType && (
                                        <div className="max-w-[130px] truncate text-[10px] text-[var(--text-muted)]">
                                          {mat.hookNote}
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <span className="text-[var(--text-muted)]">—</span>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 align-top font-num text-[11px] text-[var(--text-secondary)]">
                                  <span className="line-clamp-2">
                                    {mat.trackerReadout || '—'}
                                  </span>
                                </td>
                                <td
                                  className="px-3 py-2.5 align-top text-right whitespace-nowrap"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => setDrawerChapterId(ch.id)}
                                      className="rounded border border-[var(--border)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:border-accent hover:text-accent"
                                    >
                                      精修
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openBrainstorm({
                                          kind: 'chapter',
                                          volumeIndex: volIndex,
                                          volumeTitle: vol.title,
                                          chapterNumber: ch.chapterNumber,
                                          chapterTitle: ch.title,
                                          content: ch.outline || '本章暂无细纲，请结合上下文构思。',
                                        })
                                      }
                                      className="rounded border border-accent/35 px-2 py-1 text-[11px] text-accent hover:bg-accent-soft"
                                    >
                                      AI 改
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onJumpToChapterProse(ch.id)}
                                      className="rounded border border-[var(--border)] px-2 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                    >
                                      正文
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {filteredChapters.map((ch) => {
                        const mat = extractChapterMatrix(ch);
                        const hasHookStreak = Boolean(guardrails.chapterHookStreakMap[ch.id]);
                        return (
                          <div
                            key={ch.id}
                            onClick={() => setDrawerChapterId(ch.id)}
                            className="cursor-pointer rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 transition-colors hover:border-accent"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <p className="font-num truncate text-xs font-bold text-[var(--text-primary)]">
                                第 {ch.chapterNumber} 章 · {ch.title}
                              </p>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {mat.hookType && (
                                  <span
                                    className={`text-[10px] font-semibold ${
                                      hasHookStreak
                                        ? 'text-amber-700 dark:text-amber-300'
                                        : 'text-accent'
                                    }`}
                                  >
                                    钩子:{mat.hookType}
                                  </span>
                                )}
                                <span className="text-[10px] text-[var(--text-muted)]">
                                  {CHAPTER_STATUS_LABEL[ch.status]}
                                </span>
                              </div>
                            </div>
                            <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                              {mat.coreEvent || ch.outline || '暂无细纲'}
                            </p>
                            {(mat.payoff || mat.trackerReadout) && (
                              <div className="mt-1.5 flex flex-wrap gap-x-3 text-[10px] text-[var(--text-muted)]">
                                {mat.payoff && <span>爽点：{mat.payoff}</span>}
                                {mat.trackerReadout && (
                                  <span className="font-num">读数：{mat.trackerReadout}</span>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Chapter Outline Matrix Slide-Out Drawer */}
      {drawerChapter && drawerMatrix && (
        <div
          className="fixed inset-0 z-40 flex justify-end bg-black/35 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerChapterId(null);
          }}
        >
          <div className="flex h-full w-full max-w-xl flex-col border-l border-[var(--border-strong)] bg-[var(--surface)] shadow-2xl">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-5 py-3.5">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="h-4 w-4 shrink-0 text-accent" />
                <span className="font-num text-sm font-bold text-[var(--text-primary)] whitespace-nowrap">
                  第 {drawerChapter.chapterNumber} 章细纲抽屉
                </span>
                <div className="flex items-center gap-1 ml-1">
                  <button
                    type="button"
                    disabled={drawerChapterIdx <= 0}
                    onClick={() =>
                      drawerChapterIdx > 0 &&
                      setDrawerChapterId(allChapters[drawerChapterIdx - 1].id)
                    }
                    className="rounded border border-[var(--border)] p-1 text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-35"
                    title="上一章"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={drawerChapterIdx >= allChapters.length - 1}
                    onClick={() =>
                      drawerChapterIdx < allChapters.length - 1 &&
                      setDrawerChapterId(allChapters[drawerChapterIdx + 1].id)
                    }
                    className="rounded border border-[var(--border)] p-1 text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-35"
                    title="下一章"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    openBrainstorm({
                      kind: 'chapter',
                      chapterNumber: drawerChapter.chapterNumber,
                      chapterTitle: drawerChapter.title,
                      content: drawerChapter.outline || '本章暂无细纲',
                    })
                  }
                  className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-lg border border-accent/40 px-2.5 py-1 text-xs font-medium text-accent hover:bg-accent-soft"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                  AI 问答改写
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onJumpToChapterProse(drawerChapter.id);
                    setDrawerChapterId(null);
                  }}
                  className="whitespace-nowrap shrink-0 rounded-lg border border-[var(--border-strong)] px-2.5 py-1 text-xs text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                >
                  写正文
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerChapterId(null)}
                  className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--text-muted)]">
                    章节标题
                  </label>
                  <input
                    type="text"
                    value={drawerChapter.title}
                    onChange={(e) => updateDrawerChapter(drawerChapter.id, { title: e.target.value })}
                    className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs font-medium"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--text-muted)]">
                    写作状态
                  </label>
                  <select
                    value={drawerChapter.status}
                    onChange={(e) =>
                      updateDrawerChapter(drawerChapter.id, {
                        status: e.target.value as ChapterStatus,
                      })
                    }
                    className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs"
                  >
                    {(Object.keys(CHAPTER_STATUS_LABEL) as ChapterStatus[]).map((st) => (
                      <option key={st} value={st}>
                        {CHAPTER_STATUS_LABEL[st]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Structured 7-col fields */}
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/30 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                    <Edit3 className="h-3.5 w-3.5 text-accent" />
                    七栏矩阵结构化字段
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={syncMatrixToText}
                      onChange={(e) => setSyncMatrixToText(e.target.checked)}
                      className="rounded border-[var(--border-strong)]"
                    />
                    修改时同步更新细纲文本标签
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                      功能标签（开局破局/打脸反杀/过渡蓄力…）
                    </label>
                    <input
                      type="text"
                      value={drawerMatrix.functionTag}
                      onChange={(e) =>
                        updateDrawerChapter(drawerChapter.id, {}, { functionTag: e.target.value })
                      }
                      placeholder="例：高潮反杀 / 信息差铺垫"
                      className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                      伏笔编号（逗号或斜杠分隔，如 埋F03, 收F01）
                    </label>
                    <input
                      type="text"
                      value={drawerMatrix.foreshadowRefs.join('、')}
                      onChange={(e) =>
                        updateDrawerChapter(
                          drawerChapter.id,
                          {},
                          {
                            foreshadowRefs: e.target.value
                              .split(/[、,，/／\s]+/)
                              .map((s) => s.trim())
                              .filter(Boolean),
                          }
                        )
                      }
                      placeholder="例：埋F03、复现F01"
                      className="focus-accent font-num w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                    核心事件摘要
                  </label>
                  <input
                    type="text"
                    value={drawerMatrix.coreEvent}
                    onChange={(e) =>
                      updateDrawerChapter(drawerChapter.id, {}, { coreEvent: e.target.value })
                    }
                    placeholder="一句话概括本章冲突推进与决策后果"
                    className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                      爽点落点
                    </label>
                    <input
                      type="text"
                      value={drawerMatrix.payoff}
                      onChange={(e) =>
                        updateDrawerChapter(drawerChapter.id, {}, { payoff: e.target.value })
                      }
                      placeholder="例：众目睽睽下借规则反杀强敌"
                      className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                      状态 / 数值读数（账本记录）
                    </label>
                    <input
                      type="text"
                      value={drawerMatrix.trackerReadout}
                      onChange={(e) =>
                        updateDrawerChapter(drawerChapter.id, {}, { trackerReadout: e.target.value })
                      }
                      placeholder="例：灵石+80 / 代价折损12% / 境界二阶"
                      className="focus-accent font-num w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                      主钩类型（防三连同钩）
                    </label>
                    <select
                      value={drawerMatrix.hookType}
                      onChange={(e) =>
                        updateDrawerChapter(drawerChapter.id, {}, { hookType: e.target.value })
                      }
                      className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                    >
                      <option value="">未分类</option>
                      {OUTLINE_HOOK_TYPES.map((ht) => (
                        <option key={ht} value={ht}>
                          {ht}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] text-[var(--text-muted)]">
                      章尾钩子具体悬念
                    </label>
                    <input
                      type="text"
                      value={drawerMatrix.hookNote}
                      onChange={(e) =>
                        updateDrawerChapter(drawerChapter.id, {}, { hookNote: e.target.value })
                      }
                      placeholder="章末最后一幕卡在哪句话或哪个异变"
                      className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>
              </div>

              {/* Full Outline Markdown Editor */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-semibold text-[var(--text-primary)]">
                    完整细纲正文（Markdown / 逻辑控制台）
                  </label>
                  <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-300">
                    <Check className="h-3 w-3" />
                    实时自动保存
                  </span>
                </div>
                <textarea
                  rows={12}
                  value={drawerChapter.outline}
                  onChange={(e) =>
                    updateDrawerChapter(drawerChapter.id, { outline: e.target.value })
                  }
                  placeholder="编写详细场次冲突、人物动机、出场名单、逻辑闭环与正文修订提示……"
                  className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-3 text-xs leading-relaxed"
                />
              </div>

              {drawerChapter.summary && (
                <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/35 p-3">
                  <div className="mb-1 text-[11px] font-semibold text-[var(--text-muted)]">
                    本章已沉淀长记忆摘要
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    {drawerChapter.summary}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Local AI Brainstorm & Divergence Drawer */}
      <LocalBrainstormDrawer
        open={brainstormOpen}
        novel={novel}
        focus={brainstormFocus}
        defaultModel={batchChoice.model}
        recommendedModel={batchChoice.recommendedModel}
        lightUtilityModel={lightChoice.model}
        defaultThinkingLevel={batchChoice.thinkingLevel}
        skills={skills}
        onOpenSkillLibrary={onOpenSkillLibrary}
        onResetSkillToDefault={onResetSkillToDefault}
        mountedSkillIds={outlineSkillIds}
        onToggleMountSkill={toggleOutlineSkill}
        onSetMountedSkillIds={setOutlineSkillIds}
        onClose={() => setBrainstormOpen(false)}
        onApplyNovelChanges={handleApplySyncedNovel}
        notify={notify}
      />

      {/* Multi-Round Self-Audit & External Report Synced Refactor Modal */}
      <MultiRoundAuditModal
        open={auditModalOpen}
        novel={novel}
        defaultModel={auditChoice.model}
        recommendedModel={auditChoice.recommendedModel}
        lightUtilityModel={lightChoice.model}
        defaultThinkingLevel={auditChoice.thinkingLevel}
        providerAvailability={providerAvailability}
        skills={skills}
        onOpenSkillLibrary={onOpenSkillLibrary}
        onResetSkillToDefault={onResetSkillToDefault}
        mountedSkillIds={outlineSkillIds}
        onToggleMountSkill={toggleOutlineSkill}
        onSetMountedSkillIds={setOutlineSkillIds}
        initialMode={targetedAuditReq ? 'self_audit' : auditModalMode}
        initialAuditScopeLayer={auditScopeLayerOverride}
        initialChapterRange={auditRangeOverride}
        initialUpstreamHints={upstreamHintsOverride}
        initialCustomDirective={targetedAuditReq?.directive}
        focusTitle={targetedAuditReq?.title}
        onClose={() => {
          setAuditModalOpen(false);
          setTargetedAuditReq(null);
          setAuditScopeLayerOverride('upstream_only');
          setAuditRangeOverride(undefined);
        }}
        onApplyNovelChanges={handleApplySyncedNovel}
        onJumpToChapter={(chapNum) => {
          const hit = allChapters.find((c) => c.chapterNumber === chapNum);
          if (hit) {
            setAuditModalOpen(false);
            setTargetedAuditReq(null);
            setDrawerChapterId(hit.id);
          } else {
            notify(`未在目录中找到第 ${chapNum} 章`, 'info');
          }
        }}
        notify={notify}
      />
    </div>
  );
}
