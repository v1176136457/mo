import {
  collection,
  CollectionReference,
  deleteDoc,
  doc,
  DocumentData,
  documentId,
  DocumentReference,
  getDoc,
  getDocs,
  limit,
  Query,
  query,
  QueryDocumentSnapshot,
  QuerySnapshot,
  serverTimestamp,
  setDoc,
  startAfter,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  isFirestoreUnavailableError,
  OperationType,
} from './firebase';
import {
  AccentTheme,
  AgentRoleRoutingConfig,
  Chapter,
  ColorMode,
  FREE_MODEL_OPTIONS,
  FreeModelId,
  Novel,
  PromptTemplate,
  ReferenceCard,
  StyleFusionCard,
  WorldBibleEntry,
  WritingNote,
  WritingSkill,
  getEffectiveWorkMode,
  normalizeThinkingLevel,
} from './types';
import { countWords, getNovelChapters } from './utils';

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || `id_${Date.now()}`;
}

const VALID_CHANNELS = new Set(['男频', '女频', '通用']);
const VALID_CHAPTER_STATUS = new Set(['outline', 'draft', 'revised', 'done']);
const VALID_BIBLE_CATEGORIES = new Set([
  'worldview',
  'character',
  'foreshadow',
  'location',
  'item',
  'event',
]);
const VALID_MODEL_IDS = new Set<string>(FREE_MODEL_OPTIONS.map((m) => m.id));
const VALID_THINKING_LEVELS = new Set(['auto', 'minimal', 'low', 'medium', 'high']);
const VALID_SKILL_STAGES = new Set([
  'worldview',
  'outline',
  'opening',
  'character',
  'plot',
  'dialogue',
  'polish',
  'script',
]);
const VALID_PROMPT_SCENES = new Set([
  'golden_opening',
  'master_outline',
  'batch_outline',
  'continue',
  'polish',
  'review',
  'deconstruct',
]);
const VALID_REF_SOURCES = new Set(['builtin', 'txt', 'ai', 'manual']);

function sanitizeAgentRouting(raw: unknown): AgentRoleRoutingConfig | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const roles = ['writer', 'architect', 'reviewer'] as const;
  const out = {} as AgentRoleRoutingConfig;
  for (const r of roles) {
    const entry = obj[r];
    if (!entry || typeof entry !== 'object') return undefined;
    const e = entry as Record<string, unknown>;
    const model = typeof e.model === 'string' && VALID_MODEL_IDS.has(e.model) ? (e.model as FreeModelId) : null;
    if (!model) return undefined;
    const rawLevel = typeof e.thinkingLevel === 'string' && VALID_THINKING_LEVELS.has(e.thinkingLevel)
      ? e.thinkingLevel
      : 'auto';
    out[r] = {
      model,
      thinkingLevel: normalizeThinkingLevel(model, rawLevel as 'auto' | 'minimal' | 'low' | 'medium' | 'high'),
    };
  }
  return out;
}

// Tracks doc paths confirmed to exist in Firestore for the signed-in user so we avoid
// getDoc() permission errors on brand-new docs (where resource == null) and save read quota.
const knownCloudDocs = new Set<string>();
function docKey(uid: string, path: string): string {
  return `${uid}:${path}`;
}

interface SyncedNovelSnapshot {
  parentHash: string;
  chapters: Map<string, string>;
  bible: Map<string, string>;
  notes: Map<string, string>;
}

const syncedNovelCache = new Map<string, SyncedNovelSnapshot>();

export function clearCloudSyncCache(uid?: string) {
  if (!uid) {
    knownCloudDocs.clear();
    syncedNovelCache.clear();
    return;
  }
  const prefix = `${uid}:`;
  for (const k of Array.from(knownCloudDocs)) {
    if (k.startsWith(prefix)) knownCloudDocs.delete(k);
  }
  for (const k of Array.from(syncedNovelCache.keys())) {
    if (k.startsWith(prefix)) syncedNovelCache.delete(k);
  }
}

function stableHash(payload: unknown): string {
  return JSON.stringify(payload);
}

async function fetchAllOwnedCollectionDocs(
  colRef: CollectionReference<DocumentData>,
  uid: string,
  pageSize = 250
): Promise<Array<QueryDocumentSnapshot<DocumentData>>> {
  const allDocs: Array<QueryDocumentSnapshot<DocumentData>> = [];
  let lastDoc: QueryDocumentSnapshot<DocumentData> | null = null;
  const maxPages = 40;
  for (let page = 0; page < maxPages; page++) {
    const q: Query<DocumentData> = lastDoc
      ? query(colRef, where('ownerId', '==', uid), startAfter(lastDoc), limit(pageSize))
      : query(colRef, where('ownerId', '==', uid), limit(pageSize));
    const snaps: QuerySnapshot<DocumentData> = await getDocs(q);
    if (snaps.empty) break;
    allDocs.push(...snaps.docs);
    if (snaps.size < pageSize) break;
    lastDoc = snaps.docs[snaps.docs.length - 1];
  }
  return allDocs;
}

