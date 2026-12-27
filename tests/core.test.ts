import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildBackupEnvelope, parseAndVerifyBackupJson } from '../src/backup.ts';
import {
  deleteChapterFromNovel,
  insertChapterIntoVolume,
  parsePositiveChapterNumber,
  renumberAllChaptersSequentially,
  updateChapterSequenceAndVolume,
} from '../src/chapterOrder.ts';
import {
  applySyncedChangesToNovel,
  replaceMasterOutlineSectionResult,
} from '../src/outlineMatrix.ts';
import type { Chapter, MoshuBackupPayload, Novel } from '../src/types.ts';
import {
  applyProsePatch,
  computeNovelFingerprint,
  computeTextHash,
} from '../src/utils.ts';
import {
  ALLOWED_MODELS,
  FREE_MODEL_OPTIONS,
  isAgentarModel,
  isOpenAICompatibleModel,
  isOpenRouterModel,
  normalizeThinkingLevel,
  resolveApiGeminiModel,
  resolveModel,
  resolveThinkingLevel,
} from '../src/shared/modelRegistry.ts';
import {
  mergeUsagePayloads,
  parseOpenAICompatUsage,
  repairTruncatedJson,
  safeJsonParse,
} from '../server/utils/json.ts';
import {
  createFreshBatchQueue,
  getBatchTargetIndices,
  reconcileBatchWriteBackQueue,
  reconcileSingleWriteBackItem,
  selectChapterIdsInRange,
} from '../src/services/polishQueueService.ts';
import {
  addBookToSelectionList,
  buildNovelFromPitch,
  buildStyleFusionCardFromPitch,
  filterReferenceCards,
} from '../src/services/creationWizardService.ts';
import type { ProjectPitch, ReferenceCard } from '../src/types.ts';

function makeChapter(num: number, overrides: Partial<Chapter> = {}): Chapter {
  return {
    id: `ch-${num}-${Math.random().toString(36).slice(2, 6)}`,
    chapterNumber: num,
    title: `第${num}章标题`,
    outline: `第${num}章细纲`,
    content: `第${num}章正文内容`,
    summary: `第${num}章摘要`,
    status: 'outline',
    updatedAt: 1000,
    ...overrides,
  };
}

function makeNovel(overrides: Partial<Novel> = {}): Novel {
  return {
    id: 'novel-test-1',
    title: '测试长篇',
    workMode: 'long_novel',
    channel: '男频',
    categoryLine: '玄幻',
    genres: ['东方玄幻'],
    tags: ['系统'],
    platform: '起点',
    targetWordCountWan: 120,
    tagline: '一句话卖点',
    synopsis: '简介',
    goldenFinger: '残卷',
    coreConflict: '宗门劫难',
    worldRules: '灵气守恒',
    powerHierarchy: '炼气->筑基->金丹',
    protagonistProfile: {
      appearance: '青衫',
      identity: '外门弟子',
      upgradePath: '炼气筑基',
    },
    styleStandard: {
      narrative: '第三人称',
      sentenceStyle: '短句凌厉',
      dialogueRatio: '35%',
      twistDensity: '每三章一反转',
    },
    fusionCardId: null,
    masterOutline: '# 第一卷：初入宗门\n\n主角测试总纲。\n\n## 第二卷：秘境风云\n\n中段大高潮。',
    volumes: [
      {
        id: 'vol-1',
        title: '第一卷：山门立威',
        arc: '入门试炼',
        chapters: [makeChapter(1, { id: 'c1' }), makeChapter(2, { id: 'c2' })],
      },
      {
        id: 'vol-2',
        title: '第二卷：秘境夺宝',
        arc: '遗迹探险',
        chapters: [makeChapter(3, { id: 'c3' })],
      },
    ],
    worldBible: [
      {
        id: 'wb-1',
        category: 'character',
        name: '林玄',
        description: '外门主角',
        status: '活跃',
        updatedAt: 1000,
      },
      {
        id: 'wb-2',
        category: 'item',
        name: '破界符',
        description: '一次性遁逃符箓',
        status: '在手',
        updatedAt: 1000,
      },
    ],
    notes: [],
    updatedAt: 1000,
    ...overrides,
  };
}

