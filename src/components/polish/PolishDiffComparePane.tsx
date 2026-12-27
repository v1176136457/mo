import type { RefObject } from 'react';
import type { DiffLine, SentenceAuditSummary } from '../../utils';
import { countWords } from '../../utils';

interface PolishDiffComparePaneProps {
  diffMode: boolean;
  sourceText: string;
  resultText: string;
  onChangeSourceText: (next: string) => void;
  onChangeResultText: (next: string) => void;
  diffRows: DiffLine[];
  sourceCliches: Array<{ phrase: string; count: number }>;
  resultCliches: Array<{ phrase: string; count: number }>;
  leftScrollRef: RefObject<HTMLDivElement | null>;
  rightScrollRef: RefObject<HTMLDivElement | null>;
  onSyncScroll: (from: 'left' | 'right') => void;
  loading: boolean;
  batchRunning: boolean;
  showSentenceAudit: boolean;
  onlyFlaggedSentences: boolean;
  onToggleOnlyFlaggedSentences: (checked: boolean) => void;
  sentenceAudit: SentenceAuditSummary;
  onFlagSentenceToNote: (sentenceText: string, matchedTerms: string[]) => void;
}

export function PolishDiffComparePane({
  diffMode,
  sourceText,
  resultText,
  onChangeSourceText,
  onChangeResultText,
  diffRows,
  sourceCliches,
  resultCliches,
  leftScrollRef,
  rightScrollRef,
  onSyncScroll,
  loading,
  batchRunning,
  showSentenceAudit,
  onlyFlaggedSentences,
  onToggleOnlyFlaggedSentences,
  sentenceAudit,
  onFlagSentenceToNote,
}: PolishDiffComparePaneProps) {
  return (
    <>
      {diffMode && resultText.trim() ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="surface-card flex flex-col rounded-xl p-4">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-[var(--text-primary)]">原文参照</span>
              <span className="font-num text-[var(--text-muted)]">
                {countWords(sourceText)} 字 · 套话 {sourceCliches.reduce((s, x) => s + x.count, 0)} 处
              </span>
            </div>
            <div
              ref={leftScrollRef}
              onScroll={() => onSyncScroll('left')}
              className="paper-prose-surface font-prose-serif h-[430px] space-y-2.5 overflow-y-auto rounded-lg border border-[var(--border)] p-3.5 text-[14px] leading-[1.85]"
            >
              {diffRows.map((row, i) => (
                <p
                  key={i}
                  className={`rounded px-2 py-1 ${
                    row.changed ? 'tint-danger' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {row.left || '（新增/拆分段落）'}
                </p>
              ))}
            </div>
          </div>

          <div className="surface-card flex flex-col rounded-xl p-4">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-accent">消痕结果</span>
              <span className="font-num text-[var(--text-muted)]">
                {countWords(resultText)} 字 · 残留套话 {resultCliches.reduce((s, x) => s + x.count, 0)} 处
              </span>
            </div>
            <div
              ref={rightScrollRef}
              onScroll={() => onSyncScroll('right')}
              className="paper-prose-surface font-prose-serif h-[430px] space-y-2.5 overflow-y-auto rounded-lg border border-[var(--border)] p-3.5 text-[14px] leading-[1.85]"
            >
              {diffRows.map((row, i) => (
                <p
                  key={i}
                  className={`rounded px-2 py-1 ${
                    row.changed ? 'tint-ok' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {row.right || '（已删减/合并）'}
                </p>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="surface-card flex flex-col rounded-xl p-4">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-[var(--text-primary)]">原文草稿</span>
              <span className="font-num text-[var(--text-muted)]">
                {countWords(sourceText)} 字 · 命中套话 {sourceCliches.reduce((s, x) => s + x.count, 0)} 处
              </span>
            </div>
            <textarea
              rows={17}
              value={sourceText}
              onChange={(e) => onChangeSourceText(e.target.value)}
              placeholder="在此粘贴待消痕润色的小说正文，或在左侧载入作品章节……"
              className="paper-prose-surface font-prose-serif focus-accent flex-1 resize-none rounded-lg border border-[var(--border)] p-3.5 text-[15px] leading-[1.85]"
            />
            {sourceCliches.length > 0 && (
              <p className="mt-2 text-[11px] text-[var(--text-muted)]">
                检测高频 AI 套话：{sourceCliches.map((c) => `${c.phrase}(${c.count})`).join(' · ')}
              </p>
            )}
          </div>

          <div className="surface-card flex flex-col rounded-xl p-4">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-accent">消痕成稿</span>
              <span className="font-num text-[var(--text-muted)]">
                {countWords(resultText)} 字 · 残留套话 {resultCliches.reduce((s, x) => s + x.count, 0)} 处
              </span>
            </div>
            <textarea
              rows={17}
              value={resultText}
              onChange={(e) => onChangeResultText(e.target.value)}
              placeholder="点击“开始 AI 消痕”或启动批量队列后，这里将实时流式输出去 AI 味对照稿。"
              className={`paper-prose-surface font-prose-serif flex-1 resize-none rounded-lg border border-[var(--border)] p-3.5 text-[15px] leading-[1.85] ${
                loading || batchRunning ? 'streaming-cursor' : ''
              }`}
            />
          </div>
        </div>
      )}

      {showSentenceAudit && sourceText.trim() && (
        <div className="surface-card rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-[var(--text-primary)]">
                  本地逐句 AI 套话体检
                </span>
                <span className="font-num text-[var(--text-muted)]">
                  总句数 {sentenceAudit.totalSentences} · 疑似套话句 {sentenceAudit.flaggedSentences} · 命中率{' '}
                  <strong
                    className={
                      sentenceAudit.hitRatePercent >= 25
                        ? 'text-rose-600 dark:text-rose-400'
                        : sentenceAudit.hitRatePercent >= 10
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-accent'
                    }
                  >
                    {sentenceAudit.hitRatePercent}%
                  </strong>
                </span>
              </div>
              {sentenceAudit.topTerms.length > 0 && (
                <p className="text-[11px] text-[var(--text-muted)]">
                  高频触发词：
                  {sentenceAudit.topTerms
                    .slice(0, 8)
                    .map((t) => `${t.term}(${t.count})`)
                    .join(' · ')}
                </p>
              )}
            </div>

            <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={onlyFlaggedSentences}
                onChange={(e) => onToggleOnlyFlaggedSentences(e.target.checked)}
                className="accent-[var(--primary)]"
              />
              仅看风险句
            </label>
          </div>

          {sentenceAudit.flaggedSentences === 0 ? (
            <p className="py-2 text-xs text-accent">
              未检测到高频 AI 套话或典型对称总结句式，当前文本口语化程度较好。
            </p>
          ) : (
            <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
              {(onlyFlaggedSentences
                ? sentenceAudit.sentences.filter((s) => s.severity !== 'clean')
                : sentenceAudit.sentences
              ).map((sent) => {
                const isHigh = sent.severity === 'high';
                const isMild = sent.severity === 'mild';
                if (isHigh || isMild) {
                  return (
                    <button
                      key={sent.index}
                      type="button"
                      onClick={() => onFlagSentenceToNote(sent.text, sent.matchedTerms)}
                      className={`block w-full rounded-lg border px-3 py-2 text-left text-xs leading-relaxed transition-colors ${
                        isHigh
                          ? 'tint-danger tint-danger-hover'
                          : 'tint-warn tint-warn-hover'
                      }`}
                    >
                      <span className="font-prose-serif text-[13px]">{sent.text}</span>
                      <span className="mt-1 block text-[10px] opacity-80">
                        {sent.reasons.join(' · ')}
                        {sent.matchedTerms.length > 0 ? ` · 命中：${sent.matchedTerms.join('、')}` : ''}
                        {' · 点击加入定向改写要求'}
                      </span>
                    </button>
                  );
                }
                return (
                  <p
                    key={sent.index}
                    className="font-prose-serif px-3 py-1 text-[13px] leading-relaxed text-[var(--text-muted)]"
                  >
                    {sent.text}
                  </p>
                );
              })}
            </div>
          )}
        </div>
      )}
    </>
  );
}
