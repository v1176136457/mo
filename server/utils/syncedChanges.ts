export const PLATFORM_STYLE_GUIDE: Record<string, string> = {
  番茄爽文: '节奏明快、开篇即冲突、短段高频钩子、情绪起伏直接、信息密度高、每章末尾留强悬念或爽点预告。',
  起点厚重: '世界观扎实、人物动机立体、伏笔铺垫细腻、细节与氛围克制耐读、对话体现身份与城府。',
  飞卢快节奏: '极速推进、核心卖点直给、反差感强、对话干脆利落、避免冗余景物描写和心理独白。',
  七猫强情绪: '人物关系张力强、冲突具象化、情感共鸣直接、正邪与立场鲜明、读者代入感优先。',
  知乎短篇: '第一人称或贴近视角、开篇倒叙/强钩子、叙事克制冷静、转折出人意料、结尾余韵强。',
  通用网文: '叙事流畅自然、画面感清晰、节奏张弛有度、对话贴合人物性格、减少套话与空洞修饰。',
};

export const PLATFORM_RUBRIC_GUIDES: Record<string, { potential: string; compliance: string }> = {
  番茄: {
    potential:
      '侧重番茄免费阅读标准：黄金前三章留存、高概念书名与一句话卖点、直给情绪与强正反馈节奏、手机端短段爽感、持续追读钩子与长线完读转化。',
    compliance:
      '侧重番茄平台审核红线：严查涉政/敏感历史影射、血腥暴力细节、低俗擦边、违法犯罪教学、未成年不良引导、过度戾气仇恨及知名 IP 侵权命名。',
  },
  起点: {
    potential:
      '侧重起点付费阅读标准：世界观厚重感与自洽性、人物立体度与智商在线、升级体系与金手指限制清晰、长线卷级布局、商业化订阅续航与 IP 改编潜力。',
    compliance:
      '侧重起点平台审核红线：严查涉政与现实敏感事件映射、低俗色情描写、极端血腥/虐杀、历史虚无主义、违规宗教/迷信宣扬以及他人作品核心设定雷同。',
  },
  晋江: {
    potential:
      '侧重晋江文学城标准：人设辨识度与化学反应、情绪细腻度与张力、核心梗新颖度、文案吸引力、CP/群像关系推进节奏以及正向价值观与余韵。',
    compliance:
      '侧重晋江平台审核红线：严查脖颈以下敏感描写、强制爱/三观失范美化、未成年早恋不当描写、涉政/现实负面影射、自杀自残细节、抄袭融梗与敏感人名地名。',
  },
  七猫: {
    potential:
      '侧重七猫免费强情绪标准：开篇冲突爆点速度、痛点与反差情绪浓度、主角行动力与爽点兑现周期、下沉市场普适理解度、长连载稳定更新与拉新转化潜力。',
    compliance:
      '侧重七猫平台审核红线：严查涉政/军警司法不当刻画、色情低俗擦边、校园霸凌/家暴过度渲染、黑灰产/赌博诈骗细写、宗教民族敏感及恶意违背公序良俗。',
  },
};

export function normalizeDiagPlatform(raw: unknown): '番茄' | '起点' | '晋江' | '七猫' {
  const s = String(raw || '').trim();
  if (s === '起点' || s === '晋江' || s === '七猫') return s;
  return '番茄';
}

const VALID_CHANGE_TARGETS = new Set([
  'novel_field',
  'master_outline',
  'volume',
  'chapter',
  'world_bible',
]);
const VALID_NOVEL_FIELDS = new Set([
  'tagline',
  'synopsis',
  'goldenFinger',
  'coreConflict',
  'worldRules',
  'powerHierarchy',
  'protagonistIdentity',
  'upgradePath',
]);
const VALID_BIBLE_CATS = new Set([
  'worldview',
  'character',
  'foreshadow',
  'location',
  'item',
  'event',
]);

const DEPENDENCY_LEVEL_BY_TARGET: Record<
  'novel_field' | 'world_bible' | 'master_outline' | 'volume' | 'chapter',
  1 | 2 | 3 | 4 | 5
