import {
  AuditBatchLedgerItem,
  AuditCoverageMeta,
  EvidenceLevel,
  EvidenceRef,
  TenDimKey,
} from './types.ts';

export const EVIDENCE_LEVEL_LABEL: Record<EvidenceLevel, string> = {
  prose_evidence: '正文实证',
  outline_inference: '纲要推断',
  objective_stat: '客观统计',
};

export interface PlannedScanBatch<T extends { chapterNumber: number }> {
  batchIndex: number;
  chapters: T[];
  chapterNumbers: number[];
}

export function planChapterScanBatches<T extends { chapterNumber: number }>(
  chapters: T[],
  batchSize = 40
): PlannedScanBatch<T>[] {
  const safeSize = Math.max(1, Math.floor(batchSize));
  const sorted = [...chapters]
    .filter((c) => Number.isFinite(Number(c.chapterNumber)))
    .sort((a, b) => a.chapterNumber - b.chapterNumber);
  const batches: PlannedScanBatch<T>[] = [];
  for (let i = 0; i < sorted.length; i += safeSize) {
    const slice = sorted.slice(i, i + safeSize);
    batches.push({
      batchIndex: batches.length + 1,
      chapters: slice,
      chapterNumbers: slice.map((c) => Math.round(c.chapterNumber)),
    });
  }
  return batches;
}

export function buildAuditCoverageMeta(params: {
  allChapterNumbers: number[];
  batchLedger: AuditBatchLedgerItem[];
  sampledProseChapters?: number[];
  aborted?: boolean;
  scopeNote?: string;
}): AuditCoverageMeta {
  const uniqueAll = Array.from(
    new Set(params.allChapterNumbers.map((n) => Math.round(n)).filter((n) => n >= 1))
  ).sort((a, b) => a - b);

  const coveredSet = new Set<number>();
  const failedSet = new Set<number>();
  const skippedSet = new Set<number>();

  for (const batch of params.batchLedger) {
    for (const num of batch.chapterNumbers) {
      if (batch.status === 'completed') {
        coveredSet.add(num);
      } else if (batch.status === 'failed') {
        failedSet.add(num);
      } else {
        skippedSet.add(num);
      }
    }
  }

  for (const num of coveredSet) {
    failedSet.delete(num);
    skippedSet.delete(num);
  }

  const plannedSet = new Set<number>([...coveredSet, ...failedSet, ...skippedSet]);
  const omittedChapters = uniqueAll.filter((n) => !plannedSet.has(n));
  const failedChapters = Array.from(failedSet).sort((a, b) => a - b);
  const skippedChapters = Array.from(skippedSet).sort((a, b) => a - b);

  const totalChapters = uniqueAll.length;
  const coveredChapters = coveredSet.size;
  const coverageRate =
    totalChapters > 0 ? Math.round((coveredChapters / totalChapters) * 1000) / 10 : 100;

  const sampled = params.sampledProseChapters
    ? Array.from(new Set(params.sampledProseChapters)).sort((a, b) => a - b)
    : undefined;
  const sampledProseRatio =
    sampled && totalChapters > 0
      ? Math.round((sampled.length / totalChapters) * 1000) / 10
      : undefined;

  const allBatchesCompleted =
    params.batchLedger.length > 0 && params.batchLedger.every((b) => b.status === 'completed');

  let runStatus: AuditCoverageMeta['runStatus'];
  if (!params.aborted && allBatchesCompleted && failedChapters.length === 0 && skippedChapters.length === 0) {
    runStatus = 'completed';
  } else if (coveredChapters > 0) {
    runStatus = 'partial';
  } else if (params.aborted) {
    runStatus = 'cancelled';
  } else {
    runStatus = 'failed';
  }

  const statusParts: string[] = [];
  if (params.scopeNote) statusParts.push(params.scopeNote);
  if (runStatus === 'partial') {
    statusParts.push(
      `本轮为局部完成（已扫 ${coveredChapters}/${totalChapters} 章，未覆盖或失败：${failedChapters.length + skippedChapters.length} 章）`
    );
  } else if (runStatus === 'cancelled') {
    statusParts.push('任务已中止，未产生完整全书核查结论');
  } else if (omittedChapters.length > 0 && !params.scopeNote) {
    statusParts.push(
      `本次按选定范围核查 ${coveredChapters}/${totalChapters} 章，范围外共 ${omittedChapters.length} 章未扫描`
    );
  } else if (!params.scopeNote) {
    statusParts.push(`已逐批扫描目标范围全部 ${coveredChapters} 章（总章数 ${totalChapters}）`);
  }

  return {
    totalChapters,
    coveredChapters,
    ...(sampled ? { sampledProseChapters: sampled, sampledProseRatio } : {}),
    ...(omittedChapters.length > 0 ? { omittedChapters: omittedChapters.slice(0, 60) } : {}),
    ...(failedChapters.length > 0 ? { failedChapters: failedChapters.slice(0, 60) } : {}),
    ...(skippedChapters.length > 0 ? { skippedChapters: skippedChapters.slice(0, 60) } : {}),
    coverageRate,
    runStatus,
    batches: params.batchLedger,
    truncatedNote: statusParts.join(' · '),
  };
}

export function resolveFindingEvidence(
  chapterNumbers: number[],
  chapterByNumber: Map<
    number,
    { id?: string; chapterNumber: number; title?: string; outline?: string; summary?: string; excerpt?: string; content?: string }
  >,
  preferredLevel?: EvidenceLevel
): { evidenceLevel: EvidenceLevel; evidenceRefs: EvidenceRef[] } {
  const refs: EvidenceRef[] = [];
  let hasVerifiedProse = false;

  for (const num of chapterNumbers.slice(0, 4)) {
    const ch = chapterByNumber.get(num);
    if (!ch) {
      refs.push({
        chapterNumber: num,
        source: 'outline_inference',
        verified: false,
      });
      continue;
    }
    const prose = (ch.content || ch.excerpt || '').trim();
    const outlineOrSummary = (ch.outline || ch.summary || '').trim();
    const isProse = prose.length >= 40;
    if (isProse) hasVerifiedProse = true;
    refs.push({
      chapterNumber: ch.chapterNumber,
      ...(ch.id ? { chapterId: ch.id } : {}),
      quote: (isProse ? prose : outlineOrSummary).slice(0, 90) || `第${ch.chapterNumber}章《${ch.title || ''}》`,
      source: isProse ? 'prose_evidence' : 'outline_inference',
      verified: Boolean(isProse || outlineOrSummary),
    });
  }

  const evidenceLevel: EvidenceLevel =
    preferredLevel === 'objective_stat'
      ? 'objective_stat'
      : hasVerifiedProse || preferredLevel === 'prose_evidence'
        ? hasVerifiedProse
          ? 'prose_evidence'
          : 'outline_inference'
        : 'outline_inference';

  return { evidenceLevel, evidenceRefs: refs };
}

export function classifyTenDimEvidenceLevel(
  dimKey: TenDimKey,
  sampledProseCount: number,
  draftedRatio: number
): EvidenceLevel {
  if (dimKey === 'chapter_planning' || dimKey === 'pacing_rhythm') {
    return 'objective_stat';
  }
  if (dimKey === 'style_commercial_retention') {
    return sampledProseCount > 0 ? 'prose_evidence' : 'outline_inference';
  }
  if (sampledProseCount > 0 && draftedRatio >= 30 && (dimKey === 'emotion_stops' || dimKey === 'character_arc')) {
    return 'prose_evidence';
  }
  return 'outline_inference';
}
