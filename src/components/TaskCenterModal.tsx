import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Copy,
  FileInput,
  Layers,
  Loader2,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  GenerationTaskRecord,
  TASK_KIND_LABEL,
  TASK_STATUS_LABEL,
  abortGenerationTask,
  classifyTaskError,
  clearFinishedGenerationTasks,
  formatTaskElapsed,
  getTaskStorageWarning,
  isTaskActiveStatus,
  removeGenerationTask,
} from '../generationTasks';

import type { Novel } from '../types';
import { computeTextHash, countWords, getNovelChapters } from '../utils';

type TaskFilter = 'all' | 'running' | 'interrupted' | 'completed';

interface TaskCenterModalProps {
  open: boolean;
  tasks: GenerationTaskRecord[];
  novels?: Novel[];
  onClose: () => void;
  onRestoreTask: (task: GenerationTaskRecord) => void;
  onApplyDraftToChapter: (task: GenerationTaskRecord) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

export function TaskCenterModal({
  open,
  tasks,
  novels = [],
  onClose,
  onRestoreTask,
  onApplyDraftToChapter,
  notify,
}: TaskCenterModalProps) {
  const [filter, setFilter] = useState<TaskFilter>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmOverwriteId, setConfirmOverwriteId] = useState<string | null>(null);
  const [, setTick] = useState(0);

  const storageWarning = getTaskStorageWarning();
  const hasRunning = useMemo(() => tasks.some((t) => isTaskActiveStatus(t.status)), [tasks]);

