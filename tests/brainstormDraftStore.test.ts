import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildBrainstormDraftStorageKey,
  buildBrainstormFocusKey,
  canDismissBrainstormOnOutsideAction,
  clearBrainstormDraft,
  hasBrainstormDraftContent,
  loadBrainstormDraft,
  saveBrainstormDraft,
} from '../src/services/brainstormDraftStore.ts';
import type { LocalBrainstormMessage, SyncedChangeItem } from '../src/types.ts';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, val: string) => {
      map.set(key, val);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
  };
}

describe('brainstormDraftStore & anti-misclick guard', () => {
  it('generates distinct keys per outline focus node', () => {
    const k1 = buildBrainstormFocusKey({ kind: 'master_section', heading: '第一卷蓝图' });
    const k2 = buildBrainstormFocusKey({ kind: 'volume', volumeIndex: 1 });
    const k3 = buildBrainstormFocusKey({ kind: 'chapter', chapterNumber: 3 });

    assert.notEqual(k1, k2);
    assert.notEqual(k2, k3);
    assert.notEqual(
      buildBrainstormDraftStorageKey('novel-a', k1),
      buildBrainstormDraftStorageKey('novel-b', k1)
    );
  });

  it('persists, restores, and clears generated messages, pending patches, and draft text', () => {
    const storage = createMemoryStorage();
    const novelId = 'novel-1';
    const focusKey = buildBrainstormFocusKey({ kind: 'master_section', heading: '1. 题材定性' });

    const messages: LocalBrainstormMessage[] = [
      { id: 'm1', role: 'user', content: '帮我强化反转', createdAt: 1000 },
      { id: 'm2', role: 'assistant', content: '建议加入双层信息差反转。', createdAt: 2000 },
    ];
    const pendingChanges: SyncedChangeItem[] = [
      {
        id: 'p1',
        target: 'chapter',
        action: 'update',
        chapterId: 'ch-1',
        chapterNumber: 1,
        title: '加强第1章反转钩子',
        reason: '提升留存',
        beforePreview: '原细纲',
        afterValue: '新细纲',
      },
    ];

    assert.equal(
      saveBrainstormDraft(
        novelId,
        focusKey,
        { messages, pendingChanges, selectedIds: ['p1'], input: '继续微调细节' },
        storage
      ),
      true
    );

    const restored = loadBrainstormDraft(novelId, focusKey, storage);
    assert.ok(restored);
    assert.equal(restored.messages.length, 2);
    assert.equal(restored.pendingChanges.length, 1);
    assert.deepEqual(restored.selectedIds, ['p1']);
    assert.equal(restored.input, '继续微调细节');

    // Empty save cleans up storage entry
    clearBrainstormDraft(novelId, focusKey, storage);
    assert.equal(loadBrainstormDraft(novelId, focusKey, storage), null);
  });

  it('blocks backdrop/Escape dismiss whenever loading or unsaved content exists', () => {
    assert.equal(
      canDismissBrainstormOnOutsideAction({
        loading: false,
        messages: [],
        pendingChanges: [],
        input: '   ',
      }),
      true
    );
    assert.equal(
      hasBrainstormDraftContent({ messages: [], pendingChanges: [], input: '写了一半' }),
      true
    );
    assert.equal(
      canDismissBrainstormOnOutsideAction({
        loading: false,
        messages: [],
        pendingChanges: [],
        input: '写了一半',
      }),
      false
    );
    assert.equal(
      canDismissBrainstormOnOutsideAction({
        loading: false,
        messages: [{ id: 'm1', role: 'assistant', content: 'AI 已输出内容', createdAt: 1 }],
        pendingChanges: [],
        input: '',
      }),
      false
    );
    assert.equal(
      canDismissBrainstormOnOutsideAction({
        loading: true,
        messages: [],
        pendingChanges: [],
        input: '',
      }),
      false
    );
  });
});
