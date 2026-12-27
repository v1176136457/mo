import { getIdbItem, setIdbItem } from './localDb';
import { TaskDiagnosticInfo, TokenUsageInfo } from './types';
import { countWords } from './utils';

export type GenerationTaskKind = 'approval' | 'relay' | 'assistant' | 'polish';

export type GenerationTaskStatus =
  | 'queued'
  | 'running'
  | 'cancel_requested'
  | 'completed'
  | 'partial'
  | 'interrupted'
  | 'stopped'
  | 'cancelled'
  | 'error'
  | 'stale';

export interface GenerationTaskProgress {
  totalItems: number;
  completedItems: number;
  failedItems: number;
  skippedItems: number;
}

export interface GenerationTaskInputSnapshot {
  novelFingerprint?: string;
  chapterId?: string | null;
  chapterContentHash?: string;
  targetCount?: number;
}

export interface GenerationTaskRecord {
  id: string;
  kind: GenerationTaskKind;
  title: string;
  status: GenerationTaskStatus;
  novelId: string | null;
  novelTitle: string;
  chapterId: string | null;
  chapterNumber: number | null;
  chapterTitle: string;
  model: string;
  stageLabel: string;
  outputText: string;
  secondaryText?: string;
  wordCount: number;
  thinkingChars?: number;
  firstTokenMs?: number;
  usage?: TokenUsageInfo;
  diagnostic?: TaskDiagnosticInfo;
  progress?: GenerationTaskProgress;
  inputSnapshot?: GenerationTaskInputSnapshot;
  lastStorageError?: string;
  startedAt: number;
  updatedAt: number;
  errorMessage?: string;
  /** True when the user reopened a modal/view for a specific task or viewed it after completion */
  dismissedNotice?: boolean;
}

export interface SessionPosition {
  page: string;
  activeNovelId: string | null;
  activeChapterId: string | null;
  updatedAt: number;
}

export const STORAGE_GENERATION_TASKS = 'moshu::generation_tasks::v1';
export const STORAGE_SESSION_POSITION = 'moshu::session_position::v1';
const IDB_GENERATION_TASKS = 'idb::generation_tasks::v1';

const MAX_TASK_RECORDS = 20;
const MAX_LOCAL_OUTPUT_CHARS = 32000;
const MAX_LOCAL_SECONDARY_CHARS = 12000;
const CHECKPOINT_THROTTLE_MS = 1200;

export const TASK_KIND_LABEL: Record<GenerationTaskKind, string> = {
  approval: '审批生成',
  relay: '三角色接力',
  assistant: 'AI 助理对话',
  polish: 'AI 消痕精修',
};

export const TASK_STATUS_LABEL: Record<GenerationTaskStatus, string> = {
  queued: '排队中',
  running: '生成中',
  cancel_requested: '正在停止',
  completed: '已完成待确认',
  partial: '部分完成',
  interrupted: '已中断 · 留存断点',
  stopped: '已停止',
  cancelled: '已取消',
  error: '生成出错',
  stale: '输入已过期',
};

const ACTIVE_TASK_STATUSES = new Set<GenerationTaskStatus>([
  'queued',
  'running',
  'cancel_requested',
]);

const TERMINAL_TASK_STATUSES = new Set<GenerationTaskStatus>([
  'completed',
  'partial',
  'interrupted',
  'stopped',
  'cancelled',
  'error',
  'stale',
]);

export function isTaskActiveStatus(status: GenerationTaskStatus): boolean {
  return ACTIVE_TASK_STATUSES.has(status);
}

export function canTransitionTaskStatus(
  from: GenerationTaskStatus,
  to: GenerationTaskStatus
): boolean {
  if (from === to) return true;
  if (from === 'queued') {
    return to === 'running' || to === 'cancel_requested' || to === 'cancelled' || to === 'interrupted' || to === 'error';
  }
  if (from === 'running') {
    return (
      to === 'cancel_requested' ||
      to === 'completed' ||
      to === 'partial' ||
      to === 'interrupted' ||
      to === 'stopped' ||
      to === 'cancelled' ||
      to === 'error'
    );
  }
  if (from === 'cancel_requested') {
    return (
      to === 'cancelled' ||
      to === 'stopped' ||
      to === 'partial' ||
      to === 'completed' ||
      to === 'interrupted' ||
      to === 'error'
    );
  }
  if (TERMINAL_TASK_STATUSES.has(from)) {
    return to === 'stale' || to === 'running';
  }
  return false;
}

type Listener = (tasks: GenerationTaskRecord[]) => void;