export function collectNovelTruncationReasons(novel: Novel): string[] {
  const reasons: string[] = [];
  if (novel.volumes.length > 100) {
    reasons.push(`分卷数超过云端上限（${novel.volumes.length}/100 卷）`);
  }
  const overVolArcs = novel.volumes.slice(0, 100).filter((v) => (v.arc || '').length > 1000);
  if (overVolArcs.length > 0) {
    reasons.push(`${overVolArcs.length} 个分卷卷纲超过云端 1000 字上限`);
  }
  if ((novel.tagline || '').length > 300) {
    reasons.push(`一句话卖点超过云端 300 字上限`);
  }
  if ((novel.synopsis || '').length > 4000) {
    reasons.push(`作品简介超过云端 4000 字上限`);
  }
  if ((novel.goldenFinger || '').length > 2000) {
    reasons.push(`金手指设定超过云端 2000 字上限`);
  }
  if ((novel.coreConflict || '').length > 3000) {
    reasons.push(`核心矛盾超过云端 3000 字上限`);
  }
  if ((novel.worldRules || '').length > 4000) {
    reasons.push(`世界观规则超过云端 4000 字上限`);
  }
  if ((novel.powerHierarchy || '').length > 4000) {
    reasons.push(`等级体系超过云端 4000 字上限`);
  }
  if (Array.isArray(novel.genres) && novel.genres.length > 8) {
    reasons.push(`题材分类数量超过云端上限（${novel.genres.length}/8）`);
  }
  if (Array.isArray(novel.tags) && novel.tags.length > 16) {
    reasons.push(`标签数量超过云端上限（${novel.tags.length}/16）`);
  }
  if ((novel.masterOutline || '').length > 40000) {
    reasons.push(`全书总纲超过云端单文档上限（${(novel.masterOutline || '').length}/40000 字）`);
  }
  const overChapters: number[] = [];
  for (const vol of novel.volumes) {
    for (const ch of vol.chapters) {
      if (
        (ch.content || '').length > 120000 ||
        (ch.outline || '').length > 12000 ||
        (ch.summary || '').length > 2000
      ) {
        overChapters.push(ch.chapterNumber);
      }
    }
  }
  if (overChapters.length > 0) {
    const preview = overChapters.slice(0, 4).map((n) => `第${n}章`).join('、');
    reasons.push(`${preview}${overChapters.length > 4 ? `等 ${overChapters.length} 章` : ''}正文、细纲或摘要超出云端单章上限（正文 12 万 / 细纲 1.2 万 / 摘要 2000 字）`);
  }
  const overBible = (novel.worldBible || []).filter((b) => (b.description || '').length > 6000);
  if (overBible.length > 0) {
    reasons.push(`${overBible.length} 条设定库条目描述超过云端 6000 字上限`);
  }
  const overNotes = (novel.notes || []).filter((n) => (n.content || '').length > 40000);
  if (overNotes.length > 0) {
    reasons.push(`${overNotes.length} 条创作笔记超过云端 4 万字上限`);
  }
  return reasons;
}

function buildNovelParentPayload(uid: string, novel: Novel, totalWords: number, chapterCount: number) {
  const safeGenres = (Array.isArray(novel.genres) ? novel.genres : [])
    .filter((s): s is string => typeof s === 'string')
    .slice(0, 8);
  const safeTags = (Array.isArray(novel.tags) ? novel.tags : [])
    .filter((s): s is string => typeof s === 'string')
    .slice(0, 16);

  return {
    ownerId: uid,
    title: (novel.title || '').trim().slice(0, 160) || '未命名作品',
    workMode: getEffectiveWorkMode(novel),
    channel: VALID_CHANNELS.has(novel.channel) ? novel.channel : '男频',
    categoryLine: (novel.categoryLine || '').slice(0, 120),
    genres: safeGenres,
    tags: safeTags,
    platform: (novel.platform || '').trim().slice(0, 40) || '番茄爽文',
    targetWordCountWan: Math.min(10000, Math.max(0.1, Number(novel.targetWordCountWan || 100))),
    tagline: (novel.tagline || '').slice(0, 300),
    synopsis: (novel.synopsis || '').slice(0, 4000),
    goldenFinger: (novel.goldenFinger || '').slice(0, 2000),
    coreConflict: (novel.coreConflict || '').slice(0, 3000),
    worldRules: (novel.worldRules || '').slice(0, 4000),
    powerHierarchy: (novel.powerHierarchy || '').slice(0, 4000),
    protagonistProfile: novel.protagonistProfile || { appearance: '', identity: '', upgradePath: '' },
    styleStandard: novel.styleStandard || { narrative: '', sentenceStyle: '', dialogueRatio: '', twistDensity: '' },
    masterOutline: (novel.masterOutline || '').slice(0, 40000),
    fusionCardId: novel.fusionCardId ? novel.fusionCardId.slice(0, 128) : null,
    volumes: novel.volumes.slice(0, 100).map((v) => ({
      id: sanitizeId(v.id),
      title: (v.title || '').trim().slice(0, 120) || '第一卷',
      arc: (v.arc || '').slice(0, 1000),
    })),
    totalWords: Math.max(0, Math.round(totalWords)),
    chapterCount,
  };
}

function buildChapterPayload(uid: string, novelId: string, volumeId: string, ch: Chapter) {
  const chapNum = Math.max(1, Math.min(50000, Math.round(ch.chapterNumber || 1)));
  return {
    ownerId: uid,
    novelId,
    volumeId: sanitizeId(volumeId),
    chapterNumber: chapNum,
    title: (ch.title || '').trim().slice(0, 180) || `第${chapNum}章`,
    outline: (ch.outline || '').slice(0, 12000),
    content: (ch.content || '').slice(0, 120000),
    summary: (ch.summary || '').slice(0, 2000),
    status: VALID_CHAPTER_STATUS.has(ch.status) ? ch.status : 'outline',
    wordCount: Math.max(0, Math.round(countWords(ch.content || ''))),
  };
}

function buildBiblePayload(uid: string, novelId: string, entry: WorldBibleEntry) {
  return {
    ownerId: uid,
    novelId,
    category: VALID_BIBLE_CATEGORIES.has(entry.category) ? entry.category : 'worldview',
    name: (entry.name || '').trim().slice(0, 160) || '未命名设定',
    description: (entry.description || '').slice(0, 6000),
    status: (entry.status || '').slice(0, 120),
    ...(entry.firstChapter ? { firstChapter: Math.max(1, Math.round(entry.firstChapter)) } : {}),
    ...(entry.targetPayoff ? { targetPayoff: entry.targetPayoff.slice(0, 200) } : {}),
    resolved: Boolean(entry.resolved),
  };
}

