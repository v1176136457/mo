import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildBackupEnvelope,
  parseAndVerifyBackupJson,
} from '../src/backup.ts';
import { collectNovelTruncationReasons } from '../src/cloudSync.ts';
import {
  canTransitionTaskStatus,
  isTaskActiveStatus,
  markRunningAsInterrupted,
  type GenerationTaskRecord,
} from '../src/generationTasks.ts';
import {
  buildPolishUndoSnapshot,
  createFreshBatchQueue,
  refreshQueueItemFromLiveChapter,
  revertQueueItemsAfterUndo,
} from '../src/services/polishQueueService.ts';
import { computeTextHash } from '../src/utils.ts';
import {
  checkChapterVersionGuard,
  stampChapterVersion,
  touchNovelAndChapterRevision,
  verifyNovelTextTotals,
} from '../src/versioning.ts';
import { makeOversizedChapterNovel, makeTestNovel } from './fixtures.ts';

function makeTask(status: GenerationTaskRecord['status']): GenerationTaskRecord {
  return {
    id: `task-${status}`,
    kind: 'approval',
    title: '测试任务',
    status,
    novelId: 'n1',
    novelTitle: '测试作品',
    chapterId: 'c1',
    chapterNumber: 1,
    chapterTitle: '第一章',
    model: 'gemini-helium',
    stageLabel: '正在流式生成',
    outputText: '局部生成草稿内容',
    wordCount: 8,
    startedAt: 1000,
    updatedAt: 2000,
  };
}

describe('versioning guards & task lifecycle state machine', () => {
  it('detects stale chapter guards when content or revision changes', () => {
    const novel = makeTestNovel(2);
    const ch1 = stampChapterVersion(novel.volumes[0].chapters[0], 'user', 1000);
    novel.volumes[0].chapters[0] = ch1;

    const okCheck = checkChapterVersionGuard(ch1, {
      expectedContentHash: ch1.contentHash,
      expectedRevision: ch1.revision,
    });
    assert.equal(okCheck.ok, true);

    const touchedNovel = touchNovelAndChapterRevision(novel, ch1.id, 'ai_apply', 2000);
    const updatedCh1 = touchedNovel.volumes[0].chapters[0];
    assert.equal(updatedCh1.revision, (ch1.revision || 0) + 1);

    updatedCh1.content = `${updatedCh1.content}\n补充一行正文`;
    const staleCheck = checkChapterVersionGuard(updatedCh1, {
      expectedContentHash: ch1.contentHash,
    });
    assert.equal(staleCheck.ok, false);
    assert.match(staleCheck.reason || '', /已被修改/);
  });

  it('validates generation task transitions and preserves checkpoints on interrupt', () => {
    assert.equal(isTaskActiveStatus('queued'), true);
    assert.equal(isTaskActiveStatus('running'), true);
    assert.equal(isTaskActiveStatus('cancel_requested'), true);
    assert.equal(isTaskActiveStatus('cancelled'), false);

    assert.equal(canTransitionTaskStatus('running', 'cancel_requested'), true);
    assert.equal(canTransitionTaskStatus('cancel_requested', 'cancelled'), true);
    assert.equal(canTransitionTaskStatus('completed', 'queued'), false);

    const recovered = markRunningAsInterrupted([
      makeTask('running'),
      makeTask('cancel_requested'),
      makeTask('completed'),
    ]);
    assert.equal(recovered[0].status, 'interrupted');
    assert.equal(recovered[1].status, 'interrupted');
    assert.equal(recovered[2].status, 'completed');
  });
});

function assertNeverSilentPassForOversizedFields() {
  const novel = makeTestNovel(2);
  novel.synopsis = '简'.repeat(4050);
  novel.worldRules = '规'.repeat(4100);
  novel.volumes[0].chapters[0].summary = '摘'.repeat(2050);
  novel.worldBible.push({
    id: 'wb-huge',
    category: 'worldview',
    name: '庞大设定',
    description: '设'.repeat(6100),
    status: '生效中',
    updatedAt: 1000,
  });
  return collectNovelTruncationReasons(novel);
}

