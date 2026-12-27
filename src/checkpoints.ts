import { getIdbItem, removeIdbItem, setIdbItem } from './localDb';
import {
  FreeModelId,
  MultiRoundAuditFinding,
  MultiRoundAuditMode,
  MultiRoundAuditRound,
  SyncedChangeItem,
  ThinkingLevelOption,
  TokenUsageInfo,
} from './types';

export const AUDIT_CP_PREFIX = 'moshu::audit_cp::v1::';
export const POLISH_CP_PREFIX = 'moshu::polish_batch_cp::v1::';
export const RELAY_CP_PREFIX = 'moshu::relay_cp::v1::';

const IDB_CP_PREFIX = 'idb::cp::';

export interface CheckpointSaveResult {
  ok: boolean;
  savedToLocal: boolean;
  savedToIdb?: boolean;
  trimmedForQuota?: boolean;
  error?: string;
}

export interface AuditCheckpoint {
  novelId: string;
  novelFingerprint?: string;
  mode: MultiRoundAuditMode;
  rounds: 1 | 2 | 3;
  focusAreas: string[];
  upstreamFocusHints?: string[];
  scope: 'outlines_and_bible' | 'full_book' | 'chapter_range';
  startChapter: number;
  endChapter: number;
  customDirective: string;
  externalReportText: string;
  model: FreeModelId;
  thinkingLevel: ThinkingLevelOption;
  completedRounds: MultiRoundAuditRound[];
  failedRound: number;
  failedStageLabel?: string;
  partialOverview?: string;
  partialFindings?: MultiRoundAuditFinding[];
  upstreamChangesDone?: boolean;
  upstreamChanges?: SyncedChangeItem[];
  chapterChanges?: SyncedChangeItem[];
  completedChapterBatches?: number;
  totalChapterBatches?: number;
  failedModels?: FreeModelId[];
  errorMsg: string;
  updatedAt: number;
}

export interface PolishBatchCheckpointItem {
  chapterId: string;
  chapterNumber: number;
  chapterTitle: string;
  sourceText: string;
  sourceHash?: string;
  resultText: string;
  status: 'pending' | 'running' | 'done' | 'applied' | 'error';
  errorMsg?: string;
  beforeTrace: number;
  afterTrace?: number;
  truncated?: boolean;
}

export interface PolishBatchCheckpoint {
  novelId: string;
  volumeId: string;
  model: FreeModelId;
  thinkingLevel: ThinkingLevelOption;
  stylePreset: string;
  intensity: string;
  writeTarget: 'write_back' | 'diff_only';
  queue: PolishBatchCheckpointItem[];
  updatedAt: number;
}

export interface RelayStageSnapshot {
  status: 'idle' | 'running' | 'done' | 'error' | 'stopped';
  outputText: string;
  errorMessage?: string;
  model: FreeModelId;
  thinkingLevel: ThinkingLevelOption;
  usage?: TokenUsageInfo;
  truncated?: boolean;
}

export interface RelayCheckpoint {
  novelId: string;
  chapterId: string;
  stages: Record<'architect' | 'writer' | 'reviewer', RelayStageSnapshot>;
  selectedStage: 'architect' | 'writer' | 'reviewer';
  updatedAt: number;
}