const listeners = new Set<Listener>();
const abortControllers = new Map<string, AbortController>();
const lastPersistAtByTask = new Map<string, number>();
let lastStorageWarning: string | null = null;

function clampText(text: string | undefined, maxLen: number): string {
  if (!text) return '';
  return text.length > maxLen ? text.slice(0, maxLen) : text;
}

function sanitizeParsedTaskList(parsed: unknown): GenerationTaskRecord[] {
  if (!Array.isArray(parsed)) return [];
  const validKinds = new Set<GenerationTaskKind>(['approval', 'relay', 'assistant', 'polish']);
  const validStatuses = new Set<GenerationTaskStatus>([
    'queued',
    'running',
    'cancel_requested',
    'completed',
    'partial',
    'interrupted',
    'stopped',
    'cancelled',
    'error',
    'stale',
  ]);
  const results: GenerationTaskRecord[] = [];
  for (const item of parsed) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof (item as GenerationTaskRecord).id !== 'string' ||
      !validKinds.has((item as GenerationTaskRecord).kind) ||
      !validStatuses.has((item as GenerationTaskRecord).status)
    ) {
      continue;
    }
    const rec = item as GenerationTaskRecord;
    const outputText = typeof rec.outputText === 'string' ? rec.outputText : '';
    const secondaryText = typeof rec.secondaryText === 'string' ? rec.secondaryText : undefined;
    const recoveredStatus: GenerationTaskStatus = ACTIVE_TASK_STATUSES.has(rec.status)
      ? 'interrupted'
      : rec.status;
    results.push({
      ...rec,
      status: recoveredStatus,
      outputText,
      secondaryText,
      wordCount: countWords(outputText),
      stageLabel:
        recoveredStatus === 'interrupted' && ACTIVE_TASK_STATUSES.has(rec.status)
          ? `${rec.stageLabel || '流式生成'}（页面重载前已存断点）`
          : rec.stageLabel || '',
    });
    if (results.length >= MAX_TASK_RECORDS) break;
  }
  return results;
}

function loadTasksFromStorage(): GenerationTaskRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_GENERATION_TASKS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return sanitizeParsedTaskList(parsed);
  } catch {
    lastStorageWarning = '任务中心本地缓存格式异常，正在尝试从 IndexedDB 恢复历史任务';
    return [];
  }
}

function trimTaskList(list: GenerationTaskRecord[]): GenerationTaskRecord[] {
  if (list.length <= MAX_TASK_RECORDS) return list;
  // Prefer keeping running & interrupted tasks over older completed/stopped ones
  const sorted = [...list].sort((a, b) => {
    const rank = (s: GenerationTaskStatus) =>
      s === 'running' ? 0 : s === 'interrupted' ? 1 : 2;
    const dr = rank(a.status) - rank(b.status);
    if (dr !== 0) return dr;
    return b.updatedAt - a.updatedAt;
  });
  return sorted.slice(0, MAX_TASK_RECORDS).sort((a, b) => b.updatedAt - a.updatedAt);
}

let tasksState: GenerationTaskRecord[] = loadTasksFromStorage();
let persistTimer: number | null = null;
let lastPersistedSnapshot = '';

let lastIdbStorageError: string | null = null;
let lastLocalStorageError: string | null = null;

function refreshCombinedStorageWarning() {
  lastStorageWarning = lastIdbStorageError || lastLocalStorageError || null;
}

function writeStorageNow(list: GenerationTaskRecord[]) {
  // Always persist untruncated task payloads to IndexedDB asynchronously
  void setIdbItem(IDB_GENERATION_TASKS, list).then((idbRes) => {
    lastIdbStorageError = idbRes.ok ? null : idbRes.error || 'IndexedDB 写入受限';
    refreshCombinedStorageWarning();
  });

  const compactForLocal = list.map((t) => ({
    ...t,
    outputText: clampText(t.outputText, MAX_LOCAL_OUTPUT_CHARS),
    secondaryText: t.secondaryText ? clampText(t.secondaryText, MAX_LOCAL_SECONDARY_CHARS) : undefined,
  }));

  try {
    const serialized = JSON.stringify(compactForLocal);
    if (serialized === lastPersistedSnapshot) return;
    localStorage.setItem(STORAGE_GENERATION_TASKS, serialized);
    lastPersistedSnapshot = serialized;
    lastLocalStorageError = null;
    refreshCombinedStorageWarning();
  } catch {
    // Fallback: keep compact top records in localStorage; full text remains safe in IndexedDB
    try {
      const shrunk = list.slice(0, Math.min(8, list.length)).map((t) => ({
        ...t,
        outputText: clampText(t.outputText, 8000),
        secondaryText: t.secondaryText ? clampText(t.secondaryText, 3000) : undefined,
      }));
      localStorage.setItem(STORAGE_GENERATION_TASKS, JSON.stringify(shrunk));
      lastLocalStorageError = '浏览器 localStorage 容量已满，完整任务产物已转存至 IndexedDB';
      refreshCombinedStorageWarning();
    } catch {
      lastLocalStorageError = '浏览器 localStorage 写入失败，任务历史仅保存在 IndexedDB / 当前会话';
      refreshCombinedStorageWarning();
    }
  }
}

