import {
  AgentRoleRoutingConfig,
  BackupMergeStrategy,
  MoshuBackupEnvelope,
  MoshuBackupPayload,
  Novel,
  PromptTemplate,
  ReferenceCard,
  SceneModelRoutingConfig,
  SkillOverride,
  StyleFusionCard,
  TemplateOverride,
  WritingSkill,
} from './types';
import { getNovelChapters, uid } from './utils';

async function sha256Hex(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(text);
    const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback non-cryptographic checksum for environments without SubtleCrypto
  let h1 = 0xdeadbeef ^ text.length;
  let h2 = 0x41c6ce57 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export async function buildBackupEnvelope(payload: MoshuBackupPayload): Promise<MoshuBackupEnvelope> {
  const canonicalPayload = JSON.stringify(payload);
  const checksumSha256 = await sha256Hex(canonicalPayload);
  const chapters = payload.novels.reduce((sum, n) => sum + getNovelChapters(n).length, 0);
  const worldBible = payload.novels.reduce((sum, n) => sum + (n.worldBible?.length || 0), 0);

  return {
    app: 'moshu-studio',
    formatVersion: 1,
    exportedAt: Date.now(),
    checksumSha256,
    summary: {
      novels: payload.novels.length,
      chapters,
      worldBible,
      fusionCards: payload.fusionCards.length,
      customTemplates: payload.customTemplates.length,
      modifiedOfficialTemplates: Object.keys(payload.templateOverrides || {}).length,
      customSkills: payload.customSkills.length,
      modifiedOfficialSkills: Object.keys(payload.skillOverrides || {}).length,
      userRefCards: payload.userRefCards.length,
    },
    payload,
  };
}

export const MAX_BACKUP_FILE_BYTES = 25 * 1024 * 1024;
const VALID_CHANNELS = new Set(['男频', '女频', '通用']);
const VALID_WORK_MODES = new Set(['long_novel', 'short_story', 'interactive_script']);
const VALID_CHAPTER_STATUSES = new Set(['outline', 'draft', 'revised', 'done']);
const VALID_BIBLE_CATEGORIES = new Set([
  'worldview',
  'character',
  'foreshadow',
  'location',
  'item',
  'event',
]);

function validateAndNormalizeBackupNovels(
  rawNovels: unknown[]
): { ok: true; novels: Novel[] } | { ok: false; error: string } {
  const normalized: Novel[] = [];
  for (let i = 0; i < rawNovels.length; i++) {
    const raw = rawNovels[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, error: `备份数据异常：第 ${i + 1} 本作品对象结构无效。` };
    }
    const n = raw as Record<string, unknown>;
    if (typeof n.id !== 'string' || !n.id.trim()) {
      return { ok: false, error: `备份数据异常：第 ${i + 1} 本作品缺少有效 ID。` };
    }
    if (typeof n.title !== 'string') {
      return { ok: false, error: `备份数据异常：作品「${n.id}」缺少有效标题。` };
    }
    if (!Array.isArray(n.volumes)) {
      return { ok: false, error: `备份数据异常：作品《${n.title || n.id}》缺少有效的分卷数组（volumes）。` };
    }

    const volumes = [];
    for (let vIdx = 0; vIdx < n.volumes.length; vIdx++) {
      const rawVol = n.volumes[vIdx];
      if (!rawVol || typeof rawVol !== 'object' || Array.isArray(rawVol)) {
        return {
          ok: false,
          error: `备份数据异常：作品《${n.title || n.id}》第 ${vIdx + 1} 卷结构无效。`,
        };
      }
      const v = rawVol as Record<string, unknown>;
      if (!Array.isArray(v.chapters)) {
        return {
          ok: false,
          error: `备份数据异常：作品《${n.title || n.id}》分卷「${String(v.title || vIdx + 1)}」缺少章节列表。`,
        };
      }
      const chapters = [];
      for (let cIdx = 0; cIdx < v.chapters.length; cIdx++) {
        const rawCh = v.chapters[cIdx];
        if (!rawCh || typeof rawCh !== 'object' || Array.isArray(rawCh)) {
          return {
            ok: false,
            error: `备份数据异常：作品《${n.title || n.id}》分卷第 ${cIdx + 1} 章结构无效。`,
          };
        }
        const ch = rawCh as Record<string, unknown>;
        const chapNum = Number(ch.chapterNumber);
        if (!Number.isFinite(chapNum) || chapNum < 1) {
          return {
            ok: false,
            error: `备份数据异常：作品《${n.title || n.id}》存在非法章号（chapterNumber）。`,
          };
        }
        chapters.push({
          ...ch,
          id: typeof ch.id === 'string' && ch.id.trim() ? ch.id : uid('ch'),
          chapterNumber: Math.min(50000, Math.floor(chapNum)),
          title: typeof ch.title === 'string' ? ch.title : `第${Math.floor(chapNum)}章`,
          outline: typeof ch.outline === 'string' ? ch.outline : '',
          content: typeof ch.content === 'string' ? ch.content : '',
          summary: typeof ch.summary === 'string' ? ch.summary : '',
          status:
            typeof ch.status === 'string' && VALID_CHAPTER_STATUSES.has(ch.status)
              ? (ch.status as Novel['volumes'][number]['chapters'][number]['status'])
              : 'outline',
          ...(typeof ch.revision === 'number' && Number.isFinite(ch.revision) ? { revision: ch.revision } : {}),
          ...(typeof ch.contentHash === 'string' ? { contentHash: ch.contentHash } : {}),
          ...(typeof ch.lastEditSource === 'string'
            ? { lastEditSource: ch.lastEditSource as Novel['lastEditSource'] }
            : {}),
          updatedAt: typeof ch.updatedAt === 'number' && Number.isFinite(ch.updatedAt) ? ch.updatedAt : Date.now(),
        });
      }
      volumes.push({
        ...v,
        id: typeof v.id === 'string' && v.id.trim() ? v.id : uid('vol'),
        title: typeof v.title === 'string' ? v.title : `第${vIdx + 1}卷`,
        arc: typeof v.arc === 'string' ? v.arc : '',
        chapters,
      });
    }

    const rawBible = Array.isArray(n.worldBible) ? n.worldBible : [];
    const worldBible = rawBible
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
      .map((b) => ({
        ...b,
        id: typeof b.id === 'string' && b.id.trim() ? b.id : uid('wb'),
        category:
          typeof b.category === 'string' && VALID_BIBLE_CATEGORIES.has(b.category)
            ? (b.category as Novel['worldBible'][number]['category'])
            : 'worldview',
        name: typeof b.name === 'string' ? b.name : '未命名设定',
        description: typeof b.description === 'string' ? b.description : '',
        status: typeof b.status === 'string' ? b.status : '',
        ...(typeof b.revision === 'number' && Number.isFinite(b.revision) ? { revision: b.revision } : {}),
        ...(typeof b.contentHash === 'string' ? { contentHash: b.contentHash } : {}),
        updatedAt: typeof b.updatedAt === 'number' && Number.isFinite(b.updatedAt) ? b.updatedAt : Date.now(),
      }));

    const rawNotes = Array.isArray(n.notes) ? n.notes : [];
    const notes = rawNotes
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
      .map((nt) => ({
        id: typeof nt.id === 'string' && nt.id.trim() ? nt.id : uid('note'),
        title: typeof nt.title === 'string' ? nt.title : '随手笔记',
        content: typeof nt.content === 'string' ? nt.content : '',
        updatedAt: typeof nt.updatedAt === 'number' && Number.isFinite(nt.updatedAt) ? nt.updatedAt : Date.now(),
      }));

    const rawProtagonist =
      n.protagonistProfile && typeof n.protagonistProfile === 'object'
        ? (n.protagonistProfile as Record<string, unknown>)
        : {};
    const rawStyle =
      n.styleStandard && typeof n.styleStandard === 'object'
        ? (n.styleStandard as Record<string, unknown>)
        : {};

    normalized.push({
      ...(n as unknown as Novel),
      id: n.id.trim(),
      title: n.title.trim() || '未命名作品',
      workMode:
        typeof n.workMode === 'string' && VALID_WORK_MODES.has(n.workMode)
          ? (n.workMode as Novel['workMode'])
          : 'long_novel',
      channel:
        typeof n.channel === 'string' && VALID_CHANNELS.has(n.channel)
          ? (n.channel as Novel['channel'])
          : '男频',
      categoryLine: typeof n.categoryLine === 'string' ? n.categoryLine : '',
      genres: Array.isArray(n.genres) ? n.genres.filter((g): g is string => typeof g === 'string') : [],
      tags: Array.isArray(n.tags) ? n.tags.filter((t): t is string => typeof t === 'string') : [],
      platform: typeof n.platform === 'string' ? n.platform : '通用网文',
      targetWordCountWan:
        typeof n.targetWordCountWan === 'number' && Number.isFinite(n.targetWordCountWan)
          ? n.targetWordCountWan
          : 100,
      tagline: typeof n.tagline === 'string' ? n.tagline : '',
      synopsis: typeof n.synopsis === 'string' ? n.synopsis : '',
      goldenFinger: typeof n.goldenFinger === 'string' ? n.goldenFinger : '',
      coreConflict: typeof n.coreConflict === 'string' ? n.coreConflict : '',
      worldRules: typeof n.worldRules === 'string' ? n.worldRules : '',
      powerHierarchy: typeof n.powerHierarchy === 'string' ? n.powerHierarchy : '',
      protagonistProfile: {
        appearance: typeof rawProtagonist.appearance === 'string' ? rawProtagonist.appearance : '',
        identity: typeof rawProtagonist.identity === 'string' ? rawProtagonist.identity : '',
        upgradePath: typeof rawProtagonist.upgradePath === 'string' ? rawProtagonist.upgradePath : '',
      },
      styleStandard: {
        narrative: typeof rawStyle.narrative === 'string' ? rawStyle.narrative : '',
        sentenceStyle: typeof rawStyle.sentenceStyle === 'string' ? rawStyle.sentenceStyle : '',
        dialogueRatio: typeof rawStyle.dialogueRatio === 'string' ? rawStyle.dialogueRatio : '',
        twistDensity: typeof rawStyle.twistDensity === 'string' ? rawStyle.twistDensity : '',
      },
      fusionCardId: typeof n.fusionCardId === 'string' ? n.fusionCardId : null,
      masterOutline: typeof n.masterOutline === 'string' ? n.masterOutline : '',
      volumes,
      worldBible,
      notes,
      ...(typeof n.revision === 'number' && Number.isFinite(n.revision) ? { revision: n.revision } : {}),
      ...(typeof n.contentHash === 'string' ? { contentHash: n.contentHash } : {}),
      ...(typeof n.lastEditSource === 'string'
        ? { lastEditSource: n.lastEditSource as Novel['lastEditSource'] }
        : {}),
      updatedAt: typeof n.updatedAt === 'number' && Number.isFinite(n.updatedAt) ? n.updatedAt : Date.now(),
    });
  }
  return { ok: true, novels: normalized };
}