export function formatFriendlyTaskError(
  err: unknown,
  ctx?: { round?: number; totalRounds?: number; completedRounds?: number; stepLabel?: string; stageSummary?: string }
): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : '未知异常';
  const name = err instanceof Error ? err.name : '';
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();

  const progressNote = ctx?.stageSummary
    ? `（${ctx.stageSummary}）`
    : ctx && typeof ctx.completedRounds === 'number' && ctx.completedRounds > 0
      ? `（已完成的 ${ctx.completedRounds} 轮产物已自动存档，可从断点精确续跑）`
      : '';
  const stepPrefix = ctx?.stepLabel
    ? ctx.stepLabel
    : ctx?.round && ctx?.totalRounds
      ? `第 ${ctx.round}/${ctx.totalRounds} 轮`
      : '当前步骤';

  if (
    name === 'AbortError' ||
    lower.includes('this operation was aborted') ||
    lower.includes('operation was aborted') ||
    lower.includes('the user aborted') ||
    lower.includes('signal is aborted')
  ) {
    return `${stepPrefix}生成被中断或等待超时（模型响应过慢或网关断开）${progressNote}。建议直接点击「从断点精确续跑」或切换上方推荐强模型接续。`;
  }
  if (lower.includes('round_timeout') || lower.includes('timeout') || lower.includes('timed out') || trimmed.includes('超时')) {
    return `${stepPrefix}等待模型响应超时${progressNote}。可直接续跑或切换推荐强模型接力完成剩余批次。`;
  }
  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('load failed')) {
    return `${stepPrefix}网络连接意外断开${progressNote}。请点击断点续跑继续未完成批次。`;
  }
  if (lower.includes('429') || lower.includes('rate limit') || lower.includes('quota')) {
    return `${stepPrefix}触发当前模型频次或额度上限${progressNote}。建议切换下方推荐强模型接续完成。`;
  }
  if (lower.includes('503') || lower.includes('overloaded') || lower.includes('拥堵') || lower.includes('unavailable')) {
    return `${stepPrefix}当前模型上游算力拥堵（503）${progressNote}。建议直接切换推荐强模型从断点继续。`;
  }
  if (lower.includes('401') || lower.includes('403') || lower.includes('api key') || lower.includes('permission')) {
    return `${stepPrefix}通道密钥或权限校验未通过${progressNote}。可更换其他可用模型通道后继续。`;
  }
  return `${trimmed || `${stepPrefix}执行失败`}${progressNote}`;
}

export function pickFastFallbackModel(currentModel: FreeModelId): FreeModelId {
  if (currentModel === 'gemini-3.8-flash') return 'gemini-3.5-flash-lite';
  if (currentModel === 'gemini-3.5-flash-lite') return 'gemini-helium';
  return 'deepseek-v4-pro';
}

export function exportAuditRoundsMarkdown(
  novelTitle: string,
  rounds: MultiRoundAuditRound[],
  note?: string
): string {
  const lines: string[] = [
    `# 《${novelTitle || '未命名作品'}》多轮 AI 自审阶段纪要`,
    '',
    `> 导出时间：${new Date().toLocaleString('zh-CN')} · 已完成轮次：${rounds.length}`,
  ];
  if (note) {
    lines.push(`> 备注：${note}`);
  }
  lines.push('');
  for (const r of rounds) {
    const cleanFocus = r.focus.replace(/^第\s*\d+\s*轮\s*[·・:-]?\s*/, '').trim();
    lines.push(
      `## 第 ${r.round} 轮 · ${cleanFocus || r.focus}${r.durationMs ? `（${(r.durationMs / 1000).toFixed(1)}s）` : ''}`
    );
    lines.push('');
    lines.push(r.summary || '（无摘要）');
    lines.push('');
    if (r.criticalIssues.length > 0) {
      lines.push('### 核实问题清单');
      r.criticalIssues.forEach((iss, idx) => {
        lines.push(`${idx + 1}. ${iss}`);
      });
      lines.push('');
    }
  }
  return lines.join('\n');
}

export function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function saveCheckpointSafe<T>(key: string, data: T): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

export function loadCheckpointSafe<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function clearCheckpointSafe(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
  void removeIdbItem(`${IDB_CP_PREFIX}${key}`);
}

export function loadAuditCheckpoint(novelId: string): AuditCheckpoint | null {
  if (!novelId) return null;
  const cp = loadCheckpointSafe<AuditCheckpoint>(`${AUDIT_CP_PREFIX}${novelId}`);
  if (!cp || !Array.isArray(cp.completedRounds)) return null;
  return cp;
}

export async function hydrateAuditCheckpoint(novelId: string): Promise<AuditCheckpoint | null> {
  if (!novelId) return null;
  const key = `${AUDIT_CP_PREFIX}${novelId}`;
  const [idbCp, localCp] = await Promise.all([
    getIdbItem<AuditCheckpoint>(`${IDB_CP_PREFIX}${key}`),
    Promise.resolve(loadAuditCheckpoint(novelId)),
  ]);
  if (idbCp && Array.isArray(idbCp.completedRounds)) {
    if (!localCp || (idbCp.updatedAt || 0) >= (localCp.updatedAt || 0)) {
      return idbCp;
    }
  }
  return localCp;
}

let lastCheckpointIdbError: string | null = null;

