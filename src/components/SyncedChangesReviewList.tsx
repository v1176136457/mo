import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Edit3,
  FileText,
  Layers,
  Sparkles,
  Square,
  Users,
} from 'lucide-react';
import { BIBLE_CATEGORY_LABEL, SyncedChangeItem, SyncedChangeTarget } from '../types';

interface SyncedChangesReviewListProps {
  changes: SyncedChangeItem[];
  selectedIds: Set<string>;
  onToggleId: (id: string) => void;
  onSelectIds: (ids: string[], checked: boolean) => void;
  onEditAfterValue?: (id: string, nextValue: string) => void;
  itemFailureReasons?: Record<string, string>;
  emptyText?: string;
}

const TARGET_META: Record<
  SyncedChangeTarget,
  { label: string; hint: string; icon: typeof FileText; order: number }
> = {
  novel_field: {
    label: 'L1 · 作品核心档案',
    hint: '卖点 / 简介 / 金手指 / 世界观规则 / 等级体系 / 主角路线',
    icon: Sparkles,
    order: 0,
  },
  world_bible: {
    label: 'L2 · 六维设定与伏笔台账',
    hint: '角色 / 世界观 / 伏笔 / 物品 / 事件同步更新',
    icon: Users,
    order: 1,
  },
  master_outline: {
    label: 'L3 · 全书总大纲',
    hint: '总纲分节修订或体系增补',
    icon: BookOpen,
    order: 2,
  },
  volume: {
    label: 'L4 · 分卷卷纲',
    hint: '卷级主线与卷末高潮钩子同步',
    icon: Layers,
    order: 3,
  },
  chapter: {
    label: 'L5 · 章节细纲与联改提示',
    hint: '细纲文本、七栏矩阵字段、摘要与正文待修标记',
    icon: FileText,
    order: 4,
  },
};

const ACTION_LABEL: Record<SyncedChangeItem['action'], string> = {
  update: '修订更新',
  add: '新增条目',
  section_replace: '分节替换',
  flag_review: '标记正文待修',
};

const NOVEL_FIELD_LABEL: Record<string, string> = {
  tagline: '一句话卖点',
  synopsis: '作品简介',
  goldenFinger: '金手指/核心外挂',
  coreConflict: '核心矛盾',
  worldRules: '世界观规则',
  powerHierarchy: '等级力量表',
  protagonistIdentity: '主角身份',
  upgradePath: '主角升级线',
};

