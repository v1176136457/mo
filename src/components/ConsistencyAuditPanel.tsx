import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api } from '../api';
import { EVIDENCE_LEVEL_LABEL } from '../auditCoverage';
import {
  KNOWLEDGE_CONFLICT_KIND_LABEL,
  KNOWLEDGE_PROVENANCE_LABEL,
  buildKnowledgeIndexReport,
  runLocalConsistencyAudit,
} from '../consistency';
import {
  AgentRoleRoutingConfig,
  ConsistencyAuditResult,
  ConsistencyFindingCategory,
  ConsistencySeverity,
  FREE_MODEL_OPTIONS,
  FreeModelId,
  Novel,
  ThinkingLevelOption,
} from '../types';
import { computeNovelFingerprint, getNovelChapters } from '../utils';

interface ConsistencyAuditPanelProps {
  novel: Novel;
  agentRouting?: AgentRoleRoutingConfig;
  defaultModel: FreeModelId;
  defaultThinkingLevel: ThinkingLevelOption;
  onUpdateNovel: (updater: (prev: Novel) => Novel) => void;
  onJumpToChapter: (novelId: string, chapterNumber: number) => void;
  onSendToReviewer: (novelId: string, chapterNumber: number, instruction: string) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
  isModal?: boolean;
  onClose?: () => void;
}

type AuditFilter = 'all' | 'foreshadow' | 'entities' | 'chapters' | 'knowledge' | 'ai';

const SEVERITY_META: Record<ConsistencySeverity, { label: string; cls: string }> = {
  high: { label: '高风险', cls: 'text-rose-700 dark:text-rose-300 font-semibold' },
  medium: { label: '需留意', cls: 'text-amber-700 dark:text-amber-300 font-semibold' },
  low: { label: '优化建议', cls: 'text-[var(--text-secondary)] font-medium' },
};

const CATEGORY_LABEL: Record<ConsistencyFindingCategory, string> = {
  timeline: '时间线',
  character: '人设/称谓',
  world_rule: '世界规则',
  foreshadow: '伏笔回收',
  continuity: '章际衔接',
};

