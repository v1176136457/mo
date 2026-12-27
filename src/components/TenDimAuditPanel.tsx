import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { api } from '../api';
import { EVIDENCE_LEVEL_LABEL } from '../auditCoverage';
import { formatModelOptionLabel } from '../modelRouting';
import { runOutlineStructureGuardrails } from '../outlineMatrix';
import {
  FREE_MODEL_OPTIONS,
  FreeModelId,
  Novel,
  THINKING_LEVEL_OPTIONS,
  TenDimAuditReport,
  TenDimDefectItem,
  TenDimObjectiveStats,
  TenDimScoreItem,
  ThinkingLevelOption,
  WritingSkill,
  getModelMeta,
  normalizeThinkingLevel,
} from '../types';
import { computeNovelFingerprint, countWords, getNovelChapters } from '../utils';

const TENDIM_STORAGE_PREFIX = 'moshu_tendim_audit_v1_';

function loadCachedTenDimReport(novelId: string): TenDimAuditReport | null {
  try {
    const raw = localStorage.getItem(`${TENDIM_STORAGE_PREFIX}${novelId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TenDimAuditReport;
    if (!parsed || !Array.isArray(parsed.dimensions)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveCachedTenDimReport(report: TenDimAuditReport) {
  try {
    localStorage.setItem(`${TENDIM_STORAGE_PREFIX}${report.novelId}`, JSON.stringify(report));
  } catch {
    // ignore quota limits
  }
}

export interface TenDimFixLaunchRequest {
  title: string;
  directive: string;
}

interface TenDimAuditPanelProps {
  novel: Novel;
  recommendedModel: FreeModelId;
  defaultThinkingLevel: ThinkingLevelOption;
  mountedSkills?: WritingSkill[];
  onLaunchTargetedFix: (req: TenDimFixLaunchRequest) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

export function TenDimAuditPanel({
  novel,
  recommendedModel,
  defaultThinkingLevel,
  mountedSkills = [],
  onLaunchTargetedFix,
  notify,
}: TenDimAuditPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const [model, setModel] = useState<FreeModelId>(recommendedModel);
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevelOption>(() =>
    normalizeThinkingLevel(recommendedModel, defaultThinkingLevel)
  );
  const [report, setReport] = useState<TenDimAuditReport | null>(() =>
    loadCachedTenDimReport(novel.id)
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setReport(loadCachedTenDimReport(novel.id));
    setError('');
  }, [novel.id]);

  useEffect(() => {
    setModel(recommendedModel);
    setThinkingLevel(normalizeThinkingLevel(recommendedModel, defaultThinkingLevel));
  }, [recommendedModel, defaultThinkingLevel]);

  const objectiveStats: TenDimObjectiveStats = useMemo(() => {
    const chapters = getNovelChapters(novel);
    const guardrails = runOutlineStructureGuardrails(novel);
    const outlinedCount = chapters.filter((c) => c.outline.trim().length > 10).length;
    const draftedCount = chapters.filter((c) => c.content.trim().length > 50).length;
    const totalOutlineWords = chapters.reduce((sum, c) => sum + countWords(c.outline), 0);
    const foreshadows = (novel.worldBible || []).filter((b) => b.category === 'foreshadow');
    const maxPayoffGap = guardrails.payoffGaps.reduce(
      (mx, g) => Math.max(mx, g.chapterNumbers.length),
      0
    );

    return {
      volumeCount: novel.volumes.length,
      chapterCount: chapters.length,
      outlinedRatio: chapters.length ? Math.round((outlinedCount / chapters.length) * 100) : 0,
      draftedRatio: chapters.length ? Math.round((draftedCount / chapters.length) * 100) : 0,
      avgOutlineWords: chapters.length ? Math.round(totalOutlineWords / chapters.length) : 0,
      hookStreakCount: guardrails.hookStreaks.length,
      maxPayoffGap,
      foreshadowClosedCount: foreshadows.filter((f) => f.resolved).length,
      foreshadowOpenCount: foreshadows.filter((f) => !f.resolved).length,
      foreshadowIssueCount: guardrails.foreshadowIssues.length,
      bibleCount: (novel.worldBible || []).length,
    };
  }, [novel]);

  const weakDimensions = useMemo(
    () => (report ? report.dimensions.filter((d) => d.score < 7.5) : []),
    [report]
  );

  const p0Count = useMemo(
    () => (report ? report.defects.filter((d) => d.severity === 'P0').length : 0),
    [report]
  );

  const currentFingerprint = useMemo(() => computeNovelFingerprint(novel), [novel]);
  const isReportStale = Boolean(
    report && report.novelFingerprint && report.novelFingerprint !== currentFingerprint
  );

  const handleRunTenDimAudit = async () => {
    setError('');
    setLoading(true);
    setExpanded(true);
    try {
      const chapters = getNovelChapters(novel)
        .sort((a, b) => a.chapterNumber - b.chapterNumber)
        .map((c) => ({
          chapterNumber: c.chapterNumber,
          title: c.title,
          outline: c.outline,
          summary: c.summary,
          excerpt: c.content ? c.content.slice(0, 1000) : '',
          wordCount: countWords(c.content),
        }));

      const prevSummary = report
        ? {
            totalScore: report.totalScore,
            dimensionScores: Object.fromEntries(report.dimensions.map((d) => [d.key, d.score])),
          }
        : null;

      const nextReport = await api.tenDimAudit({
        novel: {
          id: novel.id,
          title: novel.title,
          channel: novel.channel,
          categoryLine: novel.categoryLine,
          platform: novel.platform,
          targetWordCountWan: novel.targetWordCountWan,
          tagline: novel.tagline,
          synopsis: novel.synopsis,
          goldenFinger: novel.goldenFinger,
          coreConflict: novel.coreConflict,
          worldRules: novel.worldRules,
          powerHierarchy: novel.powerHierarchy,
          protagonistIdentity: novel.protagonistProfile?.identity || '',
          upgradePath: novel.protagonistProfile?.upgradePath || '',
          masterOutline: novel.masterOutline,
        },
        volumes: novel.volumes.map((v) => ({
          title: v.title,
          arc: v.arc,
          chapterCount: v.chapters.length,
        })),
        chapters,
        worldBible: (novel.worldBible || []).map((b) => ({
          category: b.category,
          name: b.name,
          description: b.description,
          status: b.status,
          firstChapter: b.firstChapter,
          targetPayoff: b.targetPayoff,
          resolved: b.resolved,
        })),
        objectiveStats,
        previousReportSummary: prevSummary,
        mountedSkills: mountedSkills.map((s) => ({ name: s.name, instruction: s.instruction })),
        model,
        thinkingLevel,
      });

      const stampedReport: TenDimAuditReport = {
        ...nextReport,
        novelFingerprint: currentFingerprint,
      };
      setReport(stampedReport);
      saveCachedTenDimReport(stampedReport);
      notify(`已完成《${novel.title}》十维自检（综合 ${stampedReport.totalScore}/100）`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '十维自检生成失败';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  const triggerDimensionFix = (dim: TenDimScoreItem) => {
    const relatedDefects = (report?.defects || []).filter((d) => d.dimensionKey === dim.key);
    const defectNotes = relatedDefects
      .map(
        (d) =>
          `- [${d.severity}] ${d.title}（定位：${d.locationHint}）：${d.description}\n  推荐方向：${d.fixOptions[0]?.strategy || ''}`
      )
      .join('\n');

    onLaunchTargetedFix({
      title: `十维补弱 · 提升「${dim.label}」（当前 ${dim.score}/10）`,
      directive: `【十维单书定向补弱任务】
目标维度：「${dim.label}」（当前得分 ${dim.score}/10 · 状态：${dim.status}）
现状依据：${dim.basis}
核心短板：${dim.weaknessHint || '需要补全前后因果与结构支撑'}
${defectNotes ? `\n关联缺陷与建议：\n${defectNotes}` : ''}

请针对上述「${dim.label}」薄弱点，直接生成一套互相自洽的联动修改补丁（涵盖总纲小节、分卷纲要、涉事章节细纲、世界观规则或人物/伏笔设定条目），在不破坏既定主线的前提下显著提升该维度扎实度！`,
    });
  };

  const triggerDefectOptionFix = (defect: TenDimDefectItem, optionIdx: number) => {
    const chosen = defect.fixOptions[optionIdx] || defect.fixOptions[0];
    if (!chosen) return;
    onLaunchTargetedFix({
      title: `修复 [${defect.severity}] ${defect.title}（${chosen.label}）`,
      directive: `【十维自检缺陷定点修补】
缺陷级别：${defect.severity}
问题标题：${defect.title}
涉及定位：${defect.locationHint}
问题描述：${defect.description}

作者选定的修补方案：【${chosen.label}】
具体改法策略：${chosen.strategy}
需联动同步模块：${chosen.impactScope}

请严格按照作者选定的方案思路，一次性推演并生成所有受影响的关联修改补丁（总纲/卷纲/细纲/设定台账），确保修改前后因果、战力账本、人设止点与伏笔完全闭环！`,
    });
  };

  const statusToneClass = (status: TenDimScoreItem['status']) => {
    if (status === '优') return 'text-emerald-700 dark:text-emerald-300';
    if (status === '良') return 'text-accent';
    if (status === '薄弱') return 'text-amber-700 dark:text-amber-300';
    return 'text-rose-700 dark:text-rose-300';
  };

  const barToneClass = (status: TenDimScoreItem['status']) => {
    if (status === '优') return 'bg-emerald-600 dark:bg-emerald-400';
    if (status === '良') return 'bg-[var(--accent)]';
    if (status === '薄弱') return 'bg-amber-500';
    return 'bg-rose-600';
  };

  return (
    <section className="surface-card rounded-xl border border-[var(--border)] p-4 space-y-3">
      {/* Compact Header & Zero-Token Objective Telemetry */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <Activity className="h-4 w-4 text-accent shrink-0" />
            <h3 className="text-sm font-bold text-[var(--text-primary)] whitespace-nowrap">
              十维单书量化自检与 AI 定向补弱
            </h3>
            {report ? (
              <span className="font-num text-xs font-bold text-accent whitespace-nowrap">
                综合 {report.totalScore} / 100
                {typeof report.previousTotalScore === 'number' &&
                  report.totalScore !== report.previousTotalScore && (
                    <span
                      className={`ml-1.5 text-[11px] font-semibold ${
                        report.totalScore > report.previousTotalScore
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      ({report.totalScore > report.previousTotalScore ? '↑ +' : '↓ '}
                      {Math.round((report.totalScore - report.previousTotalScore) * 10) / 10}
                      {isReportStale ? ' · 跨版对比' : ''})
                    </span>
                  )}
                {isReportStale && (
                  <span className="ml-2 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                    [作品已改动，评分过期]
                  </span>
                )}
              </span>
            ) : (
              <span className="text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                尚未生成 AI 十维深度评分
              </span>
            )}
          </div>
          <div className="font-num flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-secondary)]">
            <span>{objectiveStats.volumeCount} 卷</span>
            <span aria-hidden="true">·</span>
            <span>{objectiveStats.chapterCount} 章</span>
            <span aria-hidden="true">·</span>
            <span>细纲覆盖 {objectiveStats.outlinedRatio}%</span>
            <span aria-hidden="true">·</span>
            <span>
              同钩三连{' '}
              <strong
                className={
                  objectiveStats.hookStreakCount > 0 ? 'text-amber-600 dark:text-amber-400' : ''
                }
              >
                {objectiveStats.hookStreakCount}
              </strong>{' '}
              处
            </span>
            <span aria-hidden="true">·</span>
            <span>
              最长无爽点空窗{' '}
              <strong
                className={objectiveStats.maxPayoffGap >= 6 ? 'text-amber-600 dark:text-amber-400' : ''}
              >
                {objectiveStats.maxPayoffGap}
              </strong>{' '}
              章
            </span>
            <span aria-hidden="true">·</span>
            <span>
              伏笔 {objectiveStats.foreshadowClosedCount} 已收 / {objectiveStats.foreshadowOpenCount} 待收
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={model}
            onChange={(e) => {
              const nextM = e.target.value as FreeModelId;
              setModel(nextM);
              setThinkingLevel((prev) => normalizeThinkingLevel(nextM, prev));
            }}
            aria-label="十维自检模型"
            className="max-w-[230px] rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)]"
          >
            {FREE_MODEL_OPTIONS.map((m) => (
              <option key={m.id} value={m.id}>
                {formatModelOptionLabel(m.id, recommendedModel)}
              </option>
            ))}
          </select>

          <select
            value={thinkingLevel}
            onChange={(e) =>
              setThinkingLevel(normalizeThinkingLevel(model, e.target.value as ThinkingLevelOption))
            }
            disabled={getModelMeta(model).supportedThinkingLevels.length <= 1}
            aria-label="十维自检思考档位"
            className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] disabled:opacity-55"
          >
            {THINKING_LEVEL_OPTIONS.map((opt) => {
              const supported = getModelMeta(model).supportedThinkingLevels.includes(opt.id);
              return (
                <option key={opt.id} value={opt.id} disabled={!supported}>
                  思考·{opt.shortLabel}
                </option>
              );
            })}
          </select>

          <button
            type="button"
            disabled={loading}
            onClick={handleRunTenDimAudit}
            className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : report ? (
              <RefreshCw className="h-3.5 w-3.5" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            {loading ? '十维体检中…' : report ? '重测十维评分' : '开始十维自检'}
          </button>

          {report && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] whitespace-nowrap shrink-0"
            >
              {expanded ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  收起体检卡
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  展开十维详情
                  {(weakDimensions.length > 0 || p0Count > 0) && (
                    <span className="font-num ml-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                      ({weakDimensions.length} 弱项)
                    </span>
                  )}
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/35 bg-rose-500/[0.06] px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Expanded Ten-Dimension Grid & Defect Fix Advisor */}
      {expanded && report && (
        <div className="space-y-4 border-t border-[var(--border)] pt-3">
          {/* Verdict Summary + Quick Weak Dimension Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface-elevated)] px-3 py-2.5 text-xs">
            <div className="space-y-0.5">
              <div className="font-medium text-[var(--text-primary)]">{report.verdict}</div>
              <div className="font-num text-[11px] text-[var(--text-muted)]">
                评估模型：{getModelMeta(report.modelUsed).label} · 更新于{' '}
                {new Date(report.createdAt).toLocaleString()}
                {report.coverage &&
                  ` · 扫描覆盖 ${report.coverage.coveredChapters}/${report.coverage.totalChapters} 章${
                    report.coverage.sampledProseChapters?.length
                      ? `（正文抽检第 ${report.coverage.sampledProseChapters.join('、')} 章）`
                      : ''
                  }`}
              </div>
              {isReportStale && (
                <div className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                  注意：总纲、章节或设定自上次体检后已有更新，建议点击「重测十维评分」获取最新诊断。
                </div>
              )}
              {report.coverage?.truncatedNote && (
                <div className="text-[11px] text-[var(--text-muted)]">
                  覆盖说明：{report.coverage.truncatedNote}
                </div>
              )}
            </div>
            {weakDimensions.length > 0 && (
              <button
                type="button"
                onClick={() => triggerDimensionFix(weakDimensions[0])}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-500/45 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-500/15 dark:text-amber-200 whitespace-nowrap shrink-0"
              >
                <Wrench className="h-3.5 w-3.5" />
                优先补弱「{weakDimensions[0].label}」
              </button>
            )}
          </div>

          {/* 10 Dimensions Grid */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            {report.dimensions.map((dim) => {
              const isWeak = dim.score < 7.5;
              return (
                <div
                  key={dim.key}
                  className={`flex flex-col justify-between rounded-xl border p-3 ${
                    isWeak
                      ? 'border-amber-500/40 bg-amber-500/[0.04]'
                      : 'border-[var(--border)] bg-[var(--surface-elevated)]'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-1.5">
                      <span className="text-xs font-bold text-[var(--text-primary)] leading-snug">
                        {dim.label}
                      </span>
                      <span
                        className={`font-num shrink-0 text-xs font-bold whitespace-nowrap ${statusToneClass(dim.status)}`}
                      >
                        {dim.score}/10
                      </span>
                    </div>

                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                      <div
                        className={`h-full rounded-full transition-all ${barToneClass(dim.status)}`}
                        style={{ width: `${Math.min(100, Math.max(0, dim.score * 10))}%` }}
                      />
                    </div>

                    <div className="font-num flex flex-wrap items-center justify-between gap-1 text-[10px] text-[var(--text-muted)]">
                      <span className={`font-semibold ${statusToneClass(dim.status)}`}>
                        {dim.status}
                      </span>
                      {dim.evidenceLevel && (
                        <span
                          title={`依据来源：${EVIDENCE_LEVEL_LABEL[dim.evidenceLevel]}${dim.sampledChapterCount !== undefined ? `（覆盖 ${dim.sampledChapterCount} 章）` : ''}`}
                        >
                          {EVIDENCE_LEVEL_LABEL[dim.evidenceLevel]}
                          {dim.sampledChapterCount !== undefined ? `·${dim.sampledChapterCount}章` : ''}
                        </span>
                      )}
                      {typeof dim.delta === 'number' && dim.delta !== 0 && (
                        <span>
                          较上轮 {dim.delta > 0 ? `+${dim.delta}` : dim.delta}
                        </span>
                      )}
                    </div>

                    <p
                      className="line-clamp-3 text-[11px] leading-relaxed text-[var(--text-secondary)]"
                      title={dim.basis}
                    >
                      {dim.basis}
                    </p>
                    {dim.weaknessHint && (
                      <p className="text-[11px] leading-snug text-amber-700 dark:text-amber-300">
                        短板：{dim.weaknessHint}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => triggerDimensionFix(dim)}
                    className={`mt-2.5 inline-flex w-full items-center justify-center gap-1 rounded-lg border py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      isWeak
                        ? 'border-accent/45 bg-accent-soft text-accent hover:bg-accent hover:text-white'
                        : 'border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <ArrowUpRight className="h-3 w-3" />
                    AI 补弱优化此项
                  </button>
                </div>
              );
            })}
          </div>

          {/* P0 / P1 / P2 Defect Cards with >= 2 selectable fix options */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
                <ShieldAlert className="h-3.5 w-3.5 text-accent" />
                <span>结构缺陷清单与可选修补方案（点击方案直接生成联动补丁）</span>
              </div>
              <span className="font-num text-[11px] text-[var(--text-muted)]">
                共 {report.defects.length} 项发现
              </span>
            </div>

            {report.defects.length === 0 ? (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-4 text-xs text-[var(--text-secondary)]">
                暂未发现阻塞级 P0/P1 结构缺陷，各项指标运转稳健。
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
                {report.defects.map((defect) => (
                  <div
                    key={defect.id}
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`font-num text-[11px] font-bold whitespace-nowrap ${
                            defect.severity === 'P0'
                              ? 'text-rose-700 dark:text-rose-300'
                              : defect.severity === 'P1'
                                ? 'text-amber-700 dark:text-amber-300'
                                : 'text-[var(--text-secondary)]'
                          }`}
                        >
                          [{defect.severity}]
                        </span>
                        <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                          {defect.title}
                        </span>
                      </div>
                      <span className="text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                        {defect.locationHint}
                      </span>
                    </div>

                    <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                      {defect.description}
                    </p>
                    {defect.evidenceLevel && (
                      <p className="text-[10px] text-[var(--text-muted)]">
                        依据层级：{EVIDENCE_LEVEL_LABEL[defect.evidenceLevel]}
                        {defect.evidenceRefs?.[0]?.quote ? ` · 「${defect.evidenceRefs[0].quote}」` : ''}
                      </p>
                    )}

                    <div className="space-y-1.5 pt-1">
                      {defect.fixOptions.map((opt, oIdx) => (
                        <div
                          key={`${defect.id}-opt-${oIdx}`}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px]"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="font-semibold text-[var(--text-primary)]">
                              {opt.label}
                              <span className="ml-2 font-normal text-[var(--text-muted)]">
                                涉及：{opt.impactScope}
                              </span>
                            </div>
                            <p className="text-[var(--text-secondary)] leading-snug">{opt.strategy}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => triggerDefectOptionFix(defect, oIdx)}
                            className="inline-flex items-center gap-1 rounded-md border border-accent/40 bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent hover:bg-accent hover:text-white whitespace-nowrap shrink-0"
                          >
                            <AlertTriangle className="h-3 w-3" />
                            按此方案 AI 联改
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
