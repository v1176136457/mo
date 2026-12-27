import { Chapter, Novel, StyleFusionCard, WorldBibleEntry } from './types';

export function uid(prefix = 'id'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function computeTextHash(text: string): string {
  const src = text || '';
  let h1 = 0x811c9dc5 ^ src.length;
  let h2 = 0x9e3779b9 ^ src.length;
  for (let i = 0; i < src.length; i++) {
    const ch = src.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ (ch + (i & 255)), 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}-${src.length}`;
}

export function computeNovelFingerprint(novel: Novel): string {
  const core = [
    novel.title || '',
    novel.workMode || 'long_novel',
    novel.channel || '',
    novel.categoryLine || '',
    novel.platform || '',
    String(novel.targetWordCountWan || ''),
    novel.tagline || '',
    novel.synopsis || '',
    novel.goldenFinger || '',
    novel.coreConflict || '',
    novel.worldRules || '',
    novel.powerHierarchy || '',
    novel.protagonistProfile?.identity || '',
    novel.protagonistProfile?.upgradePath || '',
    novel.masterOutline || '',
    ...(novel.volumes || []).map((v) => `${v.id}|${v.title}|${v.arc}|${v.chapters.length}`),
    ...(novel.worldBible || []).map(
      (b) => `${b.id}|${b.category}|${b.name}|${b.description}|${b.firstChapter ?? ''}|${b.targetPayoff ?? ''}|${b.resolved ? 1 : 0}`
    ),
    ...getNovelChapters(novel)
      .slice()
      .sort((a, b) => a.chapterNumber - b.chapterNumber)
      .map((c) => `${c.id}|${c.chapterNumber}|${c.title}|${c.status}|${computeTextHash(c.outline)}|${computeTextHash(c.summary)}|${computeTextHash(c.content)}`),
  ].join('\n');
  return computeTextHash(core);
}

export function countWords(text: string): number {
  if (!text) return 0;
  const zh = (text.match(/[\u4e00-\u9fa5]/g) || []).length;
  const en = (text.match(/[A-Za-z0-9]+/g) || []).length;
  return zh + en;
}

export function countPureChinese(text: string): number {
  if (!text) return 0;
  return (text.match(/[\u4e00-\u9fa5]/g) || []).length;
}

export interface WordBudgetPlan {
  mode: 'incremental_gap' | 'incremental_new' | 'full_output';
  existingWords: number;
  targetMin: number;
  targetMax: number;
  chapterTargetMin: number;
  chapterTargetMax: number;
}

export function computeEffectiveWordTarget(opts: {
  taskType: string;
  wordMin: number;
  wordMax: number;
  existingChapterWords?: number;
}): WordBudgetPlan {
  const safeMin = Math.max(200, Math.round(opts.wordMin || 1800));
  const safeMax = Math.max(safeMin, Math.round(opts.wordMax || 2300));
  const existing = Math.max(0, Math.round(opts.existingChapterWords || 0));

  if (opts.taskType === 'continue' && existing > 0) {
    if (existing < safeMin) {
      const gapMin = Math.max(150, safeMin - existing);
      const gapMax = Math.max(gapMin + 80, safeMax - existing);
      return {
        mode: 'incremental_gap',
        existingWords: existing,
        targetMin: gapMin,
        targetMax: gapMax,
        chapterTargetMin: safeMin,
        chapterTargetMax: safeMax,
      };
    }
    return {
      mode: 'incremental_new',
      existingWords: existing,
      targetMin: safeMin,
      targetMax: safeMax,
      chapterTargetMin: safeMin,
      chapterTargetMax: safeMax,
    };
  }

  return {
    mode: 'full_output',
    existingWords: existing,
    targetMin: safeMin,
    targetMax: safeMax,
    chapterTargetMin: safeMin,
    chapterTargetMax: safeMax,
  };
}

export function getNovelChapters(novel: Novel): Chapter[] {
  return novel.volumes.flatMap((v) => v.chapters);
}

export function getNovelWordCount(novel: Novel): number {
  return getNovelChapters(novel).reduce((sum, ch) => sum + countWords(ch.content), 0);
}

export function formatRelativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}

export const DEFAULT_CLICHE_LIST = [
  '不由得',
  '眼中闪过一丝',
  '空气仿佛凝固',
  '深吸一口气',
  '嘴角勾起一抹弧度',
  '宛如',
  '仿佛在诉说',
  '命运的齿轮',
  '这一刻',
  '心中涌起一股',
  '令人窒息的',
  '缓缓说道',
];

export function countCliches(text: string, cliches: string[]): Array<{ phrase: string; count: number }> {
  if (!text) return [];
  const results: Array<{ phrase: string; count: number }> = [];
  for (const phrase of cliches) {
    if (!phrase.trim()) continue;
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matches = text.match(new RegExp(escaped, 'g'));
    if (matches && matches.length > 0) {
      results.push({ phrase, count: matches.length });
    }
  }
  return results.sort((a, b) => b.count - a.count);
}

export interface SentenceAuditHit {
  index: number;
  text: string;
  matchedTerms: string[];
  severity: 'clean' | 'mild' | 'high';
  reasons: string[];
}

export interface SentenceAuditSummary {
  totalSentences: number;
  flaggedSentences: number;
  hitRatePercent: number;
  topTerms: Array<{ term: string; count: number }>;
  sentences: SentenceAuditHit[];
}

const AI_EXTENDED_PHRASES = [
  '不由得',
  '眼中闪过一丝',
  '空气仿佛凝固',
  '深吸一口气',
  '嘴角勾起一抹',
  '宛如',
  '仿佛在诉说',
  '命运的齿轮',
  '这一刻',
  '心中涌起一股',
  '令人窒息的',
  '缓缓说道',
  '与此同时',
  '不仅如此',
  '这意味着',
  '总而言之',
  '显而易见',
  '五味杂陈',
  '心头一震',
  '目光一凝',
  '冷哼一声',
  '难以置信',
  '微微一怔',
  '不禁让人',
  '如同潮水般',
  '划破了寂静',
  '打破了沉默',
  '悄然发生',
  '无形之中',
  '冥冥之中',
  '交织在一起',
  '散发着',
  '前所未有',
  '内心深处',
  '无法言喻',
  '难以名状',
  '难以言说',
  '心醉神迷',
  '不言而喻',
  '莫名其妙',
  '微微一笑',
  '淡淡地',
  '深邃的',
  '缓缓地',
  '命运的安排',
  '宿命',
];

export function scanAiClichesBySentence(
  text: string,
  extraTerms: string[] = []
): SentenceAuditSummary {
  if (!text.trim()) {
    return {
      totalSentences: 0,
      flaggedSentences: 0,
      hitRatePercent: 0,
      topTerms: [],
      sentences: [],
    };
  }
  const mergedTerms = Array.from(
    new Set([...AI_EXTENDED_PHRASES, ...extraTerms].map((s) => s.trim()).filter(Boolean))
  );
  // Split preserving sentence-ending punctuation
  const rawParts = text.match(/[^。！？!?\n]+[。！？!?]?/g) || [];
  const termCounts = new Map<string, number>();
  const sentences: SentenceAuditHit[] = [];

  rawParts.forEach((part, idx) => {
    const trimmed = part.trim();
    if (!trimmed) return;
    const matchedTerms: string[] = [];
    const reasons: string[] = [];

    for (const term of mergedTerms) {
      if (trimmed.includes(term)) {
        matchedTerms.push(term);
        termCounts.set(term, (termCounts.get(term) || 0) + 1);
      }
    }

    // Structural AI patterns
    if (/(?:不仅.*而且|既.*又.*更|不是.*而是.*更是)/.test(trimmed)) {
      reasons.push('对称排比/递进句式');
    }
    if (/(?:在.*的.*下，|随着.*的.*，)/.test(trimmed) && trimmed.length >= 26) {
      reasons.push('长状语总结腔');
    }
    if (matchedTerms.length > 0) {
      reasons.push(`命中套话 ${matchedTerms.length} 处`);
    }

    const severity: 'clean' | 'mild' | 'high' =
      matchedTerms.length >= 2 || (matchedTerms.length >= 1 && reasons.length >= 2)
        ? 'high'
        : matchedTerms.length === 1 || reasons.length >= 1
          ? 'mild'
          : 'clean';

    sentences.push({
      index: idx,
      text: trimmed,
      matchedTerms,
      severity,
      reasons,
    });
  });

  const flaggedSentences = sentences.filter((s) => s.severity !== 'clean').length;
  const totalSentences = sentences.length;
  const topTerms = Array.from(termCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([term, count]) => ({ term, count }));

  return {
    totalSentences,
    flaggedSentences,
    hitRatePercent: totalSentences ? Math.round((flaggedSentences / totalSentences) * 100) : 0,
    topTerms,
    sentences,
  };
}

export interface AiStyleMetrics {
  wordCount: number;
  pureChineseCount: number;
  longParagraphCount: number;
  maxParagraphChars: number;
  halfWidthPunctCount: number;
  microActionRepeats: Array<{ phrase: string; count: number }>;
  sentenceCount: number;
  avgSentenceLen: number;
  sentenceLenCv: number; // Coefficient of variation; lower (<0.35) suggests overly uniform cadence
  dialogueRatioPercent: number;
  dashDensityPerK: number; // Em-dash & semicolon count per 1000 chars
  repeatedOpeningCount: number;
  transitionDensityPerK: number;
  localTraceScore: number; // 0..100 local reference index
  flags: string[];
}

const MICRO_ACTION_TIC_PATTERNS: Array<{ phrase: string; pattern: RegExp }> = [
  { phrase: '叹了口气', pattern: /叹了?口气|长叹一声/g },
  { phrase: '深吸一口气', pattern: /深吸了?一口气/g },
  { phrase: '咽唾沫', pattern: /咽了?口唾沫|喉结滚动/g },
  { phrase: '指节叩案', pattern: /指节叩|手指敲/g },
  { phrase: '嘴角微动', pattern: /嘴角(?:勾起|上扬|抽了抽|扯了扯)/g },
  { phrase: '挑眉', pattern: /挑了?挑眉|眉头微皱/g },
  { phrase: '冷笑', pattern: /冷笑了?一声/g },
  { phrase: '瞳孔/目光一凝', pattern: /瞳孔一缩|目光一凝|眼神一沉/g },
  { phrase: '心里过了一遍', pattern: /(?:在)?心里过了一遍/g },
  { phrase: '揭盖又盖', pattern: /揭开茶盖|盖上茶盖/g },
];

const TRANSITION_FILLERS = [
  '与此同时',
  '不仅如此',
  '除此之外',
  '换句话说',
  '总而言之',
  '综上所述',
  '这意味着',
  '显而易见',
  '事实上',
  '毫无疑问',
  '值得注意的是',
  '由此可见',
  '某种程度上',
  '从某种意义上',
];

export function computeAiStyleMetrics(
  text: string,
  extraTerms: string[] = []
): AiStyleMetrics {
  const clean = (text || '').trim();
  if (!clean) {
    return {
      wordCount: 0,
      pureChineseCount: 0,
      longParagraphCount: 0,
      maxParagraphChars: 0,
      halfWidthPunctCount: 0,
      microActionRepeats: [],
      sentenceCount: 0,
      avgSentenceLen: 0,
      sentenceLenCv: 0,
      dialogueRatioPercent: 0,
      dashDensityPerK: 0,
      repeatedOpeningCount: 0,
      transitionDensityPerK: 0,
      localTraceScore: 0,
      flags: [],
    };
  }

  const wordCount = countWords(clean);
  const pureChineseCount = countPureChinese(clean);
  const rawParas = clean.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  let longParagraphCount = 0;
  let maxParagraphChars = 0;
  for (const p of rawParas) {
    const zhLen = countPureChinese(p);
    if (zhLen > maxParagraphChars) maxParagraphChars = zhLen;
    if (zhLen > 140) longParagraphCount += 1;
  }

  // Detect half-width punctuation next to Chinese characters (v1.6 style check)
  const halfWidthMatches = clean.match(/[\u4e00-\u9fa5][,.;:?!]|[,.;:?!][\u4e00-\u9fa5]/g) || [];
  const halfWidthPunctCount = halfWidthMatches.length;

  const microActionRepeats: Array<{ phrase: string; count: number }> = [];
  for (const item of MICRO_ACTION_TIC_PATTERNS) {
    const hits = (clean.match(item.pattern) || []).length;
    if (hits >= 2) {
      microActionRepeats.push({ phrase: item.phrase, count: hits });
    }
  }
  microActionRepeats.sort((a, b) => b.count - a.count);

  const audit = scanAiClichesBySentence(clean, extraTerms);
  const sentenceLengths = audit.sentences
    .map((s) => countWords(s.text))
    .filter((len) => len >= 3);
  const sentenceCount = sentenceLengths.length;
  const avgSentenceLen = sentenceCount
    ? sentenceLengths.reduce((a, b) => a + b, 0) / sentenceCount
    : 0;
  const variance = sentenceCount
    ? sentenceLengths.reduce((acc, l) => acc + (l - avgSentenceLen) ** 2, 0) / sentenceCount
    : 0;
  const sentenceLenCv = avgSentenceLen > 0 ? Math.sqrt(variance) / avgSentenceLen : 0;

  // Dialogue characters inside Chinese or ASCII quotes
  const quoteMatches = clean.match(/[“"「『][^”"」』\n]{1,400}[”"」』]/g) || [];
  const dialogueChars = quoteMatches.reduce((sum, q) => sum + countWords(q), 0);
  const dialogueRatioPercent = wordCount > 0 ? Math.min(100, Math.round((dialogueChars / wordCount) * 100)) : 0;

  const dashCount = (clean.match(/——|；/g) || []).length;
  const dashDensityPerK = wordCount > 0 ? Number(((dashCount / wordCount) * 1000).toFixed(1)) : 0;

  const paras = clean.split(/\n+/).map((p) => p.trim()).filter((p) => p.length >= 4);
  const openingMap = new Map<string, number>();
  for (const p of paras) {
    const head = p.replace(/^[“"「『\s]+/, '').slice(0, 2);
    if (head.length === 2) openingMap.set(head, (openingMap.get(head) || 0) + 1);
  }
  const repeatedOpeningCount = Array.from(openingMap.values()).filter((c) => c >= 3).length;

  let fillerHits = 0;
  for (const filler of TRANSITION_FILLERS) {
    const matches = clean.match(new RegExp(filler, 'g'));
    if (matches) fillerHits += matches.length;
  }
  const transitionDensityPerK = wordCount > 0 ? Number(((fillerHits / wordCount) * 1000).toFixed(1)) : 0;

  // Check density of universal 2-char AI modifiers only when repeated densely (never flag single natural use)
  const UNIVERSAL_MODIFIERS = ['仿佛', '似乎', '显得', '深邃', '微微', '淡淡', '莫名'];
  let repeatedModifierHits = 0;
  for (const mod of UNIVERSAL_MODIFIERS) {
    const count = (clean.match(new RegExp(mod, 'g')) || []).length;
    if (count >= 3) repeatedModifierHits += count;
  }
  const modifierDensityPerK = wordCount > 0 ? (repeatedModifierHits / wordCount) * 1000 : 0;

  // Heuristic 0..100 local trace score (strictly a local writing-rhythm reference)
  const flags: string[] = [];
  let score = 0;
  if (audit.hitRatePercent > 0) {
    score += Math.min(40, Math.round(audit.hitRatePercent * 1.4));
    if (audit.hitRatePercent >= 12) flags.push('套话句占比偏高');
  }
  if (sentenceCount >= 6 && sentenceLenCv < 0.42) {
    score += Math.round((0.42 - sentenceLenCv) * 45);
    if (sentenceLenCv < 0.34) flags.push('句长过于均匀');
  }
  if (transitionDensityPerK >= 4) {
    score += Math.min(20, Math.round(transitionDensityPerK * 1.8));
    flags.push('总结过渡词偏密');
  }
  if (modifierDensityPerK >= 6) {
    score += Math.min(14, Math.round((modifierDensityPerK - 3) * 1.6));
    flags.push('万能修饰词偏密');
  }
  if (dashDensityPerK >= 6) {
    score += Math.min(12, Math.round((dashDensityPerK - 4) * 1.4));
    flags.push('破折号/分号偏多');
  }
  if (repeatedOpeningCount > 0) {
    score += Math.min(12, repeatedOpeningCount * 4);
    flags.push('段首起笔重复');
  }
  if (wordCount >= 300 && dialogueRatioPercent < 8) {
    score += 6;
    flags.push('叙述偏满缺少对白');
  }
  if (longParagraphCount > 0) {
    score += Math.min(10, longParagraphCount * 3);
    flags.push(`超140字大段 ${longParagraphCount} 处`);
  }
  if (microActionRepeats.length > 0) {
    score += Math.min(10, microActionRepeats.length * 4);
    flags.push('微动作同章复读');
  }
  if (halfWidthPunctCount >= 3) {
    flags.push('混用半角标点');
  }

  return {
    wordCount,
    pureChineseCount,
    longParagraphCount,
    maxParagraphChars,
    halfWidthPunctCount,
    microActionRepeats,
    sentenceCount,
    avgSentenceLen: Number(avgSentenceLen.toFixed(1)),
    sentenceLenCv: Number(sentenceLenCv.toFixed(2)),
    dialogueRatioPercent,
    dashDensityPerK,
    repeatedOpeningCount,
    transitionDensityPerK,
    localTraceScore: Math.max(0, Math.min(100, score)),
    flags,
  };
}

export function getTopFrequentWords(text: string, topN = 12): Array<{ word: string; count: number }> {
  if (!text) return [];
  const freq = new Map<string, number>();
  // Extract 2-3 char Chinese n-grams from prose for fast repetition audit
  const segments = text.match(/[\u4e00-\u9fa5]{2,}/g) || [];
  const stopWords = new Set(['他们', '我们', '自己', '什么', '没有', '不是', '这个', '那个', '已经', '可以', '因为', '所以', '但是', '如果', '知道', '时候', '觉得', '看着', '说道']);
  for (const seg of segments) {
    for (let i = 0; i <= seg.length - 2; i++) {
      const bi = seg.slice(i, i + 2);
      if (!stopWords.has(bi)) {
        freq.set(bi, (freq.get(bi) || 0) + 1);
      }
    }
  }
  return Array.from(freq.entries())
    .filter(([, count]) => count >= 3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([word, count]) => ({ word, count }));
}

export function smartFormatProse(text: string): string {
  if (!text) return '';
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line, idx, arr) => line.length > 0 || (idx > 0 && arr[idx - 1].length > 0))
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface DiffLine {
  left: string;
  right: string;
  changed: boolean;
  kind?: 'equal' | 'replace' | 'delete' | 'insert';
}

export function computeParagraphDiff(original: string, revised: string): DiffLine[] {
  const leftParas = original.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  const rightParas = revised.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  const n = leftParas.length;
  const m = rightParas.length;

  // Fallback for very large texts to keep UI instant
  if (n * m > 90_000) {
    const maxLen = Math.max(n, m);
    const rows: DiffLine[] = [];
    for (let i = 0; i < maxLen; i++) {
      const l = leftParas[i] ?? '';
      const r = rightParas[i] ?? '';
      rows.push({
        left: l,
        right: r,
        changed: l !== r,
        kind: l === r ? 'equal' : !l ? 'insert' : !r ? 'delete' : 'replace',
      });
    }
    return rows;
  }

  // LCS DP table so paragraph splits/merges keep subsequent unchanged paragraphs aligned
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (leftParas[i] === rightParas[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const rows: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && leftParas[i] === rightParas[j]) {
      rows.push({ left: leftParas[i], right: rightParas[j], changed: false, kind: 'equal' });
      i++;
      j++;
      continue;
    }

    // Collect unmatched runs until next common anchor, then pair them cleanly
    const delRun: string[] = [];
    const insRun: string[] = [];
    while (i < n || j < m) {
      if (i < n && j < m && leftParas[i] === rightParas[j]) break;
      if (i < n && (j === m || dp[i + 1][j] >= dp[i][j + 1])) {
        delRun.push(leftParas[i]);
        i++;
      } else if (j < m) {
        insRun.push(rightParas[j]);
        j++;
      }
    }
    const pairLen = Math.max(delRun.length, insRun.length);
    for (let k = 0; k < pairLen; k++) {
      const l = delRun[k] ?? '';
      const r = insRun[k] ?? '';
      rows.push({
        left: l,
        right: r,
        changed: true,
        kind: !l ? 'insert' : !r ? 'delete' : 'replace',
      });
    }
  }
  return rows;
}

export function parseChaptersFromDraft(
  draft: string,
  fallbackStart = 1
): Array<{ chapterNumber: number; title: string; body: string }> {
  if (!draft.trim()) return [];
  const headingRegex = /(?:^|\n)#{1,4}\s*第\s*(\d+)\s*章\s*([^\n]*)/g;
  const matches = Array.from(draft.matchAll(headingRegex));
  if (matches.length === 0) {
    return [{ chapterNumber: fallbackStart, title: `第${fallbackStart}章`, body: draft.trim() }];
  }
  const results: Array<{ chapterNumber: number; title: string; body: string }> = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const startIdx = (m.index ?? 0) + m[0].length;
    const endIdx = i + 1 < matches.length ? matches[i + 1].index ?? draft.length : draft.length;
    const body = draft.slice(startIdx, endIdx).trim();
    const num = Number(m[1]) || fallbackStart + i;
    const title = (m[2] || '').replace(/^[：:\s]+/, '').trim() || `第${num}章`;
    results.push({ chapterNumber: num, title, body });
  }
  return results;
}

export interface LayeredContextPacket {
  matchedBible: WorldBibleEntry[];
  openForeshadowings: WorldBibleEntry[];
  recentSummaries: Array<{ chapterNumber: number; title: string; summary: string }>;
  previousTail: string;
}

export function buildLayeredContext(
  novel: Novel,
  currentChapter: Chapter,
  fusionCard?: StyleFusionCard | null
): LayeredContextPacket {
  const allChapters = getNovelChapters(novel).sort((a, b) => a.chapterNumber - b.chapterNumber);
  const currentIndex = allChapters.findIndex((c) => c.id === currentChapter.id);
  const priorChapters = currentIndex > 0 ? allChapters.slice(0, currentIndex) : [];

  const queryText = `${currentChapter.title} ${currentChapter.outline} ${currentChapter.content.slice(-800)}`.toLowerCase();

  const matched = novel.worldBible.filter(
    (entry) => entry.name && queryText.includes(entry.name.toLowerCase())
  );

  const fallbackExtras = novel.worldBible.filter(
    (entry) =>
      !matched.some((m) => m.id === entry.id) &&
      (entry.category === 'worldview' || entry.category === 'character')
  );

  const matchedBible = [...matched, ...fallbackExtras].slice(0, 14);

  const openForeshadowings = novel.worldBible
    .filter((f) => f.category === 'foreshadow' && !f.resolved)
    .slice(0, 8);

  const recentSummaries = priorChapters
    .filter((c) => c.summary.trim().length > 0)
    .slice(-5)
    .map((c) => ({
      chapterNumber: c.chapterNumber,
      title: c.title,
      summary: c.summary,
    }));

  const prevChapter = priorChapters[priorChapters.length - 1];
  const previousTail = prevChapter?.content ? prevChapter.content.slice(-600) : '';

  void fusionCard;
  return {
    matchedBible,
    openForeshadowings,
    recentSummaries,
    previousTail,
  };
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function exportNovelAsText(novel: Novel, format: 'txt' | 'md') {
  const lines: string[] = [];
  if (format === 'md') {
    lines.push(`# ${novel.title}\n`);
    if (novel.tagline) lines.push(`> ${novel.tagline}\n`);
    if (novel.genres.length) lines.push(`- 题材：${novel.genres.join(' × ')}`);
    lines.push(`- 平台风格：${novel.platform}`);
    if (novel.goldenFinger) lines.push(`- 金手指：${novel.goldenFinger}`);
    if (novel.synopsis) lines.push(`\n## 简介\n\n${novel.synopsis}\n`);
    for (const vol of novel.volumes) {
      lines.push(`\n## ${vol.title}\n`);
      for (const ch of vol.chapters) {
        lines.push(`\n### 第${ch.chapterNumber}章 ${ch.title}\n`);
        lines.push(ch.content || '（本章暂无正文）');
      }
    }
    downloadTextFile(`${novel.title}.md`, lines.join('\n'), 'text/markdown;charset=utf-8');
  } else {
    lines.push(`《${novel.title}》`);
    if (novel.tagline) lines.push(novel.tagline);
    lines.push(`题材：${novel.genres.join(' × ')} | 风格：${novel.platform}`);
    if (novel.synopsis) lines.push(`\n简介：\n${novel.synopsis}\n`);
    for (const vol of novel.volumes) {
      lines.push(`\n======== ${vol.title} ========\n`);
      for (const ch of vol.chapters) {
        lines.push(`\n第${ch.chapterNumber}章 ${ch.title}\n`);
        lines.push(ch.content || '（本章暂无正文）');
      }
    }
    downloadTextFile(`${novel.title}.txt`, lines.join('\n'));
  }
}

