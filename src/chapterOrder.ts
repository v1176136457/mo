import { Chapter, Novel } from './types';
import { getNovelChapters, uid } from './utils';

export interface SequenceAnomalyReport {
  hasGaps: boolean;
  hasDuplicates: boolean;
  hasCrossVolumeDisorder: boolean;
  missingNumbers: number[];
  duplicateNumbers: number[];
}

function maybeUpdatePlaceholderTitle(title: string, oldNum: number, nextNum: number): string {
  const trimmed = (title || '').trim();
  if (
    !trimmed ||
    trimmed === `第${oldNum}章标题` ||
    trimmed === `第${oldNum}章` ||
    trimmed === `第 ${oldNum} 章`
  ) {
    return `第${nextNum}章标题`;
  }
  return title;
}

export function sortChaptersByNumber(chapters: Chapter[]): Chapter[] {
  return [...chapters].sort((a, b) => a.chapterNumber - b.chapterNumber);
}

export function getMissingChapterNumbers(novel: Novel): number[] {
  const nums = getNovelChapters(novel)
    .map((c) => c.chapterNumber)
    .filter((n) => Number.isFinite(n) && n >= 1);
  if (nums.length === 0) return [];
  const maxNum = Math.max(...nums);
  const existing = new Set(nums);
  const missing: number[] = [];
  for (let i = 1; i < maxNum; i += 1) {
    if (!existing.has(i)) missing.push(i);
  }
  return missing;
}

export function getNextSuggestedChapterNumber(
  novel: Novel,
  targetVolumeId: string
): {
  suggested: number;
  missingInBook: number[];
  volumeRangeGaps: number[];
} {
  const allChapters = getNovelChapters(novel);
  const allNums = new Set(allChapters.map((c) => c.chapterNumber));
  const globalMax = allChapters.reduce((m, c) => Math.max(m, c.chapterNumber), 0);
  const missingInBook = getMissingChapterNumbers(novel);

  const volIdx = novel.volumes.findIndex((v) => v.id === targetVolumeId);
  const targetVol = volIdx >= 0 ? novel.volumes[volIdx] : null;

  const volumeRangeGaps: number[] = [];
  if (targetVol && targetVol.chapters.length > 0) {
    const sorted = sortChaptersByNumber(targetVol.chapters);
    const minV = sorted[0].chapterNumber;
    const maxV = sorted[sorted.length - 1].chapterNumber;
    for (let i = minV; i <= maxV; i += 1) {
      if (!allNums.has(i)) volumeRangeGaps.push(i);
    }
    // Check boundary slot immediately after this volume's max if it's vacant
    if (maxV + 1 <= globalMax && !allNums.has(maxV + 1) && !volumeRangeGaps.includes(maxV + 1)) {
      volumeRangeGaps.push(maxV + 1);
    }
    if (volumeRangeGaps.length > 0) {
      return {
        suggested: volumeRangeGaps[0],
        missingInBook,
        volumeRangeGaps,
      };
    }
    return {
      suggested: maxV + 1,
      missingInBook,
      volumeRangeGaps,
    };
  }

  // Empty volume: base on previous volume's max if any, else globalMax + 1
  if (volIdx > 0) {
    let prevMax = 0;
    for (let i = 0; i < volIdx; i += 1) {
      for (const ch of novel.volumes[i].chapters) {
        if (ch.chapterNumber > prevMax) prevMax = ch.chapterNumber;
      }
    }
    if (prevMax > 0 && !allNums.has(prevMax + 1)) {
      return {
        suggested: prevMax + 1,
        missingInBook,
        volumeRangeGaps,
      };
    }
  }

  return {
    suggested: globalMax + 1,
    missingInBook,
    volumeRangeGaps,
  };
}

export function detectSequenceAnomalies(novel: Novel): SequenceAnomalyReport {
  const missingNumbers = getMissingChapterNumbers(novel);
  const seen = new Set<number>();
  const dupSet = new Set<number>();
  let prevVisualNum = 0;
  let hasCrossVolumeDisorder = false;

  for (const vol of novel.volumes) {
    const sorted = sortChaptersByNumber(vol.chapters);
    for (const ch of sorted) {
      if (seen.has(ch.chapterNumber)) {
        dupSet.add(ch.chapterNumber);
      }
      seen.add(ch.chapterNumber);
      if (ch.chapterNumber < prevVisualNum) {
        hasCrossVolumeDisorder = true;
      }
      prevVisualNum = ch.chapterNumber;
    }
  }

  return {
    hasGaps: missingNumbers.length > 0,
    hasDuplicates: dupSet.size > 0,
    hasCrossVolumeDisorder,
    missingNumbers,
    duplicateNumbers: Array.from(dupSet).sort((a, b) => a - b),
  };
}

