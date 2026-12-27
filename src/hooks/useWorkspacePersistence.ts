import { Dispatch, MutableRefObject, SetStateAction, useCallback, useEffect, useRef, useState } from 'react';
import { saveNovelToCloud } from '../cloudSync';
import { auth } from '../firebase';
import {
  GenerationTaskRecord,
  flushGenerationTasksNow,
  getGenerationTasks,
  getTaskStorageWarning,
  hasRunningGenerationTasks,
  hydrateGenerationTasksFromIdb,
  saveSessionPosition,
  subscribeGenerationTasks,
} from '../generationTasks';
import { getIdbItem, setIdbItem } from '../localDb';
import { NavPage, Novel, WorkspacePersistenceStatus } from '../types';
import { getNovelChapters, getNovelWordCount } from '../utils';

export const IDB_NOVELS_KEY = 'idb::novels::v1';
export const STORAGE_NOVELS = 'moshu::novels::v2';

interface UseWorkspacePersistenceParams {
  page: NavPage;
  activeNovelId: string | null;
  activeChapterId: string | null;
  novels: Novel[];
  setNovels: Dispatch<SetStateAction<Novel[]>>;
  novelsRef: MutableRefObject<Novel[]>;
  profileHydratedRef: MutableRefObject<boolean>;
  setSyncing: Dispatch<SetStateAction<boolean>>;
  notify: (message: string, kind?: 'success' | 'error' | 'info') => void;
}