export function ConsistencyAuditPanel({
  novel,
  agentRouting,
  defaultModel,
  defaultThinkingLevel,
  onUpdateNovel,
  onJumpToChapter,
  onSendToReviewer,
  notify,
  isModal = false,
  onClose,
}: ConsistencyAuditPanelProps) {
  const [filter, setFilter] = useState<AuditFilter>('all');
  const [scope, setScope] = useState<'recent_10' | 'all_summaries' | 'foreshadow_only'>('recent_10');
  const [auditModel, setAuditModel] = useState<FreeModelId>(
    agentRouting?.architect?.model || defaultModel
  );
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiResult, setAiResult] = useState<ConsistencyAuditResult | null>(null);
  const [aiFingerprint, setAiFingerprint] = useState<string>('');
  const ignoredStorageKey = `moshu::ignored_knowledge_conflicts::v1::${novel.id}`;
  const [ignoredConflictIds, setIgnoredConflictIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(ignoredStorageKey);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [showIgnoredConflicts, setShowIgnoredConflicts] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(ignoredStorageKey);
      setIgnoredConflictIds(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      setIgnoredConflictIds([]);
    }
  }, [ignoredStorageKey]);

  const toggleIgnoreConflict = (conflictId: string) => {
    setIgnoredConflictIds((prev) => {
      const next = prev.includes(conflictId)
        ? prev.filter((id) => id !== conflictId)
        : [...prev, conflictId];
      try {
        localStorage.setItem(ignoredStorageKey, JSON.stringify(next));
      } catch {
        // ignore quota
      }
      return next;
    });
  };

  const currentFingerprint = useMemo(() => computeNovelFingerprint(novel), [novel]);
  const aiResultStale = Boolean(
    aiResult && aiFingerprint && aiFingerprint !== currentFingerprint
  );
  const localReport = useMemo(() => runLocalConsistencyAudit(novel), [novel]);
  const knowledgeReport = useMemo(() => buildKnowledgeIndexReport(novel), [novel]);
  const ignoredConflictSet = useMemo(() => new Set(ignoredConflictIds), [ignoredConflictIds]);
  const activeKnowledgeConflicts = useMemo(
    () => knowledgeReport.conflicts.filter((c) => !ignoredConflictSet.has(c.id)),
    [knowledgeReport.conflicts, ignoredConflictSet]
  );
  const hiddenConflictCount = knowledgeReport.conflicts.length - activeKnowledgeConflicts.length;
  const displayedKnowledgeConflicts = showIgnoredConflicts
    ? knowledgeReport.conflicts
    : activeKnowledgeConflicts;
  const allChapters = useMemo(() => getNovelChapters(novel), [novel]);

  const handleMarkResolved = (entryId: string, currentlyResolved: boolean) => {
    onUpdateNovel((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      worldBible: prev.worldBible.map((item) =>
        item.id === entryId
          ? {
              ...item,
              resolved: !currentlyResolved,
              status: !currentlyResolved ? '已回收' : '待回收',
              updatedAt: Date.now(),
            }
          : item
      ),
    }));
    notify(!currentlyResolved ? '已标记伏笔回收' : '已恢复为待回收状态', 'success');
  };

  const handleRunDeepAudit = async () => {
    if (allChapters.length === 0) {
      notify('当前作品还没有可核查的章节。', 'info');
      return;
    }
    setAiError('');
    setAiLoading(true);
    try {
      const payloadChapters = allChapters.map((c) => ({
        chapterNumber: c.chapterNumber,
        title: c.title,
        outline: c.outline,
        summary: c.summary,
        excerpt: (c.content || '').slice(0, scope === 'recent_10' ? 950 : 450),
      }));
      const res = await api.consistencyAudit({
        novel: {
          title: novel.title,
          categoryLine: novel.categoryLine,
          platform: novel.platform,
          worldRules: novel.worldRules,
          powerHierarchy: novel.powerHierarchy,
          coreConflict: novel.coreConflict,
        },
        chapters: payloadChapters,
        worldBible: novel.worldBible.map((b) => ({
          category: b.category,
          name: b.name,
          description: b.description,
          status: b.status,
          firstChapter: b.firstChapter,
          targetPayoff: b.targetPayoff,
          resolved: b.resolved,
        })),
        scope,
        model: auditModel,
        thinkingLevel:
          agentRouting?.architect?.model === auditModel
            ? agentRouting.architect.thinkingLevel
            : defaultThinkingLevel,
      });
      setAiResult(res);
      setAiFingerprint(currentFingerprint);
      setFilter('ai');
      notify(`已完成深度核查，检出 ${res.findings.length} 项提示`, 'success');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : '深度核查失败，请稍后重试。');
    } finally {
      setAiLoading(false);
    }
  };

  const showForeshadow = filter === 'all' || filter === 'foreshadow';
  const showEntities = filter === 'all' || filter === 'entities';
  const showChapters = filter === 'all' || filter === 'chapters';
  const showKnowledge = filter === 'all' || filter === 'knowledge';
  const showAi = filter === 'all' || filter === 'ai';

  const body = (
    <div className="space-y-5">
      {/* Compact KPI summary strip */}
      <div className="surface-card grid grid-cols-2 divide-y divide-[var(--border)] rounded-xl sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="px-4 py-3.5">
          <p className="text-[11px] text-[var(--text-muted)]">待回收伏笔</p>
          <p className="font-num mt-1 text-xl font-bold text-[var(--text-primary)]">
            {localReport.stats.openForeshadowCount}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-[11px] text-[var(--text-muted)]">超期 / 断档提醒</p>
          <p
            className={`font-num mt-1 text-xl font-bold ${
              localReport.stats.atRiskForeshadowCount > 0
                ? 'text-amber-700 dark:text-amber-300'
                : 'text-[var(--text-primary)]'
            }`}
          >
            {localReport.stats.atRiskForeshadowCount}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-[11px] text-[var(--text-muted)]">未登场设定</p>
          <p
            className={`font-num mt-1 text-xl font-bold ${
              localReport.stats.neverAppearedEntityCount > 0
                ? 'text-rose-700 dark:text-rose-300'
                : 'text-[var(--text-primary)]'
            }`}
          >
            {localReport.stats.neverAppearedEntityCount}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-[11px] text-[var(--text-muted)]">缺失摘要章节</p>
          <p className="font-num mt-1 text-xl font-bold text-[var(--text-primary)]">
            {localReport.stats.missingSummaryCount}
          </p>
        </div>
      </div>

      {/* Filter bar + Deep AI Audit launcher */}
      <div className="surface-card flex flex-col gap-3 rounded-xl p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--surface-muted)] p-1">
          {([
            { id: 'all', label: '全部视图' },
            { id: 'foreshadow', label: `伏笔回收 (${localReport.foreshadowItems.length})` },
            { id: 'entities', label: `设定出场 (${localReport.entityAppearances.length})` },
            { id: 'knowledge', label: `关系与冲突链 (${activeKnowledgeConflicts.length})` },
            { id: 'chapters', label: `章节健康 (${localReport.chapterIssues.length})` },
            { id: 'ai', label: `深度核查${aiResult ? ` (${aiResult.findings.length})` : ''}` },
          ] as Array<{ id: AuditFilter; label: string }>).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                filter === tab.id
                  ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={scope}
            onChange={(e) => setScope(e.target.value as 'recent_10' | 'all_summaries' | 'foreshadow_only')}
            aria-label="深度核查范围"
            className="focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
          >
            <option value="recent_10">核查最近 10 章</option>
            <option value="all_summaries">全书摘要与设定</option>
            <option value="foreshadow_only">聚焦伏笔与人设</option>
          </select>

          <select
            value={auditModel}
            onChange={(e) => setAuditModel(e.target.value as FreeModelId)}
            aria-label="深度核查模型"
            className="focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] max-w-[180px]"
          >
            {FREE_MODEL_OPTIONS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.shortLabel}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={aiLoading}
            onClick={handleRunDeepAudit}
            className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {aiLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : aiResult ? (
              <RefreshCw className="h-3.5 w-3.5" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" />
            )}
            {aiLoading ? '正在核查…' : aiResult ? '重新核查' : '开始深度核查'}
          </button>
        </div>
      </div>

      {aiError && (
        <div className="tint-danger flex items-start gap-2 rounded-xl border px-4 py-3 text-xs">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{aiError}</span>
        </div>
      )}

      {/* AI Deep Audit Results */}
      {showAi && (aiResult || filter === 'ai') && (
        <section className="surface-card rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border)] pb-3">
            <div>
              <h3 className="font-display-serif text-base font-bold text-[var(--text-primary)]">
                AI 深度跨章核查报告
              </h3>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                {aiResult
                  ? `已核查 ${aiResult.checkedChapterCount}${
                      aiResult.coverage ? `/${aiResult.coverage.totalChapters}` : ''
                    } 章${
                      aiResult.coverage?.coverageRate !== undefined
                        ? `（覆盖率 ${aiResult.coverage.coverageRate}%${aiResult.coverage.runStatus === 'partial' ? ' · 局部完成' : ''}）`
                        : ''
                    } · ${aiResult.overview}`
                  : '点击右上角“开始深度核查”，由架构师/审稿模型检查时间线、人设漂移、规则冲突与伏笔闭环。'}
              </p>
              {aiResultStale && (
                <p className="mt-1 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                  提示：作品内容自本次核查后已有变动，建议点击「重新核查」。
                </p>
              )}
              {aiResult?.coverage?.truncatedNote && (
                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  采样范围：{aiResult.coverage.truncatedNote}
                </p>
              )}
            </div>
            {aiResult?.modelUsed && (
              <span className="text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                执行模型：{aiResult.modelUsed}
              </span>
            )}
          </div>

          {aiResult && aiResult.findings.length === 0 && (
            <div className="flex items-center gap-2 py-4 text-xs text-[var(--text-secondary)]">
              <CheckCircle2 className="h-4 w-4 text-accent" />
              <span>当前核查范围内未检出明显的逻辑冲突或伏笔断裂。</span>
            </div>
          )}

          {aiResult && aiResult.findings.length > 0 && (
            <div className="divide-y divide-[var(--border)]">
              {aiResult.findings.map((finding) => {
                const sev = SEVERITY_META[finding.severity];
                const primaryChap = finding.chapterNumbers[0] || localReport.latestChapterNumber || 1;
                return (
                  <div key={finding.id} className="py-3.5 first:pt-1 last:pb-1 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-[var(--text-primary)]">
                          {finding.title}
                        </p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--text-muted)]">
                          <span className={sev.cls}>{sev.label}</span>
                          <span aria-hidden="true">·</span>
                          <span>{CATEGORY_LABEL[finding.category]}</span>
                          {finding.evidenceLevel && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[var(--text-secondary)]">
                                {EVIDENCE_LEVEL_LABEL[finding.evidenceLevel]}
                              </span>
                            </>
                          )}
                          {finding.chapterNumbers.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-num">
                                涉事：第 {finding.chapterNumbers.join('、')} 章
                              </span>
                            </>
                          )}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {finding.chapterNumbers.length > 0 && (
                          <button
                            type="button"
                            onClick={() => onJumpToChapter(novel.id, primaryChap)}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--text-secondary)] whitespace-nowrap hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                          >
                            跳至第{primaryChap}章
                            <ArrowUpRight className="h-3 w-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            onSendToReviewer(
                              novel.id,
                              primaryChap,
                              `请针对以下跨章一致性核查问题检查本章，并给出局部 Diff 修改提案：\n问题：${finding.title}\n依据：${finding.evidence}\n建议方向：${finding.suggestion}`
                            )
                          }
                          className="rounded-md border border-accent/50 px-2.5 py-1 text-xs font-medium text-accent whitespace-nowrap hover:bg-accent-soft"
                        >
                          交给审稿官修订
                        </button>
                      </div>
                    </div>
                    {finding.evidence && (
                      <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                        依据：{finding.evidence}
                      </p>
                    )}
                    {finding.suggestion && (
                      <p className="text-xs leading-relaxed text-[var(--text-primary)]">
                        建议：{finding.suggestion}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Local Rule 1: Foreshadow Lifecycle Table */}
      {showForeshadow && (
        <section className="surface-card rounded-xl overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-5 py-3.5">
            <div>
              <h3 className="font-display-serif text-base font-bold text-[var(--text-primary)]">
                伏笔生命周期台账
              </h3>
              <p className="text-[11px] text-[var(--text-muted)]">
                本地实时扫描正文与摘要关键词，自动标识超期未收、疑似已回收与长期断档伏笔。
              </p>
            </div>
            <span className="font-num text-xs text-[var(--text-muted)]">
              当前最新进度：第 {localReport.latestChapterNumber} 章
            </span>
          </div>

          {localReport.foreshadowItems.length === 0 ? (
            <p className="px-5 py-8 text-center text-xs text-[var(--text-muted)]">
              尚未建档伏笔条目，可在「设定与伏笔台账」或写作台右侧抽取新增。
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border)] bg-[var(--surface-muted)]/60 text-[11px] text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">伏笔名称</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">状态</th>
                    <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">埋设 / 末次提及</th>
                    <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">跨章间隔</th>
                    <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {localReport.foreshadowItems.map((item) => {
                    const riskCls =
                      item.risk === 'overdue'
                        ? 'text-rose-700 dark:text-rose-300 font-semibold'
                        : item.risk === 'unmarked_payoff' || item.risk === 'dormant'
                          ? 'text-amber-700 dark:text-amber-300 font-semibold'
                          : item.risk === 'resolved'
                            ? 'text-[var(--text-muted)]'
                            : 'text-accent font-medium';
                    const targetJumpChap = item.latestMentionChapter || item.plantedChapter;
                    return (
                      <tr key={item.entry.id} className="hover:bg-[var(--surface-muted)]/35">
                        <td className="px-4 py-3">
                          <p
                            className={`font-medium ${
                              item.risk === 'resolved'
                                ? 'line-through text-[var(--text-muted)]'
                                : 'text-[var(--text-primary)]'
                            }`}
                          >
                            {item.entry.name}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                            {item.note}
                          </p>
                        </td>
                        <td className={`px-3 py-3 whitespace-nowrap ${riskCls}`}>
                          {item.riskLabel}
                        </td>
                        <td className="font-num px-3 py-3 text-right whitespace-nowrap text-[var(--text-secondary)]">
                          第{item.plantedChapter}章 /{' '}
                          {item.latestMentionChapter ? `第${item.latestMentionChapter}章` : '未再提'}
                        </td>
                        <td className="font-num px-3 py-3 text-right whitespace-nowrap text-[var(--text-secondary)]">
                          {item.risk === 'resolved' ? '—' : `${item.gapSinceLatest} 章`}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onJumpToChapter(novel.id, targetJumpChap)}
                              className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline whitespace-nowrap"
                            >
                              跳至章节
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMarkResolved(item.entry.id, Boolean(item.entry.resolved))}
                              className="text-[11px] font-medium text-accent hover:underline whitespace-nowrap"
                            >
                              {item.entry.resolved ? '标回待收' : '标为已回收'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Local Rule 2: Entity Appearance Map */}
      {showEntities && (
        <section className="surface-card rounded-xl overflow-hidden">
          <div className="border-b border-[var(--border)] px-5 py-3.5">
            <h3 className="font-display-serif text-base font-bold text-[var(--text-primary)]">
              设定与角色出场图谱
            </h3>
            <p className="text-[11px] text-[var(--text-muted)]">
              追踪角色、地点、物品、事件在已写正文中的出场覆盖，快速定位遗忘设定。
            </p>
          </div>
          {localReport.entityAppearances.length === 0 ? (
            <p className="px-5 py-8 text-center text-xs text-[var(--text-muted)]">
              暂无非伏笔设定条目。
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border)] bg-[var(--surface-muted)]/60 text-[11px] text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">名称</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">维度 / 状态</th>
                    <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">出现频次</th>
                    <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">出场章号</th>
                    <th className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">定位</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {localReport.entityAppearances.slice(0, 30).map((item) => {
                    const stLabel =
                      item.status === 'never'
                        ? '未登场'
                        : item.status === 'dormant'
                          ? `断档 ${item.gapFromLatest} 章`
                          : '活跃';
                    const stCls =
                      item.status === 'never'
                        ? 'text-rose-700 dark:text-rose-300 font-semibold'
                        : item.status === 'dormant'
                          ? 'text-amber-700 dark:text-amber-300 font-semibold'
                          : 'text-[var(--text-muted)]';
                    const chapPreview =
                      item.chaptersAppeared.length === 0
                        ? '—'
                        : item.chaptersAppeared.length <= 5
                          ? item.chaptersAppeared.map((n) => `第${n}章`).join('、')
                          : `第${item.chaptersAppeared[0]}章…第${item.lastAppearedChapter}章`;
                    return (
                      <tr key={item.entry.id} className="hover:bg-[var(--surface-muted)]/35">
                        <td className="px-4 py-2.5 font-medium text-[var(--text-primary)]">
                          {item.entry.name}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap text-[11px] text-[var(--text-muted)]">
                          <span>{item.categoryLabel}</span>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span className={stCls}>{stLabel}</span>
                        </td>
                        <td className="font-num px-3 py-2.5 text-right whitespace-nowrap text-[var(--text-secondary)]">
                          {item.totalOccurrences} 次
                        </td>
                        <td className="font-num px-3 py-2.5 text-right whitespace-nowrap text-[var(--text-muted)]">
                          {chapPreview}
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          {item.lastAppearedChapter ? (
                            <button
                              type="button"
                              onClick={() => onJumpToChapter(novel.id, item.lastAppearedChapter!)}
                              className="text-[11px] text-accent hover:underline"
                            >
                              末次出场
                            </button>
                          ) : (
                            <span className="text-[11px] text-[var(--text-muted)]">待写入</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Local Rule 3: Chapter Summaries & Word-count Outliers */}
      {showChapters && (
        <section className="surface-card rounded-xl overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-5 py-3.5">
            <div>
              <h3 className="font-display-serif text-base font-bold text-[var(--text-primary)]">
                章际摘要与字数节奏体检
              </h3>
              <p className="text-[11px] text-[var(--text-muted)]">
                补齐前序摘要可大幅提升后续写作与跨章核查的记忆准确率。
              </p>
            </div>
            <span className="font-num text-xs text-[var(--text-muted)]">
              已写 {localReport.writtenChapters} 章 · 均篇 {localReport.avgWrittenWords.toLocaleString('zh-CN')} 字
            </span>
          </div>

          {localReport.chapterIssues.length === 0 ? (
            <p className="px-5 py-8 text-center text-xs text-[var(--text-muted)]">
              所有已写章节摘要完整且篇幅节奏均衡。
            </p>
          ) : (
            <div className="divide-y divide-[var(--border)]">
              {localReport.chapterIssues.map((issue, idx) => (
                <div
                  key={`${issue.chapterId}_${issue.issueType}_${idx}`}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs hover:bg-[var(--surface-muted)]/35"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-[var(--text-primary)]">
                      <span className="font-num mr-1.5 text-[var(--text-muted)]">
                        第{issue.chapterNumber}章
                      </span>
                      {issue.title}
                      <span className="mx-2 text-[var(--text-muted)]" aria-hidden="true">·</span>
                      <span className={issue.issueType === 'missing_summary' ? 'text-amber-700 dark:text-amber-300' : 'text-[var(--text-secondary)]'}>
                        {issue.label}
                      </span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{issue.detail}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onJumpToChapter(novel.id, issue.chapterNumber)}
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--text-secondary)] whitespace-nowrap hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  >
                    前往章节
                    <ArrowUpRight className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Local Rule 4: Knowledge Relation Index & Conflict Chains */}
      {showKnowledge && (
        <section className="surface-card rounded-xl overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-5 py-3.5">
            <div>
              <h3 className="font-display-serif text-base font-bold text-[var(--text-primary)]">
                知识关系图谱与因果冲突链
              </h3>
              <p className="text-[11px] text-[var(--text-muted)]">
                基于设定来源分级（作者定案 / 正文核实 / AI推演）自动排查重名跨类、超期伏笔与状态因果倒置。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {hiddenConflictCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowIgnoredConflicts((v) => !v)}
                  className="text-[11px] font-medium text-accent hover:underline whitespace-nowrap"
                >
                  {showIgnoredConflicts
                    ? '隐藏已忽略项'
                    : `显示已忽略 (${hiddenConflictCount})`}
                </button>
              )}
              <span className="font-num text-xs text-[var(--text-muted)]">
                已建立 {knowledgeReport.stats.edgeCount} 条关系边 · {activeKnowledgeConflicts.length} 项冲突链
              </span>
            </div>
          </div>

          {displayedKnowledgeConflicts.length > 0 && (
            <div className="divide-y divide-[var(--border)] border-b border-[var(--border)]">
              {displayedKnowledgeConflicts.map((conflict) => {
                const isIgnored = ignoredConflictSet.has(conflict.id);
                const sevCls =
                  conflict.severity === 'high'
                    ? 'text-rose-700 dark:text-rose-300 font-semibold'
                    : conflict.severity === 'medium'
                      ? 'text-amber-700 dark:text-amber-300 font-semibold'
                      : 'text-[var(--text-secondary)]';
                const jumpTarget = conflict.chapterNumbers[0] || localReport.latestChapterNumber || 1;
                return (
                  <div
                    key={conflict.id}
                    className={`flex flex-wrap items-start justify-between gap-3 px-5 py-3.5 text-xs hover:bg-[var(--surface-muted)]/35 ${
                      isIgnored ? 'opacity-60' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="font-semibold text-[var(--text-primary)]">
                        <span className={`mr-2 ${sevCls}`}>
                          {conflict.severity === 'high'
                            ? '高风险'
                            : conflict.severity === 'medium'
                              ? '需留意'
                              : '提示'}
                        </span>
                        {conflict.title}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        <span>{KNOWLEDGE_CONFLICT_KIND_LABEL[conflict.kind]}</span>
                        {conflict.chapterNumbers.length > 0 && (
                          <span className="font-num ml-2">
                            · 涉事章节：第 {conflict.chapterNumbers.join('、')} 章
                          </span>
                        )}
                      </p>
                      <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                        {conflict.detail}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          toggleIgnoreConflict(conflict.id);
                          notify(isIgnored ? '已恢复冲突提示' : '已忽略此误报冲突', 'info');
                        }}
                        className="rounded-md border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] whitespace-nowrap"
                      >
                        {isIgnored ? '恢复显示' : '忽略误报'}
                      </button>
                      {conflict.chapterNumbers.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onJumpToChapter(novel.id, jumpTarget)}
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--text-secondary)] whitespace-nowrap hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] shrink-0"
                        >
                          跳至第{jumpTarget}章
                          <ArrowUpRight className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {knowledgeReport.edges.length === 0 ? (
            <p className="px-5 py-8 text-center text-xs text-[var(--text-muted)]">
              当前尚未检测到足够的跨条目关系，完善角色、物品、地点与伏笔后将自动生成关系网。
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border)] bg-[var(--surface-muted)]/60 text-[11px] text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">设定实体 → 目标</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">关系</th>
                    <th className="px-3 py-2.5 font-semibold whitespace-nowrap">来源分级</th>
                    <th className="px-4 py-2.5 font-semibold">关联证据</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {knowledgeReport.edges.slice(0, 24).map((edge) => (
                    <tr key={edge.id} className="hover:bg-[var(--surface-muted)]/35">
                      <td className="px-4 py-2.5 font-medium text-[var(--text-primary)]">
                        {edge.sourceName}{' '}
                        <span className="text-[var(--text-muted)]">→</span> {edge.targetName}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-[var(--text-secondary)]">
                        {edge.relationLabel}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-[11px] text-[var(--text-muted)]">
                        {KNOWLEDGE_PROVENANCE_LABEL[edge.provenance]}
                      </td>
                      <td className="px-4 py-2.5 text-[11px] text-[var(--text-secondary)]">
                        {edge.evidence}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );

  if (!isModal) return body;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="跨章一致性与伏笔回收体检"
    >
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] shadow-2xl">
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] bg-[var(--surface)] px-5 py-4">
          <div className="min-w-0">
            <h2 className="font-display-serif text-base font-bold text-[var(--text-primary)]">
              跨章一致性与伏笔回收体检 · 《{novel.title}》
            </h2>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              本地规则实时扫查 + 按需 AI 深度核查，所有风险均支持一键跳转章节或交给审稿官发起 Diff 修订。
            </p>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
              aria-label="关闭体检弹窗"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="flex-1 overflow-y-auto bg-[var(--bg-start)] p-5">{body}</div>
      </div>
    </div>
  );
}
