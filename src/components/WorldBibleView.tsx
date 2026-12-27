import { useMemo, useState } from 'react';
import { CheckCircle2, Circle, Layers, Plus, Trash2 } from 'lucide-react';
import {
  AgentRoleRoutingConfig,
  BIBLE_CATEGORY_LABEL,
  BIBLE_TARGET_MINIMUMS,
  BibleCategory,
  FreeModelId,
  Novel,
  ThinkingLevelOption,
  WorldBibleEntry,
} from '../types';
import { uid } from '../utils';
import { KNOWLEDGE_PROVENANCE_LABEL } from '../consistency';
import { ConsistencyAuditPanel } from './ConsistencyAuditPanel';

interface WorldBibleViewProps {
  novels: Novel[];
  activeNovelId: string | null;
  agentRouting?: AgentRoleRoutingConfig;
  defaultModel?: FreeModelId;
  defaultThinkingLevel?: ThinkingLevelOption;
  onSelectNovel: (id: string) => void;
  onUpdateNovel: (novelId: string, updater: (prev: Novel) => Novel) => void;
  onJumpToChapter?: (novelId: string, chapterNumber: number) => void;
  onSendToReviewer?: (novelId: string, chapterNumber: number, instruction: string) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
  embeddedNovel?: Novel | null;
}

const CATEGORIES = Object.keys(BIBLE_CATEGORY_LABEL) as BibleCategory[];