function buildNotePayload(uid: string, novelId: string, note: WritingNote) {
  return {
    ownerId: uid,
    novelId,
    title: (note.title || '').trim().slice(0, 180) || '笔记',
    content: (note.content || '').slice(0, 40000),
  };
}

async function commitBatchOps(
  ops: Array<(batch: ReturnType<typeof writeBatch>) => void>,
  chunkSize = 400
) {
  for (let i = 0; i < ops.length; i += chunkSize) {
    const batch = writeBatch(db);
    const slice = ops.slice(i, i + chunkSize);
    for (const apply of slice) apply(batch);
    await batch.commit();
  }
}

function isPermissionDeniedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  return code === 'permission-denied' || /Missing or insufficient permissions/i.test(msg);
}

async function upsertOwnedDoc(
  uid: string,
  path: string,
  ref: DocumentReference,
  baseData: Record<string, unknown>
): Promise<'created' | 'updated'> {
  const key = docKey(uid, path);
  if (knownCloudDocs.has(key)) {
    try {
      await setDoc(ref, { ...baseData, updatedAt: serverTimestamp() }, { merge: true });
      return 'updated';
    } catch (err) {
      if (!isPermissionDeniedError(err)) throw err;
      // Doc may have been deleted remotely; try create once with createdAt
      await setDoc(ref, {
        ...baseData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      knownCloudDocs.add(key);
      return 'created';
    }
  }

  try {
    await setDoc(ref, {
      ...baseData,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    knownCloudDocs.add(key);
    return 'created';
  } catch (err) {
    if (!isPermissionDeniedError(err)) throw err;
    // Doc already exists remotely (e.g. before loadCloudWorkspace completed); retry as update without createdAt
    await setDoc(ref, { ...baseData, updatedAt: serverTimestamp() }, { merge: true });
    knownCloudDocs.add(key);
    return 'updated';
  }
}

export async function ensureUserProfile(
  uid: string,
  prefs: {
    displayName?: string;
    theme: ColorMode;
    accent: AccentTheme;
    defaultModel: FreeModelId;
    agentRouting?: AgentRoleRoutingConfig;
  }
): Promise<boolean> {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    const safeRouting = sanitizeAgentRouting(prefs.agentRouting);
    await upsertOwnedDoc(uid, path, ref, {
      uid,
      displayName: (prefs.displayName || '').slice(0, 100),
      theme: prefs.theme,
      accent: prefs.accent,
      defaultModel: prefs.defaultModel,
      ...(safeRouting ? { agentRouting: safeRouting } : {}),
    });
    return true;
  } catch (err) {
    if (isFirestoreUnavailableError(err)) {
      return false;
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadCloudUserRouting(uid: string): Promise<AgentRoleRoutingConfig | undefined> {
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return undefined;
    return sanitizeAgentRouting(snap.data()?.agentRouting);
  } catch (err) {
    if (isFirestoreUnavailableError(err) || isPermissionDeniedError(err)) return undefined;
    return undefined;
  }
}

export async function loadCloudWorkspace(uid: string): Promise<{
  offline?: boolean;
  novels: Novel[];
  fusionCards: StyleFusionCard[];
  promptTemplates: PromptTemplate[];
  referenceCards: ReferenceCard[];
  writingSkills: WritingSkill[];
  agentRouting?: AgentRoleRoutingConfig;
}> {
  // 1. Load novels
  let novels: Novel[] = [];
  try {
    const novelDocs = await fetchAllOwnedCollectionDocs(collection(db, 'novels'), uid, 50);

    novels = await Promise.all(
      novelDocs.map(async (docSnap) => {
        const d = docSnap.data();
        const novelId = docSnap.id;
        knownCloudDocs.add(docKey(uid, `novels/${novelId}`));

        const [chapDocs, bibleDocs, noteDocs] = await Promise.all([
          fetchAllOwnedCollectionDocs(collection(db, 'novels', novelId, 'chapters'), uid, 250),
          fetchAllOwnedCollectionDocs(collection(db, 'novels', novelId, 'bible'), uid, 250),
          fetchAllOwnedCollectionDocs(collection(db, 'novels', novelId, 'notes'), uid, 150),
        ]);

        const chaptersByVol = new Map<string, Chapter[]>();
        for (const cDoc of chapDocs) {
          knownCloudDocs.add(docKey(uid, `novels/${novelId}/chapters/${cDoc.id}`));
          const cd = cDoc.data();
          const volId = String(cd.volumeId || 'vol_1');
          const arr = chaptersByVol.get(volId) || [];
          arr.push({
            id: cDoc.id,
            chapterNumber: Number(cd.chapterNumber || 1),
            title: String(cd.title || ''),
            outline: String(cd.outline || ''),
            content: String(cd.content || ''),
            summary: String(cd.summary || ''),
            status: cd.status || 'outline',
            updatedAt: cd.updatedAt?.toMillis?.() || Date.now(),
          });
          chaptersByVol.set(volId, arr);
        }

        const rawVolumes: Array<{ id: string; title: string; arc: string }> = Array.isArray(d.volumes)
          ? d.volumes
          : [{ id: 'vol_1', title: '第一卷', arc: '' }];

        const volumes = rawVolumes.map((v) => ({
          id: v.id,
          title: v.title,
          arc: v.arc || '',
          chapters: (chaptersByVol.get(v.id) || []).sort((a, b) => a.chapterNumber - b.chapterNumber),
        }));

        const worldBible: WorldBibleEntry[] = bibleDocs.map((bDoc) => {
          knownCloudDocs.add(docKey(uid, `novels/${novelId}/bible/${bDoc.id}`));
          const bd = bDoc.data();
          return {
            id: bDoc.id,
            category: bd.category || 'worldview',
            name: String(bd.name || ''),
            description: String(bd.description || ''),
            status: String(bd.status || ''),
            firstChapter: bd.firstChapter ? Number(bd.firstChapter) : undefined,
            targetPayoff: bd.targetPayoff ? String(bd.targetPayoff) : undefined,
            resolved: Boolean(bd.resolved),
            updatedAt: bd.updatedAt?.toMillis?.() || Date.now(),
          };
        });

        const notes: WritingNote[] = noteDocs.map((nDoc) => {
          knownCloudDocs.add(docKey(uid, `novels/${novelId}/notes/${nDoc.id}`));
          const nd = nDoc.data();
          return {
            id: nDoc.id,
            title: String(nd.title || ''),
            content: String(nd.content || ''),
            updatedAt: nd.updatedAt?.toMillis?.() || Date.now(),
          };
        });

        const loadedNovel = {
          id: novelId,
          title: String(d.title || '未命名作品'),
          workMode:
            d.workMode === 'short_story' || d.workMode === 'interactive_script'
              ? d.workMode
              : 'long_novel',
          channel: d.channel || '男频',
          categoryLine: String(d.categoryLine || ''),
          genres: Array.isArray(d.genres) ? d.genres : [],
          tags: Array.isArray(d.tags) ? d.tags : [],
          platform: String(d.platform || '番茄爽文'),
          targetWordCountWan: Number(d.targetWordCountWan || 100),
          tagline: String(d.tagline || ''),
          synopsis: String(d.synopsis || ''),
          goldenFinger: String(d.goldenFinger || ''),
          coreConflict: String(d.coreConflict || ''),
          worldRules: String(d.worldRules || ''),
          powerHierarchy: String(d.powerHierarchy || ''),
          protagonistProfile: d.protagonistProfile || { appearance: '', identity: '', upgradePath: '' },
          styleStandard: d.styleStandard || { narrative: '', sentenceStyle: '', dialogueRatio: '', twistDensity: '' },
          fusionCardId: d.fusionCardId || null,
          masterOutline: String(d.masterOutline || ''),
          volumes,
          worldBible,
          notes,
          updatedAt: d.updatedAt?.toMillis?.() || Date.now(),
        } as Novel;

        // Seed incremental sync cache with normalized payload hashes from cloud
        const allChaps = getNovelChapters(loadedNovel);
        const totalWords = allChaps.reduce((sum, ch) => sum + countWords(ch.content), 0);
        const chapHashes = new Map<string, string>();
        for (const vol of loadedNovel.volumes) {
          for (const ch of vol.chapters) {
            chapHashes.set(sanitizeId(ch.id), stableHash(buildChapterPayload(uid, novelId, vol.id, ch)));
          }
        }
        const bibleHashes = new Map<string, string>();
        for (const entry of loadedNovel.worldBible) {
          bibleHashes.set(sanitizeId(entry.id), stableHash(buildBiblePayload(uid, novelId, entry)));
        }
        const noteHashes = new Map<string, string>();
        for (const note of loadedNovel.notes || []) {
          noteHashes.set(sanitizeId(note.id), stableHash(buildNotePayload(uid, novelId, note)));
        }
        syncedNovelCache.set(docKey(uid, `novels/${novelId}`), {
          parentHash: stableHash(buildNovelParentPayload(uid, loadedNovel, totalWords, allChaps.length)),
          chapters: chapHashes,
          bible: bibleHashes,
          notes: noteHashes,
        });

        return loadedNovel;
      })
    );
  } catch (err) {
    if (isFirestoreUnavailableError(err)) {
      return {
        offline: true,
        novels: [],
        fusionCards: [],
        promptTemplates: [],
        referenceCards: [],
        writingSkills: [],
      };
    }
    handleFirestoreError(err, OperationType.LIST, 'novels');
  }

  // 2. Load fusion cards
  let fusionCards: StyleFusionCard[] = [];
  try {
    const cardDocs = await fetchAllOwnedCollectionDocs(collection(db, 'fusionCards'), uid, 100);
    fusionCards = cardDocs.map((cDoc) => {
      knownCloudDocs.add(docKey(uid, `fusionCards/${cDoc.id}`));
      const cd = cDoc.data();
      return {
        id: cDoc.id,
        name: String(cd.name || ''),
        books: Array.isArray(cd.books) ? cd.books : [],
        summary: String(cd.summary || ''),
        pacing: String(cd.pacing || ''),
        sentenceStyle: String(cd.sentenceStyle || ''),
        emotionalHook: String(cd.emotionalHook || ''),
        characterTension: String(cd.characterTension || ''),
        conflictPattern: String(cd.conflictPattern || ''),
        bannedCliches: Array.isArray(cd.bannedCliches) ? cd.bannedCliches : [],
        promptDirective: String(cd.promptDirective || ''),
        updatedAt: cd.updatedAt?.toMillis?.() || Date.now(),
      };
    });
  } catch (err) {
    if (isFirestoreUnavailableError(err)) {
      return { offline: true, novels, fusionCards: [], promptTemplates: [], referenceCards: [], writingSkills: [] };
    }
    handleFirestoreError(err, OperationType.LIST, 'fusionCards');
  }

  // 3. Load custom prompt templates
  let promptTemplates: PromptTemplate[] = [];
  try {
    const tplDocs = await fetchAllOwnedCollectionDocs(collection(db, 'promptTemplates'), uid, 100);
    promptTemplates = tplDocs.map((tDoc) => {
      knownCloudDocs.add(docKey(uid, `promptTemplates/${tDoc.id}`));
      const td = tDoc.data();
      return {
        id: tDoc.id,
        name: String(td.name || ''),
        author: '我的模板',
        isOfficial: false,
        scene: td.scene || 'continue',
        description: String(td.description || ''),
        content: String(td.content || ''),
        variables: Array.isArray(td.variables) ? td.variables : [],
        wordMin: td.wordMin ? Number(td.wordMin) : undefined,
        wordMax: td.wordMax ? Number(td.wordMax) : undefined,
        updatedAt: td.updatedAt?.toMillis?.() || Date.now(),
      };
    });
  } catch (err) {
    if (isFirestoreUnavailableError(err)) {
      return { offline: true, novels, fusionCards, promptTemplates: [], referenceCards: [], writingSkills: [] };
    }
    handleFirestoreError(err, OperationType.LIST, 'promptTemplates');
  }

  // 4. Load personal reference book cards
  let referenceCards: ReferenceCard[] = [];
  try {
    const refDocs = await fetchAllOwnedCollectionDocs(collection(db, 'referenceBooks'), uid, 150);
    referenceCards = refDocs.map((rDoc) => {
      knownCloudDocs.add(docKey(uid, `referenceBooks/${rDoc.id}`));
      const rd = rDoc.data();
      return {
        id: rDoc.id,
        title: String(rd.title || ''),
        channel: rd.channel === '男频' || rd.channel === '女频' ? rd.channel : '通用',
        genre: String(rd.genre || '都市脑洞'),
        traits: String(rd.traits || ''),
        excerpt: String(rd.excerpt || ''),
        structureTags: Array.isArray(rd.structureTags) ? rd.structureTags : [],
        source: rd.source || 'manual',
        wordCount: typeof rd.wordCount === 'number' ? rd.wordCount : undefined,
        updatedAt: rd.updatedAt?.toMillis?.() || Date.now(),
      };
    });
  } catch (err) {
    if (isFirestoreUnavailableError(err)) {
      return { offline: true, novels, fusionCards, promptTemplates, referenceCards: [], writingSkills: [] };
    }
    handleFirestoreError(err, OperationType.LIST, 'referenceBooks');
  }

  // 5. Load custom writing skills
  let writingSkills: WritingSkill[] = [];
  try {
    const skillDocs = await fetchAllOwnedCollectionDocs(collection(db, 'writingSkills'), uid, 100);
    writingSkills = skillDocs.map((sDoc) => {
      knownCloudDocs.add(docKey(uid, `writingSkills/${sDoc.id}`));
      const sd = sDoc.data();
      return {
        id: sDoc.id,
        name: String(sd.name || ''),
        stage: VALID_SKILL_STAGES.has(String(sd.stage))
          ? (sd.stage as WritingSkill['stage'])
          : 'polish',
        description: String(sd.description || ''),
        instruction: String(sd.instruction || ''),
        isOfficial: false,
        updatedAt: sd.updatedAt?.toMillis?.() || Date.now(),
      };
    });
  } catch (err) {
    if (isFirestoreUnavailableError(err)) {
      return { offline: true, novels, fusionCards, promptTemplates, referenceCards, writingSkills: [] };
    }
    handleFirestoreError(err, OperationType.LIST, 'writingSkills');
  }

  const agentRouting = await loadCloudUserRouting(uid);
  return { novels, fusionCards, promptTemplates, referenceCards, writingSkills, agentRouting };
}

export interface CloudSaveNovelResult {
  status: 'synced' | 'partial_truncated' | 'offline' | 'error' | 'no_auth';
  truncatedFields: string[];
  error?: string;
}

export async function saveNovelToCloud(novel: Novel): Promise<CloudSaveNovelResult> {
  const uid = auth.currentUser?.uid;
  const truncatedFields = collectNovelTruncationReasons(novel);
  if (!uid) return { status: 'no_auth', truncatedFields };
  const novelId = sanitizeId(novel.id);
  const path = `novels/${novelId}`;
  const novelCacheKey = docKey(uid, path);

  try {
    const ref = doc(db, 'novels', novelId);
    const allChapters = getNovelChapters(novel);
    const totalWords = allChapters.reduce((sum, ch) => sum + countWords(ch.content), 0);

    const parentPayload = buildNovelParentPayload(uid, novel, totalWords, allChapters.length);
    const parentHash = stableHash(parentPayload);
    const cached = syncedNovelCache.get(novelCacheKey);

    let parentResult: 'created' | 'updated' | 'unchanged' = 'unchanged';
    if (!cached || !knownCloudDocs.has(novelCacheKey) || cached.parentHash !== parentHash) {
      parentResult = await upsertOwnedDoc(uid, path, ref, parentPayload);
    }

    // Resolve known remote subcollection IDs without redundant reads when cached
    let existingChapIds: Set<string>;
    let existingBibleIds: Set<string>;
    let existingNoteIds: Set<string>;

    if (cached) {
      existingChapIds = new Set(cached.chapters.keys());
      existingBibleIds = new Set(cached.bible.keys());
      existingNoteIds = new Set(cached.notes.keys());
    } else if (parentResult === 'updated') {
      const [chapDocs, bibleDocs, noteDocs] = await Promise.all([
        fetchAllOwnedCollectionDocs(collection(db, 'novels', novelId, 'chapters'), uid, 250),
        fetchAllOwnedCollectionDocs(collection(db, 'novels', novelId, 'bible'), uid, 250),
        fetchAllOwnedCollectionDocs(collection(db, 'novels', novelId, 'notes'), uid, 150),
      ]);
      existingChapIds = new Set(chapDocs.map((d) => d.id));
      existingBibleIds = new Set(bibleDocs.map((d) => d.id));
      existingNoteIds = new Set(noteDocs.map((d) => d.id));
    } else {
      existingChapIds = new Set();
      existingBibleIds = new Set();
      existingNoteIds = new Set();
    }

    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
    const addedKeys: string[] = [];
    const deletedKeys: string[] = [];

    // 1. Chapters diff (upsert changed/new, delete removed)
    const nextChapHashes = new Map<string, string>();
    for (const vol of novel.volumes.slice(0, 100)) {
      for (const ch of vol.chapters) {
        const chapId = sanitizeId(ch.id);
        const chapPath = `novels/${novelId}/chapters/${chapId}`;
        const chapPayload = buildChapterPayload(uid, novelId, vol.id, ch);
        const chapHash = stableHash(chapPayload);
        nextChapHashes.set(chapId, chapHash);

        const prevHash = cached?.chapters.get(chapId);
        if (prevHash !== chapHash) {
          const isNewChap = !existingChapIds.has(chapId) && !knownCloudDocs.has(docKey(uid, chapPath));
          const cRef = doc(db, 'novels', novelId, 'chapters', chapId);
          ops.push((batch) => {
            batch.set(
              cRef,
              {
                ...chapPayload,
                updatedAt: serverTimestamp(),
                ...(isNewChap ? { createdAt: serverTimestamp() } : {}),
              },
              { merge: true }
            );
          });
          addedKeys.push(docKey(uid, chapPath));
        }
      }
    }
    for (const oldChapId of existingChapIds) {
      if (!nextChapHashes.has(oldChapId)) {
        const chapPath = `novels/${novelId}/chapters/${oldChapId}`;
        const cRef = doc(db, 'novels', novelId, 'chapters', oldChapId);
        ops.push((batch) => {
          batch.delete(cRef);
        });
        deletedKeys.push(docKey(uid, chapPath));
      }
    }

    // 2. World Bible diff (upsert changed/new, delete removed)
    const nextBibleHashes = new Map<string, string>();
    for (const entry of novel.worldBible) {
      const entryId = sanitizeId(entry.id);
      const entryPath = `novels/${novelId}/bible/${entryId}`;
      const biblePayload = buildBiblePayload(uid, novelId, entry);
      const bibleHash = stableHash(biblePayload);
      nextBibleHashes.set(entryId, bibleHash);

      const prevHash = cached?.bible.get(entryId);
      if (prevHash !== bibleHash) {
        const isNewEntry = !existingBibleIds.has(entryId) && !knownCloudDocs.has(docKey(uid, entryPath));
        const bRef = doc(db, 'novels', novelId, 'bible', entryId);
        ops.push((batch) => {
          batch.set(
            bRef,
            {
              ...biblePayload,
              updatedAt: serverTimestamp(),
              ...(isNewEntry ? { createdAt: serverTimestamp() } : {}),
            },
            { merge: true }
          );
        });
        addedKeys.push(docKey(uid, entryPath));
      }
    }
    for (const oldEntryId of existingBibleIds) {
      if (!nextBibleHashes.has(oldEntryId)) {
        const entryPath = `novels/${novelId}/bible/${oldEntryId}`;
        const bRef = doc(db, 'novels', novelId, 'bible', oldEntryId);
        ops.push((batch) => {
          batch.delete(bRef);
        });
        deletedKeys.push(docKey(uid, entryPath));
      }
    }

    // 3. Notes diff (upsert changed/new, delete removed)
    const nextNoteHashes = new Map<string, string>();
    for (const note of novel.notes || []) {
      const noteId = sanitizeId(note.id);
      const notePath = `novels/${novelId}/notes/${noteId}`;
      const notePayload = buildNotePayload(uid, novelId, note);
      const noteHash = stableHash(notePayload);
      nextNoteHashes.set(noteId, noteHash);

      const prevHash = cached?.notes.get(noteId);
      if (prevHash !== noteHash) {
        const isNewNote = !existingNoteIds.has(noteId) && !knownCloudDocs.has(docKey(uid, notePath));
        const nRef = doc(db, 'novels', novelId, 'notes', noteId);
        ops.push((batch) => {
          batch.set(
            nRef,
            {
              ...notePayload,
              updatedAt: serverTimestamp(),
              ...(isNewNote ? { createdAt: serverTimestamp() } : {}),
            },
            { merge: true }
          );
        });
        addedKeys.push(docKey(uid, notePath));
      }
    }
    for (const oldNoteId of existingNoteIds) {
      if (!nextNoteHashes.has(oldNoteId)) {
        const notePath = `novels/${novelId}/notes/${oldNoteId}`;
        const nRef = doc(db, 'novels', novelId, 'notes', oldNoteId);
        ops.push((batch) => {
          batch.delete(nRef);
        });
        deletedKeys.push(docKey(uid, notePath));
      }
    }

    if (ops.length > 0) {
      await commitBatchOps(ops, 400);
      for (const k of addedKeys) knownCloudDocs.add(k);
      for (const k of deletedKeys) knownCloudDocs.delete(k);
    }

    // Update cache only with full untruncated payload hashes so any previously truncated doc is re-evaluated if shortened later,
    // and never treat truncated uploads as cleanly synced without flagging partial_truncated status.
    const fullChapHashes = new Map<string, string>(nextChapHashes);
    for (const vol of novel.volumes.slice(0, 100)) {
      for (const ch of vol.chapters) {
        if (
          (ch.content || '').length > 120000 ||
          (ch.outline || '').length > 12000 ||
          (ch.summary || '').length > 2000
        ) {
          fullChapHashes.delete(sanitizeId(ch.id));
        }
      }
    }
    const fullBibleHashes = new Map<string, string>(nextBibleHashes);
    for (const entry of novel.worldBible) {
      if ((entry.description || '').length > 6000) {
        fullBibleHashes.delete(sanitizeId(entry.id));
      }
    }
    const fullNoteHashes = new Map<string, string>(nextNoteHashes);
    for (const note of novel.notes || []) {
      if ((note.content || '').length > 40000) {
        fullNoteHashes.delete(sanitizeId(note.id));
      }
    }
    const isParentTruncated =
      novel.volumes.length > 100 ||
      novel.volumes.slice(0, 100).some((v) => (v.arc || '').length > 1000) ||
      (novel.tagline || '').length > 300 ||
      (novel.synopsis || '').length > 4000 ||
      (novel.goldenFinger || '').length > 2000 ||
      (novel.coreConflict || '').length > 3000 ||
      (novel.worldRules || '').length > 4000 ||
      (novel.powerHierarchy || '').length > 4000 ||
      (Array.isArray(novel.genres) && novel.genres.length > 8) ||
      (Array.isArray(novel.tags) && novel.tags.length > 16) ||
      (novel.masterOutline || '').length > 40000;

    syncedNovelCache.set(novelCacheKey, {
      parentHash: isParentTruncated ? `${parentHash}::truncated` : parentHash,
      chapters: fullChapHashes,
      bible: fullBibleHashes,
      notes: fullNoteHashes,
    });
    return {
      status: truncatedFields.length > 0 ? 'partial_truncated' : 'synced',
      truncatedFields,
    };
  } catch (err) {
    if (isFirestoreUnavailableError(err)) {
      return {
        status: 'offline',
        truncatedFields,
        error: '云端离线或暂不可用，数据仅保存在本地',
      };
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveSingleChapterToCloud(novelIdRaw: string, volumeIdRaw: string, ch: Chapter) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const novelId = sanitizeId(novelIdRaw);
  const chapterId = sanitizeId(ch.id);
  const path = `novels/${novelId}/chapters/${chapterId}`;
  try {
    const chapPayload = buildChapterPayload(uid, novelId, volumeIdRaw, ch);
    await upsertOwnedDoc(uid, path, doc(db, 'novels', novelId, 'chapters', chapterId), chapPayload);
    const cached = syncedNovelCache.get(docKey(uid, `novels/${novelId}`));
    if (cached) {
      cached.chapters.set(chapterId, stableHash(chapPayload));
    }
  } catch (err) {
    if (isFirestoreUnavailableError(err)) return;
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

async function deleteSubcollectionDocs(uid: string, novelId: string, subName: 'chapters' | 'bible' | 'notes') {
  const colRef = collection(db, 'novels', novelId, subName);
  const maxSafetyPasses = 200;
  for (let pass = 0; pass < maxSafetyPasses; pass++) {
    const snaps = await getDocs(query(colRef, where('ownerId', '==', uid), limit(200)));
    if (snaps.empty) return;
    const ops = snaps.docs.map((d) => (batch: ReturnType<typeof writeBatch>) => {
      batch.delete(d.ref);
    });
    await commitBatchOps(ops, 400);
    for (const d of snaps.docs) {
      knownCloudDocs.delete(docKey(uid, `novels/${novelId}/${subName}/${d.id}`));
    }
    if (snaps.size < 200) return;
  }
  const leftover = await getDocs(query(colRef, where('ownerId', '==', uid), limit(1)));
  if (!leftover.empty) {
    throw new Error(`云端清理子集合 ${subName} 未完成，仍有残留文档，已中止删除主文档以防孤立数据`);
  }
}

async function ensureOwnedDocExists(
  uid: string,
  collectionName: 'novels' | 'fusionCards' | 'promptTemplates' | 'referenceBooks' | 'writingSkills',
  docId: string
): Promise<boolean> {
  const path = `${collectionName}/${docId}`;
  if (knownCloudDocs.has(docKey(uid, path))) {
    return true;
  }
  const snaps = await getDocs(
    query(
      collection(db, collectionName),
      where('ownerId', '==', uid),
      where(documentId(), '==', docId),
      limit(1)
    )
  );
  return !snaps.empty;
}

export async function deleteNovelFromCloud(novelIdRaw: string) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const novelId = sanitizeId(novelIdRaw);
  const path = `novels/${novelId}`;
  try {
    const existsRemotely = await ensureOwnedDocExists(uid, 'novels', novelId);
    if (!existsRemotely) {
      knownCloudDocs.delete(docKey(uid, path));
      syncedNovelCache.delete(docKey(uid, path));
      return;
    }
    // Delete child subcollections first so isNovelOwner() remains valid during rule checks
    await Promise.all([
      deleteSubcollectionDocs(uid, novelId, 'chapters'),
      deleteSubcollectionDocs(uid, novelId, 'bible'),
      deleteSubcollectionDocs(uid, novelId, 'notes'),
    ]);
    await deleteDoc(doc(db, 'novels', novelId));
    knownCloudDocs.delete(docKey(uid, path));
    syncedNovelCache.delete(docKey(uid, path));
  } catch (err) {
    if (isFirestoreUnavailableError(err)) return;
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveFusionCardToCloud(card: StyleFusionCard) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const cardId = sanitizeId(card.id);
  const path = `fusionCards/${cardId}`;
  try {
    const safeBooks = (card.books || []).slice(0, 5);
    if (safeBooks.length === 0) return;
    await upsertOwnedDoc(uid, path, doc(db, 'fusionCards', cardId), {
      ownerId: uid,
      name: (card.name || '').trim().slice(0, 160) || '未命名融合卡',
      books: safeBooks,
      summary: (card.summary || '').slice(0, 3000),
      pacing: (card.pacing || '').slice(0, 1500),
      sentenceStyle: (card.sentenceStyle || '').slice(0, 1500),
      emotionalHook: (card.emotionalHook || '').slice(0, 1500),
      characterTension: (card.characterTension || '').slice(0, 1500),
      conflictPattern: (card.conflictPattern || '').slice(0, 1500),
      bannedCliches: (card.bannedCliches || []).filter((s): s is string => typeof s === 'string').slice(0, 30),
      promptDirective: (card.promptDirective || '').slice(0, 4000),
    });
  } catch (err) {
    if (isFirestoreUnavailableError(err)) return;
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteFusionCardFromCloud(cardIdRaw: string) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const cardId = sanitizeId(cardIdRaw);
  const path = `fusionCards/${cardId}`;
  try {
    const existsRemotely = await ensureOwnedDocExists(uid, 'fusionCards', cardId);
    if (!existsRemotely) {
      knownCloudDocs.delete(docKey(uid, path));
      return;
    }
    await deleteDoc(doc(db, 'fusionCards', cardId));
    knownCloudDocs.delete(docKey(uid, path));
  } catch (err) {
    if (isFirestoreUnavailableError(err)) return;
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function savePromptTemplateToCloud(tpl: PromptTemplate) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const tplId = sanitizeId(tpl.id);
  const path = `promptTemplates/${tplId}`;
  try {
    await upsertOwnedDoc(uid, path, doc(db, 'promptTemplates', tplId), {
      ownerId: uid,
      name: (tpl.name || '').trim().slice(0, 120) || '未命名模板',
      scene: VALID_PROMPT_SCENES.has(tpl.scene) ? tpl.scene : 'continue',
      description: (tpl.description || '').slice(0, 1000),
      content: (tpl.content || '').trim().slice(0, 12000) || '请按作品档案创作。',
      variables: (tpl.variables || []).slice(0, 16),
      ...(tpl.wordMin ? { wordMin: Math.max(100, Math.min(20000, Math.round(tpl.wordMin))) } : {}),
      ...(tpl.wordMax ? { wordMax: Math.max(100, Math.min(20000, Math.round(tpl.wordMax))) } : {}),
    });
  } catch (err) {
    if (isFirestoreUnavailableError(err)) return;
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deletePromptTemplateFromCloud(tplIdRaw: string) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const tplId = sanitizeId(tplIdRaw);
  const path = `promptTemplates/${tplId}`;
  try {
    const existsRemotely = await ensureOwnedDocExists(uid, 'promptTemplates', tplId);
    if (!existsRemotely) {
      knownCloudDocs.delete(docKey(uid, path));
      return;
    }
    await deleteDoc(doc(db, 'promptTemplates', tplId));
    knownCloudDocs.delete(docKey(uid, path));
  } catch (err) {
    if (isFirestoreUnavailableError(err)) return;
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveReferenceCardToCloud(card: ReferenceCard) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const refId = sanitizeId(card.id);
  const path = `referenceBooks/${refId}`;
  try {
    await upsertOwnedDoc(uid, path, doc(db, 'referenceBooks', refId), {
      ownerId: uid,
      title: (card.title || '').trim().slice(0, 160) || '未命名参考',
      channel: VALID_CHANNELS.has(card.channel) ? card.channel : '通用',
      genre: (card.genre || '').trim().slice(0, 60) || '都市脑洞',
      traits: (card.traits || '').slice(0, 1200),
      excerpt: (card.excerpt || '').slice(0, 8000),
      structureTags: (card.structureTags || []).filter((s): s is string => typeof s === 'string').slice(0, 12),
      source: VALID_REF_SOURCES.has(card.source) ? card.source : 'manual',
      ...(typeof card.wordCount === 'number'
        ? { wordCount: Math.max(0, Math.round(card.wordCount)) }
        : {}),
    });
  } catch (err) {
    if (isFirestoreUnavailableError(err)) return;
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteReferenceCardFromCloud(refIdRaw: string) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const refId = sanitizeId(refIdRaw);
  const path = `referenceBooks/${refId}`;
  try {
    const existsRemotely = await ensureOwnedDocExists(uid, 'referenceBooks', refId);
    if (!existsRemotely) {
      knownCloudDocs.delete(docKey(uid, path));
      return;
    }
    await deleteDoc(doc(db, 'referenceBooks', refId));
    knownCloudDocs.delete(docKey(uid, path));
  } catch (err) {
    if (isFirestoreUnavailableError(err)) return;
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveWritingSkillToCloud(skill: WritingSkill) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const skillId = sanitizeId(skill.id);
  const path = `writingSkills/${skillId}`;
  try {
    await upsertOwnedDoc(uid, path, doc(db, 'writingSkills', skillId), {
      ownerId: uid,
      name: (skill.name || '').trim().slice(0, 80) || '未命名 Skill',
      stage: VALID_SKILL_STAGES.has(skill.stage) ? skill.stage : 'polish',
      description: (skill.description || '').slice(0, 600),
      instruction: (skill.instruction || '').trim().slice(0, 4000) || '保持文风自然克制。',
    });
  } catch (err) {
    if (isFirestoreUnavailableError(err)) return;
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteWritingSkillFromCloud(skillIdRaw: string) {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const skillId = sanitizeId(skillIdRaw);
  const path = `writingSkills/${skillId}`;
  try {
    const existsRemotely = await ensureOwnedDocExists(uid, 'writingSkills', skillId);
    if (!existsRemotely) {
      knownCloudDocs.delete(docKey(uid, path));
      return;
    }
    await deleteDoc(doc(db, 'writingSkills', skillId));
    knownCloudDocs.delete(docKey(uid, path));
  } catch (err) {
    if (isFirestoreUnavailableError(err)) return;
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
