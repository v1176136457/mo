import { Dispatch, SetStateAction } from 'react';
import { X } from 'lucide-react';
import { getNextSuggestedChapterNumber } from '../../chapterOrder';
import type { SequenceAnomalyReport } from '../../chapterOrder';
import { Chapter, Novel } from '../../types';

export interface InsertChapterDialogState {
  volumeId: string;
  chapterNumber: number;
  title: string;
  conflictMode: 'shift' | 'keep';
}

export interface DeleteChapterDialogState {
  volumeId: string;
  chapter: Chapter;
}

export interface EditChapterSeqDialogState {
  chapter: Chapter;
  currentVolumeId: string;
  targetVolumeId: string;
  nextChapterNumber: number;
  conflictMode: 'shift' | 'swap' | 'keep';
}

interface ChapterSequenceModalsProps {
  novel: Novel;
  allChapters: Chapter[];
  sequenceAnomaly: SequenceAnomalyReport;
  insertDialog: InsertChapterDialogState | null;
  setInsertDialog: Dispatch<SetStateAction<InsertChapterDialogState | null>>;
  onConfirmInsertChapter: () => void;
  deleteDialog: DeleteChapterDialogState | null;
  setDeleteDialog: Dispatch<SetStateAction<DeleteChapterDialogState | null>>;
  onPerformDeleteChapter: (
    volumeId: string,
    chapterId: string,
    renumberFollowing: boolean
  ) => void;
  editSeqDialog: EditChapterSeqDialogState | null;
  setEditSeqDialog: Dispatch<SetStateAction<EditChapterSeqDialogState | null>>;
  onConfirmEditChapterSeq: () => void;
}

