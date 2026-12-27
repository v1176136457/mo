import { deleteNovelFromCloud, saveNovelToCloud, saveSingleChapterToCloud } from '../cloudSync';
import { getIdbItem, setIdbItem } from '../localDb';
import {
  hydrateNovelSnapshots,
  loadNovelSnapshots,
  restoreNovelFromSnapshotSafe,
  saveNovelSnapshotVerified,
  type SnapshotSaveResult,
} from '../outlineMatrix';
import type { Chapter, EditSource, Novel, NovelSnapshotEntry } from '../types';
import { stampChapterVersion, stampNovelVersion } from '../versioning';

export interface ChapterRepository {
  getChapter(novel: Novel, chapterId: string): { volumeId: string; chapter: Chapter } | null;
  saveChapter(
    novel: Novel,
    chapterId: string,
    patch: Partial<Chapter>,
    editSource?: EditSource
  ): { nextNovel: Novel; updatedChapter: Chapter | null; savedToCloud?: Promise<void> };
}

export interface SnapshotRepository {
  listCached(novelId: string): NovelSnapshotEntry[];
  hydrateAll(novelId: string): Promise<NovelSnapshotEntry[]>;
  saveVerified(novel: Novel, label: string): Promise<SnapshotSaveResult>;
  restoreSafe(
    novel: Novel,
    snap: NovelSnapshotEntry
  ): { ok: true; nextNovel: Novel } | { ok: false; nextNovel: Novel; reason: string };
}

export interface NovelRepository {
  readonly chapters: ChapterRepository;
  readonly snapshots: SnapshotRepository;
  loadAllLocal(): Novel[];
  hydrateAllFromIdb(storageKey: string): Promise<Novel[] | null>;
  saveLocalAndIdb(
    storageKey: string,
    novels: Novel[]
  ): Promise<{ savedLocal: boolean; savedIdb: boolean; idbError?: string }>;
  syncNovelToCloud(novel: Novel): ReturnType<typeof saveNovelToCloud>;
  deleteFromCloud(novelId: string): Promise<void>;
}

export function createWorkspaceNovelRepository(localNovelsKey: string): NovelRepository {
  const chapters: ChapterRepository = {
    getChapter(novel, chapterId) {
      for (const vol of novel.volumes) {
        const ch = vol.chapters.find((c) => c.id === chapterId);
        if (ch) return { volumeId: vol.id, chapter: ch };
      }
      return null;
    },
    saveChapter(novel, chapterId, patch, editSource = 'user') {
      let targetVolId = '';
      let updatedChapter: Chapter | null = null;
      const nextVolumes = novel.volumes.map((vol) => {
        let touched = false;
        const nextChaps = vol.chapters.map((ch) => {
          if (ch.id !== chapterId) return ch;
          touched = true;
          targetVolId = vol.id;
          updatedChapter = stampChapterVersion({ ...ch, ...patch }, editSource);
          return updatedChapter;
        });
        return touched ? { ...vol, chapters: nextChaps } : vol;
      });
      const nextNovel = updatedChapter
        ? stampNovelVersion({ ...novel, volumes: nextVolumes }, editSource)
        : novel;
      const savedToCloud =
        updatedChapter && targetVolId
          ? saveSingleChapterToCloud(novel.id, targetVolId, updatedChapter).catch(() => undefined)
          : undefined;
      return { nextNovel, updatedChapter, savedToCloud };
    },
  };

  const snapshots: SnapshotRepository = {
    listCached: loadNovelSnapshots,
    hydrateAll: hydrateNovelSnapshots,
    saveVerified: saveNovelSnapshotVerified,
    restoreSafe: restoreNovelFromSnapshotSafe,
  };

  return {
    chapters,
    snapshots,
    loadAllLocal() {
      try {
        const raw = localStorage.getItem(localNovelsKey);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? (parsed as Novel[]) : [];
      } catch {
        return [];
      }
    },
    async hydrateAllFromIdb(storageKey) {
      const data = await getIdbItem<Novel[]>(storageKey);
      return Array.isArray(data) ? data : null;
    },
    async saveLocalAndIdb(storageKey, novels) {
      let savedLocal = false;
      try {
        localStorage.setItem(storageKey, JSON.stringify(novels));
        savedLocal = true;
      } catch {
        savedLocal = false;
      }
      const idbRes = await setIdbItem(storageKey, novels);
      return {
        savedLocal,
        savedIdb: idbRes.ok,
        idbError: idbRes.error,
      };
    },
    syncNovelToCloud(novel) {
      return saveNovelToCloud(novel);
    },
    deleteFromCloud(novelId) {
      return deleteNovelFromCloud(novelId);
    },
  };
}