export function getTaskStorageWarning(): string | null {
  return lastStorageWarning;
}

export async function hydrateGenerationTasksFromIdb(): Promise<void> {
  const raw = await getIdbItem<unknown>(IDB_GENERATION_TASKS);
  const idbTasks = sanitizeParsedTaskList(raw);
  if (idbTasks.length === 0) return;

  const byId = new Map<string, GenerationTaskRecord>();
  for (const t of idbTasks) byId.set(t.id, t);
  for (const cur of tasksState) {
    const prev = byId.get(cur.id);
    if (!prev || cur.updatedAt > prev.updatedAt || cur.status === 'running') {
      byId.set(cur.id, {
        ...cur,
        outputText:
          prev && prev.outputText.length > cur.outputText.length && cur.updatedAt <= prev.updatedAt
            ? prev.outputText
            : cur.outputText,
      });
    }
  }
  const merged = trimTaskList(
    Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt)
  );
  tasksState = merged;
  lastStorageWarning = null;
  for (const fn of listeners) {
    try {
      fn([...tasksState]);
    } catch {
      // ignore subscriber error
    }
  }
}

function emit(immediatePersist = false) {
  const snapshot = [...tasksState];
  for (const fn of listeners) {
    try {
      fn(snapshot);
    } catch {
      // Ignore subscriber error
    }
  }
  if (immediatePersist) {
    if (persistTimer !== null) {
      window.clearTimeout(persistTimer);
      persistTimer = null;
    }
    writeStorageNow(tasksState);
  } else if (persistTimer === null && typeof window !== 'undefined') {
    persistTimer = window.setTimeout(() => {
      persistTimer = null;
      writeStorageNow(tasksState);
    }, CHECKPOINT_THROTTLE_MS);
  }
}

// Recover and persist flipped running -> interrupted states immediately on module load
if (typeof window !== 'undefined' && tasksState.some((t) => t.status === 'interrupted')) {
  writeStorageNow(tasksState);
}

export function getGenerationTasks(): GenerationTaskRecord[] {
  return [...tasksState];
}

export function subscribeGenerationTasks(listener: Listener): () => void {
  listeners.add(listener);
  listener([...tasksState]);
  return () => {
    listeners.delete(listener);
  };
}

export function flushGenerationTasksNow() {
  if (typeof window !== 'undefined' && persistTimer !== null) {
    window.clearTimeout(persistTimer);
    persistTimer = null;
  }
  writeStorageNow(tasksState);
}

export function registerTaskAbortController(taskId: string, controller: AbortController) {
  abortControllers.set(taskId, controller);
}

export function unregisterTaskAbortController(taskId: string) {
  abortControllers.delete(taskId);
}

export function abortGenerationTask(taskId: string): boolean {
  const idx = tasksState.findIndex((t) => t.id === taskId);
  if (idx !== -1 && (tasksState[idx].status === 'running' || tasksState[idx].status === 'queued')) {
    const nextList = [...tasksState];
    nextList[idx] = {
      ...nextList[idx],
      status: 'cancel_requested',
      stageLabel: '正在安全中止…',
      updatedAt: Date.now(),
    };
    tasksState = nextList;
    emit(true);
  }
  const ctrl = abortControllers.get(taskId);
  if (!ctrl) return false;
  try {
    ctrl.abort();
    return true;
  } catch {
    return false;
  }
}

export function hasRunningGenerationTasks(list: GenerationTaskRecord[] = tasksState): boolean {
  return list.some((t) => isTaskActiveStatus(t.status));
}

export function startGenerationTask(
  input: Omit<GenerationTaskRecord, 'status' | 'wordCount' | 'startedAt' | 'updatedAt'> & {
    outputText?: string;
    secondaryText?: string;
  },
  controller?: AbortController
): GenerationTaskRecord {
  const now = Date.now();
  const outputText = input.outputText || '';
  const record: GenerationTaskRecord = {
    ...input,
    outputText,
    secondaryText: input.secondaryText,
    wordCount: countWords(outputText),
    status: 'running',
    startedAt: now,
    updatedAt: now,
    dismissedNotice: false,
  };
  if (controller) {
    abortControllers.set(record.id, controller);
  }
  tasksState = trimTaskList([record, ...tasksState.filter((t) => t.id !== record.id)]);
  lastPersistAtByTask.set(record.id, now);
  emit(true);
  return record;
}

