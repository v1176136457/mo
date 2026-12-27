import {
  ComplianceCheckResult,
  DiagnosticPlatform,
  DistilledStyleResult,
  PotentialAssessmentResult,
} from './types';

export type DiagnosticKind = 'potential' | 'compliance' | 'distill';

export interface CachedDiagnosticEntry<T> {
  id: string;
  createdAt: number;
  platform?: DiagnosticPlatform;
  model: string;
  inputSummary: string;
  result: T;
}

export interface NovelDiagnosticBucket {
  potential: CachedDiagnosticEntry<PotentialAssessmentResult>[];
  compliance: CachedDiagnosticEntry<ComplianceCheckResult>[];
  distill: CachedDiagnosticEntry<DistilledStyleResult>[];
}

const STORAGE_KEY = 'moshu::novel_diagnostics::v1';
const MAX_PER_KIND = 10;

type AllCacheMap = Record<string, NovelDiagnosticBucket>;

function emptyBucket(): NovelDiagnosticBucket {
  return { potential: [], compliance: [], distill: [] };
}

function readAll(): AllCacheMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed as AllCacheMap;
    return {};
  } catch {
    return {};
  }
}

function writeAll(map: AllCacheMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function getNovelDiagnostics(novelId: string): NovelDiagnosticBucket {
  const all = readAll();
  const bucket = all[novelId];
  if (!bucket) return emptyBucket();
  return {
    potential: Array.isArray(bucket.potential) ? bucket.potential : [],
    compliance: Array.isArray(bucket.compliance) ? bucket.compliance : [],
    distill: Array.isArray(bucket.distill) ? bucket.distill : [],
  };
}

export function saveDiagnosticEntry<T>(
  novelId: string,
  kind: DiagnosticKind,
  entry: CachedDiagnosticEntry<T>
): NovelDiagnosticBucket {
  const all = readAll();
  const existing = getNovelDiagnostics(novelId);
  const nextList = [entry, ...(existing[kind] as CachedDiagnosticEntry<T>[])].slice(0, MAX_PER_KIND);
  const nextBucket: NovelDiagnosticBucket = {
    ...existing,
    [kind]: nextList,
  };
  all[novelId] = nextBucket;
  writeAll(all);
  return nextBucket;
}

export function deleteDiagnosticEntry(
  novelId: string,
  kind: DiagnosticKind,
  entryId: string
): NovelDiagnosticBucket {
  const all = readAll();
  const existing = getNovelDiagnostics(novelId);
  const nextBucket: NovelDiagnosticBucket = {
    ...existing,
    [kind]: existing[kind].filter((item) => item.id !== entryId),
  };
  all[novelId] = nextBucket;
  writeAll(all);
  return nextBucket;
}

export function formatDiagTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function inferDefaultDiagnosticPlatform(platformText?: string): DiagnosticPlatform {
  const s = String(platformText || '');
  if (s.includes('起点')) return '起点';
  if (s.includes('晋江')) return '晋江';
  if (s.includes('七猫')) return '七猫';
  return '番茄';
}
