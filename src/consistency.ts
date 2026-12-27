import { BIBLE_CATEGORY_LABEL, BibleCategory, KnowledgeSourceType, Novel, WorldBibleEntry } from './types';
import { countWords, getNovelChapters } from './utils';
import { computeChapterContentHash } from './versioning';

export type ForeshadowRisk = 'overdue' | 'dormant' | 'unmarked_payoff' | 'resolved' | 'healthy';

export interface ForeshadowAuditItem {
  entry: WorldBibleEntry;
  plantedChapter: number;
  latestMentionChapter: number | null;
  mentionCount: number;
  gapSinceLatest: number;
  targetChapterNum: number | null;
  risk: ForeshadowRisk;
  riskLabel: string;
  note: string;
}

export interface EntityAppearanceItem {
  entry: WorldBibleEntry;
  categoryLabel: string;
  chaptersAppeared: number[];
  firstAppearedChapter: number | null;
  lastAppearedChapter: number | null;
  totalOccurrences: number;
  gapFromLatest: number;
  status: 'never' | 'dormant' | 'active';
}

export interface ChapterHealthIssue {
  chapterId: string;
  chapterNumber: number;
  title: string;
  wordCount: number;
  issueType: 'missing_summary' | 'too_short' | 'too_long';
  label: string;
  detail: string;
}

