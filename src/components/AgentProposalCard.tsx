import { AlertTriangle, Check, Copy, Crosshair, X } from 'lucide-react';
import { AgentEditProposal, BIBLE_CATEGORY_LABEL } from '../types';
import { countWords } from '../utils';

interface AgentProposalCardProps {
  proposal: AgentEditProposal;
  onApply: (proposal: AgentEditProposal) => void;
  onDismiss: (proposalId: string) => void;
  onLocate?: (targetExcerpt: string) => void;
  onCopyText?: (text: string) => void;
}

const KIND_LABEL: Record<AgentEditProposal['kind'], string> = {
  prose_patch: '局部改稿',
  outline_update: '细纲调整',
  bible_upsert: '设定同步',
};

export function AgentProposalCard({
  proposal,
  onApply,
  onDismiss,
  onLocate,
  onCopyText,
}: AgentProposalCardProps) {
  const isPending = proposal.status === 'pending';
  const isApplied = proposal.status === 'applied';
  const isDismissed = proposal.status === 'dismissed';
  const isConflict = proposal.status === 'conflict';

  const getWordDeltaText = () => {
    if (proposal.kind !== 'prose_patch') return '';
    const added = countWords(proposal.replacementText);
    const removed = proposal.mode === 'replace' ? countWords(proposal.targetExcerpt) : 0;
    const net = added - removed;
    const netStr = net >= 0 ? `+${net}` : `${net}`;
    return proposal.mode === 'append' ? `+${added} 字` : `${netStr} 字（-${removed} / +${added}）`;
  };

  const getCopyableText = () => {
    if (proposal.kind === 'prose_patch') return proposal.replacementText;
    if (proposal.kind === 'outline_update') return proposal.nextOutline;
    return proposal.description;
  };

  return (
    <div
      className={`rounded-lg border p-2.5 text-[11px] transition-colors ${
        isApplied
          ? 'border-[var(--ok-border)] bg-[var(--ok-bg)]'
          : isConflict
            ? 'border-[var(--warn-border)] bg-[var(--warn-bg)]'
            : isDismissed
              ? 'border-[var(--border)] bg-[var(--surface-muted)] opacity-70'
              : 'border-[var(--border-strong)] bg-[var(--surface)]'
      }`}
    >
      {/* Header row */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded border border-[var(--border-strong)] bg-[var(--surface-muted)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
              {KIND_LABEL[proposal.kind]}
            </span>
            <span className="font-semibold text-[var(--text-primary)]">{proposal.title}</span>
          </div>
          {proposal.reason && (
            <p className="mt-1 text-[10px] leading-snug text-[var(--text-muted)]">{proposal.reason}</p>
          )}
        </div>

        {proposal.kind === 'prose_patch' && (
          <span className="font-num shrink-0 text-[10px] font-medium text-[var(--text-muted)]">
            {getWordDeltaText()}
          </span>
        )}
      </div>

      {/* Body Diff / Payload */}
      {proposal.kind === 'prose_patch' && (
        <div className="mt-2 space-y-1.5">
          {proposal.mode === 'replace' && proposal.targetExcerpt && (
            <div className="tint-danger rounded border px-2 py-1.5 leading-relaxed">
              <span className="mr-1.5 font-semibold select-none">- 原文</span>
              <span className="whitespace-pre-wrap opacity-90">{proposal.targetExcerpt}</span>
            </div>
          )}
          <div className="tint-ok rounded border px-2 py-1.5 leading-relaxed">
            <span className="mr-1.5 font-semibold select-none">
              {proposal.mode === 'append' ? '+ 章末追加' : '+ 改为'}
            </span>
            <span className="whitespace-pre-wrap">{proposal.replacementText}</span>
          </div>
        </div>
      )}

      {proposal.kind === 'outline_update' && (
        <div className="mt-2 rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-1.5 leading-relaxed text-[var(--text-primary)]">
          <p className="mb-0.5 text-[10px] font-semibold text-accent">
            第 {proposal.chapterNumber} 章细纲更新建议
          </p>
          <p className="whitespace-pre-wrap">{proposal.nextOutline}</p>
        </div>
      )}

      {proposal.kind === 'bible_upsert' && (
        <div className="mt-2 rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-1.5 leading-relaxed text-[var(--text-primary)]">
          <p className="mb-0.5 text-[10px] font-semibold text-accent">
            {proposal.action === 'update' ? '更新' : '新增'} · [{BIBLE_CATEGORY_LABEL[proposal.category]}] {proposal.name}
            {proposal.statusLabel ? `（${proposal.statusLabel}）` : ''}
          </p>
          <p className="whitespace-pre-wrap">{proposal.description}</p>
        </div>
      )}

      {/* Conflict Alert */}
      {isConflict && proposal.conflictNote && (
        <div className="mt-2 flex items-start gap-1.5 text-[10px] leading-snug text-[var(--warn-text)]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{proposal.conflictNote}</span>
        </div>
      )}

      {/* Action Footer */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--border)] pt-2">
        <div className="flex items-center gap-1.5">
          {proposal.kind === 'prose_patch' && proposal.mode === 'replace' && onLocate && !isDismissed && (
            <button
              type="button"
              onClick={() => onLocate(proposal.targetExcerpt)}
              className="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-1 text-[10px] font-medium whitespace-nowrap text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <Crosshair className="h-3 w-3 text-accent" />
              定位原文
            </button>
          )}
          {(isConflict || isPending) && onCopyText && (
            <button
              type="button"
              onClick={() => onCopyText(getCopyableText())}
              className="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-1 text-[10px] font-medium whitespace-nowrap text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <Copy className="h-3 w-3" />
              复制片段
            </button>
          )}
        </div>

        {isPending ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onDismiss(proposal.id)}
              className="inline-flex items-center gap-1 rounded border border-[var(--border)] px-2 py-1 text-[10px] font-medium whitespace-nowrap text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3 w-3" />
              忽略
            </button>
            <button
              type="button"
              onClick={() => onApply(proposal)}
              className="btn-accent inline-flex items-center gap-1 rounded px-2.5 py-1 text-[10px] font-semibold whitespace-nowrap"
            >
              <Check className="h-3 w-3" />
              接受并应用
            </button>
          </div>
        ) : isApplied ? (
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--ok-text)]">
            <Check className="h-3 w-3" />
            已应用（支持撤销）
          </span>
        ) : isDismissed ? (
          <span className="text-[10px] text-[var(--text-muted)]">已忽略</span>
        ) : (
          <button
            type="button"
            onClick={() => onDismiss(proposal.id)}
            className="text-[10px] text-[var(--text-muted)] hover:underline"
          >
            收起冲突项
          </button>
        )}
      </div>
    </div>
  );
}
