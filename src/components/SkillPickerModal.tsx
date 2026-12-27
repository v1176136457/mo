import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  SKILL_STAGE_LABELS,
  SkillRecommendationResult,
  WritingSkill,
  WritingSkillStage,
} from '../types';
import { groupSkillsForPicker, SkillPickerEntry } from '../skills';

interface SkillPickerModalProps {
  open: boolean;
  title?: string;
  skills: WritingSkill[];
  preferredStages?: WritingSkillStage[];
  mountedIds: string[];
  onToggle: (skillId: string) => void;
  onSetMountedIds?: (ids: string[]) => void;
  recommendation?: SkillRecommendationResult | null;
  recommendLoading?: boolean;
  onTriggerRecommend?: () => void;
  onOpenSkillLibrary?: () => void;
  onClose: () => void;
}

const ALL_STAGES: WritingSkillStage[] = [
  'worldview',
  'outline',
  'opening',
  'character',
  'plot',
  'dialogue',
  'polish',
  'script',
];

type FilterTab = 'preferred' | 'all' | 'mounted' | WritingSkillStage;

export function SkillPickerModal({
  open,
  title = '选择挂载 Skill',
  skills,
  preferredStages,
  mountedIds,
  onToggle,
  onSetMountedIds,
  recommendation,
  recommendLoading = false,
  onTriggerRecommend,
  onOpenSkillLibrary,
  onClose,
}: SkillPickerModalProps) {
  const [query, setQuery] = useState('');
  const [activeTab, setActiveTab] = useState<FilterTab>(
    preferredStages && preferredStages.length > 0 ? 'preferred' : 'all'
  );
  const [showFolded, setShowFolded] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveTab(preferredStages && preferredStages.length > 0 ? 'preferred' : 'all');
      setShowFolded(false);
    }
  }, [open, preferredStages]);

  const recommendedMap = useMemo(() => {
    const map = new Map<string, string>();
    if (!recommendation) return map;
    for (const id of recommendation.recommendedSkillIds || []) {
      const r = recommendation.reasons?.find((item) => item.skillId === id);
      map.set(id, r?.reason || 'AI 推荐');
    }
    return map;
  }, [recommendation]);

  const grouped = useMemo(() => groupSkillsForPicker(skills), [skills]);

  const masterIdsForScope = useMemo(() => {
    const prefSet = preferredStages && preferredStages.length > 0 ? new Set(preferredStages) : null;
    return skills
      .filter((s) => s.isFusionMaster && (!prefSet || prefSet.has(s.stage)))
      .map((s) => s.id);
  }, [skills, preferredStages]);

  const trimmedQuery = query.trim().toLowerCase();
  const mountedSet = useMemo(() => new Set(mountedIds), [mountedIds]);
  const prefSet = useMemo(() => new Set(preferredStages || []), [preferredStages]);

  const filterEntries = (entries: SkillPickerEntry[]) => {
    return entries.filter(({ skill, mergedIntoName, foldReason }) => {
      if (activeTab === 'mounted' && !mountedSet.has(skill.id)) return false;
      if (
        activeTab === 'preferred' &&
        prefSet.size > 0 &&
        !prefSet.has(skill.stage) &&
        !mountedSet.has(skill.id) &&
        !recommendedMap.has(skill.id)
      ) {
        return false;
      }
      if (
        activeTab !== 'all' &&
        activeTab !== 'preferred' &&
        activeTab !== 'mounted' &&
        skill.stage !== activeTab
      ) {
        return false;
      }
      if (!trimmedQuery) return true;
      const haystack = `${skill.name} ${skill.description} ${SKILL_STAGE_LABELS[skill.stage]} ${
        mergedIntoName || ''
      } ${foldReason || ''}`.toLowerCase();
      return haystack.includes(trimmedQuery);
    });
  };

  const filteredMasters = useMemo(
    () => filterEntries(grouped.masters),
    [grouped.masters, activeTab, trimmedQuery, mountedSet, prefSet, recommendedMap]
  );
  const filteredCore = useMemo(
    () => filterEntries(grouped.core),
    [grouped.core, activeTab, trimmedQuery, mountedSet, prefSet, recommendedMap]
  );
  const filteredFolded = useMemo(
    () => filterEntries(grouped.folded),
    [grouped.folded, activeTab, trimmedQuery, mountedSet, prefSet, recommendedMap]
  );

  // Auto-expand folded section when searching or viewing mounted items
  const foldedExpanded =
    showFolded ||
    Boolean(trimmedQuery) ||
    activeTab === 'mounted';

  if (!open) return null;

  const renderRow = (entry: SkillPickerEntry) => {
    const { skill, mergedIntoName, foldReason } = entry;
    const active = mountedSet.has(skill.id);
    const recReason = recommendedMap.get(skill.id);
    return (
      <button
        key={skill.id}
        type="button"
        onClick={() => onToggle(skill.id)}
        className={`flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors ${
          active
            ? 'border-accent bg-accent-soft/75 text-[var(--text-primary)]'
            : recReason
              ? 'border-accent/35 bg-[var(--surface-elevated)] hover:bg-accent-soft/35'
              : 'border-[var(--border)] bg-[var(--surface-elevated)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-muted)]/50'
        }`}
      >
        <span
          className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
            active
              ? 'border-accent bg-accent text-white'
              : 'border-[var(--border-strong)] bg-[var(--surface)]'
          }`}
        >
          {active && <Check className="h-3 w-3" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              {skill.name}
            </span>
            <span className="text-[11px] text-[var(--text-muted)]">
              {SKILL_STAGE_LABELS[skill.stage]}
              {skill.isFusionMaster ? ' · 全能母舰' : ''}
              {recReason ? ' · AI 推荐' : ''}
              {foldReason ? ` · ${foldReason}` : ''}
              {mergedIntoName ? `（→ ${mergedIntoName}）` : ''}
            </span>
          </div>
          {skill.description && (
            <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
              {skill.description}
            </p>
          )}
        </div>
      </button>
    );
  };

  const totalVisible = filteredMasters.length + filteredCore.length + filteredFolded.length;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/55 p-3 sm:p-5 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="surface-card flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex items-baseline gap-2.5">
              <h3 className="truncate text-sm font-bold text-[var(--text-primary)]">{title}</h3>
              <span className="font-num text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                已挂载 {mountedIds.length} 枚 · 共 {skills.length} 枚
              </span>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
              全能母舰与核心主项默认置顶，近义旧项与技法词条已自动收纳至底部折叠组
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
            aria-label="关闭 Skill 选择弹窗"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search & stage filter */}
        <div className="space-y-2.5 border-b border-[var(--border)] bg-[var(--surface-muted)]/30 px-5 py-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索 Skill 名称、用途或技法（如：节奏、反转、规则陷阱、去 AI）…"
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] py-1.5 pl-8 pr-8 text-xs text-[var(--text-primary)]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  aria-label="清空搜索"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {onTriggerRecommend && (
              <button
                type="button"
                disabled={recommendLoading}
                onClick={onTriggerRecommend}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-accent/40 bg-accent-soft px-3 text-[11px] font-medium text-accent hover:opacity-90 disabled:opacity-55 whitespace-nowrap shrink-0"
              >
                {recommendLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                AI 推荐组合
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {preferredStages && preferredStages.length > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab('preferred')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                  activeTab === 'preferred'
                    ? 'bg-accent text-white'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                }`}
              >
                当前推荐
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'all'
                  ? 'bg-accent text-white'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
              }`}
            >
              全部
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('mounted')}
              className={`font-num rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'mounted'
                  ? 'bg-accent text-white'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
              }`}
            >
              仅看已挂 ({mountedIds.length})
            </button>
            <span className="mx-1 h-3.5 w-px bg-[var(--border)] shrink-0" aria-hidden="true" />
            {ALL_STAGES.map((stage) => (
              <button
                key={stage}
                type="button"
                onClick={() => setActiveTab(stage)}
                className={`rounded-md px-2 py-1 text-[11px] whitespace-nowrap shrink-0 transition-colors ${
                  activeTab === stage
                    ? 'bg-accent text-white font-medium'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                }`}
              >
                {SKILL_STAGE_LABELS[stage]}
              </button>
            ))}
          </div>
        </div>

        {/* Scrollable 3-tier list */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {recommendation?.strategyNote && (
            <div className="rounded-lg border border-accent/25 bg-accent-soft/45 px-3 py-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
              <span className="font-semibold text-accent">AI 推荐策略：</span>
              {recommendation.strategyNote}
            </div>
          )}

          {totalVisible === 0 && (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              未找到匹配的 Skill，换个关键词或切换「全部」分类试试。
            </div>
          )}

          {filteredMasters.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-baseline justify-between">
                <h4 className="text-[11px] font-semibold text-[var(--text-primary)]">
                  全能融合母舰（置顶推荐）
                </h4>
                <span className="font-num text-[11px] text-[var(--text-muted)]">
                  {filteredMasters.length} 枚
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {filteredMasters.map(renderRow)}
              </div>
            </section>
          )}

          {filteredCore.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-baseline justify-between">
                <h4 className="text-[11px] font-semibold text-[var(--text-primary)]">
                  核心精选 Skill
                </h4>
                <span className="font-num text-[11px] text-[var(--text-muted)]">
                  {filteredCore.length} 枚
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {filteredCore.map(renderRow)}
              </div>
            </section>
          )}

          {filteredFolded.length > 0 && (
            <section className="border-t border-[var(--border)] pt-3 space-y-2">
              <button
                type="button"
                onClick={() => setShowFolded((v) => !v)}
                className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left hover:bg-[var(--surface-muted)]/60 transition-colors"
              >
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                  {foldedExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  更多细分、已归并旧项与技法词条
                </span>
                <span className="font-num text-[11px] text-[var(--text-muted)]">
                  {filteredFolded.length} 枚
                  {filteredFolded.filter((e) => mountedSet.has(e.skill.id)).length > 0
                    ? ` · 已挂 ${filteredFolded.filter((e) => mountedSet.has(e.skill.id)).length}`
                    : ''}
                </span>
              </button>
              {foldedExpanded && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {filteredFolded.map(renderRow)}
                </div>
              )}
            </section>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-5 py-3">
          <div className="flex items-center gap-3 text-[11px]">
            <span className="font-num text-[var(--text-secondary)]">
              当前已选 <strong className="text-[var(--text-primary)]">{mountedIds.length}</strong> 枚
            </span>
            {onOpenSkillLibrary && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSkillLibrary();
                }}
                className="font-medium text-accent hover:underline whitespace-nowrap shrink-0"
              >
                管理 Skill 仓库
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {masterIdsForScope.length > 0 && onSetMountedIds && (
              <button
                type="button"
                onClick={() => onSetMountedIds(masterIdsForScope)}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-accent hover:text-accent whitespace-nowrap shrink-0"
              >
                一键挂母舰
              </button>
            )}
            {mountedIds.length > 0 && onSetMountedIds && (
              <button
                type="button"
                onClick={() => onSetMountedIds([])}
                className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] whitespace-nowrap shrink-0"
              >
                清空
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="btn-accent rounded-lg px-4 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0"
            >
              完成
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
