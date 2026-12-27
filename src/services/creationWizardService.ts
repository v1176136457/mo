import { SUDUGUU_TOP30_CARDS } from '../suduguuTop30';
import { REFERENCE_BOOK_PRESETS } from '../types';
import type {
  Novel,
  ProjectPitch,
  ReferenceBook,
  ReferenceCard,
  StyleFusionCard,
  WorkMode,
} from '../types';
import { uid } from '../utils';

export function mergeCombinedReferenceCards(userRefCards: ReferenceCard[]): ReferenceCard[] {
  return [
    ...userRefCards,
    ...SUDUGUU_TOP30_CARDS,
    ...REFERENCE_BOOK_PRESETS.map((p, idx) => ({
      id: `builtin-${idx}`,
      title: p.title,
      channel: p.channel,
      genre: p.genre,
      traits: p.traits,
      excerpt: p.excerpt,
      structureTags: p.structureTags,
      source: 'builtin' as const,
      sourceGroup: 'craft_preset' as const,
      updatedAt: 0,
    })),
  ];
}

export function filterReferenceCards(
  cards: ReferenceCard[],
  category: string,
  search: string
): ReferenceCard[] {
  const query = search.trim().toLowerCase();
  return cards.filter((b) => {
    if (category === '我的参考库' && b.source === 'builtin') return false;
    if (
      category !== '全部' &&
      category !== '我的参考库' &&
      b.channel !== category &&
      b.genre !== category
    ) {
      return false;
    }
    if (
      query &&
      !`${b.title} ${b.authorRef || ''} ${b.originalCategory || ''} ${b.genre} ${b.traits} ${(b.structureTags || []).join(' ')}`
        .toLowerCase()
        .includes(query)
    ) {
      return false;
    }
    return true;
  });
}

export function addBookToSelectionList(
  prev: ReferenceBook[],
  book: Omit<ReferenceBook, 'id'>,
  maxCount: number,
  onLimitReached?: (max: number) => void
): ReferenceBook[] {
  if (maxCount === 1) {
    return [{ ...book, id: uid('ref'), isPrimary: true, weight: 100 }];
  }
  if (prev.some((b) => b.title === book.title)) {
    return prev.filter((b) => b.title !== book.title);
  }
  if (prev.length >= maxCount) {
    onLimitReached?.(maxCount);
    return prev;
  }
  return [
    ...prev,
    {
      ...book,
      id: uid('ref'),
      isPrimary: prev.length === 0,
      weight: prev.length === 0 ? 50 : 35,
    },
  ];
}

export function buildStyleFusionCardFromPitch(input: {
  chosenTitle: string;
  books: ReferenceBook[];
  pitch: ProjectPitch;
  now?: number;
}): StyleFusionCard {
  const now = input.now ?? Date.now();
  const { chosenTitle, books, pitch } = input;
  return {
    id: uid('fusion'),
    name: `${chosenTitle} · 熔炉配方`,
    books,
    summary: `${pitch.categoryLine} 融合风格，参考 ${books.map((b) => b.title).join(' + ')}`,
    pacing: pitch.styleStandard.twistDensity,
    sentenceStyle: pitch.styleStandard.sentenceStyle,
    emotionalHook: pitch.coreConflict.slice(0, 120),
    characterTension: pitch.protagonistIdentity.slice(0, 120),
    conflictPattern: pitch.styleStandard.narrative,
    bannedCliches: ['不由得', '眼中闪过一丝', '空气仿佛凝固', '嘴角勾起一抹弧度', '深吸一口气'],
    promptDirective: `${pitch.styleStandard.narrative}；${pitch.styleStandard.sentenceStyle}；对话占比${pitch.styleStandard.dialogueRatio}；反转节奏：${pitch.styleStandard.twistDensity}`,
    updatedAt: now,
  };
}

export function buildNovelFromPitch(input: {
  chosenTitle: string;
  workMode: WorkMode;
  channel: '男频' | '女频';
  genre: string;
  effectiveSubGenre: string;
  targetWordCountWan: number;
  platform: string;
  tags: string[];
  linkedFusionId: string | null;
  pitch: ProjectPitch;
  now?: number;
}): Novel {
  const now = input.now ?? Date.now();
  const {
    chosenTitle,
    workMode,
    channel,
    genre,
    effectiveSubGenre,
    targetWordCountWan,
    platform,
    tags,
    linkedFusionId,
    pitch,
  } = input;

  return {
    id: uid('novel'),
    title: chosenTitle.trim() || pitch.titles?.[0] || '未命名新书',
    workMode,
    channel: channel === '女频' ? '女频' : '男频',
    categoryLine:
      pitch.categoryLine || `${genre}${effectiveSubGenre ? ` · ${effectiveSubGenre}` : ''}`,
    genres: [genre, ...(effectiveSubGenre ? [effectiveSubGenre] : [])].filter(Boolean),
    tags: pitch.tags?.length ? pitch.tags : tags,
    platform,
    targetWordCountWan,
    tagline: pitch.goldenSynopsis.slice(0, 80),
    synopsis: pitch.goldenSynopsis,
    goldenFinger: pitch.goldenFinger,
    coreConflict: pitch.coreConflict,
    worldRules: pitch.worldRules,
    powerHierarchy: pitch.powerHierarchy,
    protagonistProfile: {
      appearance: pitch.protagonistAppearance,
      identity: pitch.protagonistIdentity,
      upgradePath: pitch.upgradePath,
    },
    styleStandard: pitch.styleStandard,
    fusionCardId: linkedFusionId,
    masterOutline: '',
    volumes: [
      {
        id: uid('vol'),
        title: '第一卷',
        arc: pitch.openingHook,
        chapters: [
          {
            id: uid('ch'),
            chapterNumber: 1,
            title: '开篇第一章',
            outline: pitch.openingHook,
            content: '',
            summary: '',
            status: 'outline',
            updatedAt: now,
          },
        ],
      },
    ],
    worldBible: (pitch.initialBibleEntries || []).map((entry) => ({
      id: uid('wb'),
      category: entry.category || 'worldview',
      name: entry.name,
      description: entry.description,
      status: entry.status || '初始设定',
      firstChapter: 1,
      resolved: false,
      updatedAt: now,
    })),
    notes: [],
    updatedAt: now,
  };
}
