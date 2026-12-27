import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  detectVolumePlanDrift,
  inferMasterOutlineVolumeHint,
  removeMasterOutlineSectionResult,
} from '../src/outlineMatrix.ts';

describe('adaptive volume count & master outline volume drift', () => {
  it('detects 8-volume plan vs 6 stale sub-sections and mismatched volume titles', () => {
    const md = [
      '## 1. 题材定性与全书蓝图',
      '科幻末世深海求生，保底180万字。',
      '## 5. 分卷大纲规划（现行基准：8卷800章｜章均2300字｜保底180万字）',
      '版本统一说明：全书严格执行「八卷文明史骨干」（原旧版6卷450章细目仅供参考，不得再用于章号排产）：',
      '- 第1卷（1—100章）《锈舱夺航》',
      '- 第2卷（101—200章）《锈骨悬市》',
      '- 第3卷（201—300章）《白垩船坞》',
      '- 第4卷（301—400章）《无声猎场》',
      '- 第5卷（401—500章）《神弃航路》',
      '- 第6卷（501—600章）《万舰归墟》',
      '- 第7卷（601—700章）《万米井架》',
      '- 第8卷（701—800章）《灯塔长明》',
      '### 第1卷：《锈舱夺航》（第1-100章）',
      '第一卷详情。',
      '### 第2卷：《碎骨黑市：鱼雷与假航道》',
      '旧第二卷详情。',
      '### 第3卷：《蚀骨断层：遗物拍卖与公屏》',
      '旧第三卷详情。',
      '### 第4卷：《沉雾高压：移动堡垒与内鬼》',
      '旧第四卷详情。',
      '### 第5卷：《归墟暗礁：守灯人与旧黄历》',
      '旧第五卷详情。',
      '### 第6卷：《裂渊神舟：万米死线上的门》',
      '旧第六卷详情。',
    ].join('\n\n');

    const drift = detectVolumePlanDrift(md);
    assert.equal(drift.hasMismatch, true);
    assert.equal(drift.declaredCount, 8);
    assert.equal(drift.declaredChapters, 800);
    assert.equal(drift.subSections.length, 6);
    assert.deepEqual(drift.missingVolumeNumbers, [7, 8]);
    assert.deepEqual(drift.excessVolumeNumbers, []);
    assert.equal(drift.mismatchedTitles.length, 5);
    assert.match(drift.summary, /8 卷/);
    assert.match(drift.summary, /6 卷/);
  });

  it('detects excess obsolete sub-sections when total volume count shrinks', () => {
    const md = [
      '## 5. 分卷大纲规划（调整为5卷）',
      '- 第1卷《起风》',
      '- 第2卷《入局》',
      '- 第3卷《破局》',
      '- 第4卷《定鼎》',
      '- 第5卷《终章》',
      '### 第1卷：《起风》',
      '正文1',
      '### 第2卷：《入局》',
      '正文2',
      '### 第3卷：《破局》',
      '正文3',
      '### 第4卷：《定鼎》',
      '正文4',
      '### 第5卷：《终章》',
      '正文5',
      '### 第6卷：《冗余旧卷》',
      '旧正文6',
    ].join('\n\n');

    const drift = detectVolumePlanDrift(md);
    assert.equal(drift.hasMismatch, true);
    assert.equal(drift.declaredCount, 5);
    assert.deepEqual(drift.excessVolumeNumbers, [6]);
    assert.match(drift.summary, /多出旧版第 6 卷/);
  });

  it('reports no mismatch when planned count and sub-sections match cleanly', () => {
    const md = [
      '## 5. 分卷大纲规划（现行基准：3卷300章）',
      '- 第1卷《开篇》',
      '- 第2卷《转折》',
      '- 第3卷《终局》',
      '### 第1卷：《开篇》',
      'a',
      '### 第2卷：《转折》',
      'b',
      '### 第3卷：《终局》',
      'c',
    ].join('\n\n');

    const drift = detectVolumePlanDrift(md);
    assert.equal(drift.hasMismatch, false);
    assert.equal(drift.declaredCount, 3);
  });

  it('infers flexible volume hint from current outline or target word count instead of hardcoded 6', () => {
    const fromOutline = inferMasterOutlineVolumeHint({
      masterOutline: '## 5. 分卷大纲规划（现行基准：8卷800章）\n内容',
      targetWordCountWan: 180,
      volumes: [{ chapters: [] }],
    });
    assert.equal(fromOutline.volumeCount, 8);
    assert.equal(fromOutline.chaptersPerVolume, 100);

    const fromWordCount = inferMasterOutlineVolumeHint({
      masterOutline: '',
      targetWordCountWan: 240,
      volumes: [],
    });
    assert.equal(fromWordCount.volumeCount, 12);
    assert.notEqual(fromWordCount.volumeCount, 6);
  });

  it('removes a single obsolete sub-section cleanly while preserving remaining sections', () => {
    const md = [
      '## 5. 分卷大纲规划',
      '索引正文',
      '### 第1卷：《保留卷》',
      '保留内容',
      '### 第2卷：《过时旧卷》',
      '删除内容',
    ].join('\n\n');

    const removed = removeMasterOutlineSectionResult(md, '第2卷：《过时旧卷》');
    assert.equal(removed.ok, true);
    assert.match(removed.markdown, /第1卷：《保留卷》/);
    assert.doesNotMatch(removed.markdown, /过时旧卷/);

    const missing = removeMasterOutlineSectionResult(removed.markdown, '不存在的卷');
    assert.equal(missing.ok, false);
  });
});
