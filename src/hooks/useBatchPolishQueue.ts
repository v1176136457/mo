import { useEffect, useMemo, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import { api } from '../api';
import {
  clearPolishBatchCheckpoint,
  formatFriendlyTaskError,
  hydratePolishBatchCheckpoint,
  loadPolishBatchCheckpoint,
  savePolishBatchCheckpoint,
} from '../checkpoints';
import {
  finishGenerationTask,
  startGenerationTask,
  updateGenerationTaskCheckpoint,
} from '../generationTasks';
import {
  buildPolishUndoSnapshot,
  createFreshBatchQueue,
  getBatchTargetIndices,
  reconcileBatchWriteBackQueue,
  reconcileSingleWriteBackItem,
  refreshQueueItemFromLiveChapter,
  revertQueueItemsAfterUndo,
  selectChapterIdsInRange,
} from '../services/polishQueueService';
import type {
  BatchApplyFeedback,
  BatchQueueItem,
  PolishUndoSnapshot,
} from '../services/polishQueueService';
import { getModelMeta, normalizeThinkingLevel } from '../types';
import type {
  FreeModelId,
  Novel,
  ThinkingLevelOption,
  WritingSkill,
} from '../types';
import { computeAiStyleMetrics, computeTextHash, getNovelChapters } from '../utils';

interface UseBatchPolishQueueOptions {
  compactHeader: boolean;
  activeNovel: Novel | null;
  selectedNovelId: string | null;
  polishMode: 'single' | 'batch';
  setPolishMode: (mode: 'single' | 'batch') => void;
  writeTarget: 'write_back' | 'diff_only';
  setWriteTarget: (target: 'write_back' | 'diff_only') => void;
  model: FreeModelId;
  setModel: (model: FreeModelId) => void;
  thinkingLevel: ThinkingLevelOption;
  setThinkingLevel: (level: ThinkingLevelOption) => void;
  stylePreset: string;
  setStylePreset: (preset: string) => void;
  intensity: 'light' | 'medium' | 'deep';
  setIntensity: (intensity: 'light' | 'medium' | 'deep') => void;
  targetedFlags: string;
  customNote: string;
  activeClicheList: string[];
  mountedSkillPayloads: Array<{ id: string; name: string; instruction: string }>;
  legacyPolishSkillMode: 'fusion' | 'novel-anti-ai-polish' | 'default';
  effectiveSkills: WritingSkill[];
  autoRecommend: boolean;
  runSkillRecommendation: (sampleOverride?: string) => Promise<string[]>;
  setSourceText: (text: string) => void;
  setResultText: (text: string) => void;
  setError: (err: string) => void;
  abortRef: MutableRefObject<AbortController | null>;
  loadingRef: MutableRefObject<boolean>;
  onApplyBatchToNovel?: (
    novelId: string,
    items: Array<{
      chapterId: string;
      content: string;
      expectedSourceHash?: string;
      forceOverwrite?: boolean;
    }>
  ) => BatchApplyFeedback | void;
  onUndoPolishSnapshot?: (snapshot: PolishUndoSnapshot) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

export function useBatchPolishQueue({
  compactHeader,
  activeNovel,
  selectedNovelId,
  setPolishMode,
  writeTarget,
  setWriteTarget,
  model,
  setModel,
  thinkingLevel,
  setThinkingLevel,
  stylePreset,
  setStylePreset,
  intensity,
  setIntensity,
  targetedFlags,
  customNote,
  activeClicheList,
  mountedSkillPayloads,
  legacyPolishSkillMode,
  effectiveSkills,
  autoRecommend,
  runSkillRecommendation,
  setSourceText,
  setResultText,
  setError,
  abortRef,
  loadingRef,
  onApplyBatchToNovel,
  onUndoPolishSnapshot,
  notify,
}: UseBatchPolishQueueOptions) {
  const [selectedVolumeId, setSelectedVolumeId] = useState<string>('all');
  const [startChapterNum, setStartChapterNum] = useState<number>(1);
  const [endChapterNum, setEndChapterNum] = useState<number>(5);
  const [batchCheckedIds, setBatchCheckedIds] = useState<string[]>([]);
  const [batchQueue, setBatchQueue] = useState<BatchQueueItem[]>([]);
  const [activeQueueChapterId, setActiveQueueChapterId] = useState<string | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [restoredBatchAt, setRestoredBatchAt] = useState<number | null>(null);
  const [lastPolishUndo, setLastPolishUndo] = useState<PolishUndoSnapshot | null>(null);

  const batchStopRequestedRef = useRef(false);
  const restoredNovelIdRef = useRef<string | null>(null);
  const batchQuotaWarnedRef = useRef(false);

  // Restore saved batch queue checkpoint when switching novels in standalone studio (and hydrate full IDB copy)
  useEffect(() => {
    if (compactHeader || !activeNovel || batchRunning) return;
    if (restoredNovelIdRef.current === activeNovel.id) return;
    restoredNovelIdRef.current = activeNovel.id;
    const applyLoadedCheckpoint = (cp: ReturnType<typeof loadPolishBatchCheckpoint>) => {
      if (cp && cp.queue.length > 0) {
        setBatchQueue(cp.queue);
        setRestoredBatchAt(cp.updatedAt || Date.now());
        const firstUnfinished =
          cp.queue.find((q) => q.status === 'pending' || q.status === 'error') || cp.queue[0];
        setActiveQueueChapterId(firstUnfinished.chapterId);
        setSourceText(firstUnfinished.sourceText);
        setResultText(firstUnfinished.resultText);
        if (cp.volumeId) setSelectedVolumeId(cp.volumeId);
        if (cp.model) setModel(cp.model);
        if (cp.thinkingLevel) setThinkingLevel(cp.thinkingLevel);
        if (cp.stylePreset) setStylePreset(cp.stylePreset);
        if (cp.intensity === 'light' || cp.intensity === 'medium' || cp.intensity === 'deep') {
          setIntensity(cp.intensity);
        }
        if (cp.writeTarget === 'write_back' || cp.writeTarget === 'diff_only') {
          setWriteTarget(cp.writeTarget);
        }
        if (cp.queue.some((q) => q.status === 'pending' || q.status === 'error')) {
          setPolishMode('batch');
        }
      } else {
        setBatchQueue([]);
        setRestoredBatchAt(null);
        setActiveQueueChapterId(null);
      }
    };

    const localCp = loadPolishBatchCheckpoint(activeNovel.id);
    applyLoadedCheckpoint(localCp);

    let active = true;
    const targetId = activeNovel.id;
    void hydratePolishBatchCheckpoint(targetId).then((idbCp) => {
      if (!active || loadingRef.current || restoredNovelIdRef.current !== targetId || !idbCp) return;
      if (
        !localCp ||
        idbCp.updatedAt >= localCp.updatedAt ||
        localCp.queue.some((q) => q.truncated)
      ) {
        applyLoadedCheckpoint(idbCp);
      }
    });
    return () => {
      active = false;
    };
  }, [compactHeader, activeNovel?.id, batchRunning]);

  // Persist batch queue whenever it updates for the active novel
  useEffect(() => {
    if (compactHeader || !activeNovel || batchQueue.length === 0) return;
    if (restoredNovelIdRef.current !== activeNovel.id) return;
    const saveRes = savePolishBatchCheckpoint({
      novelId: activeNovel.id,
      volumeId: selectedVolumeId,
      model,
      thinkingLevel,
      stylePreset,
      intensity,
      writeTarget,
      queue: batchQueue,
      updatedAt: Date.now(),
    });
    if ((!saveRes.savedToLocal || saveRes.trimmedForQuota) && !batchQuotaWarnedRef.current) {
      batchQuotaWarnedRef.current = true;
      notify(saveRes.error || '浏览器 localStorage 容量紧张，完整批量队列已转存 IndexedDB', 'info');
    }
  }, [
    compactHeader,
    activeNovel?.id,
    batchQueue,
    selectedVolumeId,
    model,
    thinkingLevel,
    stylePreset,
    intensity,
    writeTarget,
    notify,
  ]);

  const volumeChapters = useMemo(() => {
    if (!activeNovel) return [];
    if (selectedVolumeId === 'all') return getNovelChapters(activeNovel);
    const vol = activeNovel.volumes.find((v) => v.id === selectedVolumeId);
    return vol
      ? [...vol.chapters].sort((a, b) => a.chapterNumber - b.chapterNumber)
      : getNovelChapters(activeNovel);
  }, [activeNovel, selectedVolumeId]);

  const draftableChapters = useMemo(
    () => volumeChapters.filter((c) => c.content.trim().length > 0),
    [volumeChapters]
  );

  // Sync chapter range defaults when switching novel or volume
  useEffect(() => {
    if (draftableChapters.length === 0) {
      setBatchCheckedIds([]);
      return;
    }
    const minNum = draftableChapters[0].chapterNumber;
    const maxNum = draftableChapters[Math.min(draftableChapters.length - 1, 9)].chapterNumber;
    setStartChapterNum(minNum);
    setEndChapterNum(maxNum);
    setBatchCheckedIds(selectChapterIdsInRange(draftableChapters, minNum, maxNum, 20));
  }, [selectedNovelId, selectedVolumeId, draftableChapters.length]);

  const rangeChapters = useMemo(() => {
    const lo = Math.min(startChapterNum, endChapterNum);
    const hi = Math.max(startChapterNum, endChapterNum);
    return draftableChapters.filter((c) => c.chapterNumber >= lo && c.chapterNumber <= hi);
  }, [draftableChapters, startChapterNum, endChapterNum]);

  const handleApplyRangeSelection = (nextStart: number, nextEnd: number) => {
    setBatchCheckedIds(selectChapterIdsInRange(draftableChapters, nextStart, nextEnd, 20));
  };

  const handleRunBatch = async (opts?: {
    mode?: 'fresh' | 'resume_remaining' | 'retry_failed';
    overrideModel?: FreeModelId;
  }) => {
    if (!activeNovel) {
      notify('请先选择目标作品', 'error');
      return;
    }
    const mode = opts?.mode || 'fresh';
    const runModel = opts?.overrideModel || model;
    const runThinking = normalizeThinkingLevel(runModel, thinkingLevel);
    if (opts?.overrideModel && opts.overrideModel !== model) {
      setModel(runModel);
      setThinkingLevel(runThinking);
    }

    let workingQueue: BatchQueueItem[] = [];
    let targetIndices: number[] = [];

    if (mode === 'fresh') {
      const targetChapters = draftableChapters
        .filter((c) => batchCheckedIds.includes(c.id))
        .slice(0, 20);
      if (targetChapters.length === 0) {
        notify('请至少勾选 1 个有正文的章节加入批量消痕队列', 'error');
        return;
      }
      workingQueue = createFreshBatchQueue(targetChapters, activeClicheList, 20);
      targetIndices = workingQueue.map((_, idx) => idx);
      setRestoredBatchAt(null);
    } else {
      if (batchQueue.length === 0) {
        notify('当前没有可续跑的批量队列', 'info');
        return;
      }
      workingQueue = batchQueue.map((q) => ({ ...q }));
      targetIndices = getBatchTargetIndices(workingQueue, mode);
      if (targetIndices.length === 0) {
        notify(
          mode === 'retry_failed' ? '当前队列没有失败章节' : '当前队列已全部完成',
          'info'
        );
        return;
      }
    }

    setError('');
    batchStopRequestedRef.current = false;
    setBatchRunning(true);

    const persistWorkingQueue = () => {
      savePolishBatchCheckpoint({
        novelId: activeNovel.id,
        volumeId: selectedVolumeId,
        model: runModel,
        thinkingLevel: runThinking,
        stylePreset,
        intensity,
        writeTarget,
        queue: workingQueue,
        updatedAt: Date.now(),
      });
    };

    let activeSkillPayloads = mountedSkillPayloads;
    if (autoRecommend && workingQueue[targetIndices[0]]) {
      const recIds = await runSkillRecommendation(workingQueue[targetIndices[0]].sourceText);
      const idSet = new Set(recIds);
      activeSkillPayloads = effectiveSkills
        .filter((s) => idSet.has(s.id))
        .map((s) => ({ id: s.id, name: s.name, instruction: s.instruction }));
    }

    setBatchQueue([...workingQueue]);
    persistWorkingQueue();
    const firstTarget = workingQueue[targetIndices[0]];
    if (firstTarget) {
      setActiveQueueChapterId(firstTarget.chapterId);
      setSourceText(firstTarget.sourceText);
      setResultText('');
    }

    const runTaskId = `batch_polish_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const parentController = new AbortController();
    abortRef.current = parentController;
    startGenerationTask(
      {
        id: runTaskId,
        kind: 'polish',
        title: `整卷批量消痕 · 《${activeNovel.title}》(${
          mode === 'fresh' ? `${workingQueue.length}章` : `续跑${targetIndices.length}章`
        })`,
        novelId: activeNovel.id,
        novelTitle: activeNovel.title,
        chapterId: firstTarget?.chapterId ?? null,
        chapterNumber: firstTarget?.chapterNumber ?? null,
        chapterTitle: firstTarget?.chapterTitle || '',
        model: runModel,
        stageLabel: `队列进度 ${
          workingQueue.filter((q) => q.status === 'done' || q.status === 'applied').length
        } / ${workingQueue.length}`,
        outputText: '',
      },
      parentController
    );

    let appliedInRun = 0;

    for (let step = 0; step < targetIndices.length; step++) {
      if (batchStopRequestedRef.current || parentController.signal.aborted) break;
      const idx = targetIndices[step];
      const item = workingQueue[idx];
      setActiveQueueChapterId(item.chapterId);
      setSourceText(item.sourceText);
      setResultText('');
      workingQueue[idx] = { ...item, status: 'running', errorMsg: undefined };
      setBatchQueue([...workingQueue]);
      updateGenerationTaskCheckpoint(runTaskId, {
        stageLabel: `队列 ${idx + 1} / ${workingQueue.length} · 第${item.chapterNumber}章 ${item.chapterTitle}`,
      });

      let acc = '';
      try {
        await api.polishStream(
          {
            text: item.sourceText,
            stylePreset,
            intensity,
            polishSkillMode: legacyPolishSkillMode,
            mountedSkills: activeSkillPayloads,
            targetedFlags: targetedFlags.trim(),
            customNote: customNote.trim(),
            bannedCliches: activeClicheList,
            model: runModel,
            thinkingLevel: runThinking,
          },
          (delta) => {
            acc += delta;
            setResultText(acc);
          },
          parentController.signal,
          {
            onFallback: (info) => {
              updateGenerationTaskCheckpoint(runTaskId, {
                model: info.toModel as FreeModelId,
                stageLabel: `队列 ${idx + 1} / ${workingQueue.length} · 自动切换 ${getModelMeta(info.toModel).shortLabel}`,
              });
            },
          }
        );

        if (!acc.trim()) {
          throw new Error(`模型（${runModel}）未返回任何精修正文，本章未标为完成。`);
        }
        const afterScore = computeAiStyleMetrics(acc, activeClicheList).localTraceScore;
        let nextStatus: BatchQueueItem['status'] = 'done';
        let writeBackWarning: string | undefined;
        if (writeTarget === 'write_back' && onApplyBatchToNovel) {
          const liveChapters = getNovelChapters(activeNovel);
          const preSnap = buildPolishUndoSnapshot(
            activeNovel.id,
            liveChapters,
            [item.chapterId],
            `批量自动写回 · 第${item.chapterNumber}章`
          );
          const applyFeedback = onApplyBatchToNovel(activeNovel.id, [
            {
              chapterId: item.chapterId,
              content: acc,
              expectedSourceHash: item.sourceHash || computeTextHash(item.sourceText),
            },
          ]);
          const blocked =
            applyFeedback &&
            (applyFeedback.staleIds.includes(item.chapterId) ||
              applyFeedback.missingIds.includes(item.chapterId));
          if (blocked) {
            nextStatus = 'done';
            writeBackWarning = applyFeedback?.missingIds.includes(item.chapterId)
              ? '目标章节已不存在，未自动写回'
              : '运行期间章节原文已被别处修改，已跳过自动写回以防覆盖（可手动对照写回）';
          } else {
            nextStatus = 'applied';
            appliedInRun += 1;
            if (preSnap) {
              setLastPolishUndo(preSnap);
            }
          }
        }
        workingQueue[idx] = {
          ...item,
          resultText: acc,
          status: nextStatus,
          afterTrace: afterScore,
          truncated: false,
          errorMsg: writeBackWarning,
        };
        setBatchQueue([...workingQueue]);
        persistWorkingQueue();
      } catch (e) {
        if (batchStopRequestedRef.current) {
          workingQueue[idx] = {
            ...item,
            resultText: acc,
            status: 'pending',
            errorMsg: '已手动暂停，已完成章节已保留，可继续未完成队列',
          };
          setBatchQueue([...workingQueue]);
          persistWorkingQueue();
          break;
        }
        const friendly = formatFriendlyTaskError(e, {
          stepLabel: `第 ${item.chapterNumber} 章消痕`,
        });
        workingQueue[idx] = {
          ...item,
          resultText: acc,
          status: 'error',
          errorMsg: friendly,
        };
        setBatchQueue([...workingQueue]);
        persistWorkingQueue();
        if ((e as Error).name === 'AbortError' || parentController.signal.aborted) {
          break;
        }
      }
    }

    const totalDone = workingQueue.filter(
      (q) => q.status === 'done' || q.status === 'applied'
    ).length;
    const totalError = workingQueue.filter((q) => q.status === 'error').length;

    finishGenerationTask(
      runTaskId,
      batchStopRequestedRef.current
        ? 'stopped'
        : totalError > 0 && totalDone < workingQueue.length
          ? 'error'
          : 'completed',
      {
        stageLabel: `批量完成 ${totalDone}/${workingQueue.length} 章${
          totalError > 0 ? ` · ${totalError} 章待重试` : ''
        }${appliedInRun > 0 ? `（本次写回 ${appliedInRun} 章）` : ''}`,
      }
    );
    setBatchRunning(false);
    abortRef.current = null;
    notify(
      batchStopRequestedRef.current
        ? `已暂停批量消痕，已完成 ${totalDone} / ${workingQueue.length} 章已自动存档，可随时续跑`
        : totalError > 0
          ? `已完成 ${totalDone} / ${workingQueue.length} 章，有 ${totalError} 章出错，可点击「仅重试失败项」或一键换快模继续`
          : appliedInRun > 0
            ? `批量消痕完成 ${totalDone} / ${workingQueue.length} 章，其中 ${appliedInRun} 章已自动写回正文`
            : `批量消痕完成 ${totalDone} / ${workingQueue.length} 章，请点击上方队列逐章检查并写回`,
      totalDone > 0 && totalError === 0 ? 'success' : 'info'
    );
  };

  const handleClearBatchQueue = () => {
    if (batchRunning) return;
    setBatchQueue([]);
    setActiveQueueChapterId(null);
    setRestoredBatchAt(null);
    if (activeNovel) clearPolishBatchCheckpoint(activeNovel.id);
    notify('已清空批量消痕队列与断点存档', 'info');
  };

  const handleBatchWriteBackAll = () => {
    if (!activeNovel || !onApplyBatchToNovel) return;
    const readyItems = batchQueue.filter(
      (q) => q.status === 'done' && !q.truncated && q.resultText.trim()
    );
    const truncatedCount = batchQueue.filter((q) => q.status === 'done' && q.truncated).length;
    if (readyItems.length === 0) {
      notify(
        truncatedCount > 0
          ? '缓存副本文本被截断，正等待完整断点同步或请重跑该章'
          : '队列中暂无待写回的已完成消痕章节',
        'info'
      );
      return;
    }
    const liveChapters = getNovelChapters(activeNovel);
    const readyIds = readyItems.map((r) => r.chapterId);
    const candidateSnap = buildPolishUndoSnapshot(
      activeNovel.id,
      liveChapters,
      readyIds,
      `批量写回 ${readyIds.length} 章`
    );
    const feedback = onApplyBatchToNovel(
      activeNovel.id,
      readyItems.map((q) => ({
        chapterId: q.chapterId,
        content: q.resultText,
        expectedSourceHash: q.sourceHash || computeTextHash(q.sourceText),
      }))
    );

    let resultConflictCount = 0;
    let appliedCount = 0;
    setBatchQueue((prev) => {
      const reconciled = reconcileBatchWriteBackQueue(prev, readyIds, feedback);
      resultConflictCount = reconciled.conflictCount;
      appliedCount = reconciled.appliedIds.length;
      return reconciled.nextQueue;
    });
    const staleCount = feedback?.staleIds.length || 0;
    const missingCount = feedback?.missingIds.length || 0;
    const conflictCount = resultConflictCount || staleCount + missingCount;
    const finalApplied = feedback ? feedback.appliedIds.length : appliedCount || readyIds.length;
    if (candidateSnap && finalApplied > 0) {
      const appliedSet = new Set(feedback?.appliedIds || readyIds);
      const filteredEntries = candidateSnap.entries.filter((e) => appliedSet.has(e.chapterId));
      if (filteredEntries.length > 0) {
        setLastPolishUndo({
          ...candidateSnap,
          label: `批量写回 ${filteredEntries.length} 章`,
          entries: filteredEntries,
        });
      }
    }

    if (conflictCount > 0) {
      notify(
        `已写回 ${finalApplied} 章；另有 ${conflictCount} 章因并发改动或已删除未写回（已标注在队列中）`,
        'error'
      );
    } else {
      notify(`已批量将 ${finalApplied} 章消痕成稿写回《${activeNovel.title}》正文`, 'success');
    }
  };

  const selectedQueueItem = useMemo(
    () => batchQueue.find((q) => q.chapterId === activeQueueChapterId) || null,
    [batchQueue, activeQueueChapterId]
  );

  const handleWriteSingleQueueItem = (item: BatchQueueItem, forceOverwrite = false) => {
    if (!activeNovel || !onApplyBatchToNovel || !item.resultText.trim()) return;
    if (item.truncated) {
      notify('该条缓存因超限曾被截断，暂禁止写回以免损毁原文，请重新消痕本章', 'error');
      return;
    }
    const candidateSnap = buildPolishUndoSnapshot(
      activeNovel.id,
      getNovelChapters(activeNovel),
      [item.chapterId],
      `单章写回 第${item.chapterNumber}章`
    );
    const feedback = onApplyBatchToNovel(activeNovel.id, [
      {
        chapterId: item.chapterId,
        content: item.resultText,
        expectedSourceHash: item.sourceHash || computeTextHash(item.sourceText),
        forceOverwrite,
      },
    ]);
    const missing = Boolean(feedback?.missingIds.includes(item.chapterId));
    const stale = Boolean(feedback?.staleIds.includes(item.chapterId));
    setBatchQueue((prev) =>
      reconcileSingleWriteBackItem(prev, item.chapterId, feedback).nextQueue
    );
    if (missing) {
      notify(`第 ${item.chapterNumber} 章在作品中已不存在`, 'error');
      return;
    }
    if (stale) {
      notify(`第 ${item.chapterNumber} 章原文已变化，已拦截写回；可先载入最新原文对照再确认覆盖`, 'error');
      return;
    }
    if (candidateSnap) {
      setLastPolishUndo(candidateSnap);
    }
    notify(`已将第 ${item.chapterNumber} 章写回正文`, 'success');
  };

  const handleRefreshQueueItemSource = (item: BatchQueueItem) => {
    if (!activeNovel) return;
    const liveChap = getNovelChapters(activeNovel).find((c) => c.id === item.chapterId);
    if (!liveChap) {
      notify(`第 ${item.chapterNumber} 章已不存在于当前作品中`, 'error');
      return;
    }
    const { nextQueue, refreshedItem } = refreshQueueItemFromLiveChapter(
      batchQueue,
      item.chapterId,
      liveChap,
      activeClicheList
    );
    setBatchQueue(nextQueue);
    if (refreshedItem && activeQueueChapterId === item.chapterId) {
      setSourceText(refreshedItem.sourceText);
      setResultText(refreshedItem.resultText);
    }
    notify(`已载入第 ${item.chapterNumber} 章最新正文至左侧对照区（保留已生成消痕稿）`, 'info');
  };

  const handleUndoLastWriteBack = (overrideSnap?: PolishUndoSnapshot | null) => {
    const targetSnap = overrideSnap ?? lastPolishUndo;
    if (!targetSnap || !onUndoPolishSnapshot) return;
    onUndoPolishSnapshot(targetSnap);
    setBatchQueue((prev) =>
      revertQueueItemsAfterUndo(
        prev,
        targetSnap.entries.map((e) => e.chapterId)
      )
    );
    setLastPolishUndo(null);
    notify(`已一键撤销「${targetSnap.label}」并恢复写回前正文`, 'success');
  };

  return {
    selectedVolumeId,
    setSelectedVolumeId,
    startChapterNum,
    setStartChapterNum,
    endChapterNum,
    setEndChapterNum,
    batchCheckedIds,
    setBatchCheckedIds,
    batchQueue,
    setBatchQueue,
    activeQueueChapterId,
    setActiveQueueChapterId,
    batchRunning,
    restoredBatchAt,
    batchStopRequestedRef,
    volumeChapters,
    draftableChapters,
    rangeChapters,
    selectedQueueItem,
    lastPolishUndo,
    setLastPolishUndo,
    handleApplyRangeSelection,
    handleRunBatch,
    handleClearBatchQueue,
    handleBatchWriteBackAll,
    handleWriteSingleQueueItem,
    handleRefreshQueueItemSource,
    handleUndoLastWriteBack,
  };
}