  useEffect(() => {
    if (!open || !hasRunning) return;
    const timer = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [open, hasRunning]);

  const counts = useMemo(() => {
    const reportedTokens = tasks.reduce((sum, t) => {
      const total =
        t.usage?.totalTokens ??
        (t.usage?.promptTokens !== undefined || t.usage?.completionTokens !== undefined
          ? (t.usage.promptTokens || 0) + (t.usage.completionTokens || 0)
          : 0);
      return sum + total;
    }, 0);
    const hasReportedTokens = tasks.some(
      (t) =>
        t.usage?.totalTokens !== undefined ||
        t.usage?.promptTokens !== undefined ||
        t.usage?.completionTokens !== undefined
    );
    return {
      all: tasks.length,
      running: tasks.filter((t) => isTaskActiveStatus(t.status)).length,
      interrupted: tasks.filter((t) => t.status === 'interrupted').length,
      completed: tasks.filter(
        (t) =>
          !isTaskActiveStatus(t.status) && t.status !== 'interrupted'
      ).length,
      reportedTokens,
      hasReportedTokens,
    };
  }, [tasks]);

  const filtered = useMemo(() => {
    if (filter === 'all') return tasks;
    if (filter === 'running') return tasks.filter((t) => isTaskActiveStatus(t.status));
    if (filter === 'interrupted') return tasks.filter((t) => t.status === 'interrupted');
    return tasks.filter((t) => !isTaskActiveStatus(t.status) && t.status !== 'interrupted');
  }, [tasks, filter]);

  if (!open) return null;

  const handleCopy = async (task: GenerationTaskRecord) => {
    if (!task.outputText.trim()) return;
    try {
      await navigator.clipboard.writeText(task.outputText);
      setCopiedId(task.id);
      notify('已复制断点草稿到剪贴板', 'success');
      window.setTimeout(() => setCopiedId((prev) => (prev === task.id ? null : prev)), 1800);
    } catch {
      notify('复制失败，请展开草稿后手动复制', 'error');
    }
  };

  const formatTime = (ts: number) => {
    try {
      return new Date(ts).toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      return '';
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="生成任务中心"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="font-display-serif text-base font-bold text-[var(--text-primary)]">
              生成任务中心与断点恢复
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              切换模块或切出应用时保留实时草稿与页面位置，意外重载后可从此处恢复已存断点。
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {counts.completed > 0 && (
              <button
                type="button"
                onClick={() => {
                  clearFinishedGenerationTasks();
                  notify('已清理已结束的任务记录', 'info');
                }}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
              >
                清理已结束
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
              aria-label="关闭生成任务中心"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 border-b border-[var(--border)] bg-[var(--surface)]/60 sm:grid-cols-4 sm:divide-x divide-[var(--border)]">
          <div className="px-4 py-2.5">
            <div className="text-[11px] text-[var(--text-muted)]">后台进行中</div>
            <div className="font-num mt-0.5 text-lg font-bold text-accent">{counts.running}</div>
          </div>
          <div className="px-4 py-2.5">
            <div className="text-[11px] text-[var(--text-muted)]">已中断断点</div>
            <div
              className={`font-num mt-0.5 text-lg font-bold ${
                counts.interrupted > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-[var(--text-primary)]'
              }`}
            >
              {counts.interrupted}
            </div>
          </div>
          <div className="px-4 py-2.5">
            <div className="text-[11px] text-[var(--text-muted)]">已完成记录</div>
            <div className="font-num mt-0.5 text-lg font-bold text-[var(--text-primary)]">
              {counts.completed}
            </div>
          </div>
          <div className="px-4 py-2.5">
            <div className="text-[11px] text-[var(--text-muted)]">已回传 Token</div>
            <div
              className="font-num mt-0.5 text-lg font-bold text-[var(--text-primary)]"
              title="仅汇总上游实际回传的 Token 用量；本地保存上限 20 条记录"
            >
              {counts.hasReportedTokens ? counts.reportedTokens.toLocaleString('zh-CN') : '—'}
            </div>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-5 py-2.5">
          <div className="flex items-center gap-1 rounded-lg bg-[var(--surface-muted)] p-1">
            {(
              [
                { id: 'all', label: `全部 (${counts.all})` },
                { id: 'running', label: `进行中 (${counts.running})` },
                { id: 'interrupted', label: `断点 (${counts.interrupted})` },
                { id: 'completed', label: `已结束 (${counts.completed})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`font-num rounded-md px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  filter === tab.id
                    ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Task List */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2.5">
          {storageWarning && (
            <div className="tint-warn flex items-center gap-2 rounded-lg border px-3 py-2 text-xs">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{storageWarning}</span>
            </div>
          )}
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border)] py-14 text-center">
              <Layers className="h-7 w-7 text-[var(--text-muted)]" />
              <p className="mt-3 text-sm font-medium text-[var(--text-primary)]">暂无匹配的任务记录</p>
              <p className="mt-1 max-w-sm text-xs text-[var(--text-muted)]">
                当你在审批台、三角色接力、AI 助理或消痕对照发起生成后，任务进度与断点草稿会自动登记到这里。
              </p>
            </div>
          ) : (
            filtered.map((task) => {
              const isExpanded = expandedId === task.id;
              const isTaskRunning = isTaskActiveStatus(task.status);
              const statusTone = isTaskRunning
                ? 'text-accent'
                : task.status === 'interrupted' || task.status === 'partial' || task.status === 'stale'
                  ? 'text-amber-600 dark:text-amber-400'
                  : task.status === 'error'
                    ? 'text-rose-600 dark:text-rose-400'
                    : task.status === 'completed'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-[var(--text-muted)]';
              const elapsed = formatTaskElapsed(
                task.startedAt,
                isTaskRunning ? undefined : task.updatedAt
              );
              const canApplyToChapter =
                Boolean(task.novelId && task.chapterId && task.outputText.trim()) &&
                (task.kind === 'approval' || task.kind === 'relay' || task.kind === 'polish');

              const resolvedDiag =
                task.diagnostic ||
                (task.errorMessage ? classifyTaskError(task.errorMessage) : undefined);
              const firstTokenSec =
                task.firstTokenMs !== undefined
                  ? (task.firstTokenMs / 1000).toFixed(1)
                  : resolvedDiag?.firstTokenMs !== undefined
                    ? (resolvedDiag.firstTokenMs / 1000).toFixed(1)
                    : null;
              const usageParts: string[] = [];
              if (task.usage) {
                if (task.usage.promptTokens !== undefined) {
                  usageParts.push(`输入 ${task.usage.promptTokens.toLocaleString('zh-CN')}`);
                }
                if (task.usage.completionTokens !== undefined) {
                  usageParts.push(`输出 ${task.usage.completionTokens.toLocaleString('zh-CN')}`);
                }
                if (task.usage.reasoningTokens !== undefined && task.usage.reasoningTokens > 0) {
                  usageParts.push(`思考 ${task.usage.reasoningTokens.toLocaleString('zh-CN')}`);
                }
                if (task.usage.totalTokens !== undefined) {
                  usageParts.push(`合计 ${task.usage.totalTokens.toLocaleString('zh-CN')}`);
                }
              }

              return (
                <div
                  key={task.id}
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 transition-colors hover:border-[var(--border-strong)]"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
                        <span className={`inline-flex items-center gap-1 font-semibold ${statusTone}`}>
                          {task.status === 'running' && (
                            <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                          )}
                          {task.status === 'interrupted' && (
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                          )}
                          {TASK_STATUS_LABEL[task.status]}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{TASK_KIND_LABEL[task.kind]}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-num">{elapsed}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-num">{task.wordCount} 字</span>
                        {firstTokenSec !== null && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-num">首字 {firstTokenSec}s</span>
                          </>
                        )}
                        {task.thinkingChars !== undefined && task.thinkingChars > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-num text-amber-600 dark:text-amber-400">
                              思考 {task.thinkingChars} 字
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-num">{formatTime(task.updatedAt)}</span>
                      </div>

                      <h3 className="mt-1 truncate text-sm font-semibold text-[var(--text-primary)]">
                        {task.title}
                      </h3>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-secondary)]">
                        {task.novelTitle && <span>《{task.novelTitle}》</span>}
                        {task.chapterNumber !== null && (
                          <span className="font-num">
                            第 {task.chapterNumber} 章{task.chapterTitle ? ` · ${task.chapterTitle}` : ''}
                          </span>
                        )}
                        {task.stageLabel && (
                          <>
                            <span aria-hidden="true" className="text-[var(--text-muted)]">
                              /
                            </span>
                            <span className="text-[var(--text-muted)]">{task.stageLabel}</span>
                          </>
                        )}
                        {task.progress && task.progress.totalItems > 0 && (
                          <span className="font-num text-[11px] text-[var(--text-muted)]">
                            · 进度 {task.progress.completedItems}/{task.progress.totalItems}
                            {task.progress.failedItems > 0 ? `（失败 ${task.progress.failedItems}）` : ''}
                            {task.progress.skippedItems > 0 ? `（跳过 ${task.progress.skippedItems}）` : ''}
                          </span>
                        )}
                      </div>

                      {(usageParts.length > 0 || task.status === 'completed') && (
                        <p className="font-num mt-1 text-[11px] text-[var(--text-muted)]">
                          {usageParts.length > 0
                            ? `Token：${usageParts.join(' · ')}`
                            : 'Token：上游未回传'}
                          {task.model ? ` · 模型：${task.model}` : ''}
                        </p>
                      )}

                      {(task.errorMessage || resolvedDiag) && (
                        <div className="mt-1.5 space-y-0.5 text-xs">
                          <p className="text-rose-600 dark:text-rose-400">
                            诊断：{resolvedDiag?.summary || task.errorMessage}
                            {resolvedDiag?.code ? (
                              <span className="font-num ml-1.5 text-[11px] opacity-75">
                                [{resolvedDiag.code}]
                              </span>
                            ) : null}
                          </p>
                          {resolvedDiag?.advice && (
                            <p className="text-[11px] text-[var(--text-secondary)]">
                              建议：{resolvedDiag.advice}
                            </p>
                          )}
                          {task.errorMessage &&
                            resolvedDiag?.summary &&
                            resolvedDiag.summary !== task.errorMessage && (
                              <p className="text-[11px] text-[var(--text-muted)]">
                                原始信息：{task.errorMessage}
                              </p>
                            )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onRestoreTask(task);
                          onClose();
                        }}
                        className="btn-accent inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0"
                      >
                        <ArrowUpRight className="h-3.5 w-3.5" />
                        {isTaskRunning ? '回到界面' : '打开原位置'}
                      </button>

                      {canApplyToChapter && !isTaskRunning && (() => {
                        const targetNovel = novels.find((n) => n.id === task.novelId);
                        const liveChap = targetNovel
                          ? getNovelChapters(targetNovel).find((c) => c.id === task.chapterId)
                          : undefined;
                        const liveWords = liveChap ? countWords(liveChap.content) : 0;
                        const hashDrifted = Boolean(
                          liveChap &&
                            task.inputSnapshot?.chapterContentHash &&
                            computeTextHash(liveChap.content) !== task.inputSnapshot.chapterContentHash
                        );
                        const needsConfirm = Boolean(liveChap && (hashDrifted || liveWords > 0));
                        return (
                          <button
                            type="button"
                            onClick={() => {
                              if (!liveChap && targetNovel) {
                                notify('目标章节已不存在，请先复制草稿保存', 'error');
                                return;
                              }
                              if (needsConfirm && confirmOverwriteId !== task.id) {
                                setConfirmOverwriteId(task.id);
                                return;
                              }
                              setConfirmOverwriteId(null);
                              onApplyDraftToChapter(task);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-accent whitespace-nowrap shrink-0"
                          >
                            <FileInput className="h-3.5 w-3.5 text-accent" />
                            写入原章节
                          </button>
                        );
                      })()}

                      {task.outputText.trim().length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleCopy(task)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
                        >
                          {copiedId === task.id ? (
                            <Check className="h-3.5 w-3.5 text-accent" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          复制
                        </button>
                      )}

                      {isTaskRunning && (
                        <button
                          type="button"
                          onClick={() => {
                            abortGenerationTask(task.id);
                            notify('已发送停止指令，保留当前已生成草稿', 'info');
                          }}
                          disabled={task.status === 'cancel_requested'}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300 whitespace-nowrap shrink-0"
                        >
                          <Square className="h-3 w-3" />
                          {task.status === 'cancel_requested' ? '停止中…' : '停止'}
                        </button>
                      )}

                      {!isTaskRunning && (
                        <button
                          type="button"
                          onClick={() => removeGenerationTask(task.id)}
                          className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-rose-600"
                          aria-label="删除任务记录"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {confirmOverwriteId === task.id && (() => {
                    const targetNovel = novels.find((n) => n.id === task.novelId);
                    const liveChap = targetNovel
                      ? getNovelChapters(targetNovel).find((c) => c.id === task.chapterId)
                      : undefined;
                    const liveWords = liveChap ? countWords(liveChap.content) : 0;
                    const hashDrifted = Boolean(
                      liveChap &&
                        task.inputSnapshot?.chapterContentHash &&
                        computeTextHash(liveChap.content) !== task.inputSnapshot.chapterContentHash
                    );
                    return (
                      <div className="tint-warn mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs">
                        <span className="text-[var(--text-primary)]">
                          {hashDrifted
                            ? `检测到第 ${task.chapterNumber ?? ''} 章在任务后已有新修改（现存 ${liveWords} 字），覆盖前将自动备份快照。`
                            : `第 ${task.chapterNumber ?? ''} 章当前已有 ${liveWords} 字正文，覆盖前将自动备份版本快照。`}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setConfirmOverwriteId(null)}
                            className="rounded border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)]"
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmOverwriteId(null);
                              onApplyDraftToChapter(task);
                            }}
                            className="btn-accent rounded px-2.5 py-1 text-[11px] font-semibold"
                          >
                            备份旧稿并覆盖（{task.wordCount}字）
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  {task.outputText.trim().length > 0 && (
                    <div className="mt-2.5 border-t border-[var(--border)] pt-2">
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : task.id)}
                        className="text-[11px] font-medium text-[var(--text-secondary)] hover:text-accent"
                      >
                        {isExpanded ? '收起断点草稿预览' : '预览已保存的断点草稿'}
                      </button>
                      {isExpanded ? (
                        <pre className="font-prose-serif mt-2 max-h-60 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-xs leading-relaxed text-[var(--text-primary)]">
                          {task.outputText}
                        </pre>
                      ) : (
                        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[var(--text-muted)]">
                          {task.outputText.replace(/\s+/g, ' ').slice(0, 160)}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

interface ActiveTaskDockProps {
  tasks: GenerationTaskRecord[];
  onOpenCenter: () => void;
  onRestoreTask: (task: GenerationTaskRecord) => void;
}

export function ActiveTaskDock({
  tasks,
  onOpenCenter,
  onRestoreTask,
}: ActiveTaskDockProps) {
  const runningTasks = tasks.filter((t) => isTaskActiveStatus(t.status));
  const interruptedTasks = tasks.filter((t) => t.status === 'interrupted' && !t.dismissedNotice);

  if (runningTasks.length === 0 && interruptedTasks.length === 0) return null;

  const primary = runningTasks[0] || interruptedTasks[0];
  const isRunning = isTaskActiveStatus(primary.status);

  return (
    <div className="fixed bottom-4 left-4 z-40 flex max-w-[calc(100vw-2rem)] items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 shadow-lg lg:left-[252px]">
      {isRunning ? (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
      ) : (
        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
      )}
      <button
        type="button"
        onClick={() => onRestoreTask(primary)}
        className="min-w-0 flex-1 text-left text-xs text-[var(--text-primary)] hover:text-accent"
      >
        <span className="block truncate font-medium max-w-[210px] sm:max-w-[280px]">
          {isRunning
            ? `${TASK_KIND_LABEL[primary.kind]}进行中 · ${primary.title}`
            : `检测到 ${interruptedTasks.length} 项中断断点`}
        </span>
        <span className="font-num block truncate text-[11px] text-[var(--text-muted)]">
          {isRunning
            ? `${primary.wordCount} 字${runningTasks.length > 1 ? ` · 共 ${runningTasks.length} 项在跑` : ''}`
            : `已保留 ${primary.wordCount} 字草稿，点击恢复`}
        </span>
      </button>
      <button
        type="button"
        onClick={onOpenCenter}
        className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:border-accent hover:text-accent whitespace-nowrap shrink-0"
      >
        任务中心
      </button>
    </div>
  );
}
