import { getIdbItem, setIdbItem } from './localDb';
import {
  applySyncedChangesWithEngine,
  PatchApplyBatchResult,
  SyncedChangeFailure,
} from './patchEngine';
import {
  Chapter,
  ChapterOutlineMatrix,
  Novel,
  NovelSnapshotEntry,
  OUTLINE_HOOK_TYPES,
  OutlineHookType,
  SyncedChangeItem,
} from './types';
import { computeNovelFingerprint, countWords, getNovelChapters, uid } from './utils';
import { stampNovelVersion } from './versioning';

export interface MasterOutlineSection {
  id: string;
  level: 1 | 2 | 3;
  heading: string;
  body: string;
  rawText: string;
}

export function parseMasterOutlineSections(markdown: string): MasterOutlineSection[] {
  const raw = (markdown || '').replace(/\r\n/g, '\n');
  if (!raw.trim()) return [];
  const lines = raw.split('\n');
  const sections: MasterOutlineSection[] = [];
  let currentHeading = '';
  let currentLevel: 1 | 2 | 3 = 2;
  let buffer: string[] = [];
  let introLines: string[] = [];
  let seenHeading = false;
  let idx = 0;

  const flush = () => {
    if (!seenHeading) {
      const introText = introLines.join('\n').trim();
      if (introText) {
        sections.push({
          id: `sec-intro-${idx++}`,
          level: 2,
          heading: '总纲导语与元信息',
          body: introText,
          rawText: introText,
        });
      }
      return;
    }
    const body = buffer.join('\n').trim();
    const prefix = '#'.repeat(currentLevel);
    sections.push({
      id: `sec-${idx++}`,
      level: currentLevel,
      heading: currentHeading,
      body,
      rawText: `${prefix} ${currentHeading}${body ? `\n\n${body}` : ''}`,
    });
  };

  for (const line of lines) {
    const m = line.match(/^(#{1,3})\s+(.+?)\s*$/);
    if (m) {
      flush();
      seenHeading = true;
      currentLevel = Math.min(3, Math.max(1, m[1].length)) as 1 | 2 | 3;
      currentHeading = m[2].replace(/\s+#+$/, '').trim();
      buffer = [];
    } else if (!seenHeading) {
      introLines.push(line);
    } else {
      buffer.push(line);
    }
  }
  flush();
  return sections;
}

function normalizeHeadingKey(heading: string): string {
  return (heading || '')
    .replace(/^#+\s*/, '')
    .replace(/[\s　:：·・\-—_【】\[\]()（）]/g, '')
    .toLowerCase()
    .trim();
}

export interface OutlineSectionReplaceResult {
  ok: boolean;
  markdown: string;
  reason?: string;
}

export function replaceMasterOutlineSectionResult(
  markdown: string,
  targetHeading: string,
  nextContent: string
): OutlineSectionReplaceResult {
  const cleanTarget = targetHeading.replace(/^#+\s*/, '').trim();
  const nextTrimmed = nextContent.trim();
  if (!cleanTarget) {
    return { ok: false, markdown, reason: '缺少目标小节标题' };
  }
  if (!nextTrimmed) {
    return { ok: false, markdown, reason: '替换内容为空' };
  }
  if (!markdown.trim()) {
    return { ok: false, markdown, reason: `当前总纲为空，找不到小节「${cleanTarget}」` };
  }

  const sections = parseMasterOutlineSections(markdown);
  let matchIndices: number[] = [];

  // 1. Exact trimmed match
  sections.forEach((s, idx) => {
    if (s.heading.trim() === cleanTarget) matchIndices.push(idx);
  });

  // 2. Normalized exact match
  if (matchIndices.length === 0) {
    const normTarget = normalizeHeadingKey(cleanTarget);
    if (normTarget) {
      sections.forEach((s, idx) => {
        if (normalizeHeadingKey(s.heading) === normTarget) matchIndices.push(idx);
      });
    }
  }

  // 3. Unique substring match only
  if (matchIndices.length === 0) {
    const normTarget = normalizeHeadingKey(cleanTarget);
    sections.forEach((s, idx) => {
      const normSec = normalizeHeadingKey(s.heading);
      if (
        normTarget &&
        normSec &&
        (normSec.includes(normTarget) || normTarget.includes(normSec))
      ) {
        matchIndices.push(idx);
      }
    });
  }

  if (matchIndices.length === 0) {
    return {
      ok: false,
      markdown,
      reason: `未在总纲中找到小节「${cleanTarget}」，已跳过以免误追加到末尾`,
    };
  }
  if (matchIndices.length > 1) {
    return {
      ok: false,
      markdown,
      reason: `「${cleanTarget}」匹配到 ${matchIndices.length} 个相似总纲小节，请明确小节全名`,
    };
  }

  const matchIdx = matchIndices[0];
  const replaced = sections.map((sec, i) => {
    if (i !== matchIdx) return sec.rawText;
    const hasOwnHeading = /^#{1,3}\s+/.test(nextTrimmed);
    if (hasOwnHeading) return nextTrimmed;
    if (sec.heading === '总纲导语与元信息') return nextTrimmed;
    return `${'#'.repeat(sec.level)} ${sec.heading}\n\n${nextTrimmed}`;
  });
  return { ok: true, markdown: replaced.join('\n\n') };
}

export function replaceMasterOutlineSection(
  markdown: string,
  targetHeading: string,
  nextContent: string
): string {
  return replaceMasterOutlineSectionResult(markdown, targetHeading, nextContent).markdown;
}

export function removeMasterOutlineSectionResult(
  markdown: string,
  targetHeading: string
): OutlineSectionReplaceResult {
  const cleanTarget = targetHeading.replace(/^#+\s*/, '').trim();
  if (!cleanTarget) {
    return { ok: false, markdown, reason: '缺少目标小节标题' };
  }
  if (!markdown.trim()) {
    return { ok: false, markdown, reason: '当前总纲为空' };
  }
  const sections = parseMasterOutlineSections(markdown);
  let matchIndices: number[] = [];
  sections.forEach((s, idx) => {
    if (s.heading.trim() === cleanTarget) matchIndices.push(idx);
  });
  if (matchIndices.length === 0) {
    const normTarget = normalizeHeadingKey(cleanTarget);
    if (normTarget) {
      sections.forEach((s, idx) => {
        if (normalizeHeadingKey(s.heading) === normTarget) matchIndices.push(idx);
      });
    }
  }
  if (matchIndices.length === 0) {
    return { ok: false, markdown, reason: `未在总纲中找到小节「${cleanTarget}」` };
  }
  if (matchIndices.length > 1) {
    return {
      ok: false,
      markdown,
      reason: `「${cleanTarget}」匹配到 ${matchIndices.length} 个相似小节，请确认准确标题`,
    };
  }
  const targetIdx = matchIndices[0];
  const remaining = sections.filter((_, i) => i !== targetIdx).map((s) => s.rawText);
  return { ok: true, markdown: remaining.join('\n\n') };
}

function parseCnNum(raw: string): number {
  const s = (raw || '').trim();
  if (!s) return 0;
  if (/^\d+$/.test(s)) return Number(s);
  const map: Record<string, number> = {
    零: 0,
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
    十: 10,
  };
  if (s === '十') return 10;
  if (s.length === 2 && s[0] === '十') return 10 + (map[s[1]] || 0);
  if (s.length === 2 && s[1] === '十') return (map[s[0]] || 0) * 10;
  if (s.length === 3 && s[1] === '十') return (map[s[0]] || 0) * 10 + (map[s[2]] || 0);
  return map[s] || 0;
}

function extractBookTitleTag(text: string): string {
  const m = text.match(/《([^》]+)》/);
  return m ? m[1].trim() : '';
}

function extractDeclaredVolumeCount(heading: string, body: string): {
  declaredCount: number | null;
  declaredChapters: number | null;
  indexVolumes: Array<{ num: number; title: string }>;
} {
  let declaredCount: number | null = null;
  let declaredChapters: number | null = null;

  // Prefer explicit count in the section heading (e.g. "现行基准：8卷800章" or "第1卷至第8卷")
  const headingRangeMatch = heading.match(/第\s*(\d+|[一二两三四五六七八九十]+)\s*卷\s*(?:至|到|-|—|~)\s*第?\s*(\d+|[一二两三四五六七八九十]+)\s*卷/);
  const headingCountMatch = heading.match(/(?:共|总计|现行基准[:：]?\s*)?(\d+|[一二两三四五六七八九十]+)\s*卷(?:\s*(\d+)\s*章)?/);
  if (headingRangeMatch) {
    const endN = parseCnNum(headingRangeMatch[2]);
    if (endN >= 1 && endN <= 60) declaredCount = endN;
  } else if (headingCountMatch) {
    const n = parseCnNum(headingCountMatch[1]);
    if (n >= 1 && n <= 60) declaredCount = n;
    if (headingCountMatch[2]) declaredChapters = Number(headingCountMatch[2]) || null;
  }

  // Parse explicit bullet/line volume index inside body (e.g. "- 第1卷（1—100章）《锈舱夺航》")
  const indexVolumes: Array<{ num: number; title: string }> = [];
  const seen = new Set<number>();
  for (const line of (body || '').split('\n')) {
    const t = line.trim();
    if (/旧版|废弃|原版|弃用/.test(t)) continue;
    const m = t.match(/^(?:[-*+]\s*|\d+[.)、]\s*)?(?:\*\*)?第\s*(\d+|[一二两三四五六七八九十]+)\s*卷/);
    if (m) {
      const num = parseCnNum(m[1]);
      if (num >= 1 && num <= 60 && !seen.has(num)) {
        seen.add(num);
        indexVolumes.push({ num, title: extractBookTitleTag(t) });
      }
    }
  }
  indexVolumes.sort((a, b) => a.num - b.num);

  if (declaredCount === null && indexVolumes.length >= 2) {
    declaredCount = indexVolumes[indexVolumes.length - 1].num;
  }

  // Fallback: look for non-deprecated "共X卷" / "X卷Y章" / "八卷..." in body
  if (declaredCount === null) {
    const cleanBodyLines = (body || '')
      .split('\n')
      .map((line) => line.replace(/[（(][^）)]*(?:旧版|原版|废弃|弃用)[^）)]*[）)]/g, ''))
      .join('\n');
    const bodyMatch = cleanBodyLines.match(/(?:共|总计|规划|调整为|扩为|缩为|现行基准[:：]?\s*)(\d+|[一二两三四五六七八九十]+)\s*卷(?:\s*(\d+)\s*章)?/);
    if (bodyMatch) {
      const n = parseCnNum(bodyMatch[1]);
      if (n >= 1 && n <= 60) declaredCount = n;
      if (bodyMatch[2]) declaredChapters = Number(bodyMatch[2]) || null;
    }
  }

  return { declaredCount, declaredChapters, indexVolumes };
}

export interface VolumePlanDrift {
  planSectionId: string | null;
  planSectionHeading: string | null;
  declaredCount: number | null;
  declaredChapters: number | null;
  subSections: Array<{ id: string; heading: string; volumeNum: number; title: string }>;
  missingVolumeNumbers: number[];
  excessVolumeNumbers: number[];
  mismatchedTitles: Array<{ volumeNum: number; expected: string; actual: string; heading: string }>;
  hasMismatch: boolean;
  summary: string;
}

export function detectVolumePlanDrift(markdown: string): VolumePlanDrift {
  const empty: VolumePlanDrift = {
    planSectionId: null,
    planSectionHeading: null,
    declaredCount: null,
    declaredChapters: null,
    subSections: [],
    missingVolumeNumbers: [],
    excessVolumeNumbers: [],
    mismatchedTitles: [],
    hasMismatch: false,
    summary: '',
  };
  const sections = parseMasterOutlineSections(markdown);
  if (sections.length === 0) return empty;

  const planIdx = sections.findIndex(
    (s) => s.level <= 2 && /分卷.*(?:规划|大纲|索引)|卷纲规划/.test(s.heading)
  );
  if (planIdx === -1) return empty;

  const planSec = sections[planIdx];
  const { declaredCount, declaredChapters, indexVolumes } = extractDeclaredVolumeCount(
    planSec.heading,
    planSec.body
  );

  const subSections: VolumePlanDrift['subSections'] = [];
  for (let i = planIdx + 1; i < sections.length; i += 1) {
    const s = sections[i];
    if (s.level <= planSec.level) break;
    const m = s.heading.match(/第\s*(\d+|[一二两三四五六七八九十]+)\s*卷/);
    if (m) {
      const volumeNum = parseCnNum(m[1]);
      if (volumeNum >= 1 && volumeNum <= 60) {
        subSections.push({
          id: s.id,
          heading: s.heading,
          volumeNum,
          title: extractBookTitleTag(s.heading),
        });
      }
    }
  }

  const subNumSet = new Set(subSections.map((s) => s.volumeNum));
  const missingVolumeNumbers: number[] = [];
  const excessVolumeNumbers: number[] = [];
  const mismatchedTitles: VolumePlanDrift['mismatchedTitles'] = [];

  if (declaredCount && subSections.length > 0) {
    for (let v = 1; v <= declaredCount; v += 1) {
      if (!subNumSet.has(v)) missingVolumeNumbers.push(v);
    }
    for (const s of subSections) {
      if (s.volumeNum > declaredCount && !excessVolumeNumbers.includes(s.volumeNum)) {
        excessVolumeNumbers.push(s.volumeNum);
      }
    }
  }

  if (indexVolumes.length > 0 && subSections.length > 0) {
    const normTitle = (t: string) =>
      t.replace(/[《》\s:：·・\-—_，,。.！!？?]/g, '').toLowerCase();
    for (const idxVol of indexVolumes) {
      if (!idxVol.title) continue;
      const matched = subSections.find((s) => s.volumeNum === idxVol.num);
      if (matched && matched.title) {
        const expN = normTitle(idxVol.title);
        const actN = normTitle(matched.title);
        if (expN && actN && !actN.includes(expN) && !expN.includes(actN)) {
          mismatchedTitles.push({
            volumeNum: idxVol.num,
            expected: idxVol.title,
            actual: matched.title,
            heading: matched.heading,
          });
        }
      }
    }
  }

  const parts: string[] = [];
  if (declaredCount && subSections.length > 0 && subSections.length !== declaredCount) {
    parts.push(`现行规划 ${declaredCount} 卷，下方目录子节为 ${subSections.length} 卷`);
  }
  if (missingVolumeNumbers.length > 0) {
    parts.push(`缺少第 ${missingVolumeNumbers.join('、')} 卷子节`);
  }
  if (excessVolumeNumbers.length > 0) {
    parts.push(`多出旧版第 ${excessVolumeNumbers.join('、')} 卷子节`);
  }
  if (mismatchedTitles.length > 0) {
    parts.push(`${mismatchedTitles.length} 个分卷子节标题与现行索引不一致`);
  }

  return {
    planSectionId: planSec.id,
    planSectionHeading: planSec.heading,
    declaredCount,
    declaredChapters,
    subSections,
    missingVolumeNumbers,
    excessVolumeNumbers,
    mismatchedTitles,
    hasMismatch: parts.length > 0,
    summary: parts.join('；'),
  };
}

export function inferMasterOutlineVolumeHint(novel: {
  masterOutline?: string;
  targetWordCountWan?: number;
  volumes?: Array<{ chapters?: unknown[] }>;
}): { volumeCount: number; chaptersPerVolume: number; sourceLabel: string } {
  const drift = detectVolumePlanDrift(novel.masterOutline || '');
  if (drift.declaredCount && drift.declaredCount >= 1) {
    const chPerVol =
      drift.declaredChapters && drift.declaredChapters >= drift.declaredCount * 10
        ? Math.max(10, Math.round(drift.declaredChapters / drift.declaredCount))
        : Math.max(
            20,
            Math.round(
              ((novel.targetWordCountWan || 100) * 10000) / 2200 / drift.declaredCount
            )
          );
    return {
      volumeCount: drift.declaredCount,
      chaptersPerVolume: Math.min(200, chPerVol),
      sourceLabel: `当前总纲规划 ${drift.declaredCount} 卷`,
    };
  }
  if (Array.isArray(novel.volumes) && novel.volumes.length >= 2) {
    const totalCh = novel.volumes.reduce(
      (sum, v) => sum + (Array.isArray(v.chapters) ? v.chapters.length : 0),
      0
    );
    const estChPerVol =
      totalCh >= novel.volumes.length * 10
        ? Math.round(totalCh / novel.volumes.length)
        : Math.max(
            30,
            Math.round(((novel.targetWordCountWan || 100) * 10000) / 2200 / novel.volumes.length)
          );
    return {
      volumeCount: novel.volumes.length,
      chaptersPerVolume: Math.min(200, estChPerVol),
      sourceLabel: `当前已有 ${novel.volumes.length} 个分卷`,
    };
  }
  const targetWan = Math.max(10, Number(novel.targetWordCountWan) || 100);
  const estVolumes = Math.max(3, Math.min(20, Math.round(targetWan / 20)));
  const estChPerVol = Math.max(30, Math.min(150, Math.round((targetWan * 10000) / 2200 / estVolumes)));
  return {
    volumeCount: estVolumes,
    chaptersPerVolume: estChPerVol,
    sourceLabel: `按目标 ${targetWan} 万字估算约 ${estVolumes} 卷`,
  };
}

export interface ResolvedChapterMatrix {
  functionTag: string;
  coreEvent: string;
  payoff: string;
  hookType: OutlineHookType | '';
  hookTypeRaw: string;
  hookNote: string;
  trackerReadout: string;
  foreshadowRefs: string[];
  chapterSpan: string;
  logicConsole?: string;
  beatRatio?: string;
}

export function normalizeHookType(raw?: string): OutlineHookType | '' {
  const text = (raw || '').trim();
  if (!text) return '';
  for (const t of OUTLINE_HOOK_TYPES) {
    if (text.startsWith(t) || text.includes(t)) return t;
  }
  if (/悬念|线索|揭晓|真相|秘密|异动|谜/.test(text)) return '信息';
  if (/抉择|二选一|投名状|决定|赌/.test(text)) return '选择';
  if (/身份|掉马|认出|现身|重逢|撞破/.test(text)) return '身份';
  if (/金句|余韵|叩问|道心|主题|告别/.test(text)) return '主题';
  if (/追杀|危机|死局|包围|警报|倒计时|突袭|杀意/.test(text)) return '危机';
  return '';
}

function extractTaggedSegment(text: string, labels: string[]): string {
  for (const label of labels) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(
      `(?:^|\\n)\\s*(?:[-*]\\s*)?(?:\\*\\*)?【${escaped}】(?:\\*\\*)?\\s*[：:]?\\s*([^\\n]+)`,
      'i'
    );
    const m = text.match(re);
    if (m && m[1]?.trim()) return m[1].trim();
  }
  return '';
}

function extractForeshadowMarkers(text: string): string[] {
  const refs = new Set<string>();
  const bracketMatches = text.matchAll(/(?:埋|收|复现)\s*(F\d{1,3})/gi);
  for (const m of bracketMatches) {
    refs.add(m[0].replace(/\s+/g, '').toUpperCase());
  }
  const inlineBlock = text.match(/〔伏笔[：:]([^〕]+)〕/);
  if (inlineBlock && inlineBlock[1]) {
    for (const part of inlineBlock[1].split(/[／/、,，]+/)) {
      const cleaned = part.trim();
      if (cleaned) refs.add(cleaned);
    }
  }
  return Array.from(refs);
}

export function extractChapterMatrix(chapter: Chapter): ResolvedChapterMatrix {
  const outline = (chapter.outline || '').trim();
  const saved = chapter.matrix;

  const parsedTag =
    extractTaggedSegment(outline, ['类型', '功能标签', '功能']) ||
    (outline.match(/\*\*【类型】\*\*[：:]\s*([^\n*]+)/)?.[1]?.trim() ?? '');

  const parsedLogicConsole = extractTaggedSegment(outline, ['逻辑控制台', '逻辑校验']);
  const parsedBeatRatio = extractTaggedSegment(outline, ['节拍配比', '细略节拍', '情节点']);

  const parsedEvent =
    extractTaggedSegment(outline, ['核心事件', '剧情推演']) ||
    parsedLogicConsole ||
    outline
      .replace(/\*\*【类型】\*\*[^\n]*/g, '')
      .replace(/【[^】]+】/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140);

  const parsedPayoff = extractTaggedSegment(outline, ['爽点落点', '爽点', '核心爽点', '情绪回报']);
  const parsedHookRaw =
    extractTaggedSegment(outline, ['主钩类型', '主钩', '黄金钩子', '章尾钩子']) ||
    (outline.match(/\[黄金钩子\][：:]?\s*([^\n]+)/)?.[1]?.trim() ?? '');

  const parsedTracker = extractTaggedSegment(outline, ['状态读数', '数值读数', '账本', '进度读数']);
  const parsedSpan = extractTaggedSegment(outline, ['章序区间', '合章区间']);

  const hookTypeRaw = (saved?.hookType ?? parsedHookRaw).trim();
  const hookNote =
    (saved?.hookNote ?? '').trim() ||
    (hookTypeRaw.includes('：') || hookTypeRaw.includes(':')
      ? hookTypeRaw.split(/[：:]/).slice(1).join('：').trim()
      : hookTypeRaw);

  const refs =
    saved?.foreshadowRefs && saved.foreshadowRefs.length > 0
      ? saved.foreshadowRefs
      : extractForeshadowMarkers(outline);

  return {
    functionTag: (saved?.functionTag ?? parsedTag).trim(),
    coreEvent: (saved?.coreEvent ?? parsedEvent).trim(),
    payoff: (saved?.payoff ?? parsedPayoff).trim(),
    hookType: normalizeHookType(hookTypeRaw),
    hookTypeRaw,
    hookNote,
    trackerReadout: (saved?.trackerReadout ?? parsedTracker).trim(),
    foreshadowRefs: refs,
    chapterSpan: (saved?.chapterSpan ?? parsedSpan).trim(),
    ...(parsedLogicConsole ? { logicConsole: parsedLogicConsole } : {}),
    ...(parsedBeatRatio ? { beatRatio: parsedBeatRatio } : {}),
  };
}

export function sanitizeChapterMatrix(matrix?: ChapterOutlineMatrix): ChapterOutlineMatrix | undefined {
  if (!matrix) return undefined;
  const out: ChapterOutlineMatrix = {};
  if (matrix.functionTag?.trim()) out.functionTag = matrix.functionTag.trim();
  if (matrix.coreEvent?.trim()) out.coreEvent = matrix.coreEvent.trim();
  if (matrix.payoff?.trim()) out.payoff = matrix.payoff.trim();
  if (matrix.hookType?.trim()) out.hookType = matrix.hookType.trim();
  if (matrix.hookNote?.trim()) out.hookNote = matrix.hookNote.trim();
  if (matrix.trackerReadout?.trim()) out.trackerReadout = matrix.trackerReadout.trim();
  if (matrix.chapterSpan?.trim()) out.chapterSpan = matrix.chapterSpan.trim();
  if (Array.isArray(matrix.foreshadowRefs) && matrix.foreshadowRefs.length > 0) {
    out.foreshadowRefs = matrix.foreshadowRefs.map((s) => s.trim()).filter(Boolean);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function syncMatrixToOutlineText(
  currentOutline: string,
  next: ChapterOutlineMatrix
): string {
  const trimmed = (currentOutline || '').trim();
  const blocks: string[] = [];
  if (next.functionTag?.trim()) blocks.push(`- **【类型】**：${next.functionTag.trim()}`);
  if (next.coreEvent?.trim()) {
    const refsStr =
      next.foreshadowRefs && next.foreshadowRefs.length > 0
        ? ` 〔伏笔：${next.foreshadowRefs.join('／')}〕`
        : '';
    blocks.push(`- **【核心事件】**：${next.coreEvent.trim()}${refsStr}`);
  }
  if (next.payoff?.trim()) blocks.push(`- **【爽点落点】**：${next.payoff.trim()}`);
  if (next.hookType?.trim() || next.hookNote?.trim()) {
    const label = [next.hookType?.trim(), next.hookNote?.trim()].filter(Boolean).join('：');
    blocks.push(`- **【主钩类型】**：${label}`);
  }
  if (next.trackerReadout?.trim()) blocks.push(`- **【状态读数】**：${next.trackerReadout.trim()}`);

  if (!trimmed) {
    return blocks.join('\n');
  }
  // If original outline is already mostly structured tagged lines, replace tagged lines cleanly
  const nonTagLines = trimmed
    .split('\n')
    .filter(
      (line) =>
        !/^\s*(?:[-*]\s*)?(?:\*\*)?【(?:类型|功能标签|核心事件|爽点|爽点落点|主钩|主钩类型|状态读数|数值读数)】(?:\*\*)?/i.test(
          line
        )
    )
    .join('\n')
    .trim();

  if (!nonTagLines) return blocks.join('\n');
  return `${blocks.join('\n')}\n\n${nonTagLines}`;
}

export interface HookStreakWarning {
  hookType: OutlineHookType;
  chapterNumbers: number[];
  message: string;
}

export interface PayoffGapWarning {
  chapterNumbers: number[];
  message: string;
}

export interface MatrixForeshadowIssue {
  code: string;
  issueType: 'payoff_before_plant' | 'unclosed_marker';
  chapterNumbers: number[];
  message: string;
}

export interface OutlineGuardrailReport {
  totalChapters: number;
  outlinedChapters: number;
  emptyOutlineChapters: number[];
  hookStreaks: HookStreakWarning[];
  payoffGaps: PayoffGapWarning[];
  foreshadowIssues: MatrixForeshadowIssue[];
  chapterHookStreakMap: Record<string, OutlineHookType>;
  chapterPayoffGapSet: Set<string>;
}

export function runOutlineStructureGuardrails(novel: Novel): OutlineGuardrailReport {
  const chapters = getNovelChapters(novel)
    .slice()
    .sort((a, b) => a.chapterNumber - b.chapterNumber);

  const emptyOutlineChapters: number[] = [];
  const hookStreaks: HookStreakWarning[] = [];
  const payoffGaps: PayoffGapWarning[] = [];
  const foreshadowIssues: MatrixForeshadowIssue[] = [];
  const chapterHookStreakMap: Record<string, OutlineHookType> = {};
  const chapterPayoffGapSet = new Set<string>();

  let runHook: OutlineHookType | '' = '';
  let runChapters: Array<{ id: string; num: number }> = [];

  const flushHookRun = () => {
    if (runHook && runChapters.length >= 3) {
      const nums = runChapters.map((c) => c.num);
      for (const c of runChapters) chapterHookStreakMap[c.id] = runHook;
      hookStreaks.push({
        hookType: runHook,
        chapterNumbers: nums,
        message: `第 ${nums[0]}–${nums[nums.length - 1]} 章连续 ${nums.length} 章使用「${runHook}」主钩，建议轮换为其他钩型防疲劳。`,
      });
    }
    runChapters = [];
  };

  let gapRun: Array<{ id: string; num: number }> = [];
  const flushPayoffGap = () => {
    if (gapRun.length >= 4) {
      const nums = gapRun.map((c) => c.num);
      for (const c of gapRun) chapterPayoffGapSet.add(c.id);
      payoffGaps.push({
        chapterNumbers: nums,
        message: `第 ${nums[0]}–${nums[nums.length - 1]} 章连续 ${nums.length} 章缺少明确爽点落点，注意中段防注水。`,
      });
    }
    gapRun = [];
  };

  const markerMap = new Map<string, { planted: number[]; closed: number[]; reviews: number[] }>();

  let outlinedCount = 0;
  for (const ch of chapters) {
    if (!ch.outline.trim()) {
      emptyOutlineChapters.push(ch.chapterNumber);
      flushHookRun();
      flushPayoffGap();
      runHook = '';
      continue;
    }
    outlinedCount += 1;
    const mat = extractChapterMatrix(ch);

    // Hook 3-peat check
    if (mat.hookType) {
      if (mat.hookType === runHook) {
        runChapters.push({ id: ch.id, num: ch.chapterNumber });
      } else {
        flushHookRun();
        runHook = mat.hookType;
        runChapters = [{ id: ch.id, num: ch.chapterNumber }];
      }
    } else {
      flushHookRun();
      runHook = '';
    }

    // Payoff gap check (only meaningful when author uses structured matrix or transitions)
    const isTransitionTag = /(?:过渡|缓冲|蓄力|铺垫)/.test(mat.functionTag) && !/(?:爆发|反转|高光|突破)/.test(mat.functionTag);
    if ((!mat.payoff && isTransitionTag) || (!mat.payoff && mat.functionTag && ch.outline.length < 60)) {
      gapRun.push({ id: ch.id, num: ch.chapterNumber });
    } else {
      flushPayoffGap();
    }

    // Foreshadow Fxx sequence check
    for (const ref of mat.foreshadowRefs) {
      const m = ref.match(/^(埋|收|复现)(F\d{1,3})$/i);
      if (!m) continue;
      const op = m[1];
      const code = m[2].toUpperCase();
      const entry = markerMap.get(code) || { planted: [], closed: [], reviews: [] };
      if (op === '埋') entry.planted.push(ch.chapterNumber);
      else if (op === '收') entry.closed.push(ch.chapterNumber);
      else entry.reviews.push(ch.chapterNumber);
      markerMap.set(code, entry);
    }
  }
  flushHookRun();
  flushPayoffGap();

  for (const [code, data] of markerMap.entries()) {
    const firstPlant = data.planted.length > 0 ? Math.min(...data.planted) : null;
    const firstClose = data.closed.length > 0 ? Math.min(...data.closed) : null;
    if (firstPlant !== null && firstClose !== null && firstClose < firstPlant) {
      foreshadowIssues.push({
        code,
        issueType: 'payoff_before_plant',
        chapterNumbers: [firstClose, firstPlant],
        message: `伏笔 ${code} 回收章（第${firstClose}章）早于埋设章（第${firstPlant}章），存在因果倒置。`,
      });
    } else if (firstPlant !== null && firstClose === null && outlinedCount >= firstPlant + 8) {
      foreshadowIssues.push({
        code,
        issueType: 'unclosed_marker',
        chapterNumbers: [firstPlant],
        message: `伏笔 ${code} 自第 ${firstPlant} 章埋设后尚无「收${code}」标记，请核对是否遗漏回收。`,
      });
    }
  }

  return {
    totalChapters: chapters.length,
    outlinedChapters: outlinedCount,
    emptyOutlineChapters,
    hookStreaks,
    payoffGaps,
    foreshadowIssues,
    chapterHookStreakMap,
    chapterPayoffGapSet,
  };
}

// ===== Snapshot Stack for Rollback Safety =====

const SNAPSHOT_PREFIX = 'moshu::refactor_snapshots::';
const IDB_SNAPSHOT_PREFIX = 'idb::refactor_snapshots::';
let lastSnapshotStorageWarning: string | null = null;

export function getSnapshotStorageWarning(): string | null {
  return lastSnapshotStorageWarning;
}

export function buildNovelSnapshotSummary(snap: NovelSnapshotEntry): NovelSnapshotEntry {
  const chapters = getNovelChapters({
    volumes: snap.volumes || [],
  } as unknown as Novel);
  const derivedCount =
    typeof snap.chapterCount === 'number' ? snap.chapterCount : chapters.length;
  const derivedWords =
    typeof snap.totalWords === 'number'
      ? snap.totalWords
      : chapters.reduce((s, c) => s + countWords(c.content || ''), 0);
  return {
    id: snap.id,
    novelId: snap.novelId,
    createdAt: snap.createdAt,
    label: snap.label,
    fingerprint: snap.fingerprint,
    revision: snap.revision,
    chapterCount: derivedCount,
    totalWords: derivedWords,
    summaryOnly: true,
    masterOutline: '',
    volumes: [],
    worldBible: [],
    coreFields: {
      tagline: '',
      synopsis: '',
      goldenFinger: '',
      coreConflict: '',
      worldRules: '',
      powerHierarchy: '',
      protagonistProfile: { appearance: '', identity: '', upgradePath: '' },
    },
  };
}

export function createNovelSnapshotEntry(novel: Novel, label: string): NovelSnapshotEntry {
  const chapters = getNovelChapters(novel);
  const totalWords = chapters.reduce((sum, ch) => sum + countWords(ch.content || ''), 0);
  return {
    id: uid('snap'),
    novelId: novel.id,
    createdAt: Date.now(),
    label,
    fingerprint: novel.contentHash || computeNovelFingerprint(novel),
    revision: novel.revision,
    chapterCount: chapters.length,
    totalWords,
    summaryOnly: false,
    masterOutline: novel.masterOutline,
    volumes: JSON.parse(JSON.stringify(novel.volumes)),
    worldBible: JSON.parse(JSON.stringify(novel.worldBible)),
    coreFields: {
      tagline: novel.tagline,
      synopsis: novel.synopsis,
      goldenFinger: novel.goldenFinger,
      coreConflict: novel.coreConflict,
      worldRules: novel.worldRules,
      powerHierarchy: novel.powerHierarchy,
      protagonistProfile: { ...novel.protagonistProfile },
    },
  };
}

export function loadNovelSnapshots(novelId: string): NovelSnapshotEntry[] {
  try {
    const raw = localStorage.getItem(`${SNAPSHOT_PREFIX}${novelId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as NovelSnapshotEntry[]) : [];
  } catch {
    return [];
  }
}

export async function hydrateNovelSnapshots(novelId: string): Promise<NovelSnapshotEntry[]> {
  if (!novelId) return [];
  const local = loadNovelSnapshots(novelId);
  const idb = await getIdbItem<NovelSnapshotEntry[]>(`${IDB_SNAPSHOT_PREFIX}${novelId}`);
  const idbList = Array.isArray(idb) ? idb : [];
  if (idbList.length === 0) return local;
  const mergedMap = new Map<string, NovelSnapshotEntry>();
  // Full IDB entries always override summary-only local entries with the same ID
  for (const s of idbList) {
    if (s && s.id) mergedMap.set(s.id, s);
  }
  for (const s of local) {
    if (s && s.id && !mergedMap.has(s.id)) {
      mergedMap.set(s.id, s);
    }
  }
  return Array.from(mergedMap.values())
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 10);
}

function persistLocalSnapshotSummaries(novelId: string, entries: NovelSnapshotEntry[]): boolean {
  const summaries = entries.slice(0, 10).map(buildNovelSnapshotSummary);
  try {
    localStorage.setItem(`${SNAPSHOT_PREFIX}${novelId}`, JSON.stringify(summaries));
    return true;
  } catch {
    try {
      localStorage.setItem(`${SNAPSHOT_PREFIX}${novelId}`, JSON.stringify(summaries.slice(0, 3)));
      return true;
    } catch {
      return false;
    }
  }
}

export interface SnapshotSaveResult {
  ok: boolean;
  snapshot: NovelSnapshotEntry;
  snapshots: NovelSnapshotEntry[];
  savedToIdb: boolean;
  savedSummaryToLocal: boolean;
  error?: string;
}

export async function saveNovelSnapshotVerified(
  novel: Novel,
  label: string
): Promise<SnapshotSaveResult> {
  const snapshot = createNovelSnapshotEntry(novel, label);
  const existing = await hydrateNovelSnapshots(novel.id);
  const nextAll = [snapshot, ...existing.filter((s) => s.id !== snapshot.id)].slice(0, 10);

  const idbRes = await setIdbItem(`${IDB_SNAPSHOT_PREFIX}${novel.id}`, nextAll);
  const savedLocal = persistLocalSnapshotSummaries(novel.id, nextAll);

  if (!idbRes.ok) {
    lastSnapshotStorageWarning = idbRes.error || 'IndexedDB 写入失败，完整回退快照未能持久保存';
    return {
      ok: false,
      snapshot,
      snapshots: nextAll,
      savedToIdb: false,
      savedSummaryToLocal: savedLocal,
      error: lastSnapshotStorageWarning,
    };
  }
  lastSnapshotStorageWarning = savedLocal
    ? null
    : 'localStorage 目录空间紧张，完整回退快照已保存至 IndexedDB';
  return {
    ok: true,
    snapshot,
    snapshots: nextAll,
    savedToIdb: true,
    savedSummaryToLocal: savedLocal,
  };
}

export function saveNovelSnapshot(novel: Novel, label: string): NovelSnapshotEntry[] {
  const snapshot = createNovelSnapshotEntry(novel, label);
  const localExisting = loadNovelSnapshots(novel.id);
  const nextLocalMeta = [buildNovelSnapshotSummary(snapshot), ...localExisting].slice(0, 10);
  persistLocalSnapshotSummaries(novel.id, nextLocalMeta);

  void getIdbItem<NovelSnapshotEntry[]>(`${IDB_SNAPSHOT_PREFIX}${novel.id}`).then((idbExisting) => {
    const base = Array.isArray(idbExisting) ? idbExisting : localExisting.filter((s) => !s.summaryOnly);
    const mergedFull = [snapshot, ...base.filter((s) => s.id !== snapshot.id)].slice(0, 10);
    return setIdbItem(`${IDB_SNAPSHOT_PREFIX}${novel.id}`, mergedFull).then((res) => {
      if (!res.ok) {
        lastSnapshotStorageWarning = res.error || 'IndexedDB 写入失败，完整快照未持久化';
      } else {
        lastSnapshotStorageWarning = null;
      }
    });
  });

  return [snapshot, ...localExisting].slice(0, 5);
}

export function restoreNovelFromSnapshotSafe(
  novel: Novel,
  snap: NovelSnapshotEntry
): { ok: true; nextNovel: Novel } | { ok: false; nextNovel: Novel; reason: string } {
  if (snap.summaryOnly) {
    return {
      ok: false,
      nextNovel: novel,
      reason: '该快照仅为摘要索引（正文实体仍在 IndexedDB 恢复中或已缺失），已阻止空数据覆盖原作品',
    };
  }
  const restored: Novel = stampNovelVersion(
    {
      ...novel,
      masterOutline: snap.masterOutline,
      volumes: JSON.parse(JSON.stringify(snap.volumes)),
      worldBible: JSON.parse(JSON.stringify(snap.worldBible)),
      tagline: snap.coreFields.tagline,
      synopsis: snap.coreFields.synopsis,
      goldenFinger: snap.coreFields.goldenFinger,
      coreConflict: snap.coreFields.coreConflict,
      worldRules: snap.coreFields.worldRules,
      powerHierarchy: snap.coreFields.powerHierarchy,
      protagonistProfile: { ...snap.coreFields.protagonistProfile },
    },
    'rollback'
  );
  return { ok: true, nextNovel: restored };
}

export function restoreNovelFromSnapshot(novel: Novel, snap: NovelSnapshotEntry): Novel {
  return restoreNovelFromSnapshotSafe(novel, snap).nextNovel;
}

// ===== Atomic Synced Change Applier (delegating to Patch Engine) =====

export type { PatchApplyBatchResult, SyncedChangeFailure };

export function applySyncedChangesToNovel(
  novel: Novel,
  changes: SyncedChangeItem[]
): PatchApplyBatchResult {
  return applySyncedChangesWithEngine(novel, changes);
}