export function ChapterSequenceModals({
  novel,
  allChapters,
  sequenceAnomaly,
  insertDialog,
  setInsertDialog,
  onConfirmInsertChapter,
  deleteDialog,
  setDeleteDialog,
  onPerformDeleteChapter,
  editSeqDialog,
  setEditSeqDialog,
  onConfirmEditChapterSeq,
}: ChapterSequenceModalsProps) {
  return (
    <>
      {/* Insert / Add Chapter Sequence Modal */}
      {insertDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setInsertDialog(null);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[var(--text-primary)]">新增 / 按序列插入章节</h3>
              <button
                type="button"
                onClick={() => setInsertDialog(null)}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {sequenceAnomaly.missingNumbers.length > 0 && (
              <div className="rounded-lg border border-accent/35 bg-accent-soft/50 p-2.5 space-y-1.5">
                <p className="text-[11px] font-medium text-[var(--text-primary)]">
                  检测到目录存在空缺章号（点击一键填入）：
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {sequenceAnomaly.missingNumbers.slice(0, 8).map((num) => (
                    <button
                      key={num}
                      type="button"
                      onClick={() =>
                        setInsertDialog((prev) => (prev ? { ...prev, chapterNumber: num } : prev))
                      }
                      className={`font-num rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                        insertDialog.chapterNumber === num
                          ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                          : 'border-[var(--border-strong)] bg-[var(--surface)] text-accent hover:border-accent'
                      }`}
                    >
                      第 {num} 章
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold text-[var(--text-muted)]">
                  所属分卷
                </label>
                <select
                  value={insertDialog.volumeId}
                  onChange={(e) => {
                    const nextVolId = e.target.value;
                    const { suggested } = getNextSuggestedChapterNumber(novel, nextVolId);
                    setInsertDialog((prev) =>
                      prev ? { ...prev, volumeId: nextVolId, chapterNumber: suggested } : prev
                    );
                  }}
                  className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs"
                >
                  {novel.volumes.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title}（{v.chapters.length} 章）
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[var(--text-muted)]">
                  目标章序
                </label>
                <input
                  type="number"
                  min={1}
                  value={insertDialog.chapterNumber}
                  onChange={(e) =>
                    setInsertDialog((prev) =>
                      prev
                        ? { ...prev, chapterNumber: Math.max(1, Number(e.target.value) || 1) }
                        : prev
                    )
                  }
                  className="focus-accent font-num w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs font-semibold"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-[var(--text-muted)]">
                章节标题（留空将自动命名为「第{insertDialog.chapterNumber}章标题」）
              </label>
              <input
                type="text"
                value={insertDialog.title}
                onChange={(e) =>
                  setInsertDialog((prev) => (prev ? { ...prev, title: e.target.value } : prev))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onConfirmInsertChapter();
                }}
                placeholder={`第${insertDialog.chapterNumber}章标题`}
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
              />
            </div>

            {allChapters.some((c) => c.chapterNumber === insertDialog.chapterNumber) && (
              <div className="rounded-lg border border-amber-500/35 bg-amber-500/[0.06] p-3 space-y-2 text-xs">
                <p className="font-semibold text-amber-800 dark:text-amber-200">
                  第 {insertDialog.chapterNumber} 章已存在，插入方式：
                </p>
                <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[var(--text-primary)]">
                  <input
                    type="radio"
                    name="insert-conflict"
                    checked={insertDialog.conflictMode === 'shift'}
                    onChange={() =>
                      setInsertDialog((prev) => (prev ? { ...prev, conflictMode: 'shift' } : prev))
                    }
                  />
                  <span>
                    插入此位置，并将原第 {insertDialog.chapterNumber} 章及后续章节自动顺延 +1（推荐）
                  </span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                  <input
                    type="radio"
                    name="insert-conflict"
                    checked={insertDialog.conflictMode === 'keep'}
                    onChange={() =>
                      setInsertDialog((prev) => (prev ? { ...prev, conflictMode: 'keep' } : prev))
                    }
                  />
                  <span>保持原章号不顺延（允许保留并列编号）</span>
                </label>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setInsertDialog(null)}
                className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
              >
                取消
              </button>
              <button
                type="button"
                onClick={onConfirmInsertChapter}
                className="btn-accent rounded-lg px-4 py-1.5 text-xs font-semibold"
              >
                确认插入第 {insertDialog.chapterNumber} 章
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Chapter Dialog (Renumber following vs Keep gap) */}
      {deleteDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDeleteDialog(null);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[var(--text-primary)]">
                删除第 {deleteDialog.chapter.chapterNumber} 章《{deleteDialog.chapter.title}》
              </h3>
              <button
                type="button"
                onClick={() => setDeleteDialog(null)}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              当前章节之后还有后续章节，请选择删除后的章序处理方式：
            </p>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() =>
                  onPerformDeleteChapter(deleteDialog.volumeId, deleteDialog.chapter.id, true)
                }
                className="w-full rounded-xl border border-accent/45 bg-accent-soft/50 p-3 text-left transition-colors hover:bg-accent-soft"
              >
                <p className="text-xs font-bold text-accent">
                  删除并自动顺移后续章号（-1，推荐）
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                  第 {deleteDialog.chapter.chapterNumber + 1} 章自动变成第{' '}
                  {deleteDialog.chapter.chapterNumber} 章，全书目录保持连续不留空档。
                </p>
              </button>
              <button
                type="button"
                onClick={() =>
                  onPerformDeleteChapter(deleteDialog.volumeId, deleteDialog.chapter.id, false)
                }
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-3 text-left transition-colors hover:bg-[var(--surface-muted)]"
              >
                <p className="text-xs font-bold text-[var(--text-primary)]">
                  仅删除此章（保留原章号空缺）
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                  保留后续章节编号不变；点击分卷「+」可随时一键补回第{' '}
                  {deleteDialog.chapter.chapterNumber} 章。
                </p>
              </button>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setDeleteDialog(null)}
                className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs text-[var(--text-secondary)]"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Chapter Sequence & Move Volume Modal */}
      {editSeqDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditSeqDialog(null);
          }}
        >
          <div className="w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[var(--text-primary)]">
                调整章号与所属分卷
              </h3>
              <button
                type="button"
                onClick={() => setEditSeqDialog(null)}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              当前编辑：
              <strong className="text-[var(--text-primary)]">
                第 {editSeqDialog.chapter.chapterNumber} 章 · {editSeqDialog.chapter.title}
              </strong>
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold text-[var(--text-muted)]">
                  所属分卷
                </label>
                <select
                  value={editSeqDialog.targetVolumeId}
                  onChange={(e) =>
                    setEditSeqDialog((prev) =>
                      prev ? { ...prev, targetVolumeId: e.target.value } : prev
                    )
                  }
                  className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs"
                >
                  {novel.volumes.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title}（{v.chapters.length} 章）
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-[var(--text-muted)]">
                  新章号
                </label>
                <input
                  type="number"
                  min={1}
                  value={editSeqDialog.nextChapterNumber}
                  onChange={(e) =>
                    setEditSeqDialog((prev) =>
                      prev
                        ? { ...prev, nextChapterNumber: Math.max(1, Number(e.target.value) || 1) }
                        : prev
                    )
                  }
                  className="focus-accent font-num w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs font-semibold"
                />
              </div>
            </div>

            {allChapters.some(
              (c) =>
                c.id !== editSeqDialog.chapter.id &&
                c.chapterNumber === editSeqDialog.nextChapterNumber
            ) && (
              <div className="rounded-lg border border-amber-500/35 bg-amber-500/[0.06] p-3 space-y-1.5 text-xs">
                <p className="font-semibold text-amber-800 dark:text-amber-200">
                  第 {editSeqDialog.nextChapterNumber} 章已有其他章节：
                </p>
                <label className="flex cursor-pointer items-center gap-2 text-[11px]">
                  <input
                    type="radio"
                    name="editseq-conflict"
                    checked={editSeqDialog.conflictMode === 'shift'}
                    onChange={() =>
                      setEditSeqDialog((prev) => (prev ? { ...prev, conflictMode: 'shift' } : prev))
                    }
                  />
                  <span>插入第 {editSeqDialog.nextChapterNumber} 章并顺延后续章号（+1）</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-[11px]">
                  <input
                    type="radio"
                    name="editseq-conflict"
                    checked={editSeqDialog.conflictMode === 'swap'}
                    onChange={() =>
                      setEditSeqDialog((prev) => (prev ? { ...prev, conflictMode: 'swap' } : prev))
                    }
                  />
                  <span>与原第 {editSeqDialog.nextChapterNumber} 章互换章号</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-[11px]">
                  <input
                    type="radio"
                    name="editseq-conflict"
                    checked={editSeqDialog.conflictMode === 'keep'}
                    onChange={() =>
                      setEditSeqDialog((prev) => (prev ? { ...prev, conflictMode: 'keep' } : prev))
                    }
                  />
                  <span>仅修改本章节编号（不自动变动其他章）</span>
                </label>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditSeqDialog(null)}
                className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs text-[var(--text-secondary)]"
              >
                取消
              </button>
              <button
                type="button"
                onClick={onConfirmEditChapterSeq}
                className="btn-accent rounded-lg px-4 py-1.5 text-xs font-semibold"
              >
                确认保存
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