> = {
  novel_field: 1,
  world_bible: 2,
  master_outline: 3,
  volume: 4,
  chapter: 5,
};

export function sortChangesTopDown<
  T extends {
    target: 'novel_field' | 'world_bible' | 'master_outline' | 'volume' | 'chapter';
    chapterNumber?: number;
    volumeIndex?: number;
  }
>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const la = DEPENDENCY_LEVEL_BY_TARGET[a.target] ?? 9;
    const lb = DEPENDENCY_LEVEL_BY_TARGET[b.target] ?? 9;
    if (la !== lb) return la - lb;
    if (a.target === 'volume' && b.target === 'volume') {
      return (a.volumeIndex ?? 999) - (b.volumeIndex ?? 999);
    }
    if (a.target === 'chapter' && b.target === 'chapter') {
      return (a.chapterNumber ?? 9999) - (b.chapterNumber ?? 9999);
    }
    return 0;
  });
}

export function normalizeSyncedChanges(
  rawList: unknown,
  lookup: {
    novel?: Record<string, unknown>;
    volumes?: Array<{ id?: string; title?: string; arc?: string }>;
    chapters?: Array<{ id?: string; chapterNumber: number; title?: string; outline?: string; outlineHash?: string }>;
    worldBible?: Array<{ id?: string; category?: string; name?: string; description?: string }>;
  },
  idPrefix = `chg-${Date.now().toString(36)}`
) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (let idx = 0; idx < rawList.length && out.length < 48; idx++) {
    const raw = rawList[idx] as Record<string, unknown>;
    if (!raw || typeof raw !== 'object') continue;
    const target = VALID_CHANGE_TARGETS.has(String(raw.target))
      ? (String(raw.target) as 'novel_field' | 'master_outline' | 'volume' | 'chapter' | 'world_bible')
      : null;
    if (!target) continue;

    const actionRaw = String(raw.action || 'update');
    const action = (
      actionRaw === 'add' || actionRaw === 'section_replace' || actionRaw === 'flag_review'
        ? actionRaw
        : 'update'
    ) as 'update' | 'add' | 'section_replace' | 'flag_review';

    const afterValue = String(raw.afterValue ?? '').trim();
    if (!afterValue) continue;

    const extraRaw =
      raw.extraMeta && typeof raw.extraMeta === 'object'
        ? (raw.extraMeta as Record<string, unknown>)
        : undefined;

    let beforePreview = String(raw.beforePreview ?? '').trim();
    const novelField = VALID_NOVEL_FIELDS.has(String(raw.novelField))
      ? String(raw.novelField)
      : undefined;
    const sectionHeading = raw.sectionHeading ? String(raw.sectionHeading).trim() : undefined;
    const volumeIndex = Number.isFinite(Number(raw.volumeIndex))
      ? Math.max(1, Math.round(Number(raw.volumeIndex)))
      : undefined;
    const volumeTitle = raw.volumeTitle ? String(raw.volumeTitle).trim() : undefined;
    const chapterNumber = Number.isFinite(Number(raw.chapterNumber))
      ? Math.max(1, Math.round(Number(raw.chapterNumber)))
      : undefined;
    const chapterTitle = raw.chapterTitle ? String(raw.chapterTitle).trim() : undefined;
    const bibleCategory = VALID_BIBLE_CATS.has(String(raw.bibleCategory))
      ? String(raw.bibleCategory)
      : undefined;
    const bibleName = raw.bibleName ? String(raw.bibleName).trim() : undefined;
    const bibleAction =
      raw.bibleAction === 'add' || raw.bibleAction === 'resolve' ? raw.bibleAction : 'update';

    let chapterId = typeof raw.chapterId === 'string' && raw.chapterId.trim() ? raw.chapterId.trim() : undefined;
    let volumeId = typeof raw.volumeId === 'string' && raw.volumeId.trim() ? raw.volumeId.trim() : undefined;
    let bibleEntryId =
      typeof raw.bibleEntryId === 'string' && raw.bibleEntryId.trim() ? raw.bibleEntryId.trim() : undefined;
    let beforeHash =
      typeof raw.beforeHash === 'string' && raw.beforeHash.trim() ? raw.beforeHash.trim() : undefined;

    if (target === 'chapter' && chapterNumber && lookup.chapters && !chapterId) {
      const hits = lookup.chapters.filter((c) => c.chapterNumber === chapterNumber);
      if (hits.length === 1) {
        chapterId = hits[0].id;
        if (!beforeHash && hits[0].outlineHash) beforeHash = hits[0].outlineHash;
      }
    }
    if (target === 'volume' && volumeIndex && lookup.volumes?.[volumeIndex - 1] && !volumeId) {
      volumeId = lookup.volumes[volumeIndex - 1].id;
    }
    if (target === 'world_bible' && bibleName && lookup.worldBible && !bibleEntryId) {
      const hits = lookup.worldBible.filter(
        (b) => (!bibleCategory || b.category === bibleCategory) && b.name === bibleName
      );
      if (hits.length === 1) {
        bibleEntryId = hits[0].id;
      }
    }

    if (!beforePreview) {
      if (target === 'novel_field' && novelField && lookup.novel) {
        const mappedVal =
          novelField === 'protagonistIdentity'
            ? (lookup.novel.protagonistIdentity as string)
            : novelField === 'upgradePath'
              ? (lookup.novel.upgradePath as string)
              : (lookup.novel[novelField] as string);
        beforePreview = String(mappedVal || '（当前为空）').slice(0, 260);
      } else if (target === 'chapter' && chapterNumber && lookup.chapters) {
        const foundCh = chapterId
          ? lookup.chapters.find((c) => c.id === chapterId)
          : lookup.chapters.find((c) => c.chapterNumber === chapterNumber);
        beforePreview = foundCh ? String(foundCh.outline || '（本章暂无细纲）').slice(0, 260) : '（将新建章节细纲）';
      } else if (target === 'volume' && volumeIndex && lookup.volumes?.[volumeIndex - 1]) {
        beforePreview = String(lookup.volumes[volumeIndex - 1].arc || '（本卷暂无卷纲）').slice(0, 260);
      } else if (target === 'world_bible' && bibleName && lookup.worldBible) {
        const foundBb = bibleEntryId
          ? lookup.worldBible.find((b) => b.id === bibleEntryId)
          : lookup.worldBible.find(
              (b) => (!bibleCategory || b.category === bibleCategory) && b.name === bibleName
            );
        beforePreview = foundBb ? String(foundBb.description || '').slice(0, 260) : '（将新增设定条目）';
      } else if (target === 'master_outline' && lookup.novel?.masterOutlineExcerpt) {
        beforePreview = String(lookup.novel.masterOutlineExcerpt).slice(0, 260);
      }
    }

    const severityRaw = String(raw.severity || '');
    const severity =
      severityRaw === 'critical' || severityRaw === 'important' || severityRaw === 'polish'
        ? severityRaw
        : 'important';

    const depLevel = DEPENDENCY_LEVEL_BY_TARGET[target];
    const upstreamTrigger = raw.upstreamTrigger ? String(raw.upstreamTrigger).trim().slice(0, 140) : undefined;
    const downstreamImpacts = Array.isArray(raw.downstreamImpacts)
      ? raw.downstreamImpacts
          .map((x) => String(x || '').trim())
          .filter(Boolean)
          .slice(0, 10)
      : undefined;

    const cleanExtra: Record<string, unknown> = {};
    if (extraRaw) {
      if (extraRaw.functionTag) cleanExtra.functionTag = String(extraRaw.functionTag).trim().slice(0, 40);
      if (extraRaw.payoff) cleanExtra.payoff = String(extraRaw.payoff).trim().slice(0, 120);
      if (extraRaw.hookType) cleanExtra.hookType = String(extraRaw.hookType).trim().slice(0, 30);
      if (extraRaw.hookNote) cleanExtra.hookNote = String(extraRaw.hookNote).trim().slice(0, 160);
      if (extraRaw.trackerReadout) cleanExtra.trackerReadout = String(extraRaw.trackerReadout).trim().slice(0, 120);
      if (Array.isArray(extraRaw.foreshadowRefs) && extraRaw.foreshadowRefs.length > 0) {
        cleanExtra.foreshadowRefs = extraRaw.foreshadowRefs.map((x) => String(x || '').trim()).filter(Boolean);
      }
      if (extraRaw.summary) cleanExtra.summary = String(extraRaw.summary).trim().slice(0, 260);
      if (Number.isFinite(Number(extraRaw.firstChapter))) {
        cleanExtra.firstChapter = Math.max(1, Math.round(Number(extraRaw.firstChapter)));
      }
      if (extraRaw.targetPayoff) cleanExtra.targetPayoff = String(extraRaw.targetPayoff).trim().slice(0, 120);
      if (extraRaw.statusLabel) cleanExtra.statusLabel = String(extraRaw.statusLabel).trim().slice(0, 40);
      if (extraRaw.proseInstruction) cleanExtra.proseInstruction = String(extraRaw.proseInstruction).trim().slice(0, 400);
    }

    out.push({
      id: `${idPrefix}-${idx}`,
      target,
      action,
      title: String(raw.title || '联动修订项').trim().slice(0, 80),
      reason: String(raw.reason || '').trim().slice(0, 260),
      severity,
      dependencyLevel: depLevel,
      ...(chapterId ? { chapterId } : {}),
      ...(volumeId ? { volumeId } : {}),
      ...(bibleEntryId ? { bibleEntryId } : {}),
      ...(beforeHash ? { beforeHash } : {}),
      ...(upstreamTrigger ? { upstreamTrigger } : {}),
      ...(downstreamImpacts && downstreamImpacts.length > 0 ? { downstreamImpacts } : {}),
      ...(novelField ? { novelField } : {}),
      ...(sectionHeading ? { sectionHeading } : {}),
      ...(volumeIndex ? { volumeIndex } : {}),
      ...(volumeTitle ? { volumeTitle } : {}),
      ...(chapterNumber ? { chapterNumber } : {}),
      ...(chapterTitle ? { chapterTitle } : {}),
      ...(bibleCategory ? { bibleCategory } : {}),
      ...(bibleName ? { bibleName } : {}),
      ...(target === 'world_bible' ? { bibleAction } : {}),
      beforePreview: beforePreview.slice(0, 320),
      afterValue,
      ...(Object.keys(cleanExtra).length > 0 ? { extraMeta: cleanExtra } : {}),
    });
  }
  return sortChangesTopDown(out);
}

