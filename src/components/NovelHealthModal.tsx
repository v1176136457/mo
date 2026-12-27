import { useMemo } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Cloud, Database, FileCheck2, ShieldAlert, X } from 'lucide-react';
import { buildKnowledgeIndexReport } from '../consistency';
import { GenerationTaskRecord, isTaskActiveStatus } from '../generationTasks';
import { loadNovelSnapshots } from '../outlineMatrix';
import type { MultiRoundAuditResult, Novel, TenDimAuditReport, WorkspacePersistenceStatus } from '../types';
import { computeNovelFingerprint, countWords, getNovelChapters } from '../utils';

interface NovelHealthModalProps {
  open: boolean;
  novel: Novel;
  persistenceStatus?: WorkspacePersistenceStatus;
  generationTasks?: GenerationTaskRecord[];
  onClose: () => void;
  onOpenTaskCenter?: () => void;
  onOpenAuditModal?: () => void;
  onOpenOutlineAudit?: () => void;
}

const EDIT_SOURCE_LABEL: Record<NonNullable<Novel['lastEditSource']>, string> = {
  user: '作者手动编辑',
  ai_apply: 'AI 提案写回',
  import: '备份导入恢复',
  rollback: '版本快照回滚',
};

function readTenDimCache(novelId: string): TenDimAuditReport | null {
  try {
    const raw = localStorage.getItem(`moshu_tendim_audit_v1_${novelId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TenDimAuditReport;
    return parsed && Array.isArray(parsed.dimensions) ? parsed : null;
  } catch {
    return null;
  }
}

function readMultiRoundAuditCache(novelId: string): MultiRoundAuditResult | null {
  try {
    const raw = localStorage.getItem(`moshu::audit_result::v1::${novelId}`);
    if (!raw) return null;
    return JSON.parse(raw) as MultiRoundAuditResult;
  } catch {
    return null;
  }
}

export function NovelHealthModal({
  open,
  novel,
  persistenceStatus,
  generationTasks = [],
  onClose,
  onOpenTaskCenter,
  onOpenAuditModal,
  onOpenOutlineAudit,
}: NovelHealthModalProps) {
  const health = useMemo(() => {
    if (!open) return null;
    const chapters = getNovelChapters(novel);
    const totalWords = chapters.reduce((sum, c) => sum + countWords(c.content || ''), 0);
    const currentFingerprint = computeNovelFingerprint(novel);
    const knowledge = buildKnowledgeIndexReport(novel);
    const snapshots = loadNovelSnapshots(novel.id);
    const tenDim = readTenDimCache(novel.id);
    const tenDimStale = Boolean(tenDim?.novelFingerprint && tenDim.novelFingerprint !== currentFingerprint);
    const multiRound = readMultiRoundAuditCache(novel.id);

    const novelTasks = generationTasks.filter((t) => !t.novelId || t.novelId === novel.id);
    const activeTasks = novelTasks.filter((t) => isTaskActiveStatus(t.status)).length;
    const interruptedTasks = novelTasks.filter(
      (t) => t.status === 'interrupted' || t.status === 'stale' || t.status === 'partial'
    ).length;

    return {
      chaptersCount: chapters.length,
      totalWords,
      currentFingerprint,
      knowledge,
      snapshotCount: snapshots.length,
      tenDim,
      tenDimStale,
      multiRound,
      activeTasks,
      interruptedTasks,
    };
  }, [open, novel, generationTasks]);

  if (!open || !health) return null;

  const cloudTruncatedCount = persistenceStatus?.truncatedFields?.length || 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="作品健康与版本状态面板"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-5 py-3.5">
          <div>
            <h2 className="font-display-serif text-base font-bold text-[var(--text-primary)]">
              《{novel.title}》作品状态与可观测面板
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              汇总当前版本指纹、保存完整性、后台断点任务、知识冲突与审查覆盖新鲜度
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭作品状态面板"
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* 1. Version & Save Status Grid */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                <FileCheck2 className="h-3.5 w-3.5 text-accent" />
                <span>当前作品版本指纹</span>
              </div>
              <div className="font-num text-xs text-[var(--text-secondary)]">
                修订号 rev.{novel.revision ?? 1} · 指纹 <code className="rounded bg-[var(--surface-muted)] px-1">{health.currentFingerprint}</code>
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                最近来源：{novel.lastEditSource ? EDIT_SOURCE_LABEL[novel.lastEditSource] : '常规编辑'} ·{' '}
                {health.chaptersCount} 章 / {health.totalWords.toLocaleString('zh-CN')} 字 · 历史快照 {health.snapshotCount} 份
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                {persistenceStatus?.localMode === 'dual' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Database className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                )}
                <span>本地持久化与云端同步状态</span>
              </div>
              <div className="text-xs text-[var(--text-secondary)]">
                本地模式：{persistenceStatus?.localMode || 'dual'} · 云端状态：{persistenceStatus?.cloudStatus || 'idle'}
              </div>
              {cloudTruncatedCount > 0 ? (
                <div className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-700 dark:text-amber-300">
                  <Cloud className="mr-1 inline h-3 w-3" />
                  检测到 {cloudTruncatedCount} 项超出云端单文档字段上限（本地 IndexedDB 已完整保留）：
                  {persistenceStatus?.truncatedFields?.slice(0, 2).join('；')}
                </div>
              ) : (
                <div className="text-[11px] text-[var(--text-muted)]">
                  所有章纲、正文与设定条目均完整保存，未触发截断或降级警告。
                </div>
              )}
            </div>
          </div>

          {/* 2. Tasks & Audit Freshness */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                  <Activity className="h-3.5 w-3.5 text-accent" />
                  <span>未完成与断点任务</span>
                </div>
                {onOpenTaskCenter && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenTaskCenter();
                    }}
                    className="text-[11px] font-semibold text-accent hover:underline"
                  >
                    打开任务中心
                  </button>
                )}
              </div>
              <div className="font-num text-xs text-[var(--text-secondary)]">
                运行中：{health.activeTasks} 项 · 中断/过期断点：{health.interruptedTasks} 项
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                中断或重载前的后台流式产物可在任务中心检查输入哈希并安全恢复。
              </p>
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                  <ShieldAlert className="h-3.5 w-3.5 text-accent" />
                  <span>审查覆盖与报告新鲜度</span>
                </div>
                {onOpenOutlineAudit && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenOutlineAudit();
                    }}
                    className="text-[11px] font-semibold text-accent hover:underline"
                  >
                    大纲与十维体检
                  </button>
                )}
              </div>
              {health.tenDim ? (
                <div className="text-xs text-[var(--text-secondary)]">
                  十维自检：{health.tenDim.totalScore}/100 · 覆盖 {health.tenDim.coverage?.coveredChapters ?? health.chaptersCount}/{health.tenDim.coverage?.totalChapters ?? health.chaptersCount} 章
                  {health.tenDimStale ? (
                    <span className="ml-1.5 font-semibold text-amber-600 dark:text-amber-400">
                      [报告已过期]
                    </span>
                  ) : (
                    <span className="ml-1.5 text-emerald-600 dark:text-emerald-400">[与当前版本一致]</span>
                  )}
                </div>
              ) : (
                <div className="text-xs text-[var(--text-muted)]">十维自检：暂未执行</div>
              )}
              {health.multiRound?.coverage && (
                <div className="text-[11px] text-[var(--text-muted)]">
                  多轮联改审查：覆盖 {health.multiRound.coverage.coveredChapters}/{health.multiRound.coverage.totalChapters} 章（{health.multiRound.coverage.coverageRate}%）
                </div>
              )}
            </div>
          </div>

          {/* 3. Knowledge Network & Pending Actions */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                <AlertTriangle
                  className={`h-3.5 w-3.5 ${
                    health.knowledge.stats.highConflictCount > 0 ? 'text-rose-500' : 'text-accent'
                  }`}
                />
                <span>知识网络与因果冲突实时摘要</span>
              </div>
              {onOpenAuditModal && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenAuditModal();
                  }}
                  className="text-[11px] font-semibold text-accent hover:underline"
                >
                  启动多轮修BUG联改
                </button>
              )}
            </div>
            <div className="font-num text-xs text-[var(--text-secondary)]">
              已建立 {health.knowledge.stats.edgeCount} 条关系边 · 发现 {health.knowledge.stats.conflictCount} 项冲突链（其中高危 {health.knowledge.stats.highConflictCount} 项 · 待作者核验设定 {health.knowledge.stats.unverifiedCount} 条）
            </div>
            {health.knowledge.conflicts.slice(0, 3).map((conf) => (
              <div
                key={conf.id}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[11px]"
              >
                <span className="font-semibold text-[var(--text-primary)]">{conf.title}</span>
                <p className="mt-0.5 text-[var(--text-muted)]">{conf.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