export function SyncedChangesReviewList({
  changes,
  selectedIds,
  onToggleId,
  onSelectIds,
  onEditAfterValue,
  itemFailureReasons,
  emptyText = '暂无可同步写回的联动修改项。',
}: SyncedChangesReviewListProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const grouped = useMemo(() => {
    const map = new Map<SyncedChangeTarget, SyncedChangeItem[]>();
    for (const item of changes) {
      const list = map.get(item.target) || [];
      list.push(item);
      map.set(item.target, list);
    }
    return Array.from(map.entries())
      .map(([target, list]) => {
        const sorted = [...list].sort((a, b) => {
          if (target === 'volume') return (a.volumeIndex ?? 9999) - (b.volumeIndex ?? 9999);
          if (target === 'chapter') return (a.chapterNumber ?? 9999) - (b.chapterNumber ?? 9999);
          return (a.dependencyLevel ?? 9) - (b.dependencyLevel ?? 9);
        });
        return [target, sorted] as [SyncedChangeTarget, SyncedChangeItem[]];
      })
      .sort((a, b) => TARGET_META[a[0]].order - TARGET_META[b[0]].order);
  }, [changes]);

  if (changes.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-muted)]/30 p-6 text-center text-xs text-[var(--text-muted)]">
        {emptyText}
      </div>
    );
  }

  const allSelected = changes.every((c) => selectedIds.has(c.id));
  const selectedCount = changes.filter((c) => selectedIds.has(c.id)).length;

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/40 px-3 py-2">
        <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
          <span className="font-semibold text-[var(--text-primary)]">关联变更清单</span>
          <span className="font-num text-[11px] text-[var(--text-muted)]">
            已勾选 {selectedCount} / {changes.length} 项
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              onSelectIds(
                changes.map((c) => c.id),
                !allSelected
              )
            }
            className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
          >
            {allSelected ? (
              <>
                <Square className="h-3 w-3" />
                取消全选
              </>
            ) : (
              <>
                <CheckSquare className="h-3 w-3 text-accent" />
                全部勾选
              </>
            )}
          </button>
        </div>
      </div>

      {/* Groups */}
      <div className="space-y-3">
        {grouped.map(([target, items]) => {
          const meta = TARGET_META[target];
          const Icon = meta.icon;
          const groupSelectedCount = items.filter((i) => selectedIds.has(i.id)).length;
          const groupAllSelected = groupSelectedCount === items.length;
          const isCollapsed = Boolean(collapsedGroups[target]);

          return (
            <div
              key={target}
              className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-muted)]/35 px-3.5 py-2.5">
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedGroups((p) => ({ ...p, [target]: !p[target] }))
                  }
                  className="flex min-w-0 items-center gap-2 text-left"
                >
                  {isCollapsed ? (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  )}
                  <Icon className="h-3.5 w-3.5 shrink-0 text-accent" />
                  <span className="text-xs font-bold text-[var(--text-primary)]">{meta.label}</span>
                  <span className="font-num text-[11px] text-[var(--text-muted)]">
                    ({groupSelectedCount}/{items.length})
                  </span>
                  <span className="hidden truncate text-[11px] text-[var(--text-muted)] sm:inline">
                    · {meta.hint}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onSelectIds(
                      items.map((i) => i.id),
                      !groupAllSelected
                    )
                  }
                  className="whitespace-nowrap shrink-0 text-[11px] font-medium text-accent hover:underline"
                >
                  {groupAllSelected ? '取消本类' : '全选本类'}
                </button>
              </div>

              {!isCollapsed && (
                <div className="divide-y divide-[var(--border)]">
                  {items.map((item) => {
                    const checked = selectedIds.has(item.id);
                    const isEditing = editingId === item.id;

                    const targetDesc =
                      item.target === 'novel_field' && item.novelField
                        ? NOVEL_FIELD_LABEL[item.novelField] || item.novelField
                        : item.target === 'master_outline' && item.sectionHeading
                          ? `小节：${item.sectionHeading}`
                          : item.target === 'volume'
                            ? item.volumeTitle ||
                              (item.volumeIndex ? `第 ${item.volumeIndex} 卷` : '分卷')
                            : item.target === 'chapter'
                              ? `第 ${item.chapterNumber ?? '?'} 章${
                                  item.chapterTitle ? ` · ${item.chapterTitle}` : ''
                                }`
                              : item.target === 'world_bible'
                                ? `${
                                    item.bibleCategory
                                      ? BIBLE_CATEGORY_LABEL[item.bibleCategory]
                                      : '设定'
                                  } · ${item.bibleName || '未命名'}`
                                : '';

                    return (
                      <div
                        key={item.id}
                        className={`p-3.5 transition-colors ${
                          checked ? 'bg-transparent' : 'bg-[var(--surface-muted)]/20 opacity-75'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <button
                            type="button"
                            onClick={() => onToggleId(item.id)}
                            aria-label={checked ? '取消勾选此改动' : '勾选此改动'}
                            className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                              checked
                                ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                                : 'border-[var(--border-strong)] bg-[var(--surface)]'
                            }`}
                          >
                            {checked && <Check className="h-3 w-3" />}
                          </button>

                          <div className="min-w-0 flex-1 space-y-2">
                            {/* Header row */}
                            {((item.target === 'volume' && item.action === 'add') ||
                              (item.target === 'master_outline' && item.action === 'update')) && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                {item.target === 'volume' && item.action === 'add' && (
                                  <span className="inline-flex items-center gap-1 rounded border border-amber-500/50 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                                    <AlertTriangle className="h-3 w-3" />
                                    将新建分卷目录（默认不勾选）
                                  </span>
                                )}
                                {item.target === 'master_outline' && item.action === 'update' && (
                                  <span className="inline-flex items-center gap-1 rounded border border-rose-500/50 bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:text-rose-300">
                                    <AlertCircle className="h-3 w-3" />
                                    整篇覆盖总纲（高风险·防毁纲已默认取消勾选）
                                  </span>
                                )}
                              </div>
                            )}
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-bold text-[var(--text-primary)]">
                                  {item.title}
                                </span>
                                {targetDesc && (
                                  <span className="font-num text-[11px] font-medium text-accent">
                                    {targetDesc}
                                  </span>
                                )}
                                <span className="text-[10px] text-[var(--text-muted)]">
                                  [{ACTION_LABEL[item.action] || item.action}]
                                </span>
                                {(item.chapterId || item.bibleEntryId || item.volumeId || item.beforeHash) && (
                                  <span
                                    className="text-[10px] text-emerald-700 dark:text-emerald-300"
                                    title="已绑定目标 ID 或修订前内容指纹校验"
                                  >
                                    · {item.beforeHash ? '已绑ID与版本校验' : '已绑目标ID'}
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-2">
                                {item.severity === 'critical' && (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                                    <AlertCircle className="h-3 w-3" />
                                    关键修复
                                  </span>
                                )}
                                {item.severity === 'important' && (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                                    <AlertTriangle className="h-3 w-3" />
                                    联动同步
                                  </span>
                                )}
                                {onEditAfterValue && (
                                  <button
                                    type="button"
                                    onClick={() => setEditingId(isEditing ? null : item.id)}
                                    className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded border border-[var(--border)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                                  >
                                    <Edit3 className="h-3 w-3" />
                                    {isEditing ? '完成编辑' : '微调内容'}
                                  </button>
                                )}
                              </div>
                            </div>

                            {itemFailureReasons?.[item.id] && (
                              <div className="tint-danger flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px]">
                                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                <span>上次写回未应用：{itemFailureReasons[item.id]}</span>
                              </div>
                            )}

                            {/* Reason & Dependency Chain */}
                            {item.reason && (
                              <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                                联动依据：{item.reason}
                              </p>
                            )}
                            {(item.upstreamTrigger ||
                              (item.downstreamImpacts && item.downstreamImpacts.length > 0)) && (
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]">
                                {item.upstreamTrigger && (
                                  <span>
                                    源头触发：
                                    <span className="text-[var(--text-primary)]">
                                      {item.upstreamTrigger}
                                    </span>
                                  </span>
                                )}
                                {item.downstreamImpacts && item.downstreamImpacts.length > 0 && (
                                  <span>
                                    连带波及：{item.downstreamImpacts.join(' · ')}
                                  </span>
                                )}
                              </div>
                            )}

                            {/* Extra matrix/prose hints */}
                            {item.extraMeta &&
                              (item.extraMeta.functionTag ||
                                item.extraMeta.hookType ||
                                item.extraMeta.payoff ||
                                item.extraMeta.trackerReadout ||
                                item.extraMeta.proseInstruction) && (
                                <div className="flex flex-wrap gap-x-3 gap-y-1 rounded-lg bg-[var(--surface-muted)]/45 px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)]">
                                  {item.extraMeta.functionTag && (
                                    <span>类型：{item.extraMeta.functionTag}</span>
                                  )}
                                  {item.extraMeta.payoff && (
                                    <span>爽点：{item.extraMeta.payoff}</span>
                                  )}
                                  {item.extraMeta.hookType && (
                                    <span>
                                      主钩：{item.extraMeta.hookType}
                                      {item.extraMeta.hookNote ? `（${item.extraMeta.hookNote}）` : ''}
                                    </span>
                                  )}
                                  {item.extraMeta.trackerReadout && (
                                    <span className="font-num">
                                      读数：{item.extraMeta.trackerReadout}
                                    </span>
                                  )}
                                  {item.extraMeta.proseInstruction && (
                                    <span className="text-amber-700 dark:text-amber-300">
                                      正文待修：{item.extraMeta.proseInstruction}
                                    </span>
                                  )}
                                </div>
                              )}

                            {/* Diff preview / editor */}
                            <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
                              {item.beforePreview && (
                                <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/30 p-2.5">
                                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                                    修改前参考
                                  </div>
                                  <p className="max-h-28 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed text-[var(--text-muted)]">
                                    {item.beforePreview}
                                  </p>
                                </div>
                              )}
                              <div
                                className={`rounded-lg border border-emerald-500/30 bg-emerald-500/[0.04] p-2.5 ${
                                  item.beforePreview ? '' : 'lg:col-span-2'
                                }`}
                              >
                                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                                  写回后新内容
                                </div>
                                {isEditing && onEditAfterValue ? (
                                  <textarea
                                    rows={4}
                                    value={item.afterValue}
                                    onChange={(e) => onEditAfterValue(item.id, e.target.value)}
                                    className="focus-accent w-full rounded border border-[var(--border-strong)] bg-[var(--surface)] p-2 text-[11px] leading-relaxed text-[var(--text-primary)]"
                                  />
                                ) : (
                                  <p className="max-h-36 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed text-[var(--text-primary)]">
                                    {item.afterValue || '（无正文字段覆盖，仅同步元数据/提示）'}
                                  </p>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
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
  );
}