describe('chapterOrder hardening', () => {
  it('validates positive chapter numbers strictly', () => {
    assert.equal(parsePositiveChapterNumber(NaN), null);
    assert.equal(parsePositiveChapterNumber(Infinity), null);
    assert.equal(parsePositiveChapterNumber(0), null);
    assert.equal(parsePositiveChapterNumber(-3), null);
    assert.equal(parsePositiveChapterNumber(50001), null);
    assert.equal(parsePositiveChapterNumber('12'), 12);
    assert.equal(parsePositiveChapterNumber(7.8), 7);
  });

  it('refuses insert when targetVolumeId is missing', () => {
    const novel = makeNovel();
    const res = insertChapterIntoVolume(novel, {
      volumeId: 'non-existent',
      chapterNumber: 2,
      conflictMode: 'shift',
    });
    assert.equal(res.ok, false);
    assert.equal(res.shiftedCount, 0);
    assert.equal(res.nextNovel, novel);
  });

  it('refuses delete when chapterId is not in specified volumeId without shifting chapters', () => {
    const novel = makeNovel();
    const res = deleteChapterFromNovel(novel, {
      volumeId: 'vol-1',
      chapterId: 'c3', // belongs to vol-2, NOT vol-1
      renumberFollowing: true,
    });
    assert.equal(res.ok, false);
    assert.equal(res.shiftedCount, 0);
    assert.equal(res.nextNovel.volumes[1].chapters[0].chapterNumber, 3);
  });

  it('deletes and renumbers following chapters cleanly when target exists in volume', () => {
    const novel = makeNovel();
    const res = deleteChapterFromNovel(novel, {
      volumeId: 'vol-1',
      chapterId: 'c1',
      renumberFollowing: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.deletedChapterNumber, 1);
    assert.equal(res.shiftedCount, 2);
    assert.equal(res.nextNovel.volumes[0].chapters[0].chapterNumber, 1);
    assert.equal(res.nextNovel.volumes[1].chapters[0].chapterNumber, 2);
  });

  it('handles sequence swap and sequential renumber', () => {
    const novel = makeNovel();
    const swapped = updateChapterSequenceAndVolume(novel, {
      chapterId: 'c1',
      targetVolumeId: 'vol-2',
      nextChapterNumber: 3,
      conflictMode: 'swap',
    });
    assert.equal(swapped.ok, true);
    const vol1Chaps = swapped.nextNovel.volumes[0].chapters.map((c) => c.chapterNumber);
    const vol2Chaps = swapped.nextNovel.volumes[1].chapters.map((c) => c.chapterNumber);
    assert.deepEqual(vol1Chaps, [2]);
    assert.deepEqual(vol2Chaps, [1, 3]);

    const renumbered = renumberAllChaptersSequentially(swapped.nextNovel);
    assert.equal(renumbered.changedCount, 2);
    assert.deepEqual(
      renumbered.nextNovel.volumes[0].chapters.map((c) => c.chapterNumber),
      [1]
    );
    assert.deepEqual(
      renumbered.nextNovel.volumes[1].chapters.map((c) => c.chapterNumber),
      [2, 3]
    );
  });
});

describe('outlineMatrix & synced patch accuracy', () => {
  it('replaces exact/normalized section heading and rejects missing/ambiguous headings', () => {
    const md = '# 第一卷：山门危机\n\n旧第一卷正文\n\n# 第二卷：山门后山\n\n旧第二卷正文';
    const exactRes = replaceMasterOutlineSectionResult(md, '第一卷：山门危机', '新第一卷正文');
    assert.equal(exactRes.ok, true);
    assert.match(exactRes.markdown, /新第一卷正文/);

    const normRes = replaceMasterOutlineSectionResult(md, '第一卷 山门危机', '规范化匹配正文');
    assert.equal(normRes.ok, true);
    assert.match(normRes.markdown, /规范化匹配正文/);

    const missingRes = replaceMasterOutlineSectionResult(md, '根本不存在的卷', '不应被追加');
    assert.equal(missingRes.ok, false);
    assert.equal(missingRes.markdown, md);

    const ambiguousRes = replaceMasterOutlineSectionResult(md, '山门', '歧义标题');
    assert.equal(ambiguousRes.ok, false);
    assert.equal(ambiguousRes.markdown, md);
  });

  it('disambiguates duplicate chapter numbers and reports failed patches without crashing', () => {
    const novel = makeNovel({
      volumes: [
        {
          id: 'vol-1',
          title: '第一卷：初出茅庐',
          arc: '卷一',
          chapters: [makeChapter(1, { id: 'c1a', title: '山门大比' })],
        },
        {
          id: 'vol-2',
          title: '第二卷：风云再起',
          arc: '卷二',
          chapters: [makeChapter(1, { id: 'c1b', title: '重返故土' })],
        },
      ],
    });

    const res = applySyncedChangesToNovel(novel, [
      {
        id: 'chg-ambig',
        target: 'chapter',
        action: 'update',
        title: '模糊重号章节',
        reason: '测试重号拦截',
        chapterNumber: 1,
        beforePreview: '',
        afterValue: '不应误覆盖',
      },
      {
        id: 'chg-disambig',
        target: 'chapter',
        action: 'update',
        title: '精确匹配第二卷第1章',
        reason: '指定分卷',
        chapterNumber: 1,
        volumeTitle: '第二卷：风云再起',
        beforePreview: '',
        afterValue: '精准写回第二卷第一章',
      },
      {
        id: 'chg-bible-item',
        target: 'world_bible',
        action: 'update',
        title: '同分分类匹配道具',
        reason: '测试分类精确匹配',
        bibleCategory: 'item',
        bibleName: '破界符',
        beforePreview: '',
        afterValue: '已升级为二次可用遁逃符',
      },
    ]);

    assert.equal(res.appliedCount, 2);
    assert.equal(res.failedItems.length, 1);
    assert.equal(res.failedItems[0].id, 'chg-ambig');
    assert.equal(res.nextNovel.volumes[0].chapters[0].outline, '第1章细纲');
    assert.equal(res.nextNovel.volumes[1].chapters[0].outline, '精准写回第二卷第一章');
    assert.equal(
      res.nextNovel.worldBible.find((b) => b.name === '破界符')?.description,
      '已升级为二次可用遁逃符'
    );
  });
});

describe('backup checksum & schema integrity', () => {
  it('verifies backup round-trip and rejects tampered checksum or malformed volumes', async () => {
    const novel = makeNovel();
    const payload: MoshuBackupPayload = {
      novels: [novel],
      fusionCards: [],
      customTemplates: [],
      templateOverrides: {},
      customSkills: [],
      skillOverrides: {},
      userRefCards: [],
      sceneDefaults: {},
      templateVarOverrides: {},
      mountedSkillIds: [],
    };
    const envelope = await buildBackupEnvelope(payload);
    const verified = await parseAndVerifyBackupJson(JSON.stringify(envelope));
    assert.equal(verified.ok, true);
    if (verified.ok) {
      assert.equal(verified.checksumVerified, true);
      assert.equal(verified.envelope.payload.novels[0].title, novel.title);
    }

    const tampered = { ...envelope, payload: { ...payload, novels: [{ ...novel, title: '被篡改' }] } };
    const tamperedRes = await parseAndVerifyBackupJson(JSON.stringify(tampered));
    assert.equal(tamperedRes.ok, false);

    const malformedRes = await parseAndVerifyBackupJson(
      JSON.stringify({
        novels: [{ id: 'n1', title: '缺卷列表' }],
      })
    );
    assert.equal(malformedRes.ok, false);
  });
});

describe('hash, fingerprint & prose patch matching', () => {
  it('computes deterministic fingerprints sensitive to content changes', () => {
    const n1 = makeNovel();
    const fp1 = computeNovelFingerprint(n1);
    const fp1Repeat = computeNovelFingerprint(makeNovel());
    assert.equal(fp1, fp1Repeat);

    const n2 = makeNovel({
      volumes: [
        ...n1.volumes.slice(0, 1),
        {
          ...n1.volumes[1],
          chapters: [{ ...n1.volumes[1].chapters[0], content: '正文已修改' }],
        },
      ],
    });
    assert.notEqual(computeNovelFingerprint(n2), fp1);
    assert.notEqual(computeTextHash('abc'), computeTextHash('abcd'));
  });

  it('guards ambiguous excerpts in applyProsePatch', () => {
    const duplicated = '林玄推开门。\n\n片刻后。\n\n林玄推开门。';
    const failAmbig = applyProsePatch(duplicated, 'replace', '林玄推开门。', '新句子');
    assert.equal(failAmbig.ok, false);

    const unique = '林玄推开沉重的铁门，雪片扑面而来。';
    const okPatch = applyProsePatch(unique, 'replace', '雪片扑面而来', '寒风扑面而来');
    assert.equal(okPatch.ok, true);
    if (okPatch.ok) {
      assert.equal(okPatch.nextContent, '林玄推开沉重的铁门，寒风扑面而来。');
    }
  });
});

describe('modelRegistry compatibility & thinking normalization', () => {
  it('keeps gemini-3.8-flash registered and aliases backend calls to gemini-helium', () => {
    assert.equal(ALLOWED_MODELS.has('gemini-3.8-flash'), true);
    assert.equal(resolveModel('gemini-3.8-flash'), 'gemini-3.8-flash');
    assert.equal(resolveModel('unknown-model', 'gemini-helium'), 'gemini-helium');
    assert.deepEqual(resolveApiGeminiModel('gemini-3.8-flash'), {
      apiModel: 'gemini-helium',
      aliasedFrom: 'gemini-3.8-flash',
    });
    assert.deepEqual(resolveApiGeminiModel('gemini-helium'), {
      apiModel: 'gemini-helium',
    });
  });

  it('matches ALLOWED_MODELS with FREE_MODEL_OPTIONS and classifies providers', () => {
    assert.equal(ALLOWED_MODELS.size, FREE_MODEL_OPTIONS.length);
    for (const meta of FREE_MODEL_OPTIONS) {
      assert.equal(ALLOWED_MODELS.has(meta.id), true);
    }
    assert.equal(isOpenRouterModel('openrouter/free'), true);
    assert.equal(isAgentarModel('glm-5.4'), true);
    assert.equal(isOpenAICompatibleModel('glm-5.4'), true);
    assert.equal(isOpenAICompatibleModel('gemini-helium'), false);
  });

  it('normalizes and resolves thinking levels per model capability', () => {
    assert.equal(normalizeThinkingLevel('gemini-3.5-flash-lite', 'high'), 'low');
    assert.equal(normalizeThinkingLevel('gemini-3.8-flash', 'minimal'), 'low');
    assert.equal(normalizeThinkingLevel('openrouter/free', 'high'), 'auto');
    assert.equal(resolveThinkingLevel('glm-5.4', 'high'), undefined);
    assert.equal(resolveThinkingLevel('gemini-3.8-flash', 'auto', 'medium'), 'medium');
    assert.equal(resolveThinkingLevel('gemini-3.5-flash-lite', 'high'), 'low');
  });
});

describe('server json repair & usage helpers', () => {
  it('parses markdown fenced JSON and repairs truncated JSON objects', () => {
    const fenced = '```json\n{"ok":true,"count":3}\n```';
    assert.deepEqual(safeJsonParse(fenced, { ok: false, count: 0 }), { ok: true, count: 3 });

    const truncated = '{"items":[{"id":"1","text":"a"},{"id":"2","text":"unfinished';
    const repaired = repairTruncatedJson(truncated);
    assert.ok(repaired);
    const parsed = JSON.parse(repaired);
    assert.equal(Array.isArray(parsed.items), true);
    assert.equal(parsed.items[0].id, '1');

    const withGarbageSuffix = '前言 {"title":"测试"} 尾注';
    assert.deepEqual(safeJsonParse(withGarbageSuffix, { title: '' }), { title: '测试' });

    assert.throws(
      () => safeJsonParse('完全无法解析的纯文本输出', { fallback: true }),
      /JSON/
    );
  });

  it('parses and merges OpenAI-compatible usage payloads', () => {
    const u1 = parseOpenAICompatUsage({
      prompt_tokens: 100,
      completion_tokens: 50,
      total_tokens: 150,
      completion_tokens_details: { reasoning_tokens: 20 },
    });
    assert.deepEqual(u1, {
      promptTokens: 100,
      completionTokens: 50,
      reasoningTokens: 20,
      totalTokens: 150,
    });
    assert.equal(parseOpenAICompatUsage({}), null);

    const merged = mergeUsagePayloads([
      u1 ?? undefined,
      { promptTokens: 40, completionTokens: 10 },
      undefined,
    ]);
    assert.deepEqual(merged, {
      promptTokens: 140,
      completionTokens: 60,
      reasoningTokens: 20,
      totalTokens: 200,
    });
  });
});

describe('polishQueueService helpers', () => {
  it('selects chapter IDs in reversed ranges and enforces cap limit', () => {
    const chapters = Array.from({ length: 25 }, (_, i) =>
      makeChapter(i + 1, { id: `ch-${i + 1}` })
    );
    const ids = selectChapterIdsInRange(chapters, 10, 5, 20);
    assert.deepEqual(ids, ['ch-5', 'ch-6', 'ch-7', 'ch-8', 'ch-9', 'ch-10']);

    const capped = selectChapterIdsInRange(chapters, 1, 25, 20);
    assert.equal(capped.length, 20);
  });

  it('builds fresh batch queues with source hashes and picks retry indices accurately', () => {
    const ch1 = makeChapter(1, { id: 'a1', content: '他不由得深吸一口气，眼中闪过一丝寒芒。' });
    const ch2 = makeChapter(2, { id: 'a2', content: '雨落在瓦片上。他推门走出去。' });
    const queue = createFreshBatchQueue([ch1, ch2], ['不由得', '深吸一口气'], 20);
    assert.equal(queue.length, 2);
    assert.equal(queue[0].sourceHash, computeTextHash(ch1.content));
    assert.equal(queue[0].status, 'pending');
    assert.equal(typeof queue[0].beforeTrace, 'number');

    const mixed = [
      { ...queue[0], status: 'applied' as const },
      { ...queue[1], status: 'error' as const },
      { ...queue[1], chapterId: 'a3', status: 'pending' as const },
    ];
    assert.deepEqual(getBatchTargetIndices(mixed, 'retry_failed'), [1]);
    assert.deepEqual(getBatchTargetIndices(mixed, 'resume_remaining'), [1, 2]);
  });

  it('reconciles batch and single write-back feedback for applied, stale, and missing chapters', () => {
    const queue = createFreshBatchQueue(
      [makeChapter(1, { id: 'q1' }), makeChapter(2, { id: 'q2' }), makeChapter(3, { id: 'q3' })],
      [],
      20
    ).map((item) => ({ ...item, status: 'done' as const, resultText: '新稿' }));

    const batchRes = reconcileBatchWriteBackQueue(queue, ['q1', 'q2', 'q3'], {
      appliedIds: ['q1'],
      staleIds: ['q2'],
      missingIds: ['q3'],
    });
    assert.equal(batchRes.conflictCount, 2);
    assert.deepEqual(batchRes.appliedIds, ['q1']);
    assert.equal(batchRes.nextQueue[0].status, 'applied');
    assert.equal(batchRes.nextQueue[1].status, 'done');
    assert.ok(batchRes.nextQueue[1].errorMsg);
    assert.equal(batchRes.nextQueue[2].status, 'error');

    const singleStale = reconcileSingleWriteBackItem(queue, 'q2', {
      appliedIds: [],
      staleIds: ['q2'],
      missingIds: [],
    });
    assert.equal(singleStale.outcome, 'stale');
    assert.equal(singleStale.nextQueue[1].status, 'done');
    assert.ok(singleStale.nextQueue[1].errorMsg);
  });
});

describe('creationWizardService helpers', () => {
  const samplePitch: ProjectPitch = {
    titles: ['审计仙朝', '账本证道'],
    categoryLine: '玄幻脑洞 · 商战',
    tags: ['智斗', '系统'],
    goldenSynopsis: '穿越后靠审计账本破局。',
    goldenFinger: '因果审计簿',
    coreConflict: '宗门贪腐危机',
    worldRules: '灵石守恒',
    powerHierarchy: '炼气->筑基',
    protagonistAppearance: '青衫',
    protagonistIdentity: '落魄账房',
    upgradePath: '外门审计到执律仙尊',
    styleStandard: {
      narrative: '第三人称',
      sentenceStyle: '干脆短句',
      dialogueRatio: '40%',
      twistDensity: '每章一钩子',
    },
    openingHook: '宗门账房查出三千灵石亏空。',
    initialBibleEntries: [
      { category: 'character', name: '周账房', description: '主角', status: '活跃' },
    ],
  };

  it('manages single and multi-book reference selection limits cleanly', () => {
    const baseBook = { title: '参考书A', genre: '玄幻', traits: '节奏快', excerpt: '片段', weight: 50 };
    const single = addBookToSelectionList(
      [{ ...baseBook, id: 'old', isPrimary: true, weight: 100 }],
      { ...baseBook, title: '参考书B' },
      1
    );
    assert.equal(single.length, 1);
    assert.equal(single[0].title, '参考书B');
    assert.equal(single[0].isPrimary, true);

    let limitHit = 0;
    let list = addBookToSelectionList([], { ...baseBook, title: '书1' }, 2, () => {
      limitHit += 1;
    });
    list = addBookToSelectionList(list, { ...baseBook, title: '书2' }, 2, () => {
      limitHit += 1;
    });
    list = addBookToSelectionList(list, { ...baseBook, title: '书3' }, 2, () => {
      limitHit += 1;
    });
    assert.equal(list.length, 2);
    assert.equal(limitHit, 1);

    // Toggling existing title removes it
    list = addBookToSelectionList(list, { ...baseBook, title: '书1' }, 2);
    assert.equal(list.length, 1);
    assert.equal(list[0].title, '书2');
  });

  it('filters reference cards by category and search query', () => {
    const cards: ReferenceCard[] = [
      {
        id: 'u1',
        title: '自建怪谈卡',
        channel: '男频',
        genre: '悬疑',
        traits: '压迫感强',
        excerpt: '规则一',
        source: 'manual',
        updatedAt: 1,
      },
      {
        id: 'b1',
        title: '内置女频卡',
        channel: '女频',
        genre: '言情',
        traits: '拉扯感足',
        excerpt: '片段',
        source: 'builtin',
        updatedAt: 0,
      },
    ];
    assert.deepEqual(
      filterReferenceCards(cards, '我的参考库', '').map((c) => c.id),
      ['u1']
    );
    assert.deepEqual(
      filterReferenceCards(cards, '女频', '拉扯').map((c) => c.id),
      ['b1']
    );
  });

  it('builds style fusion card and novel payloads from pitch consistently', () => {
    const fusion = buildStyleFusionCardFromPitch({
      chosenTitle: '审计仙朝',
      books: [
        { id: 'r1', title: '大奉打更人', genre: '仙侠', traits: '群像', excerpt: 'x', isPrimary: true, weight: 60 },
      ],
      pitch: samplePitch,
      now: 12345,
    });
    assert.equal(fusion.name, '审计仙朝 · 熔炉配方');
    assert.equal(fusion.updatedAt, 12345);
    assert.match(fusion.promptDirective, /干脆短句/);

    const novel = buildNovelFromPitch({
      chosenTitle: '审计仙朝',
      workMode: 'long_novel',
      channel: '男频',
      genre: '玄幻脑洞',
      effectiveSubGenre: '修真商战',
      targetWordCountWan: 150,
      platform: '番茄爽文',
      tags: ['默认标签'],
      linkedFusionId: fusion.id,
      pitch: samplePitch,
      now: 12345,
    });
    assert.equal(novel.title, '审计仙朝');
    assert.equal(novel.fusionCardId, fusion.id);
    assert.equal(novel.volumes.length, 1);
    assert.equal(novel.volumes[0].chapters[0].outline, samplePitch.openingHook);
    assert.equal(novel.worldBible.length, 1);
    assert.equal(novel.worldBible[0].name, '周账房');
  });
});
