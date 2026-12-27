import type { Chapter, Novel, Volume, WorldBibleEntry } from '../src/types';

export function makeTestChapter(num: number, overrides: Partial<Chapter> = {}): Chapter {
  return {
    id: `ch-${num}-${overrides.id ? '' : 'std'}`.replace(/-$/, ''),
    chapterNumber: num,
    title: `第${num}章风云起`,
    outline: `【核心事件】第${num}章主角推动主线突破，获得阶段筹码。\n【爽点落点】以弱胜强反击。\n【主钩类型】危机：新的对手逼近`,
    content: `第${num}章正文开始。林玄站在山门石阶前，掌心握着破界符，低头看向名册上多出的那一行朱批。`,
    summary: `第${num}章：林玄应对风波并推进主线。`,
    status: 'draft',
    updatedAt: 1_700_000_000_000 + num * 1000,
    ...overrides,
  };
}

export function makeTestNovel(chapterCount = 3, overrides: Partial<Novel> = {}): Novel {
  const chapters: Chapter[] = [];
  for (let i = 1; i <= chapterCount; i++) {
    chapters.push(makeTestChapter(i, { id: `ch-${i}` }));
  }
  const volumeSize = Math.max(1, Math.ceil(chapterCount / 2));
  const volumes: Volume[] =
    chapterCount <= 3
      ? [
          {
            id: 'vol-1',
            title: '第一卷：山门立威',
            arc: '外门试炼破局',
            chapters: chapters.slice(0, Math.min(2, chapters.length)),
          },
          ...(chapters.length > 2
            ? [
                {
                  id: 'vol-2',
                  title: '第二卷：秘境风云',
                  arc: '秘境夺宝与因果清算',
                  chapters: chapters.slice(2),
                },
              ]
            : []),
        ]
      : [
          {
            id: 'vol-1',
            title: '第一卷：初入宗门',
            arc: '起步积蓄',
            chapters: chapters.slice(0, volumeSize),
          },
          {
            id: 'vol-2',
            title: '第二卷：风起青萍',
            arc: '破局立威',
            chapters: chapters.slice(volumeSize),
          },
        ];

  const worldBible: WorldBibleEntry[] = [
    {
      id: 'wb-char-1',
      category: 'character',
      name: '林玄',
      description: '外门执事弟子，冷静隐忍，擅长用规则反制对手。',
      status: '活跃',
      updatedAt: 1_700_000_000_000,
    },
    {
      id: 'wb-item-1',
      category: 'item',
      name: '破界符',
      description: '一次性空间遁逃符箓。',
      status: '在手',
      updatedAt: 1_700_000_000_000,
    },
    {
      id: 'wb-fore-1',
      category: 'foreshadow',
      name: '青铜残印',
      description: '主角袖中暗藏的青铜残印与禁地古碑呼应。',
      status: '待回收',
      firstChapter: 1,
      targetPayoff: '第20章开启禁地',
      resolved: false,
      updatedAt: 1_700_000_000_000,
    },
  ];

  return {
    id: overrides.id || `novel-fixture-${chapterCount}`,
    title: overrides.title || `测试工程作品-${chapterCount}章`,
    workMode: 'long_novel',
    channel: '男频',
    categoryLine: '玄幻脑洞',
    genres: ['东方玄幻'],
    tags: ['规则', '智斗'],
    platform: '起点厚重',
    targetWordCountWan: 150,
    tagline: '以账本与契约逆斩宿命。',
    synopsis: '外门账房弟子林玄凭残缺账册追查宗门亏空，掀翻幕后黑手。',
    goldenFinger: '因果账簿：可追溯灵石与誓言违约代价。',
    coreConflict: '外门清查派与幕后长老利益集团的死斗。',
    worldRules: '凡立天道契约者，违约必受反噬，高阶修士不可直接跨阶抹杀持契者。',
    powerHierarchy: '炼气 -> 筑基 -> 金丹 -> 元婴',
    protagonistProfile: {
      appearance: '青衫配旧铜算盘',
      identity: '外门审计执事',
      upgradePath: '外门执事 -> 内门执律 -> 巡天监主',
    },
    styleStandard: {
      narrative: '第三人称限知',
      sentenceStyle: '克制短句、重微动作与博弈对话',
      dialogueRatio: '35%',
      twistDensity: '每三章一次信息反转',
    },
    fusionCardId: null,
    masterOutline: '# 第一卷：初入宗门\n\n第1-30章清查外门。\n\n## 第二卷：风起青萍\n\n深入秘境追查古碑真相。',
    volumes,
    worldBible,
    notes: [{ id: 'note-1', title: '节奏锚点', content: '确保主角每次破局均有契约依据。', updatedAt: 1_700_000_000_000 }],
    updatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

/** 125k+ / 155k+ char oversized chapter fixture */
export function makeOversizedChapterNovel(proseChars = 128_000, volumeCount = 2): Novel {
  const unit = '山风掠过青瓦，林玄提笔核对灵石账簿。';
  const longProse = unit.repeat(Math.ceil(proseChars / unit.length)).slice(0, proseChars);
  const longOutline = '核心事件推演节点，涉及宗门暗线伏笔与反杀伏线。'.repeat(400);
  const volumes: Volume[] = [];
  for (let v = 1; v <= volumeCount; v++) {
    volumes.push({
      id: `vol-${v}`,
      title: `第${v}卷：边界压测卷`,
      arc: `第${v}卷卷纲`,
      chapters:
        v === 1
          ? [
              makeTestChapter(1, {
                id: 'ch-oversized-1',
                content: longProse,
                outline: longOutline,
              }),
            ]
          : [makeTestChapter(v, { id: `ch-vol-${v}` })],
    });
  }
  return makeTestNovel(2, {
    id: `novel-oversized-${proseChars}-${volumeCount}`,
    title: '超限压力测试作品',
    masterOutline: '全书总纲主线冲突及十卷结构脉络。'.repeat(2800),
    volumes,
  });
}

/** Fixture with same-name WorldBibleEntry in different categories & duplicate chapter numbers */
export function makeCollisionFixtureNovel(): Novel {
  return makeTestNovel(2, {
    id: 'novel-collision',
    volumes: [
      {
        id: 'vol-a',
        title: '第一卷：南域风起',
        arc: '初章',
        chapters: [
          makeTestChapter(1, { id: 'ch-v1-1', title: '寒夜赴约' }),
          makeTestChapter(2, { id: 'ch-v1-2', title: '账簿疑云' }),
        ],
      },
      {
        id: 'vol-b',
        title: '第二卷：北境残阳',
        arc: '二卷',
        chapters: [
          makeTestChapter(1, { id: 'ch-v2-1', title: '雪城重逢' }),
        ],
      },
    ],
    worldBible: [
      {
        id: 'wb-item-jade',
        category: 'item',
        name: '青冥',
        description: '古剑，剑身刻有镇魂纹。',
        status: '在主角手中',
        updatedAt: 1000,
      },
      {
        id: 'wb-char-jade',
        category: 'character',
        name: '青冥',
        description: '北境剑阁隐世长老，性格孤冷。',
        status: '活跃',
        updatedAt: 1000,
      },
      {
        id: 'wb-loc-city',
        category: 'location',
        name: '落星城',
        description: '边境黑市枢纽。',
        status: '活跃',
        updatedAt: 1000,
      },
    ],
  });
}

/** Seeded defect fixture covering character conflict, timeline error, unclosed foreshadowing, rule conflict & repetition */
export function makeSeededDefectsNovel(): Novel {
  const chapters: Chapter[] = Array.from({ length: 16 }, (_, idx) => {
    const num = idx + 1;
    if (num === 2) {
      return makeTestChapter(2, {
        id: 'ch-def-2',
        outline: '- **【类型】**：冲突升级\n- **【核心事件】**：林玄重伤垂死后躲入寒潭，师妹苏瑶在南域断崖失踪，【埋F1】青铜断剑沉入潭底。',
        content: '林玄左臂骨折，只能用右手握剑，随手将断剑沉入潭底，此时师妹苏瑶已独自失踪于南域断崖。',
        summary: '林玄左臂重伤，断剑沉潭，苏瑶失踪。',
      });
    }
    if (num === 5) {
      return makeTestChapter(5, {
        id: 'ch-def-5',
        outline: '- **【类型】**：打脸高潮\n- **【核心事件】**：炼气二层外门弟子当场随手秒杀元婴老祖，打破高阶不可跨阶常识。',
        content: '林玄左手挥剑如风，顺手取出昨日已被焚毁的玄铁令喝退众人；随后师妹苏瑶笑着从门外走进客栈递茶。',
        summary: '林玄左手挥剑，玄铁令现世，苏瑶毫无交代现身。',
      });
    }
    if (num === 10) {
      return makeTestChapter(10, {
        id: 'ch-def-10',
        outline: '- **【类型】**：过渡\n- **【核心事件】**：继续在城中搜集情报。',
        content: '两天前还在秋风落叶的十月，转眼到了盛夏酷暑；主角再次重复第3章拍卖会打脸套路。',
        summary: '季节倒流至盛夏，再次拍卖会打脸。',
      });
    }
    return makeTestChapter(num, {
      id: `ch-def-${num}`,
      outline: `- **【核心事件】**：第${num}章常规调查。`,
      content: `第${num}章林玄在落星城查探线索。`,
    });
  });

  return makeTestNovel(16, {
    id: 'novel-seeded-defects',
    title: '缺陷探测基准样书',
    volumes: [
      { id: 'vol-d1', title: '第一卷', arc: '第一卷探案', chapters: chapters.slice(0, 8) },
      { id: 'vol-d2', title: '第二卷', arc: '第二卷反转', chapters: chapters.slice(8) },
    ],
    worldBible: [
      {
        id: 'wb-f-open',
        category: 'foreshadow',
        name: '青铜断剑去向',
        description: '第2章沉入寒潭的青铜断剑蕴含禁制。',
        status: '待回收',
        firstChapter: 2,
        targetPayoff: '第8章秘境开启前必须取出',
        resolved: false,
        updatedAt: 1000,
      },
      {
        id: 'wb-char-suyao',
        category: 'character',
        name: '苏瑶',
        description: '女主师妹，第2章于南域失踪。',
        status: '失踪待救',
        firstChapter: 2,
        updatedAt: 1000,
      },
      {
        id: 'wb-item-dup1',
        category: 'item',
        name: '玄铁令',
        description: '外门通行令牌。',
        status: '在手',
        updatedAt: 1000,
      },
      {
        id: 'wb-char-dup2',
        category: 'character',
        name: '玄铁令',
        description: '地下情报组织神秘代号人物。',
        status: '活跃',
        updatedAt: 1000,
      },
    ],
  });
}
