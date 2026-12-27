import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  EVIDENCE_LEVEL_LABEL,
  buildAuditCoverageMeta,
  classifyTenDimEvidenceLevel,
  planChapterScanBatches,
  resolveFindingEvidence,
} from '../src/auditCoverage.ts';
import { buildKnowledgeIndexReport, runLocalConsistencyAudit } from '../src/consistency.ts';
import type { AuditBatchLedgerItem } from '../src/types.ts';
import { makeSeededDefectsNovel, makeTestNovel } from './fixtures.ts';

describe('auditCoverage & segmented full-book scanning', () => {
  it('plans 200 chapters into contiguous batches without silent middle-book omission', () => {
    const bigNovel = makeTestNovel(200);
    const chapters = bigNovel.volumes.flatMap((v) => v.chapters);
    assert.equal(chapters.length, 200);

    const batches = planChapterScanBatches(chapters, 40);
    assert.equal(batches.length, 5);
    const scannedNumbers = batches.flatMap((b) => b.chapterNumbers);
    assert.equal(scannedNumbers.length, 200);
    assert.equal(scannedNumbers[0], 1);
    assert.equal(scannedNumbers[100], 101);
    assert.equal(scannedNumbers[199], 200);

    const fullLedger: AuditBatchLedgerItem[] = batches.map((b) => ({
      batchIndex: b.batchIndex,
      chapterNumbers: b.chapterNumbers,
      status: 'completed',
      elapsedMs: 120,
    }));
    const fullMeta = buildAuditCoverageMeta({
      allChapterNumbers: scannedNumbers,
      batchLedger: fullLedger,
    });
    assert.equal(fullMeta.runStatus, 'completed');
    assert.equal(fullMeta.coverageRate, 100);
    assert.equal(fullMeta.coveredChapters, 200);
    assert.equal(fullMeta.omittedChapters, undefined);

    // Simulate one failed batch -> must report partial, never completed
    const partialLedger: AuditBatchLedgerItem[] = fullLedger.map((b) =>
      b.batchIndex === 3 ? { ...b, status: 'failed', errorMessage: '429 rate limit' } : b
    );
    const partialMeta = buildAuditCoverageMeta({
      allChapterNumbers: scannedNumbers,
      batchLedger: partialLedger,
    });
    assert.equal(partialMeta.runStatus, 'partial');
    assert.equal(partialMeta.coveredChapters, 160);
    assert.equal(partialMeta.coverageRate, 80);
    assert.equal(partialMeta.failedChapters?.length, 40);
    assert.match(partialMeta.truncatedNote || '', /局部完成/);
  });

  it('distinguishes prose_evidence, outline_inference, and objective_stat cleanly', () => {
    assert.equal(EVIDENCE_LEVEL_LABEL.prose_evidence, '正文实证');
    assert.equal(classifyTenDimEvidenceLevel('chapter_planning', 10, 80), 'objective_stat');
    assert.equal(classifyTenDimEvidenceLevel('style_commercial_retention', 5, 50), 'prose_evidence');
    assert.equal(classifyTenDimEvidenceLevel('world_cost_consistency', 0, 0), 'outline_inference');

    const map = new Map<
      number,
      { id: string; chapterNumber: number; title: string; outline: string; content?: string }
    >([
      [
        1,
        {
          id: 'ch-1',
          chapterNumber: 1,
          title: '山门试炼',
          outline: '核心事件：主角登阶。',
          content: '林玄踏上青石阶，掌心紧攥着染血的宗门名册，每一步都震得石缝落灰，远处钟鸣三响，外门长老冷眼旁观。',
        },
      ],
      [
        2,
        {
          id: 'ch-2',
          chapterNumber: 2,
          title: '无正文仅细纲',
          outline: '核心事件：二轮暗算与反杀铺垫。',
        },
      ],
    ]);

    const proseEvidence = resolveFindingEvidence([1], map);
    assert.equal(proseEvidence.evidenceLevel, 'prose_evidence');
    assert.equal(proseEvidence.evidenceRefs[0]?.source, 'prose_evidence');
    assert.equal(proseEvidence.evidenceRefs[0]?.verified, true);

    const outlineOnly = resolveFindingEvidence([2], map);
    assert.equal(outlineOnly.evidenceLevel, 'outline_inference');
    assert.equal(outlineOnly.evidenceRefs[0]?.source, 'outline_inference');
  });
});

describe('consistency & knowledge index conflict chains', () => {
  it('detects seeded cross-category duplicates, overdue foreshadowing, and causality inversions', () => {
    const defectNovel = makeSeededDefectsNovel();

    const localAudit = runLocalConsistencyAudit(defectNovel);
    assert.ok(localAudit.stats.atRiskForeshadowCount >= 1);
    const bronzeItem = localAudit.foreshadowItems.find((f) => f.entry.name === '青铜断剑去向');
    assert.equal(bronzeItem?.risk, 'overdue');

    const firstIndex = buildKnowledgeIndexReport(defectNovel);
    assert.ok(firstIndex.stats.edgeCount >= 1);
    assert.ok(firstIndex.conflicts.some((c) => c.kind === 'same_name_cross_category'));
    assert.ok(firstIndex.conflicts.some((c) => c.kind === 'foreshadow_overdue_or_unclosed'));
    assert.ok(firstIndex.conflicts.some((c) => c.kind === 'causality_inversion'));

    // Incremental invalidation: modify one chapter and ensure only that chapterId shows up in changedChapterIds
    const updatedNovel = makeSeededDefectsNovel();
    updatedNovel.volumes[0].chapters[0].content += '（新增一段修订描写）';
    const secondIndex = buildKnowledgeIndexReport(updatedNovel, firstIndex.chapterHashes);
    assert.deepEqual(secondIndex.changedChapterIds, [updatedNovel.volumes[0].chapters[0].id]);
  });
});
