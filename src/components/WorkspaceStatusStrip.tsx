import { Activity, AlertTriangle, CheckCircle2, Cloud, CloudOff, Database, Loader2 } from 'lucide-react';
import { SequenceAnomalyReport } from '../chapterOrder';
import { GenerationTaskRecord, isTaskActiveStatus } from '../generationTasks';
import { WorkspacePersistenceStatus } from '../types';

interface WorkspaceStatusStripProps {
  persistenceStatus?: WorkspacePersistenceStatus;
  generationTasks?: GenerationTaskRecord[];
  sequenceAnomaly?: SequenceAnomalyReport;
  onOpenTaskCenter?: () => void;
  onFixSequence?: () => void;
  onOpenHealthPanel?: () => void;
  compact?: boolean;
}

function formatSavedClock(ts?: number): string {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

export function WorkspaceStatusStrip({
  persistenceStatus,
  generationTasks = [],
  sequenceAnomaly,
  onOpenTaskCenter,
  onFixSequence,
  onOpenHealthPanel,
  compact = false,
}: WorkspaceStatusStripProps) {
  const localMode = persistenceStatus?.localMode || 'dual';
  const cloudStatus = persistenceStatus?.cloudStatus || 'idle';

  const activeTaskCount = generationTasks.filter((t) => isTaskActiveStatus(t.status)).length;
  const interruptedTaskCount = generationTasks.filter(
    (t) => t.status === 'interrupted' || t.status === 'stale'
  ).length;

  const hasSeqAnomaly = Boolean(
    sequenceAnomaly &&
      (sequenceAnomaly.hasGaps ||
        sequenceAnomaly.hasDuplicates ||
        sequenceAnomaly.hasCrossVolumeDisorder)
  );

  const localText =
    localMode === 'dual'
      ? '本地双写安全'
      : localMode === 'idb_only'
        ? 'IndexedDB 兜底保存'
        : localMode === 'local_only'
          ? '仅 localStorage 保存'
          : '本地写入受限';

  const localColor =
    localMode === 'dual'
      ? 'text-emerald-700 dark:text-emerald-300'
      : localMode === 'error'
        ? 'text-rose-700 dark:text-rose-300'
        : 'text-amber-700 dark:text-amber-300';

  const cloudText =
    cloudStatus === 'syncing'
      ? '云端同步中…'
      : cloudStatus === 'synced'
        ? '云端已同步'
        : cloudStatus === 'partial_truncated'
          ? `云端部分截断 (${persistenceStatus?.truncatedFields?.length || 1}项 · 本地完整)`
          : cloudStatus === 'offline'
            ? '云端离线 · 本地缓存'
            : cloudStatus === 'error'
              ? '云端同步异常'
              : '云端待命 / 本地优先';

  const cloudColor =
    cloudStatus === 'synced'
      ? 'text-emerald-700 dark:text-emerald-300'
      : cloudStatus === 'partial_truncated' || cloudStatus === 'offline'
        ? 'text-amber-700 dark:text-amber-300'
        : cloudStatus === 'error'
          ? 'text-rose-700 dark:text-rose-300'
          : 'text-[var(--text-muted)]';

  return (
    <div
      data-testid="workspace-status-strip"
      className={`flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-[var(--border)] bg-[var(--surface)]/80 text-[11px] text-[var(--text-secondary)] ${
        compact ? 'px-5 py-1.5' : 'rounded-xl border px-4 py-2.5'
      }`}
    >
      {/* Local storage mode */}
      <div
        className="flex items-center gap-1.5 whitespace-nowrap"
        title={persistenceStatus?.lastError || 'localStorage 与 IndexedDB 自动双写校验'}
      >
        {localMode === 'dual' ? (
          <CheckCircle2 className={`h-3.5 w-3.5 shrink-0 ${localColor}`} />
        ) : (
          <Database className={`h-3.5 w-3.5 shrink-0 ${localColor}`} />
        )}
        <span className={`font-medium ${localColor}`}>{localText}</span>
        {persistenceStatus?.lastLocalSavedAt && (
          <span className="font-num text-[var(--text-muted)]">
            {formatSavedClock(persistenceStatus.lastLocalSavedAt)}
          </span>
        )}
      </div>

      <span className="hidden text-[var(--border-strong)] sm:inline" aria-hidden="true">
        |
      </span>

      {/* Cloud sync status */}
      <div
        className="flex items-center gap-1.5 whitespace-nowrap"
        title={
          persistenceStatus?.truncatedFields?.length
            ? persistenceStatus.truncatedFields.join('；')
            : undefined
        }
      >
        {cloudStatus === 'syncing' ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" />
        ) : cloudStatus === 'offline' || cloudStatus === 'error' ? (
          <CloudOff className={`h-3.5 w-3.5 shrink-0 ${cloudColor}`} />
        ) : (
          <Cloud className={`h-3.5 w-3.5 shrink-0 ${cloudColor}`} />
        )}
        <span className={cloudColor}>{cloudText}</span>
      </div>

      <span className="hidden text-[var(--border-strong)] sm:inline" aria-hidden="true">
        |
      </span>

      {/* Active & interrupted generation tasks */}
      <button
        type="button"
        onClick={onOpenTaskCenter}
        className="inline-flex items-center gap-1.5 whitespace-nowrap hover:text-[var(--text-primary)]"
      >
        <Activity
          className={`h-3.5 w-3.5 shrink-0 ${
            activeTaskCount > 0
              ? 'text-accent'
              : interruptedTaskCount > 0
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-[var(--text-muted)]'
          }`}
        />
        <span className="font-num">
          {activeTaskCount > 0
            ? `${activeTaskCount} 项 AI 任务运行中`
            : interruptedTaskCount > 0
              ? `${interruptedTaskCount} 项中断断点可恢复`
              : `任务中心 (${generationTasks.length})`}
        </span>
      </button>

      {/* Chapter numbering anomaly */}
      {hasSeqAnomaly && sequenceAnomaly && (
        <>
          <span className="hidden text-[var(--border-strong)] sm:inline" aria-hidden="true">
            |
          </span>
          <button
            type="button"
            onClick={onFixSequence}
            className="inline-flex items-center gap-1.5 whitespace-nowrap font-medium text-amber-700 hover:underline dark:text-amber-300"
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="font-num">
              章序异常：
              {sequenceAnomaly.hasGaps ? `缺${sequenceAnomaly.missingNumbers.length}章` : ''}
              {sequenceAnomaly.hasGaps && sequenceAnomaly.hasDuplicates ? ' · ' : ''}
              {sequenceAnomaly.hasDuplicates
                ? `重号${sequenceAnomaly.duplicateNumbers.length}章`
                : sequenceAnomaly.hasCrossVolumeDisorder && !sequenceAnomaly.hasGaps
                  ? '跨卷乱序'
                  : ''}
            </span>
          </button>
        </>
      )}

      {onOpenHealthPanel && (
        <button
          type="button"
          onClick={onOpenHealthPanel}
          className="ml-auto inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-0.5 text-[11px] font-medium text-accent hover:border-[var(--border-strong)]"
        >
          状态总览
        </button>
      )}
    </div>
  );
}