export type AnchoredRangeResult =
  | { ok: true; start: number; end: number; matchType: 'exact' | 'whitespace_normalized' }
  | { ok: false; error: 'empty_target' | 'not_found' | 'ambiguous'; count?: number };

export function findAnchoredExcerptRange(content: string, targetExcerpt: string): AnchoredRangeResult {
  const target = (targetExcerpt || '').trim();
  if (!target) return { ok: false, error: 'empty_target' };
  if (!content) return { ok: false, error: 'not_found' };

  // 1. Exact substring match (must be unique)
  const firstExact = content.indexOf(target);
  if (firstExact !== -1) {
    const secondExact = content.indexOf(target, firstExact + 1);
    if (secondExact === -1) {
      return {
        ok: true,
        start: firstExact,
        end: firstExact + target.length,
        matchType: 'exact',
      };
    }
    return { ok: false, error: 'ambiguous', count: 2 };
  }

  // 2. Whitespace-normalized character-mapped match (resilient to paragraph line breaks)
  const stripWithMap = (src: string) => {
    const chars: string[] = [];
    const idxMap: number[] = [];
    for (let i = 0; i < src.length; i++) {
      if (!/\s/.test(src[i])) {
        chars.push(src[i]);
        idxMap.push(i);
      }
    }
    return { clean: chars.join(''), idxMap };
  };

  const hay = stripWithMap(content);
  const needle = stripWithMap(target);
  if (!needle.clean) return { ok: false, error: 'empty_target' };

  const firstClean = hay.clean.indexOf(needle.clean);
  if (firstClean === -1) return { ok: false, error: 'not_found' };
  const secondClean = hay.clean.indexOf(needle.clean, firstClean + 1);
  if (secondClean !== -1) return { ok: false, error: 'ambiguous', count: 2 };

  const start = hay.idxMap[firstClean];
  const end = hay.idxMap[firstClean + needle.clean.length - 1] + 1;
  return { ok: true, start, end, matchType: 'whitespace_normalized' };
}

export function applyProsePatch(
  content: string,
  mode: 'replace' | 'append',
  targetExcerpt: string,
  replacementText: string
):
  | { ok: true; nextContent: string; start: number; end: number }
  | { ok: false; conflictNote: string } {
  const replacement = replacementText ?? '';
  if (mode === 'append') {
    const base = content || '';
    const sep = base.trim() ? '\n\n' : '';
    const nextContent = base.replace(/\s+$/, '') + sep + replacement.trim();
    const start = base.replace(/\s+$/, '').length + sep.length;
    return { ok: true, nextContent, start, end: nextContent.length };
  }

  const found = findAnchoredExcerptRange(content || '', targetExcerpt);
  if (!found.ok) {
    if (found.error === 'ambiguous') {
      return {
        ok: false,
        conflictNote: '正文中存在多处相同片段，为防止误替换已拦截，请复制文本手动修改或让助手提供更长锚点句。',
      };
    }
    return {
      ok: false,
      conflictNote: '原文片段已被改动或未找到精确匹配，请手动核对或让助手重新定位。',
    };
  }

  const nextContent = content.slice(0, found.start) + replacement + content.slice(found.end);
  return {
    ok: true,
    nextContent,
    start: found.start,
    end: found.start + replacement.length,
  };
}