describe('zero silent truncation across oversized cloud diagnostics and backup round-trip', () => {
  it('flags oversized volumes, chapters, masterOutline without silent pass', () => {
    const oversized = makeOversizedChapterNovel(130_000, 105);
    const reasons = collectNovelTruncationReasons(oversized);

    assert.ok(reasons.some((r) => r.includes('105/100')));
    assert.ok(reasons.some((r) => r.includes('全书总纲超过云端单文档上限')));
    assert.ok(reasons.some((r) => r.includes('第1章')));
  });

  it('flags oversized synopsis, worldRules, chapter summary, and bible description without silent truncation', () => {
    const reasons = assertNeverSilentPassForOversizedFields();
    assert.ok(reasons.some((r) => r.includes('作品简介超过云端')));
    assert.ok(reasons.some((r) => r.includes('世界观规则超过云端')));
    assert.ok(reasons.some((r) => r.includes('摘要超出云端')));
    assert.ok(reasons.some((r) => r.includes('设定库条目描述超过云端')));
  });

  it('preserves 130k+ chapter prose and 105 volumes through backup export/import without clipping', async () => {
    const oversized = makeOversizedChapterNovel(130_000, 105);
    const beforeTotals = verifyNovelTextTotals(oversized);
    assert.equal(beforeTotals.chapterCount, 105);
    assert.ok(beforeTotals.totalChars > 130_000);

    const envelope = await buildBackupEnvelope({
      novels: [oversized],
      fusionCards: [],
      customTemplates: [],
      templateOverrides: {},
      customSkills: [],
      skillOverrides: {},
      userRefCards: [],
      sceneDefaults: {},
      templateVarOverrides: {},
      mountedSkillIds: [],
    });
    const parsed = await parseAndVerifyBackupJson(JSON.stringify(envelope));
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.checksumVerified, true);

    const roundTripNovel = parsed.envelope.payload.novels[0];
    const afterTotals = verifyNovelTextTotals(roundTripNovel);
    assert.equal(afterTotals.chapterCount, beforeTotals.chapterCount);
    assert.equal(afterTotals.totalChars, beforeTotals.totalChars);
    assert.equal(roundTripNovel.volumes[0].chapters[0].content.length, 130_000);
  });
});

describe('polish queue undo snapshots & stale live-chapter refresh', () => {
  it('captures pre-apply chapter snapshots, reverts queue state after undo, and refreshes stale source hashes', () => {
    const novel = makeTestNovel(2);
    const chapters = novel.volumes[0].chapters;
    chapters[0].content = '第一版旧正文内容，需要消痕。';
    chapters[0].status = 'draft';
    chapters[0].revision = 3;

    const snapshot = buildPolishUndoSnapshot(novel.id, chapters, [chapters[0].id], '单章写回 第1章', 5000);
    assert.ok(snapshot);
    assert.equal(snapshot.entries.length, 1);
    assert.equal(snapshot.entries[0].prevContent, '第一版旧正文内容，需要消痕。');
    assert.equal(snapshot.entries[0].prevStatus, 'draft');
    assert.equal(snapshot.entries[0].prevRevision, 3);

    const queue = createFreshBatchQueue(chapters, ['不由自主']);
    queue[0] = { ...queue[0], resultText: '精修后成稿', status: 'applied' };
    const reverted = revertQueueItemsAfterUndo(queue, [chapters[0].id]);
    assert.equal(reverted[0].status, 'done');

    const liveEdited = { title: chapters[0].title, content: '作者手动新改过的最新章节正文。' };
    const { nextQueue, refreshedItem } = refreshQueueItemFromLiveChapter(
      reverted,
      chapters[0].id,
      liveEdited,
      ['不由自主']
    );
    assert.ok(refreshedItem);
    assert.equal(refreshedItem.sourceText, liveEdited.content);
    assert.equal(refreshedItem.sourceHash, computeTextHash(liveEdited.content));
    assert.equal(nextQueue[0].resultText, '精修后成稿');
  });
});

