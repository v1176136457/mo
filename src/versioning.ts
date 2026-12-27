import { Chapter, EditSource, Novel, WorldBibleEntry } from './types';
import { computeNovelFingerprint, computeTextHash, getNovelChapters } from './utils';

export function computeChapterContentHash(ch: Pick<Chapter, 'title' | 'outline' | 'content' | 'summary'>): string {
  return computeTextHash(
    `${ch.title || ''}\n---\n${ch.outline || ''}\n---\n${ch.content || ''}\n---\n${ch.summary || ''}`
  );
}

export function stampChapterVersion(
  ch: Chapter,
  editSource: EditSource = 'user',
  now = Date.now()
): Chapter {
  const prevRev = typeof ch.revision === 'number' && Number.isFinite(ch.revision) ? ch.revision : 0;
  return {
    ...ch,
    revision: prevRev + 1,
    contentHash: computeTextHash(ch.content || ''),
    lastEditSource: editSource,
    updatedAt: now,
  };
}

export function ensureChapterVersionFields(ch: Chapter): Chapter {
  return {
    ...ch,
    revision: typeof ch.revision === 'number' && Number.isFinite(ch.revision) ? ch.revision : 1,
    contentHash: ch.contentHash || computeTextHash(ch.content || ''),
  };
}

export function stampBibleEntryVersion(
  entry: WorldBibleEntry,
  editSource: EditSource = 'user',
  now = Date.now()
): WorldBibleEntry {
  const prevRev =
    typeof entry.revision === 'number' && Number.isFinite(entry.revision) ? entry.revision : 0;
  return {
    ...entry,
    revision: prevRev + 1,
    contentHash: computeTextHash(`${entry.category}|${entry.name}|${entry.description}|${entry.status}`),
    lastEditSource: editSource,
    updatedAt: now,
  };
}

export function stampNovelVersion(
  novel: Novel,
  editSource: EditSource = 'user',
  now = Date.now()
): Novel {
  const prevRev = typeof novel.revision === 'number' && Number.isFinite(novel.revision) ? novel.revision : 0;
  return {
    ...novel,
    revision: prevRev + 1,
    contentHash: computeNovelFingerprint(novel),
    lastEditSource: editSource,
    updatedAt: now,
  };
}

export function touchNovelAndChapterRevision(
  novel: Novel,
  chapterId: string,
  editSource: EditSource = 'user',
  now = Date.now()
): Novel {
  let touched = false;
  const volumes = novel.volumes.map((v) => ({
    ...v,
    chapters: v.chapters.map((ch) => {
      if (ch.id !== chapterId) return ch;
      touched = true;
      return stampChapterVersion(ch, editSource, now);
    }),
  }));
  const updatedNovel = touched ? { ...novel, volumes } : novel;
  return stampNovelVersion(updatedNovel, editSource, now);
}

export interface TargetVersionCheckResult {
  ok: boolean;
  reason?: string;
  currentHash: string;
  currentRevision: number;
}

export function checkChapterVersionGuard(
  chapter: Chapter,
  opts?: { expectedContentHash?: string; expectedRevision?: number; expectedOutlineHash?: string }
): TargetVersionCheckResult {
  const currentContentHash = computeTextHash(chapter.content || '');
  const currentRevision =
    typeof chapter.revision === 'number' && Number.isFinite(chapter.revision) ? chapter.revision : 0;

  if (opts?.expectedContentHash && opts.expectedContentHash !== currentContentHash) {
    return {
      ok: false,
      reason: `第 ${chapter.chapterNumber} 章正文自任务发起后已被修改，请核对最新内容后再覆盖`,
      currentHash: currentContentHash,
      currentRevision,
    };
  }
  if (opts?.expectedOutlineHash && opts.expectedOutlineHash !== computeTextHash(chapter.outline || '')) {
    return {
      ok: false,
      reason: `第 ${chapter.chapterNumber} 章细纲自任务发起后已被修改，已拦截旧补丁以免覆盖新纲`,
      currentHash: currentContentHash,
      currentRevision,
    };
  }
  if (
    typeof opts?.expectedRevision === 'number' &&
    currentRevision > 0 &&
    opts.expectedRevision !== currentRevision
  ) {
    return {
      ok: false,
      reason: `第 ${chapter.chapterNumber} 章版本号已变更（预期 v${opts.expectedRevision}，当前 v${currentRevision}）`,
      currentHash: currentContentHash,
      currentRevision,
    };
  }
  return {
    ok: true,
    currentHash: currentContentHash,
    currentRevision,
  };
}

export function verifyNovelTextTotals(novel: Novel): {
  chapterCount: number;
  totalChars: number;
  bibleCount: number;
} {
  const chapters = getNovelChapters(novel);
  const totalChars = chapters.reduce(
    (sum, c) => sum + (c.content || '').length + (c.outline || '').length,
    0
  );
  return {
    chapterCount: chapters.length,
    totalChars,
    bibleCount: novel.worldBible?.length || 0,
  };
}