export function WorldBibleView({
  novels,
  activeNovelId,
  agentRouting,
  defaultModel = 'gemini-helium',
  defaultThinkingLevel = 'auto',
  onSelectNovel,
  onUpdateNovel,
  onJumpToChapter,
  onSendToReviewer,
  notify,
  embeddedNovel = null,
}: WorldBibleViewProps) {
  const novel = embeddedNovel ?? novels.find((n) => n.id === activeNovelId) ?? novels[0] ?? null;
  const [viewTab, setViewTab] = useState<'ledger' | 'audit'>('ledger');
  const [catFilter, setCatFilter] = useState<'all' | BibleCategory>('all');
  const [search, setSearch] = useState('');

  // Add bible entry form
  const [newCategory, setNewCategory] = useState<BibleCategory>('character');
  const [newName, setNewName] = useState('');
  const [newStatus, setNewStatus] = useState('');
  const [newChapter, setNewChapter] = useState<number>(1);
  const [newTargetPayoff, setNewTargetPayoff] = useState('');
  const [newSourceType, setNewSourceType] = useState<'author_setting' | 'prose_fact' | 'unverified'>(
    'author_setting'
  );
  const [newDesc, setNewDesc] = useState('');

  const categoryCounts = useMemo(() => {
    const counts: Record<BibleCategory, number> = {
      worldview: 0,
      character: 0,
      foreshadow: 0,
      location: 0,
      item: 0,
      event: 0,
    };
    if (!novel) return counts;
    for (const entry of novel.worldBible) {
      counts[entry.category] = (counts[entry.category] || 0) + 1;
    }
    return counts;
  }, [novel]);

  if (!novel) {
    return (
      <div className="mx-auto max-w-4xl p-8 text-center">
        <Layers className="mx-auto h-8 w-8 text-[var(--text-muted)]" />
        <p className="mt-3 text-sm text-[var(--text-secondary)]">请先创建一部作品再管理设定库。</p>
      </div>
    );
  }

  const filteredBible = novel.worldBible.filter((e) => {
    if (catFilter !== 'all' && e.category !== catFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        e.name.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q) ||
        (e.status || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const handleAddBible = () => {
    if (!newName.trim() || !newDesc.trim()) {
      notify('请填写设定名称与详细说明。', 'info');
      return;
    }
    const entry: WorldBibleEntry = {
      id: uid('wb'),
      category: newCategory,
      name: newName.trim(),
      status: newStatus.trim() || (newCategory === 'foreshadow' ? '待回收' : '生效中'),
      description: newDesc.trim(),
      firstChapter: Math.max(1, Number(newChapter) || 1),
      ...(newCategory === 'foreshadow' && newTargetPayoff.trim()
        ? { targetPayoff: newTargetPayoff.trim() }
        : {}),
      resolved: false,
      sourceType: newSourceType,
      lastEditSource: 'user',
      updatedAt: Date.now(),
    };
    onUpdateNovel(novel.id, (prev) => ({
      ...prev,
      updatedAt: Date.now(),
      worldBible: [entry, ...prev.worldBible],
    }));
    setNewName('');
    setNewStatus('');
    setNewTargetPayoff('');
    setNewDesc('');
    notify(`已添加设定「${entry.name}」`, 'success');
  };

  const handleSetEntryProvenance = (
    entryId: string,
    sourceType: 'author_setting' | 'unverified'
  ) => {
    const now = Date.now();
    onUpdateNovel(novel.id, (prev) => ({
      ...prev,
      updatedAt: now,
      worldBible: prev.worldBible.map((item) =>
        item.id === entryId
          ? { ...item, sourceType, lastEditSource: 'user', updatedAt: now }
          : item
      ),
    }));
    notify(sourceType === 'author_setting' ? '已确认为作者定案' : '已标为待核验状态', 'success');
  };

  return (
    <div className={embeddedNovel ? 'space-y-5' : 'mx-auto max-w-6xl space-y-6 p-6 lg:p-8'}>
      {!embeddedNovel && (
        <div className="space-y-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h1 className="font-display-serif text-2xl font-bold text-[var(--text-primary)]">
                六维设定知识库与跨章体检
              </h1>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                统一维护世界观、角色、伏笔、地点、物品与事件节点，并实时体检伏笔回收与跨章一致性。
              </p>
            </div>

            <select
              value={novel.id}
              onChange={(e) => onSelectNovel(e.target.value)}
              className="focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-sm text-[var(--text-primary)]"
              aria-label="选择作品"
            >
              {novels.map((n) => (
                <option key={n.id} value={n.id}>《{n.title}》</option>
              ))}
            </select>
          </div>

          <div className="inline-flex items-center gap-1 rounded-lg bg-[var(--surface-muted)] p-1">
            <button
              type="button"
              onClick={() => setViewTab('ledger')}
              className={`rounded-md px-4 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                viewTab === 'ledger'
                  ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              设定与伏笔台账
            </button>
            <button
              type="button"
              onClick={() => setViewTab('audit')}
              className={`rounded-md px-4 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                viewTab === 'audit'
                  ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              跨章体检报告
            </button>
          </div>
        </div>
      )}

      {!embeddedNovel && viewTab === 'audit' ? (
        <ConsistencyAuditPanel
          novel={novel}
          agentRouting={agentRouting}
          defaultModel={defaultModel}
          defaultThinkingLevel={defaultThinkingLevel}
          onUpdateNovel={(updater) => onUpdateNovel(novel.id, updater)}
          onJumpToChapter={(nId, chapNum) => onJumpToChapter?.(nId, chapNum)}
          onSendToReviewer={(nId, chapNum, instruction) =>
            onSendToReviewer?.(nId, chapNum, instruction)
          }
          notify={notify}
        />
      ) : (
        <>
      {/* 6-category target coverage strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {CATEGORIES.map((cat) => {
          const count = categoryCounts[cat];
          const min = BIBLE_TARGET_MINIMUMS[cat];
          const met = count >= min;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => setCatFilter(catFilter === cat ? 'all' : cat)}
              className={`surface-card rounded-xl p-3 text-left transition-colors ${
                catFilter === cat ? 'border-accent bg-accent-soft/50' : 'hover:border-[var(--border-strong)]'
              }`}
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--text-primary)]">{BIBLE_CATEGORY_LABEL[cat]}</span>
                <span className={`font-num text-[11px] font-semibold ${met ? 'text-accent' : 'text-amber-600 dark:text-amber-400'}`}>
                  {count}/{min}
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                <div
                  className="h-full transition-all"
                  style={{
                    width: `${Math.min(100, Math.round((count / min) * 100))}%`,
                    backgroundColor: met ? 'var(--primary)' : '#d97706',
                  }}
                />
              </div>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Form */}
        <div className="surface-card h-fit space-y-3 rounded-xl p-5 lg:col-span-4">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">新增设定条目</h2>
          <select
            value={newCategory}
            onChange={(e) => setNewCategory(e.target.value as BibleCategory)}
            className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
          >
            {CATEGORIES.map((k) => (
              <option key={k} value={k}>
                {BIBLE_CATEGORY_LABEL[k]}（建议至少 {BIBLE_TARGET_MINIMUMS[k]} 条）
              </option>
            ))}
          </select>
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="名称（如：沈砚 / 红墨钢笔 / 三号走廊）"
            className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={newStatus}
              onChange={(e) => setNewStatus(e.target.value)}
              placeholder="状态（如：存活/待回收）"
              className="focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
            />
            <input
              type="number"
              min={1}
              value={newChapter}
              onChange={(e) => setNewChapter(Number(e.target.value) || 1)}
              placeholder="首次章节"
              className="font-num focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
            />
          </div>
          {newCategory === 'foreshadow' && (
            <input
              type="text"
              value={newTargetPayoff}
              onChange={(e) => setNewTargetPayoff(e.target.value)}
              placeholder="预计回收点（如：第一卷末 / 第30章）"
              className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
            />
          )}
          <select
            value={newSourceType}
            onChange={(e) =>
              setNewSourceType(
                e.target.value as 'author_setting' | 'prose_fact' | 'unverified'
              )
            }
            aria-label="设定来源可信度"
            className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
          >
            <option value="author_setting">来源分级：作者定案</option>
            <option value="prose_fact">来源分级：正文已写入事实</option>
            <option value="unverified">来源分级：待核验灵感</option>
          </select>
          <textarea
            rows={4}
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="详细规则、人物动机、物品限制或伏笔线索……"
            className="focus-accent w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-2.5 text-xs leading-relaxed"
          />
          <button
            type="button"
            onClick={handleAddBible}
            className="btn-accent flex w-full items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium"
          >
            <Plus className="h-3.5 w-3.5" />
            添加到设定库
          </button>
        </div>

        {/* List */}
        <div className="space-y-4 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1 rounded-lg bg-[var(--surface-muted)] p-1">
              <button
                type="button"
                onClick={() => setCatFilter('all')}
                className={`rounded-md px-3 py-1 text-xs font-medium ${
                  catFilter === 'all' ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-muted)]'
                }`}
              >
                全部 ({novel.worldBible.length})
              </button>
              {CATEGORIES.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setCatFilter(k)}
                  className={`rounded-md px-3 py-1 text-xs font-medium ${
                    catFilter === k ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {BIBLE_CATEGORY_LABEL[k]}
                </button>
              ))}
            </div>

            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索设定关键词…"
              className="focus-accent w-48 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs"
            />
          </div>

          {filteredBible.length === 0 ? (
            <div className="surface-card rounded-xl p-10 text-center text-xs text-[var(--text-muted)]">
              暂无匹配设定条目。可在创作台右侧一键从正文抽取并补齐。
            </div>
          ) : (
            <div className="space-y-3">
              {filteredBible.map((entry) => {
                const isForeshadow = entry.category === 'foreshadow';
                const isResolved = Boolean(entry.resolved);
                return (
                  <div key={entry.id} className="surface-card rounded-xl p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        {isForeshadow && (
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateNovel(novel.id, (prev) => ({
                                ...prev,
                                updatedAt: Date.now(),
                                worldBible: prev.worldBible.map((item) =>
                                  item.id === entry.id
                                    ? {
                                        ...item,
                                        resolved: !isResolved,
                                        status: !isResolved ? '已回收' : '待回收',
                                        updatedAt: Date.now(),
                                      }
                                    : item
                                ),
                              }));
                            }}
                            className="mt-0.5 shrink-0 text-accent"
                            title={isResolved ? '标回待回收' : '标记已回收'}
                          >
                            {isResolved ? (
                              <CheckCircle2 className="h-4 w-4" />
                            ) : (
                              <Circle className="h-4 w-4 text-[var(--text-muted)]" />
                            )}
                          </button>
                        )}
                        <div className="min-w-0">
                          <h3
                            className={`text-sm font-semibold ${
                              isForeshadow && isResolved
                                ? 'line-through text-[var(--text-muted)]'
                                : 'text-[var(--text-primary)]'
                            }`}
                          >
                            {entry.name}
                          </h3>
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--text-muted)]">
                            <span>{BIBLE_CATEGORY_LABEL[entry.category]}</span>
                            {entry.status && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-accent">{entry.status}</span>
                              </>
                            )}
                            {entry.firstChapter && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-num">第{entry.firstChapter}章首次出现</span>
                              </>
                            )}
                            {entry.targetPayoff && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>回收目标：{entry.targetPayoff}</span>
                              </>
                            )}
                            {(() => {
                              const resolvedSource =
                                entry.sourceType ||
                                (entry.lastEditSource === 'ai_apply'
                                  ? 'ai_inferred'
                                  : 'author_setting');
                              return (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{KNOWLEDGE_PROVENANCE_LABEL[resolvedSource]}</span>
                                </>
                              );
                            })()}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {(() => {
                          const resolvedSource =
                            entry.sourceType ||
                            (entry.lastEditSource === 'ai_apply'
                              ? 'ai_inferred'
                              : 'author_setting');
                          if (resolvedSource !== 'author_setting') {
                            return (
                              <button
                                type="button"
                                onClick={() =>
                                  handleSetEntryProvenance(entry.id, 'author_setting')
                                }
                                className="rounded border border-accent/40 bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent hover:opacity-90 whitespace-nowrap"
                              >
                                确认为定案
                              </button>
                            );
                          }
                          return (
                            <button
                              type="button"
                              onClick={() => handleSetEntryProvenance(entry.id, 'unverified')}
                              className="rounded border border-[var(--border)] px-2 py-0.5 text-[11px] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] whitespace-nowrap"
                            >
                              标为待核验
                            </button>
                          );
                        })()}
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateNovel(novel.id, (prev) => ({
                              ...prev,
                              updatedAt: Date.now(),
                              worldBible: prev.worldBible.filter((e) => e.id !== entry.id),
                            }));
                            notify('已删除设定条目', 'info');
                          }}
                          className="p-1 text-[var(--text-muted)] hover:text-rose-500"
                          aria-label="删除设定"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                      {entry.description}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
        </>
      )}
    </div>
  );
}