export const SYNCED_CHANGE_JSON_SCHEMA = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      target: {
        type: 'string',
        enum: ['novel_field', 'world_bible', 'master_outline', 'volume', 'chapter'],
      },
      action: { type: 'string', enum: ['update', 'add', 'section_replace', 'flag_review'] },
      severity: { type: 'string', enum: ['critical', 'important', 'polish'] },
      dependencyLevel: { type: 'integer' },
      upstreamTrigger: { type: 'string' },
      downstreamImpacts: { type: 'array', items: { type: 'string' } },
      title: { type: 'string' },
      reason: { type: 'string' },
      novelField: { type: 'string' },
      sectionHeading: { type: 'string' },
      volumeIndex: { type: 'integer' },
      volumeTitle: { type: 'string' },
      chapterNumber: { type: 'integer' },
      chapterTitle: { type: 'string' },
      bibleCategory: {
        type: 'string',
        enum: ['worldview', 'character', 'foreshadow', 'location', 'item', 'event'],
      },
      bibleName: { type: 'string' },
      bibleAction: { type: 'string', enum: ['add', 'update', 'resolve'] },
      beforePreview: { type: 'string' },
      afterValue: { type: 'string' },
      extraMeta: { type: 'object' },
    },
    required: ['target', 'action', 'title', 'reason', 'afterValue'],
  },
};