export function getLastCheckpointIdbError(): string | null {
  return lastCheckpointIdbError;
}

function trackIdbCheckpointWrite(key: string, payload: unknown): Promise<{ ok: boolean; error?: string }> {
  return setIdbItem(`${IDB_CP_PREFIX}${key}`, payload).then((res) => {
    if (!res.ok) {
      lastCheckpointIdbError = res.error || 'IndexedDB 断点写入失败';
    } else {
      lastCheckpointIdbError = null;
    }
    return res;
  });
}

export async function saveAuditCheckpointVerified(cp: AuditCheckpoint): Promise<CheckpointSaveResult> {
  if (!cp.novelId) return { ok: false, savedToLocal: false, savedToIdb: false, error: '缺少 novelId' };
  const key = `${AUDIT_CP_PREFIX}${cp.novelId}`;
  const [idbRes] = await Promise.all([trackIdbCheckpointWrite(key, cp)]);
  const localOk = saveCheckpointSafe(key, cp);
  const ok = Boolean(idbRes.ok || localOk);
  return {
    ok,
    savedToLocal: localOk,
    savedToIdb: idbRes.ok,
    error: ok
      ? !localOk
        ? 'localStorage 空间不足，断点已核实写入 IndexedDB'
        : !idbRes.ok
          ? `IndexedDB 写入异常（${idbRes.error || '未知'}），仅暂存 localStorage`
          : undefined
      : `断点保存失败：${idbRes.error || 'localStorage 与 IndexedDB 均写入失败'}`,
  };
}

export function saveAuditCheckpoint(cp: AuditCheckpoint): CheckpointSaveResult {
  if (!cp.novelId) return { ok: false, savedToLocal: false, savedToIdb: false, error: '缺少 novelId' };
  const key = `${AUDIT_CP_PREFIX}${cp.novelId}`;
  void trackIdbCheckpointWrite(key, cp);
  const localOk = saveCheckpointSafe(key, cp);
  return {
    ok: localOk,
    savedToLocal: localOk,
    savedToIdb: undefined,
    error: localOk ? undefined : '浏览器 localStorage 空间不足，正在尝试写入 IndexedDB',
  };
}

export function clearAuditCheckpoint(novelId: string) {
  if (!novelId) return;
  clearCheckpointSafe(`${AUDIT_CP_PREFIX}${novelId}`);
}

export function loadPolishBatchCheckpoint(novelId: string): PolishBatchCheckpoint | null {
  if (!novelId) return null;
  const cp = loadCheckpointSafe<PolishBatchCheckpoint>(`${POLISH_CP_PREFIX}${novelId}`);
  if (!cp || !Array.isArray(cp.queue) || cp.queue.length === 0) return null;
  return {
    ...cp,
    // Reset stale running status after refresh/crash so queue resumes cleanly
    queue: cp.queue.map((item) =>
      item.status === 'running' ? { ...item, status: 'pending' } : item
    ),
  };
}

export async function hydratePolishBatchCheckpoint(novelId: string): Promise<PolishBatchCheckpoint | null> {
  if (!novelId) return null;
  const key = `${POLISH_CP_PREFIX}${novelId}`;
  const [idbCp, localCp] = await Promise.all([
    getIdbItem<PolishBatchCheckpoint>(`${IDB_CP_PREFIX}${key}`),
    Promise.resolve(loadPolishBatchCheckpoint(novelId)),
  ]);
  const chosen =
    idbCp && Array.isArray(idbCp.queue) && idbCp.queue.length > 0 && (!localCp || (idbCp.updatedAt || 0) >= (localCp.updatedAt || 0))
      ? idbCp
      : localCp;
  if (!chosen) return null;
  return {
    ...chosen,
    queue: chosen.queue.map((item) =>
      item.status === 'running' ? { ...item, status: 'pending' } : item
    ),
  };
}

function buildCompactPolishCheckpoint(cp: PolishBatchCheckpoint): {
  compact: PolishBatchCheckpoint;
  trimmedForQuota: boolean;
} {
  let trimmedForQuota = cp.queue.length > 20;
  const compact: PolishBatchCheckpoint = {
    ...cp,
    queue: cp.queue.slice(0, 20).map((item) => {
      const srcOver = item.sourceText.length > 20000;
      const resOver = item.resultText.length > 24000;
      if (srcOver || resOver) trimmedForQuota = true;
      return {
        ...item,
        sourceText: item.sourceText.slice(0, 20000),
        resultText: item.resultText.slice(0, 24000),
        ...(srcOver || resOver ? { truncated: true } : {}),
      };
    }),
  };
  return { compact, trimmedForQuota };
}