export function parsePositiveChapterNumber(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 1 || num > 50000) return null;
  return Math.floor(num);
}

export function insertChapterIntoVolume(
  novel: Novel,
  params: {
    volumeId: string;
    chapterNumber: number;
    title?: string;
    conflictMode: 'shift' | 'keep';
  }
): {
  ok: boolean;
  error?: string;
  nextNovel: Novel;
  createdChapter: Chapter;
  shiftedCount: number;
} {
  const targetNum = parsePositiveChapterNumber(params.chapterNumber);
  if (targetNum === null) {
    return {
      ok: false,
      error: '章节编号必须是 1 到 50000 之间的有效正整数',
      nextNovel: novel,
      createdChapter: {
        id: '',
        chapterNumber: 1,
        title: '',
        outline: '',
        content: '',
        summary: '',
        status: 'outline',
        updatedAt: Date.now(),
      },
      shiftedCount: 0,
    };
  }
  const hasTargetVol = novel.volumes.some((v) => v.id === params.volumeId);
  if (!hasTargetVol) {
    return {
      ok: false,
      error: '目标分卷不存在，未执行插章操作',
      nextNovel: novel,
      createdChapter: {
        id: '',
        chapterNumber: targetNum,
        title: '',
        outline: '',
        content: '',
        summary: '',
        status: 'outline',
        updatedAt: Date.now(),
      },
      shiftedCount: 0,
    };
  }

  const existsCollision = getNovelChapters(novel).some((c) => c.chapterNumber === targetNum);
  const shouldShift = existsCollision && params.conflictMode === 'shift';

  let shiftedCount = 0;
  const now = Date.now();

  const newCh: Chapter = {
    id: uid('ch'),
    chapterNumber: targetNum,
    title: params.title?.trim() || `第${targetNum}章标题`,
    outline: '',
    content: '',
    summary: '',
    status: 'outline',
    updatedAt: now,
  };

  const nextVolumes = novel.volumes.map((vol) => {
    const mapped = vol.chapters.map((ch) => {
      if (shouldShift && ch.chapterNumber >= targetNum) {
        shiftedCount += 1;
        const nextNum = ch.chapterNumber + 1;
        return {
          ...ch,
          chapterNumber: nextNum,
          title: maybeUpdatePlaceholderTitle(ch.title, ch.chapterNumber, nextNum),
          updatedAt: now,
        };
      }
      return ch;
    });

    const withNew = vol.id === params.volumeId ? [...mapped, newCh] : mapped;
    return {
      ...vol,
      chapters: sortChaptersByNumber(withNew),
    };
  });

  return {
    ok: true,
    nextNovel: {
      ...novel,
      volumes: nextVolumes,
      updatedAt: now,
    },
    createdChapter: newCh,
    shiftedCount,
  };
}

export function deleteChapterFromNovel(
  novel: Novel,
  params: {
    volumeId: string;
    chapterId: string;
    renumberFollowing: boolean;
  }
): {
  ok: boolean;
  error?: string;
  nextNovel: Novel;
  deletedChapterNumber: number | null;
  shiftedCount: number;
} {
  const targetVol = novel.volumes.find((v) => v.id === params.volumeId);
  if (!targetVol) {
    return {
      ok: false,
      error: '指定的分卷不存在，已取消删除',
      nextNovel: novel,
      deletedChapterNumber: null,
      shiftedCount: 0,
    };
  }
  const hitInVol = targetVol.chapters.find((c) => c.id === params.chapterId);
  if (!hitInVol) {
    return {
      ok: false,
      error: '目标章节不在所选分卷中或已被删除，已中止重排以防错位',
      nextNovel: novel,
      deletedChapterNumber: null,
      shiftedCount: 0,
    };
  }

  const deletedNum = hitInVol.chapterNumber;
  let shiftedCount = 0;
  const now = Date.now();

  const nextVolumes = novel.volumes.map((vol) => {
    const remaining =
      vol.id === params.volumeId
        ? vol.chapters.filter((c) => c.id !== params.chapterId)
        : vol.chapters;

    const updated = remaining.map((ch) => {
      if (params.renumberFollowing && ch.chapterNumber > deletedNum) {
        shiftedCount += 1;
        const nextNum = ch.chapterNumber - 1;
        return {
          ...ch,
          chapterNumber: nextNum,
          title: maybeUpdatePlaceholderTitle(ch.title, ch.chapterNumber, nextNum),
          updatedAt: now,
        };
      }
      return ch;
    });

    return {
      ...vol,
      chapters: sortChaptersByNumber(updated),
    };
  });

  return {
    ok: true,
    nextNovel: {
      ...novel,
      volumes: nextVolumes,
      updatedAt: now,
    },
    deletedChapterNumber: deletedNum,
    shiftedCount,
  };
}

