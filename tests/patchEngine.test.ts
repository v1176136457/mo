import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildNovelSnapshotSummary,
  createNovelSnapshotEntry,
  restoreNovelFromSnapshotSafe,
} from '../src/outlineMatrix.ts';
import { applySyncedChangesWithEngine } from '../src/patchEngine.ts';
import { computeTextHash } from '../src/utils.ts';
import { stampChapterVersion } from '../src/versioning.ts';
import { makeCollisionFixtureNovel, makeTestNovel } from './fixtures.ts';

describe('patchEngine (version-aware ID-first writeback)', () => {
  it('resolves duplicate chapter numbers by explicit chapterId without ambiguity', () => {
    const base = makeCollisionFixtureNovel();
    // Both vol-a and vol-b have chapterNumber = 1 (`ch-v1-1` and `ch-v2-1`).
    const res = applySyncedChangesWithEngine(base, [
      {
        id: 'chg-dup-id',
        target: 'chapter',
        action: 'update',
        chapterId: 'ch-v2-1',
        chapterNumber: 1,
        title: '精准命中第二卷第一章',
        reason: '指定 chapterId 更新',
        beforePreview: '',
        afterValue: '更新后的第二卷第1章细纲内容',
      },
    ]);

    assert.equal(res.appliedCount, 1);
    assert.deepEqual(res.appliedIds, ['chg-dup-id']);
    assert.equal(res.ambiguousIds.length, 0);
    assert.equal(res.nextNovel.volumes[1].chapters[0].outline, '更新后的第二卷第1章细纲内容');
    // First volume chapter 1 untouched
    assert.notEqual(res.nextNovel.volumes[0].chapters[0].outline, '更新后的第二卷第1章细纲内容');
  });

  it('rejects ambiguous chapter updates when duplicate chapter numbers exist without ID/volume disambiguation', () => {
    const base = makeCollisionFixtureNovel();
    const res = applySyncedChangesWithEngine(base, [
      {
        id: 'chg-ambig',
        target: 'chapter',
        action: 'update',
        chapterNumber: 1,
        title: '模糊的第1章更新',
        reason: '缺少 ID 且存在重号',
        beforePreview: '',
        afterValue: '不应写入任何一章',
      },
    ]);

    assert.equal(res.appliedCount, 0);
    assert.deepEqual(res.ambiguousIds, ['chg-ambig']);
    assert.equal(res.failedItems[0]?.category, 'ambiguous');
  });

  it('rejects stale chapter patches on mismatched beforeHash or expectedRevision', () => {
    const novel = makeTestNovel(2);
    const ch1 = novel.volumes[0].chapters[0];
    const stampedCh1 = stampChapterVersion(ch1, 'user', 2000);
    novel.volumes[0].chapters[0] = stampedCh1;

    const staleHashRes = applySyncedChangesWithEngine(novel, [
      {
        id: 'chg-stale-hash',
        target: 'chapter',
        action: 'update',
        chapterId: stampedCh1.id,
        chapterNumber: 1,
        beforeHash: computeTextHash('已经被替换掉的旧细纲'),
        title: '过期哈希补丁',
        reason: '版本护栏测试',
        beforePreview: '',
        afterValue: '不应该覆盖新细纲',
      },
    ]);
    assert.equal(staleHashRes.appliedCount, 0);
    assert.deepEqual(staleHashRes.staleIds, ['chg-stale-hash']);

    const staleRevRes = applySyncedChangesWithEngine(novel, [
      {
        id: 'chg-stale-rev',
        target: 'chapter',
        action: 'update',
        chapterId: stampedCh1.id,
        chapterNumber: 1,
        expectedRevision: 99,
        title: '过期版本号补丁',
        reason: '版本号测试',
        beforePreview: '',
        afterValue: '不应该覆盖新细纲',
      },
    ]);
    assert.equal(staleRevRes.appliedCount, 0);
    assert.deepEqual(staleRevRes.staleIds, ['chg-stale-rev']);
  });

  it('enforces category-strict worldBible matching and forbids update/resolve from creating entries', () => {
    const novel = makeCollisionFixtureNovel();
    // "青冥" exists as BOTH item (`wb-item-jade`) and character (`wb-char-jade`).
    const res = applySyncedChangesWithEngine(novel, [
      {
        id: 'chg-cat-item',
        target: 'world_bible',
        action: 'update',
        bibleAction: 'update',
        bibleCategory: 'item',
        bibleName: '青冥',
        title: '只改物品青冥',
        reason: '同分名跨类隔离',
        beforePreview: '',
        afterValue: '古剑：镇魂纹彻底觉醒。',
      },
      {
        id: 'chg-cross-missing',
        target: 'world_bible',
        action: 'update',
        bibleAction: 'update',
        bibleCategory: 'location',
        bibleName: '青冥',
        title: '错误分类更新青冥',
        reason: '不允许跨类误命中或新建',
        beforePreview: '',
        afterValue: '误把地点写成剑阁',
      },
      {
        id: 'chg-resolve-missing',
        target: 'world_bible',
        action: 'update',
        bibleAction: 'resolve',
        bibleCategory: 'foreshadow',
        bibleName: '不存在的伏笔',
        title: '回收不存在的伏笔',
        reason: 'resolve 禁止静默新建',
        beforePreview: '',
        afterValue: '不应新建条目',
      },
    ]);

    assert.equal(res.appliedCount, 1);
    assert.deepEqual(res.appliedIds, ['chg-cat-item']);
    assert.deepEqual(res.missingIds, ['chg-cross-missing', 'chg-resolve-missing']);

    const itemEntry = res.nextNovel.worldBible.find((b) => b.id === 'wb-item-jade');
    const charEntry = res.nextNovel.worldBible.find((b) => b.id === 'wb-char-jade');
    assert.equal(itemEntry?.description, '古剑：镇魂纹彻底觉醒。');
    assert.equal(charEntry?.description, '北境剑阁隐世长老，性格孤冷。');
    assert.equal(res.nextNovel.worldBible.length, novel.worldBible.length);
  });

  it('rejects section_replace when heading is missing and blocks restoring summaryOnly snapshots', () => {
    const novel = makeTestNovel(2);
    const sectionRes = applySyncedChangesWithEngine(novel, [
      {
        id: 'chg-missing-sec',
        target: 'master_outline',
        action: 'section_replace',
        sectionHeading: '第三卷：不存在的卷名',
        title: '替换不存在小节',
        reason: '禁止误追加到总纲末尾',
        beforePreview: '',
        afterValue: '误追加文本',
      },
    ]);
    assert.equal(sectionRes.appliedCount, 0);
    assert.deepEqual(sectionRes.missingIds, ['chg-missing-sec']);
    assert.equal(sectionRes.nextNovel.masterOutline, novel.masterOutline);

    const fullSnap = createNovelSnapshotEntry(novel, '完整快照');
    const summarySnap = buildNovelSnapshotSummary(fullSnap);
    assert.equal(summarySnap.summaryOnly, true);
    assert.equal(summarySnap.volumes.length, 0);

    const modifiedNovel = makeTestNovel(4);
    const blockedRestore = restoreNovelFromSnapshotSafe(modifiedNovel, summarySnap);
    assert.equal(blockedRestore.ok, false);
    assert.equal(blockedRestore.nextNovel.volumes[0].chapters.length, modifiedNovel.volumes[0].chapters.length);

    const allowedRestore = restoreNovelFromSnapshotSafe(modifiedNovel, fullSnap);
    assert.equal(allowedRestore.ok, true);
    assert.equal(allowedRestore.nextNovel.lastEditSource, 'rollback');
  });

  it('blocks destructive master_outline full update that shrinks or drops headings while keeping section_replace intact', () => {
    const novel = makeTestNovel(2);
    const structuredOutline = [
      '# 1. 题材定性与全书蓝图',
      '科幻末世深海工业求生，保底180万字，8卷800章规划，单章正文不低于2100字。',
      '## 2. 核心动力与多维成长体系',
      '三账分立工程逻辑：蓝账管能量与氧气损耗，铁账管蓝图与核心收益，血账管回响度与生命锚点。',
      '## 3. 等级/力量体系表',
      '七阶载具科技树与耐压龙骨升级路线，所有升阶必须落到试压与材料疲劳验证。',
      '## 4. 势力与世界线推进图',
      '深海黑市、白垩船坞、万米井架与灯塔议会四方博弈，每一卷都必须改写航路与补给标准。',
      '## 5. 分卷大纲规划',
      '第一卷《锈舱夺航》聚焦漏水铁舱逆袭；第二卷《锈骨悬市》打开黑市交易线。',
    ].join('\n\n');
    novel.masterOutline = structuredOutline;

    const wipeRes = applySyncedChangesWithEngine(novel, [
      {
        id: 'chg-wipe-master',
        target: 'master_outline',
        action: 'update',
        title: '精简总纲摘要',
        reason: '模拟误把3行摘要整篇覆盖19节总纲',
        beforePreview: '',
        afterValue: '每章结尾按蓝/铁/血结算关键操作，禁止连续三章同型主钩。',
      },
    ]);

    assert.equal(wipeRes.appliedCount, 0);
    assert.deepEqual(wipeRes.failedIds, ['chg-wipe-master']);
    assert.equal(wipeRes.failedItems[0]?.category, 'invalid');
    assert.equal(wipeRes.nextNovel.masterOutline, structuredOutline);

    const safeSectionRes = applySyncedChangesWithEngine(novel, [
      {
        id: 'chg-safe-sec',
        target: 'master_outline',
        action: 'section_replace',
        sectionHeading: '## 3. 等级/力量体系表',
        title: '微调力量体系表',
        reason: '仅更新单节，保留其余章节结构',
        beforePreview: '',
        afterValue: '七阶载具科技树，新增回响度10%警戒阈值与试压硬锁。',
      },
    ]);

    assert.equal(safeSectionRes.appliedCount, 1);
    assert.match(safeSectionRes.nextNovel.masterOutline, /1\. 题材定性与全书蓝图/);
    assert.match(safeSectionRes.nextNovel.masterOutline, /5\. 分卷大纲规划/);
    assert.match(safeSectionRes.nextNovel.masterOutline, /新增回响度10%警戒阈值/);
  });

  it('blocks volume add from renaming an existing volume or creating duplicate volume titles', () => {
    const novel = makeTestNovel(2);
    const originalTitle = novel.volumes[0].title;
    const originalArc = novel.volumes[0].arc;

    const renameAttempt = applySyncedChangesWithEngine(novel, [
      {
        id: 'chg-vol-rename-via-add',
        target: 'volume',
        action: 'add',
        volumeIndex: 1,
        volumeTitle: '《锈舱夺航》',
        title: '补建第一卷',
        reason: '模拟模型用 add 误覆写并重命名已有第一卷',
        beforePreview: '',
        afterValue: '不应覆写第一卷内容',
      },
    ]);

    assert.equal(renameAttempt.appliedCount, 0);
    assert.deepEqual(renameAttempt.failedIds, ['chg-vol-rename-via-add']);
    assert.equal(renameAttempt.failedItems[0]?.category, 'invalid');
    assert.equal(renameAttempt.nextNovel.volumes.length, novel.volumes.length);
    assert.equal(renameAttempt.nextNovel.volumes[0].title, originalTitle);
    assert.equal(renameAttempt.nextNovel.volumes[0].arc, originalArc);

    const dupAttempt = applySyncedChangesWithEngine(novel, [
      {
        id: 'chg-vol-dup',
        target: 'volume',
        action: 'add',
        volumeTitle: originalTitle,
        title: '重复新增第一卷',
        reason: '同名分卷不应重复建立',
        beforePreview: '',
        afterValue: '重复卷纲',
      },
    ]);

    assert.equal(dupAttempt.appliedCount, 0);
    assert.deepEqual(dupAttempt.failedIds, ['chg-vol-dup']);
    assert.equal(dupAttempt.failedItems[0]?.category, 'invalid');
    assert.equal(dupAttempt.nextNovel.volumes.length, novel.volumes.length);

    const validNewVol = applySyncedChangesWithEngine(novel, [
      {
        id: 'chg-vol-new',
        target: 'volume',
        action: 'add',
        volumeTitle: '《万米井架》',
        title: '明确新建分卷',
        reason: '用户手动确认的新卷',
        beforePreview: '',
        afterValue: '新卷核心主线与高潮规划。',
      },
    ]);

    assert.equal(validNewVol.appliedCount, 1);
    assert.equal(validNewVol.nextNovel.volumes.length, novel.volumes.length + 1);
    assert.equal(validNewVol.nextNovel.volumes[validNewVol.nextNovel.volumes.length - 1].title, '《万米井架》');
  });
});