export function updateGenerationTaskCheckpoint(
  taskId: string,
  patch: Partial<
    Pick<
      GenerationTaskRecord,
      | 'title'
      | 'stageLabel'
      | 'outputText'
      | 'secondaryText'
      | 'model'
      | 'dismissedNotice'
      | 'thinkingChars'
      | 'firstTokenMs'
      | 'usage'
      | 'diagnostic'
      | 'progress'
      | 'inputSnapshot'
    >
  >,
  forcePersist = false
) {
  const idx = tasksState.findIndex((t) => t.id === taskId);
  if (idx === -1) return;
  const current = tasksState[idx];
  const now = Date.now();
  const nextOutput = patch.outputText !== undefined ? patch.outputText : current.outputText;
  const nextSecondary =
    patch.secondaryText !== undefined ? patch.secondaryText : current.secondaryText;

  const updated: GenerationTaskRecord = {
    ...current,
    ...patch,
    outputText: nextOutput,
    secondaryText: nextSecondary,
    wordCount: countWords(nextOutput),
    updatedAt: now,
  };

  const nextList = [...tasksState];
  nextList[idx] = updated;
  tasksState = nextList;

  const lastAt = lastPersistAtByTask.get(taskId) || 0;
  const shouldFlush = forcePersist || now - lastAt >= CHECKPOINT_THROTTLE_MS;
  if (shouldFlush) {
    lastPersistAtByTask.set(taskId, now);
  }
  emit(shouldFlush);
}

export function finishGenerationTask(
  taskId: string,
  status: Exclude<GenerationTaskStatus, 'running' | 'queued' | 'cancel_requested'>,
  patch?: Partial<
    Pick<
      GenerationTaskRecord,
      | 'outputText'
      | 'secondaryText'
      | 'stageLabel'
      | 'errorMessage'
      | 'thinkingChars'
      | 'firstTokenMs'
      | 'usage'
      | 'diagnostic'
      | 'progress'
    >
  >
) {
  abortControllers.delete(taskId);
  lastPersistAtByTask.delete(taskId);
  const idx = tasksState.findIndex((t) => t.id === taskId);
  if (idx === -1) return;
  const current = tasksState[idx];
  const now = Date.now();
  const nextOutput = patch?.outputText !== undefined ? patch.outputText : current.outputText;
  const nextSecondary =
    patch?.secondaryText !== undefined ? patch.secondaryText : current.secondaryText;
  const resolvedDiagnostic =
    patch?.diagnostic ??
    (status === 'error' && (patch?.errorMessage || current.errorMessage)
      ? classifyTaskError(patch?.errorMessage || current.errorMessage || '')
      : current.diagnostic);
  const updated: GenerationTaskRecord = {
    ...current,
    status: canTransitionTaskStatus(current.status, status) ? status : current.status,
    outputText: nextOutput,
    secondaryText: nextSecondary,
    wordCount: countWords(nextOutput),
    thinkingChars: patch?.thinkingChars ?? current.thinkingChars,
    firstTokenMs: patch?.firstTokenMs ?? current.firstTokenMs,
    usage: patch?.usage ?? current.usage,
    diagnostic: resolvedDiagnostic,
    progress: patch?.progress ?? current.progress,
    stageLabel: patch?.stageLabel ?? current.stageLabel,
    errorMessage: patch?.errorMessage,
    updatedAt: now,
  };
  const nextList = [...tasksState];
  nextList[idx] = updated;
  tasksState = nextList;
  emit(true);
}

export function transitionGenerationTask(
  taskId: string,
  nextStatus: GenerationTaskStatus,
  patch?: Partial<
    Pick<
      GenerationTaskRecord,
      | 'stageLabel'
      | 'outputText'
      | 'errorMessage'
      | 'progress'
      | 'inputSnapshot'
    >
  >
): boolean {
  const idx = tasksState.findIndex((t) => t.id === taskId);
  if (idx === -1) return false;
  const current = tasksState[idx];
  if (!canTransitionTaskStatus(current.status, nextStatus)) return false;
  const nextOutput = patch?.outputText !== undefined ? patch.outputText : current.outputText;
  const nextList = [...tasksState];
  nextList[idx] = {
    ...current,
    ...patch,
    status: nextStatus,
    outputText: nextOutput,
    wordCount: countWords(nextOutput),
    updatedAt: Date.now(),
  };
  tasksState = nextList;
  if (TERMINAL_TASK_STATUSES.has(nextStatus)) {
    abortControllers.delete(taskId);
    lastPersistAtByTask.delete(taskId);
  }
  emit(true);
  return true;
}