export function updateChapterSequenceAndVolume(
  novel: Novel,
  params: {
    chapterId: string;
    targetVolumeId: string;
    nextChapterNumber: number;
    conflictMode: 'shift' | 'swap' | 'keep';
  }
): { ok: boolean; error?: string; nextNovel: Novel; description: string } {
  const targetNum = parsePositiveChapterNumber(params.nextChapterNumber);
  if (targetNum === null) {
    return {
      ok: false,
      error: '目标章节号必须是 1 到 50000 之间的有效正整数',
      nextNovel: novel,
      description: '目标章节号无效',
    };
  }

  const hasDestVol = novel.volumes.some((v) => v.id === params.targetVolumeId);
  if (!hasDestVol) {
    return {
      ok: false,
      error: '目标分卷不存在，未移动或修改章序',
      nextNovel: novel,
      description: '目标分卷不存在',
    };
  }

  const now = Date.now();
  let movingChapter: Chapter | null = null;
  let sourceVolumeId = '';
  for (const vol of novel.volumes) {
    const found = vol.chapters.find((c) => c.id === params.chapterId);
    if (found) {
      movingChapter = found;
      sourceVolumeId = vol.id;
      break;
    }
  }

  if (!movingChapter) {
    return { ok: false, error: '未找到目标章节', nextNovel: novel, description: '未找到目标章节' };
  }

  const oldNum = movingChapter.chapterNumber;
  const collidingChapter = getNovelChapters(novel).find(
    (c) => c.id !== params.chapterId && c.chapterNumber === targetNum
  );

  const updatedMoving: Chapter = {
    ...movingChapter,
    chapterNumber: targetNum,
    title: maybeUpdatePlaceholderTitle(movingChapter.title, oldNum, targetNum),
    updatedAt: now,
  };

  let nextVolumes = novel.volumes.map((vol) => ({
    ...vol,
    chapters: vol.chapters.filter((c) => c.id !== params.chapterId),
  }));

  if (collidingChapter && params.conflictMode === 'swap') {
    nextVolumes = nextVolumes.map((vol) => ({
      ...vol,
      chapters: vol.chapters.map((c) =>
        c.id === collidingChapter.id
          ? {
              ...c,
              chapterNumber: oldNum,
              title: maybeUpdatePlaceholderTitle(c.title, targetNum, oldNum),
              updatedAt: now,
            }
          : c
      ),
    }));
  } else if (collidingChapter && params.conflictMode === 'shift') {
    nextVolumes = nextVolumes.map((vol) => ({
      ...vol,
      chapters: vol.chapters.map((c) => {
        if (c.chapterNumber >= targetNum) {
          const nextNum = c.chapterNumber + 1;
          return {
            ...c,
            chapterNumber: nextNum,
            title: maybeUpdatePlaceholderTitle(c.title, c.chapterNumber, nextNum),
            updatedAt: now,
          };
        }
        return c;
      }),
    }));
  }

  nextVolumes = nextVolumes.map((vol) => {
    const list = vol.id === params.targetVolumeId ? [...vol.chapters, updatedMoving] : vol.chapters;
    return {
      ...vol,
      chapters: sortChaptersByNumber(list),
    };
  });

  const movedVol = params.targetVolumeId !== sourceVolumeId;
  const actionDesc =
    movedVol && oldNum !== targetNum
      ? `已将章节移至目标分卷并调整为第 ${targetNum} 章`
      : movedVol
        ? `已将第 ${targetNum} 章移动至目标分卷`
        : `已将章序从第 ${oldNum} 章调整为第 ${targetNum} 章`;

  return {
    ok: true,
    nextNovel: {
      ...novel,
      volumes: nextVolumes,
      updatedAt: now,
    },
    description: actionDesc,
  };
}

export function renumberAllChaptersSequentially(novel: Novel): {
  nextNovel: Novel;
  changedCount: number;
} {
  let seq = 1;
  let changedCount = 0;
  const now = Date.now();

  const nextVolumes = novel.volumes.map((vol) => {
    const sorted = sortChaptersByNumber(vol.chapters);
    const renumbered = sorted.map((ch) => {
      const targetNum = seq;
      seq += 1;
      if (ch.chapterNumber !== targetNum) {
        changedCount += 1;
        return {
          ...ch,
          chapterNumber: targetNum,
          title: maybeUpdatePlaceholderTitle(ch.title, ch.chapterNumber, targetNum),
          updatedAt: now,
        };
      }
      return ch;
    });
    return {
      ...vol,
      chapters: renumbered,
    };
  });

  return {
    nextNovel: {
      ...novel,
      volumes: nextVolumes,
      updatedAt: now,
    },
    changedCount,
  };
}
