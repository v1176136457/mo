import { replaceMasterOutlineSectionResult } from './outlineMatrix';
import {
  BibleCategory,
  BIBLE_CATEGORY_LABEL,
  Chapter,
  ChapterOutlineMatrix,
  Novel,
  SyncedChangeItem,
  WorldBibleEntry,
} from './types';
import { computeTextHash, uid } from './utils';
import {
  stampBibleEntryVersion,
  stampChapterVersion,
  stampNovelVersion,
} from './versioning';

export interface SyncedChangeFailure {
  id: string;
  title: string;
  reason: string;
  category?: 'missing' | 'stale' | 'ambiguous' | 'invalid';
}

export interface PatchApplyBatchResult {
  nextNovel: Novel;
  appliedCount: number;
  appliedIds: string[];
  missingIds: string[];
  staleIds: string[];
  ambiguousIds: string[];
  failedIds: string[];
  failedItems: SyncedChangeFailure[];
  summaryLines: string[];
}

export function normPatchLabel(s?: string): string {
  return (s || '').replace(/[\s　:：·・\-—_《》【】\[\]]/g, '').toLowerCase().trim();
}

function computeBibleEntryHash(entry: WorldBibleEntry): string {
  return computeTextHash(`${entry.category}|${entry.name}|${entry.description}|${entry.status}|${entry.resolved ? 1 : 0}`);
}

