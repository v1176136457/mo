import type { LocalBrainstormMessage, SyncedChangeItem } from '../types';

export const BRAINSTORM_DRAFT_PREFIX = 'moshu::brainstorm_draft::v1::';

export interface BrainstormFocusKeyInput {
  kind: 'master_section' | 'volume' | 'chapter';
  heading?: string;
  volumeIndex?: number;
  chapterNumber?: number;
}

export interface BrainstormDraftRecord {
  novelId: string;
  focusKey: string;
  messages: LocalBrainstormMessage[];
  pendingChanges: SyncedChangeItem[];
  selectedIds: string[];
  input: string;
  updatedAt: number;
}

export function buildBrainstormFocusKey(focus: BrainstormFocusKeyInput | null | undefined): string {
  if (!focus) return '';
  return `${focus.kind}:${focus.heading || ''}:${focus.volumeIndex || ''}:${focus.chapterNumber || ''}`;
}

export function buildBrainstormDraftStorageKey(novelId: string, focusKey: string): string {
  return `${BRAINSTORM_DRAFT_PREFIX}${novelId}::${focusKey}`;
}

export function hasBrainstormDraftContent(draft: {
  messages?: LocalBrainstormMessage[];
  pendingChanges?: SyncedChangeItem[];
  input?: string;
}): boolean {
  if (Array.isArray(draft.messages) && draft.messages.length > 0) return true;
  if (Array.isArray(draft.pendingChanges) && draft.pendingChanges.length > 0) return true;
  if (typeof draft.input === 'string' && draft.input.trim().length > 0) return true;
  return false;
}

export function canDismissBrainstormOnOutsideAction(state: {
  loading: boolean;
  messages: LocalBrainstormMessage[];
  pendingChanges: SyncedChangeItem[];
  input: string;
}): boolean {
  if (state.loading) return false;
  return !hasBrainstormDraftContent(state);
}

export function saveBrainstormDraft(
  novelId: string,
  focusKey: string,
  draft: {
    messages: LocalBrainstormMessage[];
    pendingChanges: SyncedChangeItem[];
    selectedIds: string[];
    input: string;
  },
  storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = typeof localStorage !== 'undefined'
    ? localStorage
    : undefined
): boolean {
  if (!novelId || !focusKey || !storage) return false;
  const key = buildBrainstormDraftStorageKey(novelId, focusKey);
  if (!hasBrainstormDraftContent(draft)) {
    try {
      storage.removeItem(key);
    } catch {
      return false;
    }
    return true;
  }
  const record: BrainstormDraftRecord = {
    novelId,
    focusKey,
    messages: draft.messages,
    pendingChanges: draft.pendingChanges,
    selectedIds: draft.selectedIds,
    input: draft.input,
    updatedAt: Date.now(),
  };
  try {
    storage.setItem(key, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

export function loadBrainstormDraft(
  novelId: string,
  focusKey: string,
  storage: Pick<Storage, 'getItem'> | undefined = typeof localStorage !== 'undefined'
    ? localStorage
    : undefined
): BrainstormDraftRecord | null {
  if (!novelId || !focusKey || !storage) return null;
  const key = buildBrainstormDraftStorageKey(novelId, focusKey);
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BrainstormDraftRecord>;
    if (!parsed || typeof parsed !== 'object') return null;
    const messages = Array.isArray(parsed.messages) ? parsed.messages : [];
    const pendingChanges = Array.isArray(parsed.pendingChanges) ? parsed.pendingChanges : [];
    const selectedIds = Array.isArray(parsed.selectedIds)
      ? parsed.selectedIds.filter((id): id is string => typeof id === 'string')
      : [];
    const input = typeof parsed.input === 'string' ? parsed.input : '';
    if (!hasBrainstormDraftContent({ messages, pendingChanges, input })) return null;
    return {
      novelId,
      focusKey,
      messages,
      pendingChanges,
      selectedIds,
      input,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function clearBrainstormDraft(
  novelId: string,
  focusKey: string,
  storage: Pick<Storage, 'removeItem'> | undefined = typeof localStorage !== 'undefined'
    ? localStorage
    : undefined
): void {
  if (!novelId || !focusKey || !storage) return;
  try {
    storage.removeItem(buildBrainstormDraftStorageKey(novelId, focusKey));
  } catch {
    // Ignore storage removal errors
  }
}