export async function savePolishBatchCheckpointVerified(
  cp: PolishBatchCheckpoint
): Promise<CheckpointSaveResult> {
  if (!cp.novelId) return { ok: false, savedToLocal: false, savedToIdb: false, error: '缺少 novelId' };
  const key = `${POLISH_CP_PREFIX}${cp.novelId}`;
  const idbPayload: PolishBatchCheckpoint = {
    ...cp,
    queue: cp.queue.map((item) => ({ ...item, truncated: false })),
  };
  const idbRes = await trackIdbCheckpointWrite(key, idbPayload);
  const { compact, trimmedForQuota } = buildCompactPolishCheckpoint(cp);
  const localOk = saveCheckpointSafe(key, compact);
  const ok = Boolean(idbRes.ok || (localOk && !trimmedForQuota));
  return {
    ok,
    savedToLocal: localOk,
    savedToIdb: idbRes.ok,
    trimmedForQuota,
    error: !idbRes.ok
      ? `IndexedDB 精修队列保存失败（${idbRes.error || '未知错误'}）`
      : !localOk
        ? 'localStorage 容量已满，完整队列已核实保存至 IndexedDB'
        : undefined,
  };
}

export function savePolishBatchCheckpoint(cp: PolishBatchCheckpoint): CheckpointSaveResult {
  if (!cp.novelId) return { ok: false, savedToLocal: false, savedToIdb: false, error: '缺少 novelId' };
  const key = `${POLISH_CP_PREFIX}${cp.novelId}`;
  void trackIdbCheckpointWrite(key, {
    ...cp,
    queue: cp.queue.map((item) => ({ ...item, truncated: false })),
  });

  const { compact, trimmedForQuota } = buildCompactPolishCheckpoint(cp);
  const localOk = saveCheckpointSafe(key, compact);
  return {
    ok: localOk,
    savedToLocal: localOk,
    savedToIdb: undefined,
    trimmedForQuota,
    error: localOk
      ? undefined
      : 'localStorage 容量已满，完整队列正在写入 IndexedDB',
  };
}

export function clearPolishBatchCheckpoint(novelId: string) {
  if (!novelId) return;
  clearCheckpointSafe(`${POLISH_CP_PREFIX}${novelId}`);
}

export function loadRelayCheckpoint(novelId: string, chapterId: string): RelayCheckpoint | null {
  if (!novelId || !chapterId) return null;
  const cp = loadCheckpointSafe<RelayCheckpoint>(`${RELAY_CP_PREFIX}${novelId}::${chapterId}`);
  if (!cp || !cp.stages) return null;
  const sanitizeStage = (s?: RelayStageSnapshot): RelayStageSnapshot | undefined =>
    s ? { ...s, status: s.status === 'running' ? 'stopped' : s.status } : undefined;
  const architect = sanitizeStage(cp.stages.architect);
  const writer = sanitizeStage(cp.stages.writer);
  const reviewer = sanitizeStage(cp.stages.reviewer);
  if (!architect || !writer || !reviewer) return null;
  return { ...cp, stages: { architect, writer, reviewer } };
}

export async function hydrateRelayCheckpoint(novelId: string, chapterId: string): Promise<RelayCheckpoint | null> {
  if (!novelId || !chapterId) return null;
  const key = `${RELAY_CP_PREFIX}${novelId}::${chapterId}`;
  const [idbCp, localCp] = await Promise.all([
    getIdbItem<RelayCheckpoint>(`${IDB_CP_PREFIX}${key}`),
    Promise.resolve(loadRelayCheckpoint(novelId, chapterId)),
  ]);
  const chosen =
    idbCp && idbCp.stages && (!localCp || (idbCp.updatedAt || 0) >= (localCp.updatedAt || 0))
      ? idbCp
      : localCp;
  if (!chosen || !chosen.stages) return null;
  const sanitizeStage = (s?: RelayStageSnapshot): RelayStageSnapshot | undefined =>
    s ? { ...s, status: s.status === 'running' ? 'stopped' : s.status } : undefined;
  const architect = sanitizeStage(chosen.stages.architect);
  const writer = sanitizeStage(chosen.stages.writer);
  const reviewer = sanitizeStage(chosen.stages.reviewer);
  if (!architect || !writer || !reviewer) return null;
  return { ...chosen, stages: { architect, writer, reviewer } };
}

