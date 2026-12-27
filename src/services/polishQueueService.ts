import type { Chapter } from '../types';
import { computeAiStyleMetrics, computeTextHash } from '../utils';

export interface BatchQueueItem {
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
  sourceText: string;
  sourceHash?: string;
  resultText: string;
  status: 'pending' | 'running' | 'done' | 'applied' | 'error';
  beforeTrace: number;
  afterTrace?: number;
  errorMsg?: string;
  truncated?: boolean;
}

export interface BatchApplyFeedback {
  appliedIds: string[];
  missingIds: string[];
  staleIds: string[];
}

export function selectChapterIdsInRange(
  chapters: Chapter[],
  startNum: number,
  endNum: number,
  limit = 20
): string[] {
  const lo = Math.min(startNum, endNum);
  const hi = Math.max(startNum, endNum);
  return chapters
    .filter((c) => c.chapterNumber >= lo && c.chapterNumber <= hi)
    .slice(0, limit)
    .map((c) => c.id);
}

export function createFreshBatchQueue(
  targetChapters: Chapter[],
  activeClicheList: string[],
  limit = 20
): BatchQueueItem[] {
  return targetChapters.slice(0, limit).map((c) => ({
    chapterId: c.id,
    chapterNumber: c.chapterNumber,
    chapterTitle: c.title,
    sourceText: c.content,
    sourceHash: computeTextHash(c.content),
    resultText: '',
    status: 'pending' as const,
    beforeTrace: computeAiStyleMetrics(c.content, activeClicheList).localTraceScore,
  }));
}

export function getBatchTargetIndices(
  queue: BatchQueueItem[],
  mode: 'resume_remaining' | 'retry_failed'
): number[] {
  const indices: number[] = [];
  for (let i = 0; i < queue.length; i++) {
    const q = queue[i];
    if (mode === 'retry_failed' ? q.status === 'error' : q.status === 'pending' || q.status === 'error') {
      indices.push(i);
    }
  }
  return indices;
}

export function reconcileBatchWriteBackQueue(
  queue: BatchQueueItem[],
  readyIds: string[],
  feedback?: BatchApplyFeedback | void
): {
  nextQueue: BatchQueueItem[];
  appliedIds: string[];
  conflictCount: number;
} {
  const staleSet = new Set(feedback?.staleIds || []);
  const missingSet = new Set(feedback?.missingIds || []);
  const appliedSet = feedback ? new Set(feedback.appliedIds) : new Set(readyIds);

  const nextQueue = queue.map((q): BatchQueueItem => {
    if (appliedSet.has(q.chapterId) && q.status === 'done') {
      return { ...q, status: 'applied', errorMsg: undefined };
    }
    if (staleSet.has(q.chapterId)) {
      return {
        ...q,
        errorMsg: '原文自加入队列后已被修改，已阻止覆盖，请重新消痕或单章强制写回',
      };
    }
    if (missingSet.has(q.chapterId)) {
      return { ...q, status: 'error', errorMsg: '目标章节已不存在' };
    }
    return q;
  });

  return {
    nextQueue,
    appliedIds: Array.from(appliedSet),
    conflictCount: staleSet.size + missingSet.size,
  };
}

export function reconcileSingleWriteBackItem(
  queue: BatchQueueItem[],
  chapterId: string,
  feedback?: BatchApplyFeedback | void
): {
  nextQueue: BatchQueueItem[];
  outcome: 'applied' | 'missing' | 'stale';
} {
  if (feedback?.missingIds.includes(chapterId)) {
    return {
      outcome: 'missing',
      nextQueue: queue.map((q) =>
        q.chapterId === chapterId ? { ...q, status: 'error', errorMsg: '目标章节已不存在' } : q
      ),
    };
  }
  if (feedback?.staleIds.includes(chapterId)) {
    return {
      outcome: 'stale',
      nextQueue: queue.map((q) =>
        q.chapterId === chapterId
          ? {
              ...q,
              errorMsg: '检测到原章节正文已被他人或工作室编辑修改，已拦截写回以免误覆盖',
            }
          : q
      ),
    };
  }
  return {
    outcome: 'applied',
    nextQueue: queue.map((q) =>
      q.chapterId === chapterId ? { ...q, status: 'applied', errorMsg: undefined } : q
    ),
  };
}

export interface PolishUndoChapterEntry {
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
  prevContent: string;
  prevStatus: Chapter['status'];
  prevRevision?: number;
}

export interface PolishUndoSnapshot {
  id: string;
  novelId: string;
  createdAt: number;
  label: string;
  entries: PolishUndoChapterEntry[];
}

export function buildPolishUndoSnapshot(
  novelId: string,
  chapters: Chapter[],
  appliedIds: string[],
  label: string,
  now = Date.now()
): PolishUndoSnapshot | null {
  if (appliedIds.length === 0) return null;
  const appliedSet = new Set(appliedIds);
  const entries: PolishUndoChapterEntry[] = [];
  for (const ch of chapters) {
    if (!appliedSet.has(ch.id)) continue;
    entries.push({
      chapterId: ch.id,
      chapterNumber: ch.chapterNumber,
      chapterTitle: ch.title,
      prevContent: ch.content,
      prevStatus: ch.status,
      prevRevision: ch.revision,
    });
  }
  if (entries.length === 0) return null;
  return {
    id: `polish_undo_${now}`,
    novelId,
    createdAt: now,
    label,
    entries,
  };
}

export function refreshQueueItemFromLiveChapter(
  queue: BatchQueueItem[],
  chapterId: string,
  liveChapter: Pick<Chapter, 'title' | 'content'> | null | undefined,
  activeClicheList: string[]
): {
  nextQueue: BatchQueueItem[];
  refreshedItem: BatchQueueItem | null;
} {
  if (!liveChapter) {
    return { nextQueue: queue, refreshedItem: null };
  }
  let refreshedItem: BatchQueueItem | null = null;
  const nextQueue = queue.map((q) => {
    if (q.chapterId !== chapterId) return q;
    const updated: BatchQueueItem = {
      ...q,
      chapterTitle: liveChapter.title,
      sourceText: liveChapter.content,
      sourceHash: computeTextHash(liveChapter.content),
      beforeTrace: computeAiStyleMetrics(liveChapter.content, activeClicheList).localTraceScore,
      errorMsg: undefined,
    };
    refreshedItem = updated;
    return updated;
  });
  return { nextQueue, refreshedItem };
}

export function revertQueueItemsAfterUndo(
  queue: BatchQueueItem[],
  revertedChapterIds: string[]
): BatchQueueItem[] {
  const idSet = new Set(revertedChapterIds);
  return queue.map((q) => {
    if (!idSet.has(q.chapterId) || q.status !== 'applied') return q;
    return {
      ...q,
      status: q.resultText.trim() ? 'done' : 'pending',
      errorMsg: undefined,
    };
  });
}

