import { Fragment, ReactNode, useState } from 'react';
import { AlertTriangle, Check, Copy, MessageSquarePlus, Sparkles, Trash2 } from 'lucide-react';
import {
  detectVolumePlanDrift,
  MasterOutlineSection,
  parseMasterOutlineSections,
  VolumePlanDrift,
} from '../outlineMatrix';

interface MarkdownOutlineReaderProps {
  markdown: string;
  onAskAiSection?: (section: MasterOutlineSection) => void;
  onDeleteSection?: (section: MasterOutlineSection) => void;
  onSyncVolumePlan?: (drift: VolumePlanDrift, planSection: MasterOutlineSection, relatedSubSections: MasterOutlineSection[]) => void;
  onGenerateOutline?: () => void;
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[var(--text-primary)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-primary)]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function isTableDivider(line: string): boolean {
  return /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/.test(line);
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function MarkdownSectionBody({ body }: { body: string }) {
  if (!body.trim()) {
    return <p className="text-xs italic text-[var(--text-muted)]">本节暂无正文内容</p>;
  }

  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const nodes: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code / ASCII diagram / panel block
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      nodes.push(
        <pre
          key={`code-${i}`}
          className="overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/70 p-3 font-mono text-xs leading-relaxed text-[var(--text-primary)]"
        >
          {codeLines.join('\n')}
        </pre>
      );
      continue;
    }

    // Markdown table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableDivider(lines[i + 1])) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && !lines[i].trim().startsWith('#')) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      nodes.push(
        <div
          key={`tbl-${i}`}
          className="overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)]"
        >
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border)] bg-[var(--surface-muted)]/60 text-[11px] font-semibold text-[var(--text-secondary)]">
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={hIdx} className="px-3 py-2 whitespace-nowrap">
                    {renderInlineMarkdown(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {rows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-[var(--surface-muted)]/30">
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-3 py-2 align-top leading-relaxed text-[var(--text-secondary)]">
                      {renderInlineMarkdown(row[cIdx] || '—')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Sub-heading (####)
    const h4Match = trimmed.match(/^####+\s+(.+)$/);
    if (h4Match) {
      nodes.push(
        <h4 key={`h4-${i}`} className="pt-2 text-xs font-bold text-[var(--text-primary)]">
          {renderInlineMarkdown(h4Match[1])}
        </h4>
      );
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^[-*_]{3,}$/.test(trimmed)) {
      nodes.push(<hr key={`hr-${i}`} className="my-2 border-[var(--border)]" />);
      i += 1;
      continue;
    }

    // Blockquote (no thick border-l-4; subtle surface contrast)
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      nodes.push(
        <blockquote
          key={`q-${i}`}
          className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/55 px-3.5 py-2.5 text-xs leading-relaxed text-[var(--text-secondary)]"
        >
          {quoteLines.map((ql, qIdx) => (
            <p key={qIdx} className={qIdx > 0 ? 'mt-1' : ''}>
              {renderInlineMarkdown(ql)}
            </p>
          ))}
        </blockquote>
      );
      continue;
    }

    // Bullet list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
        i += 1;
      }
      nodes.push(
        <ul key={`ul-${i}`} className="space-y-1.5 pl-4 text-[13px] leading-relaxed text-[var(--text-secondary)] list-disc">
          {items.map((item, liIdx) => (
            <li key={liIdx}>{renderInlineMarkdown(item)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+[.)、]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)、]\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^\d+[.)、]\s+/, ''));
        i += 1;
      }
      nodes.push(
        <ol key={`ol-${i}`} className="space-y-1.5 pl-5 text-[13px] leading-relaxed text-[var(--text-secondary)] list-decimal">
          {items.map((item, liIdx) => (
            <li key={liIdx}>{renderInlineMarkdown(item)}</li>
          ))}
        </ol>
      );
      continue;
    }

    // Regular paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('>') &&
      !lines[i].trim().startsWith('```') &&
      !/^[-*+]\s+/.test(lines[i].trim()) &&
      !/^\d+[.)、]\s+/.test(lines[i].trim()) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableDivider(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    nodes.push(
      <p key={`p-${i}`} className="max-w-[70ch] text-[13px] leading-[1.75] text-[var(--text-secondary)]">
        {renderInlineMarkdown(paraLines.join(' '))}
      </p>
    );
  }

  return <div className="space-y-2.5">{nodes}</div>;
}