export function classifyTaskError(rawMsg: string): TaskDiagnosticInfo {
  const msg = (rawMsg || '').trim();
  if (/首字|超时|熔断|TIMEOUT|aborted/i.test(msg)) {
    return {
      code: 'FIRST_TOKEN_TIMEOUT',
      summary: '上游长时间未返回正文，已自动熔断止损以防继续扣费',
      advice: '请确认思考模式已设为「直出/关闭」，或改用 Ling 3.2 Air / Qwen4 Max 并减少单次批量章数。',
    };
  }
  if (/Failed to fetch|NetworkError|ECONNRESET|ERR_CONNECTION/i.test(msg)) {
    return {
      code: 'NETWORK_DISCONNECT',
      summary: '浏览器与服务端连接中断，服务端已同步中止上游生成',
      advice: '检查网络波动或切出页签是否被系统暂停；确认未在运行后再重试，避免重复消耗。',
    };
  }
  if (/401|403|INVALID_KEY|鉴权|密钥/i.test(msg)) {
    return {
      code: 'AUTH_OR_PERMISSION',
      summary: '通道密钥无效或当前账号暂无该模型访问权限',
      advice: '请在通道检测中核对密钥状态，或切换至其他可用模型。',
    };
  }
  if (/429|rate|quota|限流|额度/i.test(msg)) {
    return {
      code: 'RATE_OR_QUOTA_LIMIT',
      summary: '触发上游并发/频率限流或账户额度不足',
      advice: '请等待片刻后重试，或切换至免费高额通道完成当前任务。',
    };
  }
  return {
    code: 'UPSTREAM_ERROR',
    summary: msg || '模型返回异常，已保留中断前草稿',
    advice: '可先检查通道检测连通性，或切换至 Qwen4 Max / Ling 3.2 Air 重试。',
  };
}

export function dismissGenerationTaskNotice(taskId: string) {
  const idx = tasksState.findIndex((t) => t.id === taskId);
  if (idx === -1) return;
  const nextList = [...tasksState];
  nextList[idx] = { ...nextList[idx], dismissedNotice: true };
  tasksState = nextList;
  emit(true);
}

export function removeGenerationTask(taskId: string) {
  if (abortControllers.has(taskId)) {
    abortGenerationTask(taskId);
    abortControllers.delete(taskId);
  }
  lastPersistAtByTask.delete(taskId);
  tasksState = tasksState.filter((t) => t.id !== taskId);
  emit(true);
}

export function clearFinishedGenerationTasks() {
  tasksState = tasksState.filter((t) => t.status === 'running' || t.status === 'interrupted');
  emit(true);
}

/** Pure helper for unit tests: converts any active records to interrupted snapshots. */
export function markRunningAsInterrupted(records: GenerationTaskRecord[]): GenerationTaskRecord[] {
  return records.map((r) =>
    ACTIVE_TASK_STATUSES.has(r.status)
      ? {
          ...r,
          status: 'interrupted',
          stageLabel: `${r.stageLabel || '流式生成'}（页面重载前已存断点）`,
        }
      : r
  );
}

export function loadSessionPosition(): SessionPosition | null {
  try {
    const raw = localStorage.getItem(STORAGE_SESSION_POSITION);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SessionPosition>;
    if (!parsed || typeof parsed.page !== 'string') return null;
    return {
      page: parsed.page,
      activeNovelId: typeof parsed.activeNovelId === 'string' ? parsed.activeNovelId : null,
      activeChapterId: typeof parsed.activeChapterId === 'string' ? parsed.activeChapterId : null,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveSessionPosition(pos: Omit<SessionPosition, 'updatedAt'>) {
  try {
    const payload: SessionPosition = {
      ...pos,
      updatedAt: Date.now(),
    };
    localStorage.setItem(STORAGE_SESSION_POSITION, JSON.stringify(payload));
  } catch {
    // ignore storage quota
  }
}

export function formatTaskElapsed(startedAt: number, endedAt?: number): string {
  const diffSec = Math.max(0, Math.floor(((endedAt ?? Date.now()) - startedAt) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const m = Math.floor(diffSec / 60);
  const s = diffSec % 60;
  return `${m}m${s < 10 ? '0' : ''}${s}s`;
}