export function useWorkspacePersistence({
  page,
  activeNovelId,
  activeChapterId,
  novels,
  setNovels,
  novelsRef,
  profileHydratedRef,
  setSyncing,
  notify,
}: UseWorkspacePersistenceParams) {
  const [generationTasks, setGenerationTasks] = useState<GenerationTaskRecord[]>(() =>
    getGenerationTasks()
  );
  const [persistenceStatus, setPersistenceStatus] = useState<WorkspacePersistenceStatus>({
    localSaved: true,
    localMode: 'dual',
    cloudStatus: 'idle',
  });

  const syncTimersRef = useRef<Record<string, number>>({});
  const quotaWarnedRef = useRef(false);
  const cloudTruncatedWarnedRef = useRef<Set<string>>(new Set());
  const notifiedInterruptedRef = useRef(false);

  // Persist current module, novel & chapter focus so tab reload/eviction never jumps back to Home
  useEffect(() => {
    saveSessionPosition({
      page,
      activeNovelId,
      activeChapterId,
    });
  }, [page, activeNovelId, activeChapterId]);

  // Subscribe to Generation Task Center store & hydrate IndexedDB backups on mount
  useEffect(() => {
    const unsub = subscribeGenerationTasks((next) => {
      setGenerationTasks(next);
    });
    void hydrateGenerationTasksFromIdb().then(() => {
      const warn = getTaskStorageWarning();
      if (warn) notify(warn, 'info');
    });
    let idbNovelsActive = true;
    void getIdbItem<Novel[]>(IDB_NOVELS_KEY).then((idbNovels) => {
      if (!idbNovelsActive || profileHydratedRef.current) return;
      if (!Array.isArray(idbNovels) || idbNovels.length === 0) return;
      const cur = novelsRef.current;
      const localMax = cur.reduce((m, n) => Math.max(m, n.updatedAt || 0), 0);
      const idbMax = idbNovels.reduce((m, n) => Math.max(m, n.updatedAt || 0), 0);
      const localCountChapters = cur.reduce((acc, n) => acc + getNovelChapters(n).length, 0);
      const idbCountChapters = idbNovels.reduce((acc, n) => acc + getNovelChapters(n).length, 0);
      const localWords = cur.reduce((acc, n) => acc + getNovelWordCount(n), 0);
      const idbWords = idbNovels.reduce((acc, n) => acc + getNovelWordCount(n), 0);
      if (
        idbMax > localMax ||
        idbNovels.length > cur.length ||
        idbCountChapters > localCountChapters ||
        (idbMax === localMax && idbWords > localWords)
      ) {
        setNovels(idbNovels);
        notify('已从 IndexedDB 大容量本地库恢复较新/更完整作品进度', 'info');
      }
    });
    const onVisibility = () => {
      if (document.hidden) {
        flushGenerationTasksNow();
      }
    };
    const onPageHide = () => {
      flushGenerationTasksNow();
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      flushGenerationTasksNow();
      if (hasRunningGenerationTasks()) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      idbNovelsActive = false;
      unsub();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [notify, novelsRef, profileHydratedRef, setNovels]);

  // Notify gently once on cold boot if interrupted checkpoints were recovered
  useEffect(() => {
    if (notifiedInterruptedRef.current) return;
    const interruptedCount = generationTasks.filter((t) => t.status === 'interrupted').length;
    if (interruptedCount > 0) {
      notifiedInterruptedRef.current = true;
      notify(`已为您保留 ${interruptedCount} 项中断前的生成断点，可在「生成任务」中恢复`, 'info');
    }
  }, [generationTasks, notify]);

  // LocalStorage + IndexedDB verified dual persistence for novels
  useEffect(() => {
    let lsOk = false;
    try {
      localStorage.setItem(STORAGE_NOVELS, JSON.stringify(novels));
      lsOk = true;
    } catch {
      lsOk = false;
      if (!quotaWarnedRef.current) {
        quotaWarnedRef.current = true;
        notify(
          '浏览器 localStorage 空间已满，完整作品正在写入 IndexedDB，建议及时使用「整库备份」导出',
          'info'
        );
      }
    }

    const idbTimer = window.setTimeout(() => {
      void setIdbItem(IDB_NOVELS_KEY, novels).then((res) => {
        const now = Date.now();
        if (res.ok) {
          setPersistenceStatus((prev) => ({
            ...prev,
            localSaved: true,
            localMode: lsOk ? 'dual' : 'idb_only',
            lastLocalSavedAt: now,
            lastError: lsOk ? undefined : 'localStorage 空间受限（完整内容已安全写入 IndexedDB）',
          }));
        } else {
          setPersistenceStatus((prev) => ({
            ...prev,
            localSaved: lsOk,
            localMode: lsOk ? 'local_only' : 'error',
            lastLocalSavedAt: lsOk ? now : prev.lastLocalSavedAt,
            lastError: res.error || 'IndexedDB 大容量作品库写入受限',
          }));
          if (!quotaWarnedRef.current) {
            quotaWarnedRef.current = true;
            notify(res.error || '本地大模型作品库写入受限，请及时导出「整库备份」', 'error');
          }
        }
      });
    }, 350);

    return () => window.clearTimeout(idbTimer);
  }, [novels, notify]);

  const scheduleCloudNovelSave = useCallback(
    (novel: Novel) => {
      if (!auth.currentUser) return;
      const key = `novel:${novel.id}`;
      if (syncTimersRef.current[key]) window.clearTimeout(syncTimersRef.current[key]);
      syncTimersRef.current[key] = window.setTimeout(async () => {
        setSyncing(true);
        setPersistenceStatus((prev) => ({ ...prev, cloudStatus: 'syncing' }));
        try {
          const res = await saveNovelToCloud(novel);
          const now = Date.now();
          if (res.status === 'offline') {
            setPersistenceStatus((prev) => ({
              ...prev,
              cloudStatus: 'offline',
              lastError: res.error || '云端暂不可用，当前仅保存在本地',
            }));
          } else if (res.status === 'partial_truncated') {
            setPersistenceStatus((prev) => ({
              ...prev,
              cloudStatus: 'partial_truncated',
              lastCloudSyncedAt: now,
              truncatedFields: res.truncatedFields,
            }));
            if (!cloudTruncatedWarnedRef.current.has(novel.id)) {
              cloudTruncatedWarnedRef.current.add(novel.id);
              notify(
                `《${novel.title}》存在超长内容已按云端上限截断上传（${res.truncatedFields[0]}），本地 IndexedDB 仍完整保留`,
                'info'
              );
            }
          } else if (res.status === 'synced') {
            setPersistenceStatus((prev) => ({
              ...prev,
              cloudStatus: 'synced',
              lastCloudSyncedAt: now,
              truncatedFields: undefined,
            }));
          }
        } catch (err) {
          console.error(err);
          setPersistenceStatus((prev) => ({
            ...prev,
            cloudStatus: 'error',
            lastError: err instanceof Error ? err.message : '云端同步异常',
          }));
        } finally {
          setSyncing(false);
        }
      }, 1200);
    },
    [notify, setSyncing]
  );

  const clearPendingNovelTimer = useCallback((novelId: string) => {
    const timerKey = `novel:${novelId}`;
    if (syncTimersRef.current[timerKey]) {
      window.clearTimeout(syncTimersRef.current[timerKey]);
      delete syncTimersRef.current[timerKey];
    }
  }, []);

  const clearAllPendingSyncTimers = useCallback(() => {
    for (const key of Object.keys(syncTimersRef.current)) {
      window.clearTimeout(syncTimersRef.current[key]);
      delete syncTimersRef.current[key];
    }
  }, []);

  return {
    generationTasks,
    persistenceStatus,
    scheduleCloudNovelSave,
    clearPendingNovelTimer,
    clearAllPendingSyncTimers,
  };
}