function sanitizeChapterMatrixFromMeta(
  prev: ChapterOutlineMatrix | undefined,
  extra?: SyncedChangeItem['extraMeta']
): ChapterOutlineMatrix | undefined {
  const merged: ChapterOutlineMatrix = {
    ...(prev || {}),
    ...(extra?.functionTag ? { functionTag: extra.functionTag } : {}),
    ...(extra?.payoff ? { payoff: extra.payoff } : {}),
    ...(extra?.hookType ? { hookType: extra.hookType } : {}),
    ...(extra?.hookNote ? { hookNote: extra.hookNote } : {}),
    ...(extra?.trackerReadout ? { trackerReadout: extra.trackerReadout } : {}),
    ...(extra?.foreshadowRefs && extra.foreshadowRefs.length > 0
      ? { foreshadowRefs: extra.foreshadowRefs }
      : {}),
  };
  const out: ChapterOutlineMatrix = {};
  if (merged.functionTag?.trim()) out.functionTag = merged.functionTag.trim();
  if (merged.coreEvent?.trim()) out.coreEvent = merged.coreEvent.trim();
  if (merged.payoff?.trim()) out.payoff = merged.payoff.trim();
  if (merged.hookType?.trim()) out.hookType = merged.hookType.trim();
  if (merged.hookNote?.trim()) out.hookNote = merged.hookNote.trim();
  if (merged.trackerReadout?.trim()) out.trackerReadout = merged.trackerReadout.trim();
  if (merged.chapterSpan?.trim()) out.chapterSpan = merged.chapterSpan.trim();
  if (Array.isArray(merged.foreshadowRefs) && merged.foreshadowRefs.length > 0) {
    out.foreshadowRefs = merged.foreshadowRefs.map((s) => s.trim()).filter(Boolean);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function applySyncedChangesWithEngine(
  novel: Novel,
  changes: SyncedChangeItem[],
  now = Date.now()
): PatchApplyBatchResult {
  let next: Novel = {
    ...novel,
    protagonistProfile: { ...novel.protagonistProfile },
    volumes: novel.volumes.map((v) => ({
      ...v,
      chapters: v.chapters.map((c) => ({ ...c })),
    })),
    worldBible: novel.worldBible.map((b) => ({ ...b })),
    notes: [...(novel.notes || [])],
    updatedAt: now,
  };

  const appliedIds: string[] = [];
  const missingIds: string[] = [];
  const staleIds: string[] = [];
  const ambiguousIds: string[] = [];
  const failedItems: SyncedChangeFailure[] = [];
  const summaryLines: string[] = [];

  const recordFailure = (
    item: SyncedChangeItem,
    reason: string,
    category: 'missing' | 'stale' | 'ambiguous' | 'invalid'
  ) => {
    failedItems.push({ id: item.id, title: item.title, reason, category });
    if (category === 'missing') missingIds.push(item.id);
    else if (category === 'stale') staleIds.push(item.id);
    else if (category === 'ambiguous') ambiguousIds.push(item.id);
  };

  for (const item of changes) {
    if (item.target === 'novel_field') {
      if (!item.novelField) {
        recordFailure(item, '未指定作品档案字段名', 'invalid');
        continue;
      }
      const val = (item.afterValue || '').trim();
      if (!val) {
        recordFailure(item, '修改后的字段内容为空', 'invalid');
        continue;
      }
      const currentVal =
        item.novelField === 'protagonistIdentity'
          ? next.protagonistProfile.identity
          : item.novelField === 'upgradePath'
            ? next.protagonistProfile.upgradePath
            : next[item.novelField];
      if (item.beforeHash && computeTextHash(currentVal || '') !== item.beforeHash) {
        recordFailure(item, `作品字段「${item.title}」在生成后已被修改，已拦截旧补丁写回`, 'stale');
        continue;
      }
      if (
        typeof item.expectedRevision === 'number' &&
        typeof next.revision === 'number' &&
        item.expectedRevision !== next.revision
      ) {
        recordFailure(item, `作品版本号已变化（预期 v${item.expectedRevision}，当前 v${next.revision}）`, 'stale');
        continue;
      }

      if (item.novelField === 'protagonistIdentity') {
        next.protagonistProfile.identity = val;
      } else if (item.novelField === 'upgradePath') {
        next.protagonistProfile.upgradePath = val;
      } else {
        next[item.novelField] = val;
      }
      appliedIds.push(item.id);
      summaryLines.push(`更新作品档案：${item.title}`);
      continue;
    }

    if (item.target === 'master_outline') {
      const val = (item.afterValue || '').trim();
      if (!val) {
        recordFailure(item, '总纲修改内容为空', 'invalid');
        continue;
      }
      if (
        item.beforeHash &&
        item.action !== 'section_replace' &&
        computeTextHash(next.masterOutline || '') !== item.beforeHash
      ) {
        recordFailure(item, '全书总纲在生成后已被修改，请对比最新总纲后重试', 'stale');
        continue;
      }
      if (item.action === 'section_replace') {
        if (!item.sectionHeading?.trim()) {
          recordFailure(item, '局部替换缺少 sectionHeading 小节名', 'invalid');
          continue;
        }
        const rep = replaceMasterOutlineSectionResult(next.masterOutline, item.sectionHeading, val);
        if (!rep.ok) {
          const isAmbig = Boolean(rep.reason && rep.reason.includes('相似总纲小节'));
          recordFailure(
            item,
            rep.reason || `未找到总纲小节「${item.sectionHeading}」`,
            isAmbig ? 'ambiguous' : 'missing'
          );
          continue;
        }
        next.masterOutline = rep.markdown;
        summaryLines.push(`修订总纲小节「${item.sectionHeading}」`);
      } else if (item.action === 'add') {
        next.masterOutline = next.masterOutline.trim()
          ? `${next.masterOutline.trim()}\n\n${val}`
          : val;
        summaryLines.push(`追加总纲内容：${item.title}`);
      } else {
        const existingOutline = (next.masterOutline || '').trim();
        const existingHeadings = existingOutline.match(/^#{1,3}\s+.+$/gm) || [];
        const nextHeadings = val.match(/^#{1,3}\s+.+$/gm) || [];
        const isStructuredExisting =
          existingOutline.length >= 120 && (existingHeadings.length >= 1 || existingOutline.length >= 300);
        const severelyShrunk = existingOutline.length >= 120 && val.length < existingOutline.length * 0.55;
        const droppedHeadings =
          existingHeadings.length >= 2 &&
          nextHeadings.length < Math.max(2, Math.floor(existingHeadings.length * 0.6));
        if (isStructuredExisting && (severelyShrunk || droppedHeadings)) {
          recordFailure(
            item,
            `已拦截破坏性整篇覆盖：原总纲含 ${existingHeadings.length} 个分节（${existingOutline.length} 字），新补丁仅 ${nextHeadings.length} 个分节（${val.length} 字）。请改用「分节替换 (section_replace)」或「追加 (add)」补丁以保护原目录结构。`,
            'invalid'
          );
          continue;
        }
        next.masterOutline = val;
        summaryLines.push(`更新全书总大纲：${item.title}`);
      }
      appliedIds.push(item.id);
      continue;
    }

    if (item.target === 'volume') {
      const val = (item.afterValue || '').trim();
      if (!val) {
        recordFailure(item, '卷纲内容为空', 'invalid');
        continue;
      }
      const explicitVolId = item.volumeId || (item.targetId && item.action !== 'add' ? item.targetId : undefined);
      let volIdx = -1;
      if (explicitVolId) {
        volIdx = next.volumes.findIndex((v) => v.id === explicitVolId);
        if (volIdx === -1 && item.action !== 'add') {
          recordFailure(item, `指定分卷（${explicitVolId}）已不存在或已被删除`, 'missing');
          continue;
        }
      } else if (typeof item.volumeIndex === 'number' && Number.isFinite(item.volumeIndex) && item.volumeIndex >= 1) {
        const candidateIdx = Math.floor(item.volumeIndex) - 1;
        if (candidateIdx >= 0 && candidateIdx < next.volumes.length) {
          volIdx = candidateIdx;
        } else if (item.action !== 'add') {
          recordFailure(
            item,
            `分卷序号第 ${item.volumeIndex} 卷不存在（共 ${next.volumes.length} 卷）`,
            'missing'
          );
          continue;
        }
      } else if (item.volumeTitle?.trim()) {
        const cleanVolTitle = item.volumeTitle.trim();
        const exactMatches = next.volumes
          .map((v, i) => ({ v, i }))
          .filter(({ v }) => v.title.trim() === cleanVolTitle);
        if (exactMatches.length === 1) {
          volIdx = exactMatches[0].i;
        } else if (exactMatches.length > 1) {
          recordFailure(item, `存在多个同名分卷「${cleanVolTitle}」，无法唯一确定目标卷`, 'ambiguous');
          continue;
        } else {
          const normT = normPatchLabel(cleanVolTitle);
          const normMatches = next.volumes
            .map((v, i) => ({ v, i }))
            .filter(({ v }) => normT && normPatchLabel(v.title) === normT);
          if (normMatches.length === 1) {
            volIdx = normMatches[0].i;
          } else if (normMatches.length > 1) {
            recordFailure(item, `分卷「${cleanVolTitle}」匹配到 ${normMatches.length} 个分卷`, 'ambiguous');
            continue;
          }
        }
      }

      if (volIdx >= 0 && next.volumes[volIdx]) {
        const prevVol = next.volumes[volIdx];
        if (item.action === 'add') {
          recordFailure(
            item,
            `已拦截对现有分卷「${prevVol.title}」的误覆写（add 动作不能改写或重命名已有分卷目录）`,
            'invalid'
          );
          continue;
        }
        if (item.beforeHash && computeTextHash(prevVol.arc || '') !== item.beforeHash) {
          recordFailure(item, `分卷「${prevVol.title}」卷纲已变更，已拦截旧补丁`, 'stale');
          continue;
        }
        next.volumes[volIdx] = {
          ...prevVol,
          arc: val,
        };
        appliedIds.push(item.id);
        summaryLines.push(`更新卷纲「${next.volumes[volIdx].title}」`);
      } else if (item.action === 'add') {
        const title = item.volumeTitle?.trim() || `第${next.volumes.length + 1}卷`;
        const dupNorm = normPatchLabel(title);
        if (dupNorm && next.volumes.some((v) => normPatchLabel(v.title) === dupNorm)) {
          recordFailure(item, `已存在同名分卷「${title}」，已跳过重复创建`, 'ambiguous');
          continue;
        }
        next.volumes.push({
          id: uid('vol'),
          title,
          arc: val,
          chapters: [],
        });
        appliedIds.push(item.id);
        summaryLines.push(`新增分卷「${title}」`);
      } else {
        recordFailure(
          item,
          `未匹配到目标分卷${item.volumeTitle ? `「${item.volumeTitle}」` : ''}`,
          'missing'
        );
      }
      continue;
    }

    if (item.target === 'chapter') {
      const explicitChapId = item.chapterId || (item.targetId ? item.targetId : undefined);
      let chosenMatch: { volIdx: number; chIdx: number } | null = null;

      if (explicitChapId) {
        next.volumes.forEach((vol, volIdx) => {
          vol.chapters.forEach((c, chIdx) => {
            if (c.id === explicitChapId) chosenMatch = { volIdx, chIdx };
          });
        });
        if (!chosenMatch && item.action !== 'add') {
          recordFailure(item, `目标章节（${explicitChapId}）已不存在或已被删除`, 'missing');
          continue;
        }
      } else {
        if (
          typeof item.chapterNumber !== 'number' ||
          !Number.isFinite(item.chapterNumber) ||
          item.chapterNumber < 1
        ) {
          recordFailure(item, '章节序号无效或缺失', 'invalid');
          continue;
        }
        const targetNum = Math.floor(item.chapterNumber);
        const matches: Array<{ volIdx: number; chIdx: number }> = [];
        next.volumes.forEach((vol, volIdx) => {
          vol.chapters.forEach((c, chIdx) => {
            if (c.chapterNumber === targetNum) {
              matches.push({ volIdx, chIdx });
            }
          });
        });

        if (matches.length === 1) {
          const m = matches[0];
          if (item.volumeId && next.volumes[m.volIdx].id !== item.volumeId) {
            recordFailure(
              item,
              `第 ${targetNum} 章所属分卷（${next.volumes[m.volIdx].title}）与指定分卷 ID 不一致`,
              'missing'
            );
            continue;
          }
          if (item.volumeTitle?.trim()) {
            const expectedNorm = normPatchLabel(item.volumeTitle);
            const actualNorm = normPatchLabel(next.volumes[m.volIdx].title);
            const otherVolExact = next.volumes.some(
              (v, vi) => vi !== m.volIdx && normPatchLabel(v.title) === expectedNorm
            );
            if (otherVolExact && expectedNorm !== actualNorm) {
              recordFailure(
                item,
                `第 ${targetNum} 章当前位于「${next.volumes[m.volIdx].title}」，与补丁指定的「${item.volumeTitle}」不一致`,
                'missing'
              );
              continue;
            }
          }
          chosenMatch = m;
        } else if (matches.length > 1) {
          let narrowed = matches;
          if (item.volumeId) {
            const byVolId = narrowed.filter((m) => next.volumes[m.volIdx].id === item.volumeId);
            if (byVolId.length > 0) narrowed = byVolId;
          }
          if (narrowed.length > 1 && item.volumeTitle?.trim()) {
            const vtNorm = normPatchLabel(item.volumeTitle);
            const byVol = narrowed.filter((m) => {
              const vNorm = normPatchLabel(next.volumes[m.volIdx].title);
              return vNorm === vtNorm || vNorm.includes(vtNorm) || vtNorm.includes(vNorm);
            });
            if (byVol.length > 0) narrowed = byVol;
          }
          if (narrowed.length > 1 && item.chapterTitle?.trim()) {
            const ctNorm = normPatchLabel(item.chapterTitle);
            const byTitle = narrowed.filter((m) => {
              const cNorm = normPatchLabel(next.volumes[m.volIdx].chapters[m.chIdx].title);
              return cNorm === ctNorm || cNorm.includes(ctNorm) || ctNorm.includes(cNorm);
            });
            if (byTitle.length > 0) narrowed = byTitle;
          }
          if (narrowed.length === 1) {
            chosenMatch = narrowed[0];
          } else {
            recordFailure(
              item,
              `存在 ${matches.length} 个重复的「第 ${targetNum} 章」，无法唯一确定写回目标，请先修复重号或指定分卷/章名`,
              'ambiguous'
            );
            continue;
          }
        }
      }

      if (chosenMatch) {
        const vol = next.volumes[chosenMatch.volIdx];
        const prevCh: Chapter = vol.chapters[chosenMatch.chIdx];
        if (item.volumeId && vol.id !== item.volumeId) {
          recordFailure(item, `章节「${prevCh.title}」已跨卷移动，请刷新后重试`, 'stale');
          continue;
        }
        if (
          typeof item.expectedRevision === 'number' &&
          typeof prevCh.revision === 'number' &&
          item.expectedRevision !== prevCh.revision
        ) {
          recordFailure(
            item,
            `第 ${prevCh.chapterNumber} 章版本已变更（预期 v${item.expectedRevision}，当前 v${prevCh.revision}）`,
            'stale'
          );
          continue;
        }
        if (item.beforeHash) {
          const outlineHash = computeTextHash(prevCh.outline || '');
          const combinedHash = computeTextHash(`${prevCh.outline || ''}\n---\n${prevCh.content || ''}`);
          if (item.beforeHash !== outlineHash && item.beforeHash !== combinedHash) {
            recordFailure(
              item,
              `第 ${prevCh.chapterNumber} 章自生成该补丁后已被手动修改，已拦截写回防止覆盖`,
              'stale'
            );
            continue;
          }
        }

        const updatedMatrix = sanitizeChapterMatrixFromMeta(prevCh.matrix, item.extraMeta);
        let nextOutline = item.afterValue.trim() ? item.afterValue.trim() : prevCh.outline;
        if (item.action === 'flag_review' && item.extraMeta?.proseInstruction) {
          const noteLine = `【联改正文待修提示】${item.extraMeta.proseInstruction}`;
          nextOutline = nextOutline.includes(noteLine)
            ? nextOutline
            : `${nextOutline ? `${nextOutline}\n\n` : ''}${noteLine}`;
        }
        vol.chapters[chosenMatch.chIdx] = stampChapterVersion(
          {
            ...prevCh,
            ...(item.chapterTitle?.trim() ? { title: item.chapterTitle.trim() } : {}),
            outline: nextOutline,
            ...(updatedMatrix ? { matrix: updatedMatrix } : {}),
            ...(item.extraMeta?.summary?.trim() ? { summary: item.extraMeta.summary.trim() } : {}),
          },
          'ai_apply',
          now
        );
        appliedIds.push(item.id);
        summaryLines.push(`同步第 ${prevCh.chapterNumber} 章：${item.title}`);
      } else if (item.action === 'add' && next.volumes.length > 0) {
        const targetNum =
          typeof item.chapterNumber === 'number' && Number.isFinite(item.chapterNumber) && item.chapterNumber >= 1
            ? Math.floor(item.chapterNumber)
            : 1;
        let targetVolIdx = next.volumes.length - 1;
        if (item.volumeId) {
          const vFoundById = next.volumes.findIndex((v) => v.id === item.volumeId);
          if (vFoundById === -1) {
            recordFailure(item, `新增第 ${targetNum} 章时指定分卷（${item.volumeId}）不存在`, 'missing');
            continue;
          }
          targetVolIdx = vFoundById;
        } else if (typeof item.volumeIndex === 'number' && item.volumeIndex >= 1 && item.volumeIndex <= next.volumes.length) {
          targetVolIdx = Math.floor(item.volumeIndex) - 1;
        } else if (item.volumeTitle?.trim()) {
          const vtNorm = normPatchLabel(item.volumeTitle);
          const vFound = next.volumes.findIndex((v) => {
            const vn = normPatchLabel(v.title);
            return vn === vtNorm || vn.includes(vtNorm) || vtNorm.includes(vn);
          });
          if (vFound === -1) {
            recordFailure(item, `新增第 ${targetNum} 章时未找到分卷「${item.volumeTitle}」`, 'missing');
            continue;
          }
          targetVolIdx = vFound;
        }
        const targetVol = next.volumes[targetVolIdx];
        const updatedMatrix = sanitizeChapterMatrixFromMeta(undefined, item.extraMeta);
        const newCh = stampChapterVersion(
          {
            id: explicitChapId || uid('ch'),
            chapterNumber: targetNum,
            title: item.chapterTitle?.trim() || `第${targetNum}章`,
            outline: item.afterValue.trim(),
            ...(updatedMatrix ? { matrix: updatedMatrix } : {}),
            content: '',
            summary: item.extraMeta?.summary?.trim() || '',
            status: 'outline',
            updatedAt: now,
          },
          'ai_apply',
          now
        );
        targetVol.chapters.push(newCh);
        targetVol.chapters.sort((a, b) => a.chapterNumber - b.chapterNumber);
        appliedIds.push(item.id);
        summaryLines.push(`新增第 ${targetNum} 章细纲：${item.title}`);
      } else {
        const targetLabel =
          typeof item.chapterNumber === 'number' ? `第 ${Math.floor(item.chapterNumber)} 章` : '目标章节';
        recordFailure(item, `未找到${targetLabel}，且当前操作不是新增章节`, 'missing');
      }
      continue;
    }

    if (item.target === 'world_bible') {
      const explicitEntryId = item.bibleEntryId || (item.targetId ? item.targetId : undefined);
      const cleanName = item.bibleName?.trim() || '';
      const cat: BibleCategory = item.bibleCategory || 'worldview';
      const isAddAction = item.bibleAction === 'add' || (!item.bibleAction && item.action === 'add');

      let existingIdx = -1;
      if (explicitEntryId) {
        existingIdx = next.worldBible.findIndex((b) => b.id === explicitEntryId);
        if (existingIdx === -1 && !isAddAction) {
          recordFailure(item, `目标设定条目（${explicitEntryId}）已不存在`, 'missing');
          continue;
        }
      } else {
        if (!cleanName) {
          recordFailure(item, '设定词条缺少 bibleName 名称', 'invalid');
          continue;
        }
        const exactSameCatHits = next.worldBible
          .map((b, i) => ({ b, i }))
          .filter(({ b }) => b.category === cat && b.name.trim() === cleanName);

        if (exactSameCatHits.length === 1) {
          existingIdx = exactSameCatHits[0].i;
        } else if (exactSameCatHits.length > 1) {
          recordFailure(
            item,
            `分类「${BIBLE_CATEGORY_LABEL[cat]}」下存在 ${exactSameCatHits.length} 条重名设定「${cleanName}」，请指定目标 ID`,
            'ambiguous'
          );
          continue;
        } else {
          const cleanNorm = normPatchLabel(cleanName);
          const normSameCatHits = next.worldBible
            .map((b, i) => ({ b, i }))
            .filter(({ b }) => b.category === cat && cleanNorm && normPatchLabel(b.name) === cleanNorm);
          if (normSameCatHits.length === 1) {
            existingIdx = normSameCatHits[0].i;
          } else if (normSameCatHits.length > 1) {
            recordFailure(
              item,
              `分类「${BIBLE_CATEGORY_LABEL[cat]}」下「${cleanName}」规范化匹配命中多条设定`,
              'ambiguous'
            );
            continue;
          } else if (!isAddAction) {
            // Do not silently cross-category mutate! Provide explicit collision reason if same name exists in another category.
            const otherCatHits = next.worldBible.filter(
              (b) => b.category !== cat && (b.name.trim() === cleanName || (cleanNorm && normPatchLabel(b.name) === cleanNorm))
            );
            if (otherCatHits.length > 0) {
              const cats = otherCatHits.map((b) => BIBLE_CATEGORY_LABEL[b.category]).join('、');
              recordFailure(
                item,
                `分类「${BIBLE_CATEGORY_LABEL[cat]}」未找到「${cleanName}」（该名称存在于「${cats}」中，为防跨分类误覆盖已拦截）`,
                'missing'
              );
              continue;
            }
          }
        }
      }

      if (existingIdx !== -1) {
        const prevEntry = next.worldBible[existingIdx];
        if (item.beforeHash && computeBibleEntryHash(prevEntry) !== item.beforeHash) {
          recordFailure(
            item,
            `设定「${prevEntry.name}」自生成补丁后已被改动，已拦截旧补丁`,
            'stale'
          );
          continue;
        }
        if (
          typeof item.expectedRevision === 'number' &&
          typeof prevEntry.revision === 'number' &&
          item.expectedRevision !== prevEntry.revision
        ) {
          recordFailure(
            item,
            `设定「${prevEntry.name}」版本已变更（预期 v${item.expectedRevision}，当前 v${prevEntry.revision}）`,
            'stale'
          );
          continue;
        }
        const shouldResolve = item.bibleAction === 'resolve';
        next.worldBible[existingIdx] = stampBibleEntryVersion(
          {
            ...prevEntry,
            ...(item.afterValue.trim() ? { description: item.afterValue.trim() } : {}),
            status: shouldResolve
              ? '已回收'
              : item.extraMeta?.statusLabel?.trim() || prevEntry.status,
            ...(shouldResolve ? { resolved: true } : {}),
            ...(typeof item.extraMeta?.firstChapter === 'number'
              ? { firstChapter: item.extraMeta.firstChapter }
              : {}),
            ...(item.extraMeta?.targetPayoff?.trim()
              ? { targetPayoff: item.extraMeta.targetPayoff.trim() }
              : {}),
          },
          'ai_apply',
          now
        );
        appliedIds.push(item.id);
        summaryLines.push(`更新设定「${prevEntry.name}」`);
      } else if (isAddAction) {
        const newEntry = stampBibleEntryVersion(
          {
            id: explicitEntryId || uid('wb'),
            category: cat,
            name: cleanName || '未命名设定',
            description: item.afterValue.trim() || item.reason,
            status:
              item.extraMeta?.statusLabel?.trim() || (cat === 'foreshadow' ? '待回收' : '已定稿'),
            ...(typeof item.extraMeta?.firstChapter === 'number'
              ? { firstChapter: item.extraMeta.firstChapter }
              : {}),
            ...(item.extraMeta?.targetPayoff?.trim()
              ? { targetPayoff: item.extraMeta.targetPayoff.trim() }
              : {}),
            sourceType: 'author_setting',
            updatedAt: now,
          },
          'ai_apply',
          now
        );
        next.worldBible.unshift(newEntry);
        appliedIds.push(item.id);
        summaryLines.push(`新增设定「${newEntry.name}」`);
      } else {
        recordFailure(
          item,
          `分类「${BIBLE_CATEGORY_LABEL[cat]}」中未找到设定「${cleanName}」，更新/回收操作禁止自动新建条目`,
          'missing'
        );
      }
      continue;
    }

    recordFailure(item, `暂不支持的补丁目标类型：${item.target}`, 'invalid');
  }

  if (appliedIds.length > 0) {
    next = stampNovelVersion(next, 'ai_apply', now);
  }

  return {
    nextNovel: next,
    appliedCount: appliedIds.length,
    appliedIds,
    missingIds,
    staleIds,
    ambiguousIds,
    failedIds: failedItems.map((f) => f.id),
    failedItems,
    summaryLines,
  };
}