export function triggerBackupDownload(envelope: MoshuBackupEnvelope): string {
  const d = new Date(envelope.exportedAt);
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(
    d.getDate()
  ).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(
    2,
    '0'
  )}`;
  const filename = `moshu-backup-${stamp}.moshu.json`;
  const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return filename;
}

export interface ParsedBackupResult {
  ok: true;
  envelope: MoshuBackupEnvelope;
  checksumVerified: boolean;
  isLegacyFormat: boolean;
}

export type ParseBackupError = { ok: false; error: string };

export async function parseAndVerifyBackupJson(rawText: string): Promise<ParsedBackupResult | ParseBackupError> {
  if (rawText.length > MAX_BACKUP_FILE_BYTES * 1.4) {
    return {
      ok: false,
      error: '备份文件体积超过 25MB 安全解析上限，请拆分作品后导入。',
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: '备份文件不是有效的 JSON 格式，请检查文件是否损坏或被截断。' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: '备份文件内容为空或结构无效。' };
  }

  const obj = parsed as Record<string, unknown>;

  // Support both new envelope format (v1) and legacy { novels, fusionCards } backups
  if (obj.app === 'moshu-studio' && obj.payload && typeof obj.payload === 'object') {
    const rawPayload = obj.payload as Partial<MoshuBackupPayload>;
    if (!Array.isArray(rawPayload.novels)) {
      return { ok: false, error: '备份包缺少有效的作品列表字段（novels）。' };
    }

    // Verify SHA-256 against the exact payload JSON first
    const computed = await sha256Hex(JSON.stringify(rawPayload));
    const expected = typeof obj.checksumSha256 === 'string' ? obj.checksumSha256 : '';
    const checksumVerified = Boolean(expected && computed === expected);
    if (expected && !checksumVerified) {
      return {
        ok: false,
        error: '备份校验指纹（SHA-256）不匹配，文件可能已被修改或下载不完整，已拦截导入。',
      };
    }

    const validatedNovels = validateAndNormalizeBackupNovels(rawPayload.novels);
    if (!validatedNovels.ok) {
      return { ok: false, error: validatedNovels.error };
    }

    const payload: MoshuBackupPayload = {
      novels: validatedNovels.novels,
      fusionCards: Array.isArray(rawPayload.fusionCards)
        ? rawPayload.fusionCards.filter((x): x is StyleFusionCard => Boolean(x && typeof x === 'object' && typeof x.id === 'string'))
        : [],
      customTemplates: Array.isArray(rawPayload.customTemplates)
        ? rawPayload.customTemplates.filter((x): x is PromptTemplate => Boolean(x && typeof x === 'object' && typeof x.id === 'string'))
        : [],
      templateOverrides:
        rawPayload.templateOverrides && typeof rawPayload.templateOverrides === 'object'
          ? (rawPayload.templateOverrides as Record<string, TemplateOverride>)
          : {},
      customSkills: Array.isArray(rawPayload.customSkills)
        ? rawPayload.customSkills.filter((x): x is WritingSkill => Boolean(x && typeof x === 'object' && typeof x.id === 'string'))
        : [],
      skillOverrides:
        rawPayload.skillOverrides && typeof rawPayload.skillOverrides === 'object'
          ? (rawPayload.skillOverrides as Record<string, SkillOverride>)
          : {},
      userRefCards: Array.isArray(rawPayload.userRefCards)
        ? rawPayload.userRefCards.filter((x): x is ReferenceCard => Boolean(x && typeof x === 'object' && typeof x.id === 'string'))
        : [],
      sceneDefaults:
        rawPayload.sceneDefaults && typeof rawPayload.sceneDefaults === 'object'
          ? rawPayload.sceneDefaults
          : {},
      templateVarOverrides:
        rawPayload.templateVarOverrides && typeof rawPayload.templateVarOverrides === 'object'
          ? rawPayload.templateVarOverrides
          : {},
      mountedSkillIds: Array.isArray(rawPayload.mountedSkillIds)
        ? rawPayload.mountedSkillIds.filter((s): s is string => typeof s === 'string')
        : [],
      agentRouting: rawPayload.agentRouting as AgentRoleRoutingConfig | undefined,
      sceneRouting: rawPayload.sceneRouting as SceneModelRoutingConfig | undefined,
    };

    const chapters = payload.novels.reduce((sum, n) => sum + getNovelChapters(n).length, 0);
    const worldBible = payload.novels.reduce((sum, n) => sum + (n.worldBible?.length || 0), 0);

    return {
      ok: true,
      checksumVerified,
      isLegacyFormat: false,
      envelope: {
        app: 'moshu-studio',
        formatVersion: 1,
        exportedAt: typeof obj.exportedAt === 'number' ? obj.exportedAt : Date.now(),
        checksumSha256: expected || computed,
        summary: {
          novels: payload.novels.length,
          chapters,
          worldBible,
          fusionCards: payload.fusionCards.length,
          customTemplates: payload.customTemplates.length,
          modifiedOfficialTemplates: Object.keys(payload.templateOverrides || {}).length,
          customSkills: payload.customSkills.length,
          modifiedOfficialSkills: Object.keys(payload.skillOverrides || {}).length,
          userRefCards: payload.userRefCards.length,
        },
        payload,
      },
    };
  }

  // Legacy backup fallback
  if (Array.isArray(obj.novels) || Array.isArray(obj.fusionCards)) {
    const validatedNovels: { ok: true; novels: Novel[] } | { ok: false; error: string } = Array.isArray(obj.novels)
      ? validateAndNormalizeBackupNovels(obj.novels)
      : { ok: true, novels: [] };
    if (!validatedNovels.ok) {
      return { ok: false, error: validatedNovels.error };
    }
    const novels = validatedNovels.novels;
    const fusionCards = Array.isArray(obj.fusionCards)
      ? obj.fusionCards.filter((x): x is StyleFusionCard => Boolean(x && typeof x === 'object' && typeof x.id === 'string'))
      : [];
    const payload: MoshuBackupPayload = {
      novels,
      fusionCards,
      customTemplates: [],
      templateOverrides: {},
      customSkills: [],
      skillOverrides: {},
      userRefCards: [],
      sceneDefaults: {},
      templateVarOverrides: {},
      mountedSkillIds: [],
    };
    const checksumSha256 = await sha256Hex(JSON.stringify(payload));
    return {
      ok: true,
      checksumVerified: false,
      isLegacyFormat: true,
      envelope: {
        app: 'moshu-studio',
        formatVersion: 1,
        exportedAt: Date.now(),
        checksumSha256,
        summary: {
          novels: novels.length,
          chapters: novels.reduce((sum, n) => sum + getNovelChapters(n).length, 0),
          worldBible: novels.reduce((sum, n) => sum + (n.worldBible?.length || 0), 0),
          fusionCards: fusionCards.length,
          customTemplates: 0,
          modifiedOfficialTemplates: 0,
          customSkills: 0,
          modifiedOfficialSkills: 0,
          userRefCards: 0,
        },
        payload,
      },
    };
  }

  return { ok: false, error: '无法识别该备份格式，请选择由墨枢工坊导出的 .moshu.json 备份文件。' };
}

export interface BackupBucketDiff {
  label: string;
  added: number;
  conflicts: number;
  unchanged: number;
}

export interface BackupDiffReport {
  buckets: BackupBucketDiff[];
  totalAdded: number;
  totalConflicts: number;
  routingStatus: 'updated' | 'unchanged' | 'missing';
}

function computeBucketDiff<T extends { id: string; updatedAt?: number }>(
  label: string,
  localItems: T[],
  incomingItems: T[]
): BackupBucketDiff {
  const localMap = new Map(localItems.map((item) => [item.id, item]));
  let added = 0;
  let conflicts = 0;
  let unchanged = 0;

  for (const inc of incomingItems) {
    if (!inc || typeof inc.id !== 'string') continue;
    const loc = localMap.get(inc.id);
    if (!loc) {
      added++;
    } else if (JSON.stringify(loc) === JSON.stringify(inc)) {
      unchanged++;
    } else {
      conflicts++;
    }
  }
  return { label, added, conflicts, unchanged };
}

export function computeBackupDiff(
  local: MoshuBackupPayload,
  incoming: MoshuBackupPayload
): BackupDiffReport {
  const buckets = [
    computeBucketDiff('作品库', local.novels, incoming.novels),
    computeBucketDiff('风格熔炉卡', local.fusionCards, incoming.fusionCards),
    computeBucketDiff('自建模板', local.customTemplates, incoming.customTemplates),
    computeBucketDiff(
      '官方模板修订',
      Object.values(local.templateOverrides || {}),
      Object.values(incoming.templateOverrides || {})
    ),
    computeBucketDiff('自建 Skill', local.customSkills, incoming.customSkills),
    computeBucketDiff(
      '官方 Skill 修订',
      Object.values(local.skillOverrides || {}),
      Object.values(incoming.skillOverrides || {})
    ),
    computeBucketDiff('参考资源卡', local.userRefCards, incoming.userRefCards),
  ];
  let routingStatus: BackupDiffReport['routingStatus'] = 'missing';
  if (incoming.agentRouting || incoming.sceneRouting) {
    const agentChanged =
      incoming.agentRouting &&
      JSON.stringify(local.agentRouting || null) !== JSON.stringify(incoming.agentRouting);
    const sceneChanged =
      incoming.sceneRouting &&
      JSON.stringify(local.sceneRouting || null) !== JSON.stringify(incoming.sceneRouting);
    routingStatus = agentChanged || sceneChanged ? 'updated' : 'unchanged';
  }
  return {
    buckets,
    totalAdded: buckets.reduce((s, b) => s + b.added, 0),
    totalConflicts: buckets.reduce((s, b) => s + b.conflicts, 0),
    routingStatus,
  };
}

function mergeListByStrategy<T extends { id: string; updatedAt?: number }>(
  localItems: T[],
  incomingItems: T[],
  strategy: BackupMergeStrategy,
  cloneWithNewId: (item: T) => T
): { merged: T[]; upserted: T[] } {
  const result = [...localItems];
  const indexById = new Map(result.map((item, idx) => [item.id, idx]));
  const upserted: T[] = [];

  for (const inc of incomingItems) {
    if (!inc || typeof inc.id !== 'string') continue;
    const existingIdx = indexById.get(inc.id);
    if (existingIdx === undefined) {
      result.push(inc);
      indexById.set(inc.id, result.length - 1);
      upserted.push(inc);
      continue;
    }

    const loc = result[existingIdx];
    if (JSON.stringify(loc) === JSON.stringify(inc)) continue;

    if (strategy === 'overwrite') {
      result[existingIdx] = inc;
      upserted.push(inc);
    } else if (strategy === 'keep_newer') {
      if ((inc.updatedAt || 0) >= (loc.updatedAt || 0)) {
        result[existingIdx] = inc;
        upserted.push(inc);
      }
    } else {
      // duplicate
      const copy = cloneWithNewId(inc);
      result.push(copy);
      indexById.set(copy.id, result.length - 1);
      upserted.push(copy);
    }
  }

  return { merged: result, upserted };
}

export interface MergedBackupResult {
  nextPayload: MoshuBackupPayload;
  changedNovels: Novel[];
  changedCards: StyleFusionCard[];
  changedTemplates: PromptTemplate[];
  changedSkills: WritingSkill[];
  changedRefs: ReferenceCard[];
  agentRoutingChanged: boolean;
  sceneRoutingChanged: boolean;
}

export function mergeBackupPayloads(
  local: MoshuBackupPayload,
  incoming: MoshuBackupPayload,
  strategy: BackupMergeStrategy
): MergedBackupResult {
  const novelsRes = mergeListByStrategy(local.novels, incoming.novels, strategy, (n) => ({
    ...n,
    id: uid('novel'),
    title: `${n.title}（导入副本）`,
    updatedAt: Date.now(),
  }));
  const cardsRes = mergeListByStrategy(local.fusionCards, incoming.fusionCards, strategy, (c) => ({
    ...c,
    id: uid('card'),
    name: `${c.name}（副本）`,
    updatedAt: Date.now(),
  }));
  const tplRes = mergeListByStrategy(local.customTemplates, incoming.customTemplates, strategy, (t) => ({
    ...t,
    id: uid('tpl'),
    name: `${t.name}（副本）`,
    updatedAt: Date.now(),
  }));
  const skillRes = mergeListByStrategy(local.customSkills, incoming.customSkills, strategy, (s) => ({
    ...s,
    id: uid('skill'),
    name: `${s.name}（副本）`,
    updatedAt: Date.now(),
  }));
  const refRes = mergeListByStrategy(local.userRefCards, incoming.userRefCards, strategy, (r) => ({
    ...r,
    id: uid('ref'),
    title: `${r.title}（副本）`,
    updatedAt: Date.now(),
  }));

  const mergedMounted = Array.from(new Set([...local.mountedSkillIds, ...incoming.mountedSkillIds]));

  const mergedRouting = incoming.agentRouting || local.agentRouting;
  const agentRoutingChanged = Boolean(
    incoming.agentRouting &&
      JSON.stringify(local.agentRouting || null) !== JSON.stringify(incoming.agentRouting)
  );
  const mergedSceneRouting = incoming.sceneRouting || local.sceneRouting;
  const sceneRoutingChanged = Boolean(
    incoming.sceneRouting &&
      JSON.stringify(local.sceneRouting || null) !== JSON.stringify(incoming.sceneRouting)
  );

  const mergedSkillOverrides: Record<string, SkillOverride> = {
    ...(local.skillOverrides || {}),
  };
  const incomingOverrides = incoming.skillOverrides || {};
  for (const [skillId, incOverride] of Object.entries(incomingOverrides)) {
    if (!incOverride || typeof skillId !== 'string') continue;
    const locOverride = mergedSkillOverrides[skillId];
    if (!locOverride) {
      mergedSkillOverrides[skillId] = incOverride;
    } else if (strategy === 'overwrite') {
      mergedSkillOverrides[skillId] = incOverride;
    } else if (strategy === 'keep_newer') {
      if ((incOverride.updatedAt || 0) >= (locOverride.updatedAt || 0)) {
        mergedSkillOverrides[skillId] = incOverride;
      }
    }
    // strategy === 'duplicate': preserve existing local official override safely
  }

  const mergedTemplateOverrides: Record<string, TemplateOverride> = {
    ...(local.templateOverrides || {}),
  };
  const incomingTemplateOverrides = incoming.templateOverrides || {};
  for (const [tplId, incOverride] of Object.entries(incomingTemplateOverrides)) {
    if (!incOverride || typeof tplId !== 'string') continue;
    const locOverride = mergedTemplateOverrides[tplId];
    if (!locOverride) {
      mergedTemplateOverrides[tplId] = incOverride;
    } else if (strategy === 'overwrite') {
      mergedTemplateOverrides[tplId] = incOverride;
    } else if (strategy === 'keep_newer') {
      if ((incOverride.updatedAt || 0) >= (locOverride.updatedAt || 0)) {
        mergedTemplateOverrides[tplId] = incOverride;
      }
    }
    // strategy === 'duplicate': preserve existing local official override safely
  }

  return {
    nextPayload: {
      novels: novelsRes.merged,
      fusionCards: cardsRes.merged,
      customTemplates: tplRes.merged,
      templateOverrides: mergedTemplateOverrides,
      customSkills: skillRes.merged,
      skillOverrides: mergedSkillOverrides,
      userRefCards: refRes.merged,
      sceneDefaults: { ...incoming.sceneDefaults, ...local.sceneDefaults },
      templateVarOverrides: { ...incoming.templateVarOverrides, ...local.templateVarOverrides },
      mountedSkillIds: mergedMounted,
      agentRouting: mergedRouting,
      sceneRouting: mergedSceneRouting,
    },
    changedNovels: novelsRes.upserted,
    changedCards: cardsRes.upserted,
    changedTemplates: tplRes.upserted,
    changedSkills: skillRes.upserted,
    changedRefs: refRes.upserted,
    agentRoutingChanged,
    sceneRoutingChanged,
  };
}