export interface LocalConsistencyReport {
  totalChapters: number;
  writtenChapters: number;
  latestChapterNumber: number;
  avgWrittenWords: number;
  foreshadowItems: ForeshadowAuditItem[];
  entityAppearances: EntityAppearanceItem[];
  chapterIssues: ChapterHealthIssue[];
  stats: {
    openForeshadowCount: number;
    atRiskForeshadowCount: number;
    neverAppearedEntityCount: number;
    dormantEntityCount: number;
    missingSummaryCount: number;
  };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildSearchTokens(entry: WorldBibleEntry): string[] {
  const raw = (entry.name || '').trim();
  if (!raw) return [];
  const tokens = new Set<string>();
  tokens.add(raw);
  // Split parenthetical or alias separators like "林砚（砚哥）" or "黑市/鬼市"
  for (const part of raw.split(/[（()）\/、·\s]+/)) {
    const cleaned = part.trim();
    if (cleaned.length >= 2) tokens.add(cleaned);
  }
  return Array.from(tokens);
}

function countOccurrences(haystack: string, tokens: string[]): number {
  if (!haystack || tokens.length === 0) return 0;
  let total = 0;
  for (const token of tokens) {
    if (token.length < 2) continue;
    try {
      const re = new RegExp(escapeRegExp(token), 'g');
      const matches = haystack.match(re);
      if (matches) total += matches.length;
    } catch {
      if (haystack.includes(token)) total += 1;
    }
  }
  return total;
}

function parseTargetChapter(text?: string): number | null {
  if (!text) return null;
  const m = text.match(/第\s*(\d{1,5})\s*章/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 1 ? n : null;
}

const PAYOFF_HINT_PATTERN = /(真相|揭开|揭露|兑现|应验|回收|原来是|终于明白|谜底|水落石出)/;

export function runLocalConsistencyAudit(novel: Novel): LocalConsistencyReport {
  const chapters = getNovelChapters(novel)
    .slice()
    .sort((a, b) => a.chapterNumber - b.chapterNumber);

  const writtenChapters = chapters.filter((c) => countWords(c.content) > 0);
  const latestChapterNumber =
    writtenChapters.length > 0
      ? writtenChapters[writtenChapters.length - 1].chapterNumber
      : chapters.length > 0
        ? chapters[chapters.length - 1].chapterNumber
        : 0;

  const avgWrittenWords =
    writtenChapters.length > 0
      ? Math.round(
          writtenChapters.reduce((sum, c) => sum + countWords(c.content), 0) /
            writtenChapters.length
        )
      : 0;

  const chapterTexts = chapters.map((ch) => ({
    ch,
    wordCount: countWords(ch.content),
    fullText: `${ch.title}\n${ch.content || ''}\n${ch.summary || ''}`,
  }));

  // 1. Foreshadow lifecycle audit
  const foreshadowEntries = novel.worldBible.filter((e) => e.category === 'foreshadow');
  const foreshadowItems: ForeshadowAuditItem[] = foreshadowEntries.map((entry) => {
    const plantedChapter = Math.max(1, entry.firstChapter || 1);
    const targetChapterNum = parseTargetChapter(entry.targetPayoff);
    const tokens = buildSearchTokens(entry);

    let mentionCount = 0;
    let latestMentionChapter: number | null = null;
    let payoffHintChapter: number | null = null;

    for (const item of chapterTexts) {
      if (item.wordCount === 0 && !item.ch.summary.trim()) continue;
      const hits = countOccurrences(item.fullText, tokens);
      if (hits > 0) {
        mentionCount += hits;
        latestMentionChapter = item.ch.chapterNumber;
        if (
          !entry.resolved &&
          item.ch.chapterNumber > plantedChapter &&
          PAYOFF_HINT_PATTERN.test(item.fullText)
        ) {
          payoffHintChapter = item.ch.chapterNumber;
        }
      }
    }

    const anchorChapter = latestMentionChapter ?? plantedChapter;
    const gapSinceLatest = Math.max(0, latestChapterNumber - anchorChapter);

    if (entry.resolved) {
      return {
        entry,
        plantedChapter,
        latestMentionChapter,
        mentionCount,
        gapSinceLatest,
        targetChapterNum,
        risk: 'resolved',
        riskLabel: '已回收',
        note: latestMentionChapter
          ? `末次出现于第 ${latestMentionChapter} 章`
          : '已手动标为回收',
      };
    }

    if (targetChapterNum !== null && latestChapterNumber >= targetChapterNum) {
      return {
        entry,
        plantedChapter,
        latestMentionChapter,
        mentionCount,
        gapSinceLatest,
        targetChapterNum,
        risk: 'overdue',
        riskLabel: '超期未收',
        note: `原定第 ${targetChapterNum} 章回收，当前已推进至第 ${latestChapterNumber} 章`,
      };
    }

    if (payoffHintChapter !== null) {
      return {
        entry,
        plantedChapter,
        latestMentionChapter,
        mentionCount,
        gapSinceLatest,
        targetChapterNum,
        risk: 'unmarked_payoff',
        riskLabel: '疑似已回收',
        note: `第 ${payoffHintChapter} 章正文出现关联揭晓词，但台账仍为待回收`,
      };
    }

    const dormantThreshold = writtenChapters.length >= 10 ? 8 : 5;
    if (latestChapterNumber > plantedChapter && gapSinceLatest >= dormantThreshold) {
      return {
        entry,
        plantedChapter,
        latestMentionChapter,
        mentionCount,
        gapSinceLatest,
        targetChapterNum,
        risk: 'dormant',
        riskLabel: '长期未提及',
        note: latestMentionChapter
          ? `距第 ${latestMentionChapter} 章提及已跨越 ${gapSinceLatest} 章`
          : `自第 ${plantedChapter} 章埋设后正文尚未再次呼应（间隔 ${gapSinceLatest} 章）`,
      };
    }

    return {
      entry,
      plantedChapter,
      latestMentionChapter,
      mentionCount,
      gapSinceLatest,
      targetChapterNum,
      risk: 'healthy',
      riskLabel: '推进中',
      note: latestMentionChapter
        ? `末次呼应于第 ${latestMentionChapter} 章（共提及 ${mentionCount} 次）`
        : '刚埋设或暂无正文扫描记录',
    };
  });

  const riskOrder: Record<ForeshadowRisk, number> = {
    overdue: 0,
    unmarked_payoff: 1,
    dormant: 2,
    healthy: 3,
    resolved: 4,
  };
  foreshadowItems.sort(
    (a, b) => riskOrder[a.risk] - riskOrder[b.risk] || b.gapSinceLatest - a.gapSinceLatest
  );

  // 2. Non-foreshadow worldBible entity appearance map
  const nonForeshadowEntries = novel.worldBible.filter((e) => e.category !== 'foreshadow');
  const entityAppearances: EntityAppearanceItem[] = nonForeshadowEntries.map((entry) => {
    const tokens = buildSearchTokens(entry);
    const chaptersAppeared: number[] = [];
    let totalOccurrences = 0;

    for (const item of chapterTexts) {
      if (item.wordCount === 0) continue;
      const hits = countOccurrences(item.fullText, tokens);
      if (hits > 0) {
        chaptersAppeared.push(item.ch.chapterNumber);
        totalOccurrences += hits;
      }
    }

    const firstAppearedChapter = chaptersAppeared.length > 0 ? chaptersAppeared[0] : null;
    const lastAppearedChapter =
      chaptersAppeared.length > 0 ? chaptersAppeared[chaptersAppeared.length - 1] : null;
    const gapFromLatest =
      lastAppearedChapter !== null ? Math.max(0, latestChapterNumber - lastAppearedChapter) : 0;

    let status: EntityAppearanceItem['status'] = 'active';
    if (writtenChapters.length > 0 && chaptersAppeared.length === 0) {
      status = 'never';
    } else if (
      (entry.category === 'character' || entry.category === 'item') &&
      lastAppearedChapter !== null &&
      writtenChapters.length >= 6 &&
      gapFromLatest >= 8
    ) {
      status = 'dormant';
    }

    return {
      entry,
      categoryLabel: BIBLE_CATEGORY_LABEL[entry.category as BibleCategory] || entry.category,
      chaptersAppeared,
      firstAppearedChapter,
      lastAppearedChapter,
      totalOccurrences,
      gapFromLatest,
      status,
    };
  });

  const entityStatusOrder: Record<EntityAppearanceItem['status'], number> = {
    never: 0,
    dormant: 1,
    active: 2,
  };
  entityAppearances.sort(
    (a, b) =>
      entityStatusOrder[a.status] - entityStatusOrder[b.status] ||
      b.gapFromLatest - a.gapFromLatest ||
      b.totalOccurrences - a.totalOccurrences
  );

  // 3. Chapter health issues (missing summaries + word count outliers)
  const chapterIssues: ChapterHealthIssue[] = [];
  for (const item of chapterTexts) {
    if (item.wordCount === 0) continue;
    if (!item.ch.summary || item.ch.summary.trim().length < 10) {
      chapterIssues.push({
        chapterId: item.ch.id,
        chapterNumber: item.ch.chapterNumber,
        title: item.ch.title,
        wordCount: item.wordCount,
        issueType: 'missing_summary',
        label: '缺失摘要',
        detail: '尚未生成章摘要，可能削弱后续章节与长线体检的记忆衔接。',
      });
    }
    if (writtenChapters.length >= 3 && avgWrittenWords >= 800) {
      if (item.wordCount < avgWrittenWords * 0.45) {
        chapterIssues.push({
          chapterId: item.ch.id,
          chapterNumber: item.ch.chapterNumber,
          title: item.ch.title,
          wordCount: item.wordCount,
          issueType: 'too_short',
          label: '字数偏短',
          detail: `本章 ${item.wordCount} 字，显著低于均篇 ${avgWrittenWords} 字。`,
        });
      } else if (item.wordCount > avgWrittenWords * 1.75) {
        chapterIssues.push({
          chapterId: item.ch.id,
          chapterNumber: item.ch.chapterNumber,
          title: item.ch.title,
          wordCount: item.wordCount,
          issueType: 'too_long',
          label: '字数偏长',
          detail: `本章 ${item.wordCount} 字，显著高于均篇 ${avgWrittenWords} 字，建议拆章或控字精简。`,
        });
      }
    }
  }

  return {
    totalChapters: chapters.length,
    writtenChapters: writtenChapters.length,
    latestChapterNumber,
    avgWrittenWords,
    foreshadowItems,
    entityAppearances,
    chapterIssues,
    stats: {
      openForeshadowCount: foreshadowItems.filter((i) => i.risk !== 'resolved').length,
      atRiskForeshadowCount: foreshadowItems.filter(
        (i) => i.risk === 'overdue' || i.risk === 'dormant' || i.risk === 'unmarked_payoff'
      ).length,
      neverAppearedEntityCount: entityAppearances.filter((e) => e.status === 'never').length,
      dormantEntityCount: entityAppearances.filter((e) => e.status === 'dormant').length,
      missingSummaryCount: chapterIssues.filter((i) => i.issueType === 'missing_summary').length,
    },
  };
}

export type KnowledgeProvenance = KnowledgeSourceType;

export const KNOWLEDGE_PROVENANCE_LABEL: Record<KnowledgeProvenance, string> = {
  author_setting: '作者手写定案',
  prose_fact: '正文客观核实',
  ai_inferred: 'AI推演抽取',
  unverified: '待作者核验',
};

export type KnowledgeRelationType =
  | 'participates_in'
  | 'foreshadows'
  | 'pays_off'
  | 'contradicts'
  | 'located_at'
  | 'owns';

export const KNOWLEDGE_RELATION_LABEL: Record<KnowledgeRelationType, string> = {
  participates_in: '参与事件',
  foreshadows: '埋设伏笔',
  pays_off: '兑现回收',
  contradicts: '存在冲突',
  located_at: '现身地点',
  owns: '持有/关联物品',
};

export interface KnowledgeRelationEdge {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceCategory: BibleCategory;
  targetName: string;
  targetId?: string;
  targetCategory?: BibleCategory;
  relationType: KnowledgeRelationType;
  relationLabel: string;
  chapterNumbers: number[];
  provenance: KnowledgeProvenance;
  evidence: string;
}

export type KnowledgeConflictKind =
  | 'same_name_cross_category'
  | 'foreshadow_overdue_or_unclosed'
  | 'causality_inversion'
  | 'stale_chapter_index';

export const KNOWLEDGE_CONFLICT_KIND_LABEL: Record<KnowledgeConflictKind, string> = {
  same_name_cross_category: '同名跨类/重名条目',
  foreshadow_overdue_or_unclosed: '伏笔超期或未闭环',
  causality_inversion: '状态/因果顺序倒置',
  stale_chapter_index: '章节索引待刷新',
};

export interface KnowledgeConflictItem {
  id: string;
  kind: KnowledgeConflictKind;
  severity: 'high' | 'medium' | 'low';
  title: string;
  detail: string;
  chapterNumbers: number[];
  entryIds: string[];
}

export interface IncrementalKnowledgeCache {
  novelId: string;
  bibleSignature: string;
  chapterHashes: Record<string, string>;
  /** chapterId -> entryIds matched inside that chapter */
  chapterMatchedEntryIds: Record<string, string[]>;
}

export interface KnowledgeIndexReport {
  novelId: string;
  indexedChapterCount: number;
  recomputedChapterCount?: number;
  reusedCachedChapterCount?: number;
  chapterHashes: Record<string, string>;
  changedChapterIds: string[];
  edges: KnowledgeRelationEdge[];
  conflicts: KnowledgeConflictItem[];
  stats: {
    edgeCount: number;
    conflictCount: number;
    highConflictCount: number;
    unverifiedCount: number;
  };
}

const LOSS_STATE_PATTERN = /(失踪|下落不明|死亡|已故|陨落|身亡|焚毁|已被焚毁|烧毁|销毁|损毁|破碎|毁坏|断绝)/;
const ACTIVE_APPEARANCE_PATTERN = /(走进|现身|取出|递茶|挥剑|开口|微笑|笑着|拿起|祭出|喝退|登场|归来)/;

function resolveEntryProvenance(entry: WorldBibleEntry): KnowledgeProvenance {
  if (entry.sourceType) return entry.sourceType;
  if (entry.lastEditSource === 'ai_apply') return 'ai_inferred';
  return 'author_setting';
}

function buildBibleSignature(entries: WorldBibleEntry[]): string {
  return entries.map((e) => `${e.id}:${e.category}:${e.name}`).join('|');
}

export function updateKnowledgeIndexIncrementally(
  novel: Novel,
  prevCache?: IncrementalKnowledgeCache | null
): { report: KnowledgeIndexReport; cache: IncrementalKnowledgeCache } {
  const chapters = getNovelChapters(novel)
    .slice()
    .sort((a, b) => a.chapterNumber - b.chapterNumber);
  const localReport = runLocalConsistencyAudit(novel);
  const entries = novel.worldBible || [];
  const bibleSignature = buildBibleSignature(entries);
  const canReuseCache =
    Boolean(prevCache) &&
    prevCache!.novelId === novel.id &&
    prevCache!.bibleSignature === bibleSignature;

  const chapterHashes: Record<string, string> = {};
  const changedChapterIds: string[] = [];
  const nextChapterMatched: Record<string, string[]> = {};
  let recomputedChapterCount = 0;
  let reusedCachedChapterCount = 0;

  const entryTokens = entries.map((e) => ({ id: e.id, tokens: buildSearchTokens(e) }));

  for (const ch of chapters) {
    const hash = computeChapterContentHash(ch);
    chapterHashes[ch.id] = hash;
    const prevHash = prevCache?.chapterHashes?.[ch.id];
    if (prevCache?.chapterHashes && prevHash !== hash) {
      changedChapterIds.push(ch.id);
    }

    if (canReuseCache && prevHash === hash && Array.isArray(prevCache!.chapterMatchedEntryIds[ch.id])) {
      nextChapterMatched[ch.id] = prevCache!.chapterMatchedEntryIds[ch.id];
      reusedCachedChapterCount += 1;
    } else {
      const fullText = `${ch.title || ''}\n${ch.content || ''}\n${ch.summary || ''}\n${ch.outline || ''}`;
      const matchedIds: string[] = [];
      if (fullText.trim()) {
        for (const et of entryTokens) {
          if (et.tokens.length > 0 && countOccurrences(fullText, et.tokens) > 0) {
            matchedIds.push(et.id);
          }
        }
      }
      nextChapterMatched[ch.id] = matchedIds;
      recomputedChapterCount += 1;
    }
  }

  const entryHits = new Map<string, number[]>();
  for (const e of entries) entryHits.set(e.id, []);
  for (const ch of chapters) {
    const matched = nextChapterMatched[ch.id] || [];
    for (const eid of matched) {
      const arr = entryHits.get(eid);
      if (arr) arr.push(ch.chapterNumber);
    }
  }

  const report = buildKnowledgeIndexBody(
    novel,
    chapters,
    localReport,
    entries,
    entryHits,
    chapterHashes,
    changedChapterIds,
    Boolean(prevCache?.chapterHashes),
    recomputedChapterCount,
    reusedCachedChapterCount
  );

  return {
    report,
    cache: {
      novelId: novel.id,
      bibleSignature,
      chapterHashes,
      chapterMatchedEntryIds: nextChapterMatched,
    },
  };
}

export function buildKnowledgeIndexReport(
  novel: Novel,
  previousChapterHashes?: Record<string, string>
): KnowledgeIndexReport {
  const chapters = getNovelChapters(novel)
    .slice()
    .sort((a, b) => a.chapterNumber - b.chapterNumber);
  const localReport = runLocalConsistencyAudit(novel);
  const entries = novel.worldBible || [];

  const chapterHashes: Record<string, string> = {};
  const changedChapterIds: string[] = [];
  for (const ch of chapters) {
    const hash = computeChapterContentHash(ch);
    chapterHashes[ch.id] = hash;
    if (previousChapterHashes && previousChapterHashes[ch.id] !== hash) {
      changedChapterIds.push(ch.id);
    }
  }

  const chapterTexts = chapters.map((ch) => ({
    ch,
    text: `${ch.title || ''}\n${ch.content || ''}\n${ch.summary || ''}\n${ch.outline || ''}`,
  }));

  const entryHits = new Map<string, number[]>();
  for (const entry of entries) {
    const tokens = buildSearchTokens(entry);
    const hitChapters: number[] = [];
    for (const item of chapterTexts) {
      if (!item.text.trim()) continue;
      if (countOccurrences(item.text, tokens) > 0) {
        hitChapters.push(item.ch.chapterNumber);
      }
    }
    entryHits.set(entry.id, hitChapters);
  }

  return buildKnowledgeIndexBody(
    novel,
    chapters,
    localReport,
    entries,
    entryHits,
    chapterHashes,
    changedChapterIds,
    Boolean(previousChapterHashes),
    chapters.length,
    0
  );
}

function buildKnowledgeIndexBody(
  novel: Novel,
  chapters: ReturnType<typeof getNovelChapters>,
  localReport: LocalConsistencyReport,
  entries: WorldBibleEntry[],
  entryHits: Map<string, number[]>,
  chapterHashes: Record<string, string>,
  changedChapterIds: string[],
  hasPrevHashes: boolean,
  recomputedChapterCount: number,
  reusedCachedChapterCount: number
): KnowledgeIndexReport {
  const chapterTexts = chapters.map((ch) => ({
    ch,
    text: `${ch.title || ''}\n${ch.content || ''}\n${ch.summary || ''}\n${ch.outline || ''}`,
  }));

  const edges: KnowledgeRelationEdge[] = [];
  const edgeKeys = new Set<string>();

  const pushEdge = (edge: Omit<KnowledgeRelationEdge, 'id' | 'relationLabel'>) => {
    const key = `${edge.sourceId}|${edge.relationType}|${edge.targetId || edge.targetName}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({
      ...edge,
      id: `kedge_${edges.length + 1}`,
      relationLabel: KNOWLEDGE_RELATION_LABEL[edge.relationType],
    });
  };

  // Build relation edges from co-occurrence & entry descriptions
  for (let i = 0; i < entries.length; i += 1) {
    const a = entries[i];
    const aChapters = entryHits.get(a.id) || [];
    const aProvenance = resolveEntryProvenance(a);

    // Description cross-reference edges
    for (let j = 0; j < entries.length; j += 1) {
      if (i === j) continue;
      const b = entries[j];
      const bName = (b.name || '').trim();
      if (bName.length < 2) continue;
      if ((a.description || '').includes(bName)) {
        if ((a.category === 'item' || a.category === 'location') && b.category === 'character') {
          const bChapters = entryHits.get(b.id) || [];
          pushEdge({
            sourceId: b.id,
            sourceName: b.name,
            sourceCategory: b.category,
            targetId: a.id,
            targetName: a.name,
            targetCategory: a.category,
            relationType: a.category === 'item' ? 'owns' : 'located_at',
            chapterNumbers: bChapters.length > 0 ? bChapters.slice(0, 6) : a.firstChapter ? [a.firstChapter] : [],
            provenance: aProvenance,
            evidence: `条目「${a.name}」设定描述直接关联「${b.name}」`,
          });
        } else {
          const relType: KnowledgeRelationType =
            a.category === 'foreshadow'
              ? a.resolved
                ? 'pays_off'
                : 'foreshadows'
              : a.category === 'character' && b.category === 'item'
                ? 'owns'
                : a.category === 'character' && b.category === 'location'
                  ? 'located_at'
                  : 'participates_in';
          pushEdge({
            sourceId: a.id,
            sourceName: a.name,
            sourceCategory: a.category,
            targetId: b.id,
            targetName: b.name,
            targetCategory: b.category,
            relationType: relType,
            chapterNumbers: aChapters.length > 0 ? aChapters.slice(0, 6) : a.firstChapter ? [a.firstChapter] : [],
            provenance: aProvenance,
            evidence: `条目「${a.name}」设定描述直接关联「${b.name}」`,
          });
        }
      }
    }

    // Chapter co-occurrence edges (bounded per entry to keep report concise & fast)
    if (a.category === 'character') {
      for (const b of entries) {
        if (b.id === a.id) continue;
        if (b.category !== 'location' && b.category !== 'item' && b.category !== 'event') continue;
        const bChapters = entryHits.get(b.id) || [];
        const shared = aChapters.filter((num) => bChapters.includes(num));
        if (shared.length === 0) continue;
        const relType: KnowledgeRelationType =
          b.category === 'location' ? 'located_at' : b.category === 'item' ? 'owns' : 'participates_in';
        pushEdge({
          sourceId: a.id,
          sourceName: a.name,
          sourceCategory: a.category,
          targetId: b.id,
          targetName: b.name,
          targetCategory: b.category,
          relationType: relType,
          chapterNumbers: shared.slice(0, 8),
          provenance: 'prose_fact',
          evidence: `在 ${shared
            .slice(0, 4)
            .map((n) => `第${n}章`)
            .join('、')} 共同出现`,
        });
      }
    } else if (a.category === 'foreshadow') {
      const targetChap = parseTargetChapter(a.targetPayoff);
      pushEdge({
        sourceId: a.id,
        sourceName: a.name,
        sourceCategory: a.category,
        targetName: a.targetPayoff?.trim() || (targetChap ? `第${targetChap}章` : '待定回收节点'),
        relationType: a.resolved ? 'pays_off' : 'foreshadows',
        chapterNumbers: aChapters.length > 0 ? aChapters : a.firstChapter ? [a.firstChapter] : [],
        provenance: aChapters.length > 0 ? 'prose_fact' : aProvenance,
        evidence: a.resolved
          ? '伏笔已标记回收闭环'
          : `第 ${a.firstChapter || 1} 章埋设${a.targetPayoff ? ` · 预计回收：${a.targetPayoff}` : ''}`,
      });
    }
  }

  // Conflict detection chains
  const conflicts: KnowledgeConflictItem[] = [];

  // 1. Same-name cross-category or duplicate entries
  const nameBuckets = new Map<string, WorldBibleEntry[]>();
  for (const entry of entries) {
    const key = (entry.name || '').trim().toLowerCase();
    if (!key) continue;
    const list = nameBuckets.get(key) || [];
    list.push(entry);
    nameBuckets.set(key, list);
  }
  for (const [, group] of nameBuckets) {
    if (group.length < 2) continue;
    const cats = Array.from(new Set(group.map((g) => BIBLE_CATEGORY_LABEL[g.category] || g.category)));
    const first = group[0];
    const isCrossCat = cats.length > 1;
    const refChaps = Array.from(
      new Set(group.flatMap((g) => entryHits.get(g.id) || (g.firstChapter ? [g.firstChapter] : [])))
    ).sort((a, b) => a - b);
    conflicts.push({
      id: `kconf_dup_${first.id}`,
      kind: 'same_name_cross_category',
      severity: isCrossCat ? 'medium' : 'low',
      title: isCrossCat
        ? `重名跨类冲突：「${first.name}」同时存在于 ${cats.join(' / ')}`
        : `重复条目：「${first.name}」在 ${cats[0]} 中存在 ${group.length} 条记录`,
      detail: isCrossCat
        ? '同名条目跨越不同设定分类，AI 抽取或补丁写回若仅按名称匹配极易误改错误条目，建议增加限定别名或绑定条目 ID。'
        : '同分类内存在多个同名条目，建议合并清理以减少长线检索歧义。',
      chapterNumbers: refChaps.slice(0, 8),
      entryIds: group.map((g) => g.id),
    });
  }

  // 2. Overdue or unclosed foreshadow chains
  for (const fItem of localReport.foreshadowItems) {
    if (fItem.risk === 'overdue' || fItem.risk === 'unmarked_payoff' || fItem.risk === 'dormant') {
      const targetCh = fItem.targetChapterNum;
      conflicts.push({
        id: `kconf_fs_${fItem.entry.id}`,
        kind: 'foreshadow_overdue_or_unclosed',
        severity: fItem.risk === 'overdue' ? 'high' : 'medium',
        title: `伏笔「${fItem.entry.name}」${fItem.riskLabel}`,
        detail: fItem.note,
        chapterNumbers: Array.from(
          new Set(
            [fItem.plantedChapter, fItem.latestMentionChapter, targetCh].filter(
              (n): n is number => typeof n === 'number' && n > 0
            )
          )
        ).sort((a, b) => a - b),
        entryIds: [fItem.entry.id],
      });
    }
    // Check foreshadow causality inversion (target chapter < planted chapter)
    if (fItem.targetChapterNum !== null && fItem.targetChapterNum < fItem.plantedChapter) {
      conflicts.push({
        id: `kconf_fs_inv_${fItem.entry.id}`,
        kind: 'causality_inversion',
        severity: 'high',
        title: `伏笔因果倒置：「${fItem.entry.name}」预计回收早于埋设章`,
        detail: `条目标注首次埋设于第 ${fItem.plantedChapter} 章，但目标回收设定为第 ${fItem.targetChapterNum} 章。`,
        chapterNumbers: [fItem.targetChapterNum, fItem.plantedChapter],
        entryIds: [fItem.entry.id],
      });
    }
  }

  // 3. Entity lifecycle / causality inversion detection (lost/destroyed/missing -> reappeared without resolution)
  for (const entry of entries) {
    if (entry.category === 'foreshadow') continue;
    const tokens = buildSearchTokens(entry);
    if (tokens.length === 0) continue;

    let lossChapter: number | null = null;
    let lossExcerpt = '';

    // Check explicit bible status/firstChapter
    if (LOSS_STATE_PATTERN.test(`${entry.status || ''} ${entry.description || ''}`)) {
      lossChapter = Math.max(1, entry.firstChapter || 1);
      lossExcerpt = `设定状态/描述标注为「${entry.status || entry.description.slice(0, 24)}」`;
    }

    // Check per-chapter prose/summary mentions (only chapters that hit this entity)
    const hitChapNums = new Set(entryHits.get(entry.id) || []);
    for (const item of chapterTexts) {
      if (!hitChapNums.has(item.ch.chapterNumber)) continue;
      const chText = item.text;
      if (!chText.trim()) continue;

      // Split into clauses near the entity name to inspect local state cues
      const sentences = chText.split(/[。！？\n；;]+/).filter((s) =>
        tokens.some((tok) => tok.length >= 2 && s.includes(tok))
      );

      for (const sentence of sentences) {
        // Direct inline contradiction in same sentence (e.g. "取出昨日已被焚毁的玄铁令")
        if (LOSS_STATE_PATTERN.test(sentence) && ACTIVE_APPEARANCE_PATTERN.test(sentence)) {
          conflicts.push({
            id: `kconf_inline_inv_${entry.id}_${item.ch.chapterNumber}`,
            kind: 'causality_inversion',
            severity: 'high',
            title: `设定因果/状态倒置：第 ${item.ch.chapterNumber} 章「${entry.name}」自相矛盾`,
            detail: `同一情节片段同时出现损毁/失踪状态与主动登场使用描述：“${sentence.trim().slice(0, 80)}”`,
            chapterNumbers: [item.ch.chapterNumber],
            entryIds: [entry.id],
          });
          pushEdge({
            sourceId: entry.id,
            sourceName: entry.name,
            sourceCategory: entry.category,
            targetName: `第${item.ch.chapterNumber}章情节`,
            relationType: 'contradicts',
            chapterNumbers: [item.ch.chapterNumber],
            provenance: 'prose_fact',
            evidence: sentence.trim().slice(0, 72),
          });
          break;
        }
        if (LOSS_STATE_PATTERN.test(sentence) && lossChapter === null) {
          lossChapter = item.ch.chapterNumber;
          lossExcerpt = `第 ${item.ch.chapterNumber} 章出现损毁/失踪状态：“${sentence.trim().slice(0, 60)}”`;
        } else if (
          lossChapter !== null &&
          item.ch.chapterNumber > lossChapter &&
          ACTIVE_APPEARANCE_PATTERN.test(sentence)
        ) {
          conflicts.push({
            id: `kconf_seq_inv_${entry.id}_${item.ch.chapterNumber}`,
            kind: 'causality_inversion',
            severity: 'high',
            title: `跨章状态断裂：「${entry.name}」先损毁/失踪后又直接现身`,
            detail: `${lossExcerpt}；但第 ${item.ch.chapterNumber} 章直接出现主动行为：“${sentence.trim().slice(0, 64)}”，且状态未标注恢复/救回。`,
            chapterNumbers: [lossChapter, item.ch.chapterNumber],
            entryIds: [entry.id],
          });
          pushEdge({
            sourceId: entry.id,
            sourceName: entry.name,
            sourceCategory: entry.category,
            targetName: `第${item.ch.chapterNumber}章状态断裂`,
            relationType: 'contradicts',
            chapterNumbers: [lossChapter, item.ch.chapterNumber],
            provenance: 'prose_fact',
            evidence: `${lossExcerpt} -> 第 ${item.ch.chapterNumber} 章主动现身`,
          });
          break;
        }
      }
    }
  }

  if (hasPrevHashes && changedChapterIds.length > 0) {
    const changedNums = chapters
      .filter((c) => changedChapterIds.includes(c.id))
      .map((c) => c.chapterNumber);
    conflicts.push({
      id: 'kconf_stale_idx',
      kind: 'stale_chapter_index',
      severity: 'low',
      title: `检测到 ${changedChapterIds.length} 个章节内容哈希已变更`,
      detail: `第 ${changedNums.slice(0, 8).join('、')} 章已增量重算知识图谱与关系边。`,
      chapterNumbers: changedNums.slice(0, 8),
      entryIds: [],
    });
  }

  const sevRank: Record<'high' | 'medium' | 'low', number> = { high: 0, medium: 1, low: 2 };
  conflicts.sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);

  const unverifiedCount = entries.filter((e) => resolveEntryProvenance(e) === 'unverified').length;

  return {
    novelId: novel.id,
    indexedChapterCount: chapters.length,
    recomputedChapterCount,
    reusedCachedChapterCount,
    chapterHashes,
    changedChapterIds,
    edges,
    conflicts,
    stats: {
      edgeCount: edges.length,
      conflictCount: conflicts.length,
      highConflictCount: conflicts.filter((c) => c.severity === 'high').length,
      unverifiedCount,
    },
  };
}

