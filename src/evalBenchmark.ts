import { runLocalConsistencyAudit, buildKnowledgeIndexReport } from './consistency';
import { runOutlineStructureGuardrails } from './outlineMatrix';
import type { MultiRoundAuditFinding, Novel } from './types';

export interface DefectGroundTruth {
  id: string;
  category: 'character' | 'timeline' | 'foreshadow' | 'world_rule' | 'continuity' | 'repetition';
  expectedChapterNumbers: number[];
  keywords: string[];
}

export interface EvalCaseInput {
  name: string;
  novel: Novel;
  groundTruth: DefectGroundTruth[];
  structuredValidityRate?: number;
  latencyMs?: number;
  tokensUsed?: number;
}

export interface EvalMetricsResult {
  caseName: string;
  totalGroundTruth: number;
  matchedCount: number;
  detectedFindingsCount: number;
  recallRate: number;
  falsePositiveRate: number;
  evidenceAccuracyRate: number;
  structuredValidityRate: number;
  latencyMs: number;
  tokensUsed: number;
  unmatchedDefectIds: string[];
}

export interface DetectorCandidateFinding {
  title: string;
  detail: string;
  chapterNumbers: number[];
  hasEvidence: boolean;
}

export function extractLocalDetectorFindings(novel: Novel): DetectorCandidateFinding[] {
  const findings: DetectorCandidateFinding[] = [];
  const local = runLocalConsistencyAudit(novel);
  const knowledge = buildKnowledgeIndexReport(novel);
  const guardrails = runOutlineStructureGuardrails(novel);

  for (const c of knowledge.conflicts) {
    findings.push({
      title: c.title,
      detail: c.detail,
      chapterNumbers: c.chapterNumbers,
      hasEvidence: Boolean(c.detail.trim() && (c.chapterNumbers.length > 0 || c.entryIds.length > 0)),
    });
  }

  for (const f of local.foreshadowItems) {
    if (f.risk === 'overdue' || f.risk === 'unmarked_payoff' || f.risk === 'dormant') {
      findings.push({
        title: f.entry.name,
        detail: f.note,
        chapterNumbers: [f.plantedChapter, ...(f.latestMentionChapter ? [f.latestMentionChapter] : [])],
        hasEvidence: Boolean(f.note.trim()),
      });
    }
  }

  for (const hs of guardrails.hookStreaks) {
    findings.push({
      title: `连续钩子单一 (${hs.hookType})`,
      detail: hs.message,
      chapterNumbers: hs.chapterNumbers,
      hasEvidence: hs.chapterNumbers.length > 0,
    });
  }

  for (const pg of guardrails.payoffGaps) {
    findings.push({
      title: '无爽点空窗',
      detail: pg.message,
      chapterNumbers: pg.chapterNumbers,
      hasEvidence: pg.chapterNumbers.length > 0,
    });
  }

  return findings;
}

export function evaluateDetectorFindings(
  caseName: string,
  candidates: DetectorCandidateFinding[],
  groundTruth: DefectGroundTruth[],
  opts?: { structuredValidityRate?: number; latencyMs?: number; tokensUsed?: number }
): EvalMetricsResult {
  const unmatchedDefectIds: string[] = [];
  const matchedCandidateIndices = new Set<number>();

  for (const truth of groundTruth) {
    const idx = candidates.findIndex((cand) => {
      const text = `${cand.title}\n${cand.detail}`.toLowerCase();
      const keywordHit = truth.keywords.some((kw) => text.includes(kw.toLowerCase()));
      const chapterOverlap =
        truth.expectedChapterNumbers.length === 0 ||
        cand.chapterNumbers.some((n) => truth.expectedChapterNumbers.includes(n));
      return keywordHit && chapterOverlap;
    });
    if (idx >= 0) {
      matchedCandidateIndices.add(idx);
    } else {
      unmatchedDefectIds.push(truth.id);
    }
  }

  const matchedCount = groundTruth.length - unmatchedDefectIds.length;
  const recallRate =
    groundTruth.length > 0 ? Math.round((matchedCount / groundTruth.length) * 1000) / 10 : 100;

  const falsePositives = Math.max(0, candidates.length - matchedCandidateIndices.size);
  const falsePositiveRate =
    candidates.length > 0 ? Math.round((falsePositives / candidates.length) * 1000) / 10 : 0;

  const withEvidence = candidates.filter((c) => c.hasEvidence).length;
  const evidenceAccuracyRate =
    candidates.length > 0 ? Math.round((withEvidence / candidates.length) * 1000) / 10 : 100;

  return {
    caseName,
    totalGroundTruth: groundTruth.length,
    matchedCount,
    detectedFindingsCount: candidates.length,
    recallRate,
    falsePositiveRate,
    evidenceAccuracyRate,
    structuredValidityRate: opts?.structuredValidityRate ?? 100,
    latencyMs: opts?.latencyMs ?? 0,
    tokensUsed: opts?.tokensUsed ?? 0,
    unmatchedDefectIds,
  };
}

/** Run an offline benchmark pass on a Novel + annotated Ground Truth defects */
export function runLocalEvalBenchmark(input: EvalCaseInput): EvalMetricsResult {
  const start = Date.now();
  const candidates = extractLocalDetectorFindings(input.novel);
  const elapsed = Math.max(1, Date.now() - start);
  return evaluateDetectorFindings(input.name, candidates, input.groundTruth, {
    structuredValidityRate: input.structuredValidityRate ?? 100,
    latencyMs: input.latencyMs ?? elapsed,
    tokensUsed: input.tokensUsed ?? 0,
  });
}

/** Helper to evaluate AI MultiRoundAuditFinding outputs against annotated truth */
export function evaluateAiAuditFindings(
  caseName: string,
  aiFindings: MultiRoundAuditFinding[],
  groundTruth: DefectGroundTruth[],
  latencyMs = 0,
  tokensUsed = 0,
  structuredValidityRate = 100
): EvalMetricsResult {
  const mapped: DetectorCandidateFinding[] = aiFindings.map((f) => ({
    title: f.title,
    detail: `${f.impactScope || ''}\n${f.evidence || ''}\n${f.suggestion || ''}`,
    chapterNumbers: f.affectedChapters || [],
    hasEvidence: Boolean(
      (f.evidence && f.evidence.trim().length > 0) ||
        (Array.isArray(f.evidenceRefs) && f.evidenceRefs.some((r) => r.verified))
    ),
  }));
  return evaluateDetectorFindings(caseName, mapped, groundTruth, {
    structuredValidityRate,
    latencyMs,
    tokensUsed,
  });
}