export function MarkdownOutlineReader({
  markdown,
  onAskAiSection,
  onDeleteSection,
  onSyncVolumePlan,
  onGenerateOutline,
}: MarkdownOutlineReaderProps) {
  const sections = parseMasterOutlineSections(markdown);
  const volumeDrift = detectVolumePlanDrift(markdown);
  const [activeId, setActiveId] = useState<string>(() => sections[0]?.id || '');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  if (!markdown.trim() || sections.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-muted)]/30 px-6 py-10 text-center">
        <p className="text-sm font-medium text-[var(--text-primary)]">尚未生成全书总大纲</p>
        <p className="mt-1 max-w-md text-xs text-[var(--text-muted)]">
          可点击右上角由 AI 规划分卷冲突、等级力量表与防崩盘总主线，或切至「源码编辑」直接粘贴 Markdown。
        </p>
        {onGenerateOutline && (
          <button
            type="button"
            onClick={onGenerateOutline}
            className="btn-accent mt-4 inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0"
          >
            <Sparkles className="h-3.5 w-3.5" />
            AI 生成 / 推演总纲
          </button>
        )}
      </div>
    );
  }

  const scrollToSection = (id: string) => {
    setActiveId(id);
    setCollapsed((prev) => ({ ...prev, [id]: false }));
    const el = document.getElementById(`outline-reader-${id}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const handleCopySection = async (sec: MasterOutlineSection) => {
    try {
      await navigator.clipboard.writeText(sec.rawText);
      setCopiedId(sec.id);
      window.setTimeout(() => setCopiedId((cur) => (cur === sec.id ? null : cur)), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Left: Sticky Section Directory Tree */}
      <aside className="lg:col-span-4 xl:col-span-3">
        <div className="sticky top-2 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/35 p-3">
          <div className="mb-2 flex items-center justify-between border-b border-[var(--border)] pb-2">
            <span className="text-[11px] font-semibold text-[var(--text-muted)]">
              总纲目录导航（{sections.length} 节）
            </span>
            <button
              type="button"
              onClick={() => {
                const allCollapsed = sections.every((s) => collapsed[s.id]);
                const next: Record<string, boolean> = {};
                for (const s of sections) next[s.id] = !allCollapsed;
                setCollapsed(next);
              }}
              className="text-[11px] text-accent hover:underline whitespace-nowrap"
            >
              {sections.every((s) => collapsed[s.id]) ? '全部展开' : '全部收起'}
            </button>
          </div>
          {volumeDrift.hasMismatch && (
            <div className="mb-2 rounded-lg border border-amber-500/45 bg-amber-500/10 px-2.5 py-2 text-[11px] leading-snug text-amber-800 dark:text-amber-200">
              <div className="flex items-start gap-1.5 font-semibold">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{volumeDrift.summary}</span>
              </div>
              {onSyncVolumePlan && volumeDrift.planSectionId && (
                <button
                  type="button"
                  onClick={() => {
                    const planSec = sections.find((s) => s.id === volumeDrift.planSectionId);
                    if (!planSec) return;
                    const subIds = new Set(volumeDrift.subSections.map((s) => s.id));
                    const related = sections.filter((s) => subIds.has(s.id));
                    onSyncVolumePlan(volumeDrift, planSec, related);
                  }}
                  className="mt-1.5 inline-flex w-full items-center justify-center gap-1 rounded border border-amber-500/50 bg-[var(--surface-elevated)] px-2 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-500/15 dark:text-amber-200"
                >
                  <MessageSquarePlus className="h-3 w-3" />
                  AI 对齐分卷目录
                </button>
              )}
            </div>
          )}
          <nav className="max-h-[420px] space-y-0.5 overflow-y-auto pr-1">
            {sections.map((sec) => {
              const isActive = activeId === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => scrollToSection(sec.id)}
                  className={`flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                    sec.level === 3 ? 'pl-5 text-[11px]' : 'font-medium'
                  } ${
                    isActive
                      ? 'bg-[var(--surface-elevated)] text-accent font-semibold shadow-2xs'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span className="truncate">{sec.heading}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </aside>

      {/* Right: Rendered Clean Editorial Sections */}
      <div className="space-y-4 lg:col-span-8 xl:col-span-9">
        {sections.map((sec) => {
          const isCollapsed = Boolean(collapsed[sec.id]);
          return (
            <section
              key={sec.id}
              id={`outline-reader-${sec.id}`}
              className="paper-prose-surface rounded-xl border border-[var(--border)] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setCollapsed((p) => ({ ...p, [sec.id]: !p[sec.id] }))}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <span className="font-num text-[11px] text-[var(--text-muted)] shrink-0">
                    {isCollapsed ? '▸' : '▾'}
                  </span>
                  <h3
                    className={`truncate font-display-serif font-bold text-[var(--text-primary)] ${
                      sec.level === 3 ? 'text-sm' : 'text-[15px]'
                    }`}
                  >
                    {sec.heading}
                  </h3>
                </button>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCopySection(sec)}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] whitespace-nowrap"
                  >
                    {copiedId === sec.id ? <Check className="h-3 w-3 text-accent" /> : <Copy className="h-3 w-3" />}
                    {copiedId === sec.id ? '已复制' : '复制'}
                  </button>
                  {onAskAiSection && (
                    <button
                      type="button"
                      onClick={() => onAskAiSection(sec)}
                      className="inline-flex items-center gap-1 rounded-md border border-accent/40 px-2.5 py-1 text-[11px] font-medium text-accent hover:bg-accent-soft whitespace-nowrap"
                    >
                      <MessageSquarePlus className="h-3 w-3" />
                      AI 问答改这节
                    </button>
                  )}
                  {onDeleteSection && sec.level === 3 && (
                    confirmDeleteId === sec.id ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            onDeleteSection(sec);
                          }}
                          className="rounded-md bg-rose-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-rose-700 whitespace-nowrap"
                        >
                          确认删除
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-md border border-[var(--border)] px-2 py-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] whitespace-nowrap"
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(sec.id)}
                        title="删除此过时子节（将自动保存快照可回退）"
                        className="inline-flex items-center justify-center rounded-md border border-[var(--border)] p-1 text-[var(--text-muted)] hover:border-rose-400/60 hover:text-rose-600 dark:hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )
                  )}
                </div>
              </div>
              {!isCollapsed && volumeDrift.hasMismatch && volumeDrift.planSectionId === sec.id && (
                <div className="mt-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 rounded-lg border border-amber-500/45 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                  <span className="flex min-w-0 items-start gap-1.5 leading-relaxed">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      <strong>分卷目录不一致：</strong>
                      {volumeDrift.summary}。总卷数可按最新剧情自由增减，不会锁死在初始设定。
                    </span>
                  </span>
                  {onSyncVolumePlan && (
                    <button
                      type="button"
                      onClick={() => {
                        const subIds = new Set(volumeDrift.subSections.map((s) => s.id));
                        const related = sections.filter((s) => subIds.has(s.id));
                        onSyncVolumePlan(volumeDrift, sec, related);
                      }}
                      className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md border border-amber-500/50 bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-500/15 dark:text-amber-200"
                    >
                      <MessageSquarePlus className="h-3 w-3" />
                      AI 问答同步对齐
                    </button>
                  )}
                </div>
              )}
              {!isCollapsed && (
                <div className="mt-3 border-t border-[var(--border)] pt-3">
                  <MarkdownSectionBody body={sec.body} />
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
