import { useState } from 'react';
import {
  BookOpen,
  Download,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  Novel,
  PLATFORM_OPTIONS,
  StyleFusionCard,
  WORK_MODE_OPTIONS,
  WorkMode,
  getEffectiveWorkMode,
  getWorkModeMeta,
} from '../types';
import {
  exportNovelAsText,
  formatRelativeTime,
  getNovelChapters,
  getNovelWordCount,
} from '../utils';
import { NovelCover } from './NovelCover';

interface NovelsViewProps {
  novels: Novel[];
  fusionCards: StyleFusionCard[];
  onOpenNovel: (novelId: string) => void;
  onOpenCreate: () => void;
  onDeleteNovel: (novelId: string) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

export function NovelsView({
  novels,
  fusionCards,
  onOpenNovel,
  onOpenCreate,
  onDeleteNovel,
  notify,
}: NovelsViewProps) {
  const [query, setQuery] = useState('');
  const [platformFilter, setPlatformFilter] = useState<string>('全部');
  const [workModeFilter, setWorkModeFilter] = useState<'all' | WorkMode>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = novels
    .filter((n) => {
      if (workModeFilter !== 'all' && getEffectiveWorkMode(n) !== workModeFilter) return false;
      if (platformFilter !== '全部' && n.platform !== platformFilter) return false;
      if (!query.trim()) return true;
      const q = query.trim().toLowerCase();
      return (
        n.title.toLowerCase().includes(q) ||
        n.synopsis.toLowerCase().includes(q) ||
        (n.categoryLine || '').toLowerCase().includes(q) ||
        n.genres.some((g) => g.toLowerCase().includes(q))
      );
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6 lg:p-8">
      <div className="flex flex-col gap-4 border-b border-[var(--border)] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display-serif text-2xl font-bold text-[var(--text-primary)]">
            我的作品书架
          </h1>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            收录所有多题材与炼字熔炉立项作品，点击书封或“继续写作”进入三栏手稿案台。
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenCreate}
          className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium whitespace-nowrap self-start sm:self-auto"
        >
          <Plus className="h-4 w-4" />
          创作向导开新书
        </button>
      </div>

      {/* Filter & search bar */}
      <div className="space-y-2.5">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--surface-muted)] p-1">
            {([
              { id: 'all' as const, label: '全部体裁' },
              ...WORK_MODE_OPTIONS.map((w) => ({ id: w.id, label: w.label })),
            ]).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setWorkModeFilter(opt.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  workModeFilter === opt.id
                    ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索书名、题材或简介"
              className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] py-2 pl-9 pr-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--surface-muted)]/60 p-1 w-fit">
          {['全部', ...PLATFORM_OPTIONS].map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPlatformFilter(p)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                platformFilter === p
                  ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="surface-card flex flex-col items-center justify-center rounded-xl px-6 py-16 text-center">
          <BookOpen className="h-8 w-8 text-[var(--text-muted)]" />
          <p className="mt-3 text-sm font-medium text-[var(--text-primary)]">没有匹配的作品</p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            {novels.length === 0 ? '点击右上角“创作向导开新书”启动你的第一本书。' : '尝试清空筛选条件或更换关键词。'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {filtered.map((novel) => {
            const words = getNovelWordCount(novel);
            const chapters = getNovelChapters(novel).length;
            const openFs = novel.worldBible.filter(
              (f) => f.category === 'foreshadow' && !f.resolved
            ).length;
            const card = fusionCards.find((c) => c.id === novel.fusionCardId);
            return (
              <div
                key={novel.id}
                className="surface-card group flex flex-col justify-between rounded-xl p-5 transition-colors hover:border-[var(--border-strong)]"
              >
                <div className="flex items-start gap-4">
                  <button
                    type="button"
                    onClick={() => onOpenNovel(novel.id)}
                    className="shrink-0 text-left"
                    aria-label={`打开《${novel.title}》`}
                  >
                    <NovelCover novel={novel} size="md" />
                  </button>

                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => onOpenNovel(novel.id)}
                      className="text-left"
                    >
                      <h2 className="font-display-serif text-lg font-bold leading-snug text-[var(--text-primary)] group-hover:text-accent">
                        《{novel.title}》
                      </h2>
                    </button>
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-muted)]">
                      <span>{getWorkModeMeta(getEffectiveWorkMode(novel)).shortLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span>{novel.channel}</span>
                      <span aria-hidden="true">·</span>
                      <span>{novel.categoryLine || novel.genres.join(' × ') || '通用原创'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{novel.platform}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-num">目标 {novel.targetWordCountWan} 万字</span>
                      {card && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-accent">{card.name}</span>
                        </>
                      )}
                    </p>
                    <p className="mt-2.5 line-clamp-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                      {novel.synopsis || novel.tagline || '暂无简介，点击进入写作台继续完善。'}
                    </p>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-muted)]">
                    <span className="font-num">{chapters} 章</span>
                    <span className="font-num">{words.toLocaleString('zh-CN')} 字</span>
                    <span className="font-num">{novel.worldBible.length} 设定</span>
                    {openFs > 0 && <span className="font-num">{openFs} 待收伏笔</span>}
                    <span>{formatRelativeTime(novel.updatedAt)}</span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        exportNovelAsText(novel, 'txt');
                        notify(`已导出《${novel.title}.txt》`, 'success');
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--text-secondary)] whitespace-nowrap hover:bg-[var(--surface-muted)]"
                      title="导出 TXT"
                    >
                      <Download className="h-3.5 w-3.5" />
                      TXT
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        exportNovelAsText(novel, 'md');
                        notify(`已导出《${novel.title}.md》`, 'success');
                      }}
                      className="rounded-md border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--text-secondary)] whitespace-nowrap hover:bg-[var(--surface-muted)]"
                      title="导出 Markdown"
                    >
                      MD
                    </button>
                    {confirmDeleteId === novel.id ? (
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteNovel(novel.id);
                          setConfirmDeleteId(null);
                          notify(`已删除《${novel.title}》`, 'info');
                        }}
                        className="rounded-md bg-rose-600 px-2.5 py-1 text-xs font-medium text-white whitespace-nowrap hover:bg-rose-700"
                      >
                        确认删除
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(novel.id)}
                        className="tint-danger-hover flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-rose-600 dark:hover:text-rose-300"
                        aria-label="删除作品"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenNovel(novel.id)}
                      className="btn-accent rounded-md px-3.5 py-1 text-xs font-medium whitespace-nowrap"
                    >
                      继续写作
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