function buildCompactRelayCheckpoint(cp: RelayCheckpoint): {
  compact: RelayCheckpoint;
  trimmedForQuota: boolean;
} {
  let trimmedForQuota = false;
  const capStage = (s: RelayStageSnapshot, maxLen: number): RelayStageSnapshot => {
    if (s.outputText.length > maxLen) {
      trimmedForQuota = true;
      return { ...s, outputText: s.outputText.slice(0, maxLen), truncated: true };
    }
    return { ...s, truncated: false };
  };
  return {
    compact: {
      ...cp,
      stages: {
        architect: capStage(cp.stages.architect, 20000),
        writer: capStage(cp.stages.writer, 30000),
        reviewer: capStage(cp.stages.reviewer, 30000),
      },
    },
    trimmedForQuota,
  };
}

export async function saveRelayCheckpointVerified(cp: RelayCheckpoint): Promise<CheckpointSaveResult> {
  if (!cp.novelId || !cp.chapterId) {
    return { ok: false, savedToLocal: false, savedToIdb: false, error: '缺少 novelId 或 chapterId' };
  }
  const key = `${RELAY_CP_PREFIX}${cp.novelId}::${cp.chapterId}`;
  const fullCp: RelayCheckpoint = {
    ...cp,
    stages: {
      architect: { ...cp.stages.architect, truncated: false },
      writer: { ...cp.stages.writer, truncated: false },
      reviewer: { ...cp.stages.reviewer, truncated: false },
    },
  };
  const idbRes = await trackIdbCheckpointWrite(key, fullCp);
  const { compact, trimmedForQuota } = buildCompactRelayCheckpoint(cp);
  const localOk = saveCheckpointSafe(key, compact);
  const ok = Boolean(idbRes.ok || (localOk && !trimmedForQuota));
  return {
    ok,
    savedToLocal: localOk,
    savedToIdb: idbRes.ok,
    trimmedForQuota,
    error: !idbRes.ok
      ? `IndexedDB 接力断点写入失败（${idbRes.error || '未知错误'}）`
      : !localOk
        ? 'localStorage 容量已满，完整接力产物已核实保存至 IndexedDB'
        : undefined,
  };
}

export function saveRelayCheckpoint(cp: RelayCheckpoint): CheckpointSaveResult {
  if (!cp.novelId || !cp.chapterId) {
    return { ok: false, savedToLocal: false, savedToIdb: false, error: '缺少 novelId 或 chapterId' };
  }
  const key = `${RELAY_CP_PREFIX}${cp.novelId}::${cp.chapterId}`;
  void trackIdbCheckpointWrite(key, {
    ...cp,
    stages: {
      architect: { ...cp.stages.architect, truncated: false },
      writer: { ...cp.stages.writer, truncated: false },
      reviewer: { ...cp.stages.reviewer, truncated: false },
    },
  });

  const { compact, trimmedForQuota } = buildCompactRelayCheckpoint(cp);
  const localOk = saveCheckpointSafe(key, compact);
  return {
    ok: localOk,
    savedToLocal: localOk,
    savedToIdb: undefined,
    trimmedForQuota,
    error: localOk
      ? undefined
      : 'localStorage 容量已满，完整接力产物正在写入 IndexedDB',
  };
}

export function clearRelayCheckpoint(novelId: string, chapterId: string) {
  if (!novelId || !chapterId) return;
  clearCheckpointSafe(`${RELAY_CP_PREFIX}${novelId}::${chapterId}`);
}

/** Remove duplicate leading "第 N 轮 ·" prefix from server round titles */
export function formatCleanRoundTitle(round: number, focus: string): string {
  const stripped = String(focus || '')
    .replace(/^第\s*\d+\s*轮\s*[·・:-]?\s*/g, '')
    .trim();
  return `第 ${round} 轮 · ${stripped || focus || '深度审校'}`;
}
