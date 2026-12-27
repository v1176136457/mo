import { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  Pencil,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { groupSkillsForPicker, SkillPickerEntry } from '../skills';
import {
  SKILL_STAGE_LABELS,
  SkillRecommendationResult,
  WritingSkill,
  WritingSkillStage,
} from '../types';

interface SkillMountBarProps {
  title?: string;
  subtitle?: string;
  skills: WritingSkill[];
  preferredStages?: WritingSkillStage[];
  mountedIds: string[];
  onToggle: (skillId: string) => void;
  onSetMountedIds?: (ids: string[]) => void;
  recommendation?: SkillRecommendationResult | null;
  recommendLoading?: boolean;
  onTriggerRecommend?: () => void;
  autoRecommend?: boolean;
  onToggleAutoRecommend?: (next: boolean) => void;
  onOpenSkillLibrary?: (focusSkillId?: string) => void;
  onResetSkillToDefault?: (skillId: string) => void;
  compact?: boolean;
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

export function SkillMountBar({
  title = 'Skill 约束',
  subtitle,
  skills,
  preferredStages,
  mountedIds,
  onToggle,
  onSetMountedIds,
  recommendation,
  recommendLoading = false,
  onTriggerRecommend,
  autoRecommend,
  onToggleAutoRecommend,
  onOpenSkillLibrary,
  onResetSkillToDefault,
  compact = false,
}: SkillMountBarProps) {
  const [expanded, setExpanded] = useState(false);
  const [showFolded, setShowFolded] = useState(false);
  const [query, setQuery] = useState('');
  const [activeTab, setActiveTab] = useState<FilterTab>(
    preferredStages && preferredStages.length > 0 ? 'preferred' : 'all'
  );

  const mountedSet = useMemo(() => new Set(mountedIds), [mountedIds]);
  const mountedSkills = useMemo(
    () => skills.filter((s) => mountedSet.has(s.id)),
    [skills, mountedSet]
  );
  const modifiedCount = useMemo(
    () => skills.filter((s) => s.isModified).length,
    [skills]
  );

  const masterIdsForScope = useMemo(() => {
    const prefSet = preferredStages && preferredStages.length > 0 ? new Set(preferredStages) : null;
    return skills
      .filter((s) => s.isFusionMaster && (!prefSet || prefSet.has(s.stage)))
      .map((s) => s.id);
  }, [skills, preferredStages]);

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
  const trimmedQuery = query.trim().toLowerCase();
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
      const haystack = `${skill.name} ${skill.description} ${skill.instruction} ${
        SKILL_STAGE_LABELS[skill.stage]
      } ${mergedIntoName || ''} ${foldReason || ''}`.toLowerCase();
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

  const primaryEntries = useMemo(
    () => [...filteredMasters, ...filteredCore],
    [filteredMasters, filteredCore]
  );

  const foldedMountedCount = useMemo(
    () => filteredFolded.filter((entry) => mountedSet.has(entry.skill.id)).length,
    [filteredFolded, mountedSet]
  );

  const foldedExpanded = showFolded || Boolean(trimmedQuery) || activeTab === 'mounted';

  const previewLimit = compact ? 1 : 2;
  const previewSkills = mountedSkills.slice(0, previewLimit);
  const extraCount = Math.max(0, mountedSkills.length - previewSkills.length);

  const gridColsClass = compact
    ? 'grid grid-cols-1 gap-2'
    : 'grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4';

  const renderCard = (entry: SkillPickerEntry) => {
    const { skill, mergedIntoName, foldReason } = entry;
    const isMounted = mountedSet.has(skill.id);
    const recReason = recommendedMap.get(skill.id);

    return (
      <div
        key={skill.id}
        className={`flex flex-col justify-between rounded-xl border p-3 transition-colors ${
          isMounted
            ? 'border-accent bg-accent-soft/55'
            : skill.isModified
              ? 'border-amber-500/40 bg-amber-500/[0.04]'
              : 'border-[var(--border)] bg-[var(--surface)]'
        }`}
      >
        <div className="space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <h4 className="min-w-0 text-xs font-bold leading-snug text-[var(--text-primary)]">
              {skill.name}
            </h4>
            <span
              className={`font-num shrink-0 whitespace-nowrap text-[11px] font-semibold ${
                isMounted ? 'text-accent' : 'text-[var(--text-muted)]'
              }`}
            >
              {isMounted ? '已挂载' : '未挂'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
            <span className="font-medium text-[var(--text-secondary)]">
              {SKILL_STAGE_LABELS[skill.stage]}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {skill.isFusionMaster ? '全能融合母舰' : skill.isOfficial ? '官方基准' : '自建规则'}
            </span>
            {skill.isModified && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-amber-600 dark:text-amber-400">已修改</span>
              </>
            )}
            {recReason && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-accent">AI 推荐</span>
              </>
            )}
          </div>

          <p
            className="line-clamp-2 text-[11px] leading-relaxed text-[var(--text-secondary)]"
            title={skill.description}
          >
            {skill.description}
          </p>

          {(mergedIntoName || recReason) && (
            <p className="line-clamp-1 text-[10px] leading-snug text-amber-700 dark:text-amber-300">
              {mergedIntoName
                ? `${foldReason || '归并项'} · 主锚点「${mergedIntoName}」`
                : `匹配理由：${recReason}`}
            </p>
          )}
        </div>

        <div className="mt-2.5 flex items-center gap-1.5 pt-1">
          <button
            type="button"
            onClick={() => onToggle(skill.id)}
            className={`inline-flex flex-1 items-center justify-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors ${
              isMounted
                ? 'border-accent bg-[var(--accent)] text-white hover:opacity-90'
                : 'border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--text-primary)] hover:border-accent hover:text-accent'
            }`}
          >
            {isMounted && <Check className="h-3 w-3 shrink-0" />}
            {isMounted ? '已挂载' : '挂载此项'}
          </button>

          {onOpenSkillLibrary && (
            <button
              type="button"
              onClick={() => onOpenSkillLibrary(skill.id)}
              title={`编辑「${skill.name}」（同步全局）`}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:border-accent hover:text-accent whitespace-nowrap"
            >
              <Pencil className="h-3 w-3" />
              编辑
            </button>
          )}

          {skill.isModified && onResetSkillToDefault && (
            <button
              type="button"
              onClick={() => onResetSkillToDefault(skill.id)}
              title={`恢复「${skill.name}」为默认架构`}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-700 hover:bg-amber-500/15 dark:text-amber-300 whitespace-nowrap"
            >
              <RotateCcw className="h-3 w-3" />
              恢复
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      className={`rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] ${
        compact ? 'px-3 py-2.5' : 'px-4 py-3'
      } space-y-2.5`}
    >
      {/* Collapsed / Header Summary Line (Ten-Dim style) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
          <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span className="text-xs font-bold text-[var(--text-primary)] whitespace-nowrap shrink-0">
            {title}
          </span>
          <span className="font-num text-[11px] text-[var(--text-muted)] whitespace-nowrap shrink-0">
            · {mountedIds.length} 枚
            {modifiedCount > 0 ? ` · ${modifiedCount} 已调优` : ''}
          </span>
          {previewSkills.map((skill) => (
            <button
              key={skill.id}
              type="button"
              onClick={() => onToggle(skill.id)}
              title={`点击卸载：${skill.name}`}
              className="inline-flex max-w-[160px] items-center gap-1 rounded-md border border-accent/35 bg-accent-soft/75 px-1.5 py-0.5 text-[11px] font-medium text-accent hover:opacity-85 whitespace-nowrap shrink-0"
            >
              <span className="truncate">{skill.name.replace(/（全能融合）$/, '')}</span>
              <X className="h-3 w-3 shrink-0 opacity-75" />
            </button>
          ))}
          {extraCount > 0 && (
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="font-num text-[11px] font-medium text-accent hover:underline whitespace-nowrap shrink-0"
            >
              +{extraCount}
            </button>
          )}
          {mountedSkills.length === 0 && subtitle && !compact && (
            <span className="truncate text-[11px] text-[var(--text-muted)]">{subtitle}</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {typeof autoRecommend === 'boolean' && onToggleAutoRecommend && !compact && (
            <label className="mr-0.5 inline-flex cursor-pointer items-center gap-1 text-[11px] text-[var(--text-secondary)] whitespace-nowrap shrink-0">
              <input
                type="checkbox"
                checked={autoRecommend}
                onChange={(e) => onToggleAutoRecommend(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent)]"
              />
              自动匹配
            </label>
          )}
          {masterIdsForScope.length > 0 && onSetMountedIds && (
            <button
              type="button"
              onClick={() => onSetMountedIds(masterIdsForScope)}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-accent hover:text-accent whitespace-nowrap shrink-0 transition-colors"
              title="一键挂载当前阶段的全能融合母舰 Skill"
            >
              全能母舰
            </button>
          )}
          {onTriggerRecommend && (
            <button
              type="button"
              disabled={recommendLoading}
              onClick={onTriggerRecommend}
              className="inline-flex items-center gap-1 rounded-lg border border-accent/35 bg-accent-soft px-2.5 py-1 text-[11px] font-medium text-accent transition-opacity hover:opacity-90 disabled:opacity-60 whitespace-nowrap shrink-0"
              title="由轻量模型自动匹配最合适的 Skill 组合"
            >
              {recommendLoading ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Sparkles className="h-3 w-3" />
              )}
              {recommendLoading ? '匹配中' : 'AI 推荐'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-accent hover:text-accent whitespace-nowrap shrink-0 transition-colors"
          >
            {expanded ? (
              <>
                <ChevronUp className="h-3.5 w-3.5" />
                收起 Skill 面板
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" />
                展开 Skill 面板
                <span className="font-num ml-0.5 text-[10px] font-semibold text-[var(--text-muted)]">
                  ({skills.length})
                </span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Collapsed strategy preview when AI recommendation exists */}
      {!expanded && recommendation?.strategyNote && (
        <div className="border-t border-[var(--border)]/70 pt-1.5 text-[11px] text-[var(--text-secondary)]">
          <p className="truncate">
            <span className="font-semibold text-accent">推荐策略：</span>
            {recommendation.strategyNote}
          </p>
        </div>
      )}

      {/* Expanded Inline Ten-Dimension Style Card Grid */}
      {expanded && (
        <div className="space-y-3 border-t border-[var(--border)] pt-3">
          {/* Toolbar: search + quick utilities */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative min-w-[180px] flex-1 max-w-sm">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索 Skill 名称、简介或指令…"
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] py-1.5 pl-8 pr-7 text-xs text-[var(--text-primary)]"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="清空搜索"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {onSetMountedIds && mountedIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => onSetMountedIds([])}
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:text-rose-500 whitespace-nowrap shrink-0"
                >
                  清空已选
                </button>
              )}
              {onOpenSkillLibrary && (
                <button
                  type="button"
                  onClick={() => onOpenSkillLibrary()}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-accent hover:text-accent whitespace-nowrap shrink-0"
                >
                  <Pencil className="h-3 w-3" />
                  管理 / 批量恢复仓库
                </button>
              )}
            </div>
          </div>

          {/* Stage filter tabs */}
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5 text-[11px]">
            {preferredStages && preferredStages.length > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab('preferred')}
                className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap shrink-0 transition-colors ${
                  activeTab === 'preferred'
                    ? 'bg-accent-soft text-accent'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                }`}
              >
                本场推荐
              </button>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'all'
                  ? 'bg-accent-soft text-accent'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
              }`}
            >
              全部
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('mounted')}
              className={`font-num rounded-md px-2.5 py-1 font-medium whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'mounted'
                  ? 'bg-accent-soft text-accent'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
              }`}
            >
              仅看已挂 ({mountedIds.length})
            </button>
            {ALL_STAGES.map((stage) => (
              <button
                key={stage}
                type="button"
                onClick={() => setActiveTab(stage)}
                className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap shrink-0 transition-colors ${
                  activeTab === stage
                    ? 'bg-accent-soft text-accent'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                }`}
              >
                {SKILL_STAGE_LABELS[stage]}
              </button>
            ))}
          </div>

          {/* Strategy Banner */}
          {recommendation?.strategyNote && (
            <div className="rounded-lg bg-[var(--surface)] px-3 py-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
              <span className="font-semibold text-accent">AI 挂载策略：</span>
              {recommendation.strategyNote}
            </div>
          )}

          {/* Grid Body (bounded height inside narrow sidebars, full flow in wide workspace) */}
          <div className={compact ? 'max-h-[420px] overflow-y-auto pr-1 space-y-3' : 'space-y-3'}>
            {primaryEntries.length === 0 && filteredFolded.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] py-8 text-center text-xs text-[var(--text-muted)]">
                暂无匹配的 Skill；可清空搜索词或切换「全部」查看。
              </div>
            ) : (
              <>
                {primaryEntries.length > 0 && (
                  <div className={gridColsClass}>{primaryEntries.map(renderCard)}</div>
                )}

                {filteredFolded.length > 0 && (
                  <div className="space-y-2.5 border-t border-[var(--border)] pt-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-semibold text-[var(--text-primary)]">
                          更多细分、已归并旧项与技法词条
                        </span>
                        <span className="font-num text-[11px] text-[var(--text-muted)]">
                          {filteredFolded.length} 枚
                          {foldedMountedCount > 0 ? ` · 已挂 ${foldedMountedCount}` : ''}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowFolded((v) => !v)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:border-accent hover:text-accent whitespace-nowrap shrink-0"
                      >
                        {foldedExpanded ? (
                          <>
                            <ChevronUp className="h-3.5 w-3.5" />
                            收起更多旧项
                          </>
                        ) : (
                          <>
                            <ChevronDown className="h-3.5 w-3.5" />
                            展开更多旧项
                          </>
                        )}
                      </button>
                    </div>

                    {foldedExpanded && (
                      <div className={gridColsClass}>{filteredFolded.map(renderCard)}</div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
