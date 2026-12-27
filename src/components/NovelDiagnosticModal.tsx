import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Check,
  Copy,
  FileText,
  History,
  Loader2,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { formatModelOptionLabel } from '../modelRouting';
import {
  CachedDiagnosticEntry,
  DiagnosticKind,
  NovelDiagnosticBucket,
  deleteDiagnosticEntry,
  formatDiagTime,
  inferDefaultDiagnosticPlatform,
  saveDiagnosticEntry,
} from '../novelDiagnostics';
import {
  Chapter,
  ComplianceCheckResult,
  ComplianceSeverity,
  DIAGNOSTIC_PLATFORMS,
  DiagnosticPlatform,
  DistilledStyleResult,
  FREE_MODEL_OPTIONS,
  FreeModelId,
  Novel,
  PotentialAssessmentResult,
  StyleFusionCard,
  ThinkingLevelOption,
} from '../types';
import { countWords, uid } from '../utils';

interface NovelDiagnosticModalProps {
  open: boolean;
  kind: DiagnosticKind;
  novel: Novel;
  allChapters: Chapter[];
  defaultModel: FreeModelId;
  recommendedModel?: FreeModelId;
  defaultThinkingLevel?: ThinkingLevelOption;
  bucket: NovelDiagnosticBucket;
  onBucketChange: (next: NovelDiagnosticBucket) => void;
  onClose: () => void;
  onUpdateNovel: (updater: (prev: Novel) => Novel) => void;
  onSaveFusionCard?: (card: StyleFusionCard) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

const KIND_META: Record<
  DiagnosticKind,
  { title: string; subtitle: string; icon: typeof BarChart3 }
> = {
  potential: {
    title: '网文潜力评估',
    subtitle: '按目标平台签约与留存口径评估商业潜力，支持一键写回卖点与简介',
    icon: BarChart3,
  },
  compliance: {
    title: '作品过审预检',
    subtitle: '上线前排查红线敏感词、设定雷同与平台禁忌，支持沉淀为修改备注',
    icon: ShieldCheck,
  },
  distill: {
    title: '文风蒸馏',
    subtitle: '提炼句法节奏、人称视角与冲突指纹，可写回档案或存为炼字熔炉卡',
    icon: Sparkles,
  },
};

const SEVERITY_META: Record<ComplianceSeverity, { label: string; className: string }> = {
  high: {
    label: '高风险',
    className: 'text-rose-700 dark:text-rose-300 bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/60',
  },
  medium: {
    label: '需留意',
    className: 'text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/60',
  },
  low: {
    label: '合规提示',
    className: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/60',
  },
};

const RISK_LEVEL_LABEL: Record<ComplianceCheckResult['riskLevel'], { label: string; className: string }> = {
  safe: {
    label: '整体稳健（未见明显红线）',
    className: 'text-emerald-700 dark:text-emerald-300',
  },
  caution: {
    label: '存在需留意风险项，建议微调后再投',
    className: 'text-amber-700 dark:text-amber-300',
  },
  high_risk: {
    label: '检出高风险内容，建议先修改再投稿',
    className: 'text-rose-700 dark:text-rose-300',
  },
};

export function NovelDiagnosticModal({
  open,
  kind,
  novel,
  allChapters,
  defaultModel,
  recommendedModel,
  defaultThinkingLevel = 'auto',
  bucket,
  onBucketChange,
  onClose,
  onUpdateNovel,
  onSaveFusionCard,
  notify,
}: NovelDiagnosticModalProps) {
  const [platform, setPlatform] = useState<DiagnosticPlatform>(() =>
    inferDefaultDiagnosticPlatform(novel.platform)
  );
  const [selectedModel, setSelectedModel] = useState<FreeModelId>(defaultModel);
  const [includeProfile, setIncludeProfile] = useState(true);
  const [selectedChapterIds, setSelectedChapterIds] = useState<string[]>([]);
  const [distillSource, setDistillSource] = useState<'chapters' | 'paste'>('chapters');
  const [pastedSample, setPastedSample] = useState('');
  const [bindNewCard, setBindNewCard] = useState(true);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [activeEntryId, setActiveEntryId] = useState<string | null>(null);
  const [appliedFlags, setAppliedFlags] = useState<Record<string, boolean>>({});

  const chaptersWithContent = useMemo(
    () =>
      allChapters
        .filter((c) => (c.content || '').trim().length > 0)
        .sort((a, b) => a.chapterNumber - b.chapterNumber),
    [allChapters]
  );

  const historyList = bucket[kind] as CachedDiagnosticEntry<
    PotentialAssessmentResult | ComplianceCheckResult | DistilledStyleResult
  >[];

  const activeEntry = useMemo(() => {
    if (!activeEntryId) return historyList[0] || null;
    return historyList.find((e) => e.id === activeEntryId) || historyList[0] || null;
  }, [activeEntryId, historyList]);

  useEffect(() => {
    if (!open) return;
    setPlatform(inferDefaultDiagnosticPlatform(novel.platform));
    setSelectedModel(defaultModel);
    setErrorMsg('');
    setAppliedFlags({});

    const latest = bucket[kind][0];
    setActiveEntryId(latest?.id || null);

    if (chaptersWithContent.length > 0) {
      setSelectedChapterIds(chaptersWithContent.slice(0, kind === 'compliance' ? 2 : 3).map((c) => c.id));
      setDistillSource('chapters');
    } else {
      setSelectedChapterIds([]);
      setDistillSource('paste');
    }
    // Reset only when modal opens or switches kind/novel
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, kind, novel.id]);

  if (!open) return null;

  const meta = KIND_META[kind];
  const HeaderIcon = meta.icon;

  const selectedChapters = chaptersWithContent.filter((c) => selectedChapterIds.includes(c.id));

  const toggleChapter = (id: string) => {
    setSelectedChapterIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 3) {
        notify('单次诊断最多勾选 3 个章节，以控制额度与响应速度。', 'info');
        return prev;
      }
      return [...prev, id];
    });
  };

  const estimatedChars = (() => {
    if (kind === 'potential') {
      const profileLen =
        (novel.title || '').length +
        (novel.synopsis || '').length +
        (novel.tagline || '').length +
        (novel.goldenFinger || '').length +
        (novel.coreConflict || '').length;
      const chapLen = chaptersWithContent
        .slice(0, 3)
        .reduce((s, c) => s + Math.min(1400, (c.content || '').length), 0);
      return profileLen + chapLen;
    }
    if (kind === 'compliance') {
      const profileLen = includeProfile
        ? (novel.title || '').length +
          (novel.synopsis || '').length +
          (novel.coreConflict || '').length +
          (novel.worldRules || '').length
        : 0;
      const chapLen = selectedChapters.reduce(
        (s, c) => s + Math.min(3800, (c.content || '').length),
        0
      );
      return profileLen + chapLen;
    }
    if (distillSource === 'paste') return pastedSample.trim().length;
    return Math.min(
      12000,
      selectedChapters.reduce((s, c) => s + (c.content || '').length, 0)
    );
  })();

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(`已复制「${label}」`, 'success');
    } catch {
      notify('复制失败，请手动选中文本复制。', 'error');
    }
  };

  const handleRun = async () => {
    setErrorMsg('');
    setLoading(true);
    setAppliedFlags({});
    try {
      if (kind === 'potential') {
        if (!novel.title.trim() && !novel.synopsis.trim()) {
          throw new Error('请先在作品信息中填写书名或简介后再发起评估。');
        }
        const sampleChapters = chaptersWithContent.slice(0, 3).map((c) => ({
          chapterNumber: c.chapterNumber,
          title: c.title,
          summary: c.summary || '',
          excerpt: (c.content || '').slice(0, 1400),
        }));
        const res = await api.novelPotential({
          novel: {
            title: novel.title,
            channel: novel.channel,
            categoryLine: novel.categoryLine,
            tags: novel.tags,
            targetWordCountWan: novel.targetWordCountWan,
            tagline: novel.tagline,
            synopsis: novel.synopsis,
            goldenFinger: novel.goldenFinger,
            coreConflict: novel.coreConflict,
            worldRules: novel.worldRules,
            protagonistIdentity: novel.protagonistProfile?.identity,
            upgradePath: novel.protagonistProfile?.upgradePath,
          },
          platform,
          sampleChapters,
          model: selectedModel,
          thinkingLevel: defaultThinkingLevel,
        });
        const entry: CachedDiagnosticEntry<PotentialAssessmentResult> = {
          id: uid('diag_pot'),
          createdAt: Date.now(),
          platform,
          model: res.modelUsed || selectedModel,
          inputSummary:
            sampleChapters.length > 0
              ? `档案 + 前 ${sampleChapters.length} 章样本`
              : '仅作品立项档案',
          result: res,
        };
        const nextBucket = saveDiagnosticEntry(novel.id, 'potential', entry);
        onBucketChange(nextBucket);
        setActiveEntryId(entry.id);
        notify(`已完成「${platform}」方向网文潜力评估并缓存至本地`, 'success');
      } else if (kind === 'compliance') {
        if (!includeProfile && selectedChapters.length === 0) {
          throw new Error('请至少勾选「作品档案设定」或一个含正文的章节。');
        }
        const res = await api.complianceCheck({
          novel: {
            title: novel.title,
            categoryLine: novel.categoryLine,
            tagline: novel.tagline,
            synopsis: novel.synopsis,
            coreConflict: novel.coreConflict,
            worldRules: novel.worldRules,
            goldenFinger: novel.goldenFinger,
            protagonistIdentity: novel.protagonistProfile?.identity,
          },
          platform,
          includeProfile,
          chapters: selectedChapters.map((c) => ({
            chapterNumber: c.chapterNumber,
            title: c.title,
            content: (c.content || '').slice(0, 3800),
          })),
          model: selectedModel,
          thinkingLevel: defaultThinkingLevel,
        });
        const entry: CachedDiagnosticEntry<ComplianceCheckResult> = {
          id: uid('diag_comp'),
          createdAt: Date.now(),
          platform,
          model: res.modelUsed || selectedModel,
          inputSummary: [
            includeProfile ? '档案设定' : '',
            selectedChapters.length > 0
              ? `第 ${selectedChapters.map((c) => c.chapterNumber).join('/')} 章`
              : '',
          ]
            .filter(Boolean)
            .join(' + '),
          result: res,
        };
        const nextBucket = saveDiagnosticEntry(novel.id, 'compliance', entry);
        onBucketChange(nextBucket);
        setActiveEntryId(entry.id);
        notify(`已完成「${platform}」过审预检并缓存至本地`, 'success');
      } else {
        const sampleText =
          distillSource === 'paste'
            ? pastedSample.trim()
            : selectedChapters
                .map((c) => `【第${c.chapterNumber}章 ${c.title}】\n${c.content || ''}`)
                .join('\n\n')
                .trim();

        if (countWords(sampleText) < 120 && sampleText.length < 180) {
          throw new Error('请至少选择含内容的章节或粘贴 180 字以上的样文片段。');
        }

        const sourceLabel =
          distillSource === 'paste'
            ? `粘贴样文（约 ${countWords(sampleText).toLocaleString('zh-CN')} 字）`
            : `第 ${selectedChapters.map((c) => c.chapterNumber).join('/')} 章正文`;

        const res = await api.distillStyle({
          novelTitle: novel.title,
          sourceLabel,
          sampleText: sampleText.slice(0, 12000),
          model: selectedModel,
          thinkingLevel: defaultThinkingLevel,
        });
        const entry: CachedDiagnosticEntry<DistilledStyleResult> = {
          id: uid('diag_sty'),
          createdAt: Date.now(),
          model: res.modelUsed || selectedModel,
          inputSummary: sourceLabel,
          result: res,
        };
        const nextBucket = saveDiagnosticEntry(novel.id, 'distill', entry);
        onBucketChange(nextBucket);
        setActiveEntryId(entry.id);
        notify(`已完成文风蒸馏「${res.cardName}」并缓存至本地`, 'success');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '诊断请求失败，请稍后重试。');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteEntry = (entryId: string) => {
    const nextBucket = deleteDiagnosticEntry(novel.id, kind, entryId);
    onBucketChange(nextBucket);
    if (activeEntryId === entryId) {
      setActiveEntryId(nextBucket[kind][0]?.id || null);
    }
    notify('已移除该条本地缓存报告', 'info');
  };

  const applyPotentialTagline = (tagline: string) => {
    if (!tagline.trim()) return;
    onUpdateNovel((p) => ({ ...p, tagline: tagline.trim(), updatedAt: Date.now() }));
    setAppliedFlags((f) => ({ ...f, tagline: true }));
    notify('已将优化后的一句话卖点写回作品档案', 'success');
  };

  const applyPotentialSynopsis = (synopsis: string) => {
    if (!synopsis.trim()) return;
    onUpdateNovel((p) => ({ ...p, synopsis: synopsis.trim(), updatedAt: Date.now() }));
    setAppliedFlags((f) => ({ ...f, synopsis: true }));
    notify('已将优化后的黄金简介写回作品档案', 'success');
  };

  const exportComplianceToNote = (res: ComplianceCheckResult) => {
    const lines = [
      `平台口径：${res.platform}`,
      `整体评级：${RISK_LEVEL_LABEL[res.riskLevel].label}`,
      `综述：${res.summary}`,
      '',
      ...(res.issues.length > 0
        ? [
            '风险明细与安全改写建议：',
            ...res.issues.map(
              (it, idx) =>
                `${idx + 1}. [${SEVERITY_META[it.severity].label} · ${it.category}]\n原文：${it.quote || '（未定位原句）'}\n原因：${it.reason}\n建议：${it.rewriteSuggestion}`
            ),
          ]
        : ['未检出需重点修改的风险条目。']),
      ...(res.checklist.length > 0 ? ['', '投稿前必查：', ...res.checklist.map((c) => `- ${c}`)] : []),
    ];
    const now = Date.now();
    onUpdateNovel((p) => ({
      ...p,
      notes: [
        {
          id: uid('note'),
          title: `过审预检记录 · ${res.platform}（${formatDiagTime(now)}）`,
          content: lines.join('\n'),
          updatedAt: now,
        },
        ...p.notes,
      ],
      updatedAt: now,
    }));
    setAppliedFlags((f) => ({ ...f, note: true }));
    notify('已将过审预检报告保存至作品「写作笔记」', 'success');
  };

  const applyStyleStandard = (res: DistilledStyleResult) => {
    onUpdateNovel((p) => ({
      ...p,
      styleStandard: {
        narrative: res.narrative,
        sentenceStyle: res.sentenceStyle,
        dialogueRatio: res.dialogueRatio,
        twistDensity: res.twistDensity,
      },
      updatedAt: Date.now(),
    }));
    setAppliedFlags((f) => ({ ...f, styleStandard: true }));
    notify('已将蒸馏文风写回作品文风标准', 'success');
  };

  const saveDistilledCard = (res: DistilledStyleResult) => {
    if (!onSaveFusionCard) return;
    const card: StyleFusionCard = {
      id: uid('card'),
      name: res.cardName || `${novel.title} · 蒸馏文风`,
      books: [
        {
          id: uid('ref'),
          title: `${novel.title}（蒸馏样本）`,
          isPrimary: true,
          weight: 100,
          traits: res.summary || res.sentenceStyle,
          excerpt: `叙事：${res.narrative}；句式：${res.sentenceStyle}；对白：${res.dialogueRatio}；反转密度：${res.twistDensity}`,
        },
      ],
      summary: res.summary || `提炼自《${novel.title}》的专属文风指纹`,
      pacing: res.pacing || res.twistDensity,
      sentenceStyle: res.sentenceStyle,
      emotionalHook: res.emotionalHook || '',
      characterTension: res.characterTension || '',
      conflictPattern: res.conflictPattern || '',
      bannedCliches: res.bannedCliches || [],
      promptDirective: res.promptDirective,
      updatedAt: Date.now(),
    };
    onSaveFusionCard(card);
    if (bindNewCard) {
      onUpdateNovel((p) => ({ ...p, fusionCardId: card.id, updatedAt: Date.now() }));
    }
    setAppliedFlags((f) => ({ ...f, fusionCard: true }));
    notify(
      bindNewCard
        ? `已保存为炼字熔炉卡「${card.name}」并绑定到当前作品`
        : `已保存为炼字熔炉卡「${card.name}」`,
      'success'
    );
  };

  const potentialResult =
    kind === 'potential' && activeEntry ? (activeEntry.result as PotentialAssessmentResult) : null;
  const complianceResult =
    kind === 'compliance' && activeEntry ? (activeEntry.result as ComplianceCheckResult) : null;
  const distillResult =
    kind === 'distill' && activeEntry ? (activeEntry.result as DistilledStyleResult) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label={meta.title}
    >
      <div className="surface-card flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-6 py-4">
          <div className="flex items-start gap-2.5">
            <HeaderIcon className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
            <div>
              <h2 className="text-base font-bold text-[var(--text-primary)]">{meta.title}</h2>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                《{novel.title}》 · {meta.subtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Control Bar */}
        <div className="space-y-3 border-b border-[var(--border)] bg-[var(--surface-muted)]/35 px-6 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {(kind === 'potential' || kind === 'compliance') ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-[var(--text-secondary)] whitespace-nowrap">
                  目标平台：
                </span>
                <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-0.5">
                  {DIAGNOSTIC_PLATFORMS.map((p) => {
                    const active = platform === p;
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setPlatform(p)}
                        className={`rounded-md px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                          active
                            ? 'bg-accent-soft text-accent font-semibold'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                        }`}
                      >
                        {p}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-0.5">
                <button
                  type="button"
                  onClick={() => setDistillSource('chapters')}
                  className={`rounded-md px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    distillSource === 'chapters'
                      ? 'bg-accent-soft text-accent font-semibold'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  取自本书章节
                </button>
                <button
                  type="button"
                  onClick={() => setDistillSource('paste')}
                  className={`rounded-md px-3 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    distillSource === 'paste'
                      ? 'bg-accent-soft text-accent font-semibold'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  粘贴样文片段
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value as FreeModelId)}
                aria-label="选择诊断模型"
                className="focus-accent max-w-[235px] rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs"
              >
                {FREE_MODEL_OPTIONS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {formatModelOptionLabel(m.id, recommendedModel || defaultModel)}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={loading}
                onClick={handleRun}
                className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0"
              >
                {loading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <HeaderIcon className="h-3.5 w-3.5" />
                )}
                {loading
                  ? '诊断中…'
                  : kind === 'potential'
                    ? '开始评估'
                    : kind === 'compliance'
                      ? '开始预检'
                      : '开始蒸馏'}
              </button>
            </div>
          </div>

          {/* Scope Selector */}
          {kind === 'compliance' && (
            <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-secondary)]">
              <label className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={includeProfile}
                  onChange={(e) => setIncludeProfile(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                作品档案设定
              </label>
              {chaptersWithContent.slice(0, 8).map((c) => (
                <label
                  key={c.id}
                  className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap"
                >
                  <input
                    type="checkbox"
                    checked={selectedChapterIds.includes(c.id)}
                    onChange={() => toggleChapter(c.id)}
                    className="accent-[var(--accent)]"
                  />
                  第{c.chapterNumber}章
                </label>
              ))}
              {chaptersWithContent.length === 0 && (
                <span className="text-[var(--text-muted)]">暂无含正文篇章，当前仅检查档案设定</span>
              )}
              <span className="font-num ml-auto text-[11px] text-[var(--text-muted)]">
                送检约 {estimatedChars.toLocaleString('zh-CN')} 字符
              </span>
            </div>
          )}

          {kind === 'potential' && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
              <span>
                本次读取：立项档案
                {chaptersWithContent.length > 0
                  ? ` + 前 ${Math.min(3, chaptersWithContent.length)} 章开篇样本`
                  : '（暂无正文，将侧重立项维度评分）'}
              </span>
              <span className="font-num">送审约 {estimatedChars.toLocaleString('zh-CN')} 字符</span>
            </div>
          )}

          {kind === 'distill' && distillSource === 'chapters' && (
            <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-secondary)]">
              {chaptersWithContent.length > 0 ? (
                chaptersWithContent.slice(0, 8).map((c) => (
                  <label
                    key={c.id}
                    className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap"
                  >
                    <input
                      type="checkbox"
                      checked={selectedChapterIds.includes(c.id)}
                      onChange={() => toggleChapter(c.id)}
                      className="accent-[var(--accent)]"
                    />
                    第{c.chapterNumber}章
                  </label>
                ))
              ) : (
                <span className="text-[var(--text-muted)]">
                  当前作品暂无章节正文，可切换为「粘贴样文片段」
                </span>
              )}
              <span className="font-num ml-auto text-[11px] text-[var(--text-muted)]">
                样本约 {estimatedChars.toLocaleString('zh-CN')} 字符
              </span>
            </div>
          )}

          {kind === 'distill' && distillSource === 'paste' && (
            <div className="space-y-1">
              <textarea
                rows={4}
                value={pastedSample}
                onChange={(e) => setPastedSample(e.target.value)}
                placeholder="粘贴 800–4,000 字自有样章或原创参考片段，仅用于抽象句法、节奏与叙事指纹（不会保存原文到文风卡）。"
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-2.5 text-xs leading-relaxed"
              />
              <div className="flex justify-end text-[11px] text-[var(--text-muted)]">
                <span className="font-num">
                  当前约 {countWords(pastedSample).toLocaleString('zh-CN')} 字
                </span>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* History Strip */}
        {historyList.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto border-b border-[var(--border)] px-6 py-2 text-[11px]">
            <History className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <span className="shrink-0 text-[var(--text-muted)]">本地缓存：</span>
            {historyList.map((item) => {
              const selected = activeEntry?.id === item.id;
              return (
                <div key={item.id} className="inline-flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveEntryId(item.id);
                      setAppliedFlags({});
                    }}
                    className={`rounded-md px-2.5 py-1 whitespace-nowrap transition-colors ${
                      selected
                        ? 'bg-accent-soft text-accent font-semibold'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                    }`}
                  >
                    {item.platform ? `${item.platform} · ` : ''}
                    <span className="font-num">{formatDiagTime(item.createdAt)}</span>
                  </button>
                  {selected && (
                    <button
                      type="button"
                      onClick={() => handleDeleteEntry(item.id)}
                      className="rounded p-0.5 text-[var(--text-muted)] hover:text-rose-500"
                      aria-label="删除此条缓存记录"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {!activeEntry && !loading && (
            <div className="py-16 text-center space-y-2">
              <HeaderIcon className="mx-auto h-7 w-7 text-[var(--text-muted)] opacity-60" />
              <p className="text-sm font-medium text-[var(--text-secondary)]">
                暂无本地缓存报告
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                确认上方参数后点击右侧按钮发起诊断，结果将自动缓存至本地随时回看。
              </p>
            </div>
          )}

          {loading && (
            <div className="space-y-3 py-10">
              <div className="h-5 w-1/3 animate-pulse rounded bg-[var(--surface-muted)]" />
              <div className="h-16 w-full animate-pulse rounded-lg bg-[var(--surface-muted)]" />
              <div className="h-24 w-full animate-pulse rounded-lg bg-[var(--surface-muted)]" />
            </div>
          )}

          {/* Report: Potential Assessment */}
          {!loading && potentialResult && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-[var(--border)] pb-4">
                <div>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    目标平台：{potentialResult.platform} · 模型：{potentialResult.modelUsed || activeEntry?.model} ·{' '}
                    {activeEntry?.inputSummary}
                  </p>
                  <h3 className="mt-1 text-base font-bold text-[var(--text-primary)]">
                    综合评级 {potentialResult.grade}
                  </h3>
                  <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[var(--text-secondary)]">
                    {potentialResult.summary}
                  </p>
                </div>
                <div className="text-right">
                  <span className="font-num text-3xl font-bold text-accent">
                    {potentialResult.overallScore}
                  </span>
                  <span className="font-num ml-1 text-xs text-[var(--text-muted)]">/ 100</span>
                </div>
              </div>

              {/* 5 Dimensions */}
              <div className="space-y-3">
                <h4 className="text-xs font-bold text-[var(--text-primary)]">五维商业潜力拆解</h4>
                <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]">
                  {potentialResult.dimensions.map((d) => (
                    <div key={d.key} className="space-y-1.5 px-4 py-3">
                      <div className="flex items-center justify-between gap-3 text-xs">
                        <span className="font-semibold text-[var(--text-primary)]">{d.label}</span>
                        <span className="font-num font-semibold text-accent">{d.score} 分</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                        <div
                          className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
                          style={{ width: `${Math.max(4, Math.min(100, d.score))}%` }}
                        />
                      </div>
                      <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                        {d.comment}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Strengths / Risks / Action Plan */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 space-y-2">
                  <h4 className="text-xs font-bold text-emerald-700 dark:text-emerald-300">核心优势</h4>
                  <ul className="space-y-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {potentialResult.strengths.map((s, i) => (
                      <li key={i}>· {s}</li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 space-y-2">
                  <h4 className="text-xs font-bold text-amber-700 dark:text-amber-300">主要短板与风险</h4>
                  <ul className="space-y-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {potentialResult.risks.map((r, i) => (
                      <li key={i}>· {r}</li>
                    ))}
                  </ul>
                </div>
              </div>

              {potentialResult.actionPlan.length > 0 && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 space-y-2">
                  <h4 className="text-xs font-bold text-[var(--text-primary)]">可执行修改清单</h4>
                  <ol className="space-y-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {potentialResult.actionPlan.map((step, i) => (
                      <li key={i}>
                        <span className="font-num mr-1.5 font-semibold text-accent">{i + 1}.</span>
                        {step}
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              {/* One-click write-back */}
              <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-[var(--text-primary)]">投稿包装优化建议</h4>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopy(
                        `【${potentialResult.platform}潜力评估 ${potentialResult.overallScore}/100 · ${potentialResult.grade}】\n${potentialResult.summary}\n\n优化卖点：${potentialResult.optimizedTagline}\n优化简介：${potentialResult.optimizedSynopsis}`,
                        '潜力评估报告'
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                  >
                    <Copy className="h-3 w-3" />
                    复制报告
                  </button>
                </div>

                {potentialResult.optimizedTagline && (
                  <div className="space-y-1.5 border-t border-[var(--border)] pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--text-muted)]">优化后一句话卖点</span>
                      <button
                        type="button"
                        onClick={() => applyPotentialTagline(potentialResult.optimizedTagline)}
                        className="inline-flex items-center gap-1 rounded-md bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent hover:opacity-90"
                      >
                        <Check className="h-3 w-3" />
                        {appliedFlags.tagline ? '已写回卖点' : '写回档案卖点'}
                      </button>
                    </div>
                    <p className="text-xs font-medium text-[var(--text-primary)]">
                      {potentialResult.optimizedTagline}
                    </p>
                  </div>
                )}

                {potentialResult.optimizedSynopsis && (
                  <div className="space-y-1.5 border-t border-[var(--border)] pt-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--text-muted)]">优化后黄金简介</span>
                      <button
                        type="button"
                        onClick={() => applyPotentialSynopsis(potentialResult.optimizedSynopsis)}
                        className="inline-flex items-center gap-1 rounded-md bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent hover:opacity-90"
                      >
                        <Check className="h-3 w-3" />
                        {appliedFlags.synopsis ? '已写回简介' : '写回档案简介'}
                      </button>
                    </div>
                    <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--text-secondary)]">
                      {potentialResult.optimizedSynopsis}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Report: Compliance Pre-check */}
          {!loading && complianceResult && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] pb-4">
                <div className="space-y-1">
                  <p className="text-[11px] text-[var(--text-muted)]">
                    审核口径：{complianceResult.platform} · 范围：{activeEntry?.inputSummary} · 模型：
                    {complianceResult.modelUsed || activeEntry?.model}
                  </p>
                  <h3 className={`text-sm font-bold ${RISK_LEVEL_LABEL[complianceResult.riskLevel].className}`}>
                    {RISK_LEVEL_LABEL[complianceResult.riskLevel].label}
                  </h3>
                  <p className="max-w-2xl text-xs leading-relaxed text-[var(--text-secondary)]">
                    {complianceResult.summary}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => exportComplianceToNote(complianceResult)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent hover:opacity-90 whitespace-nowrap shrink-0"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {appliedFlags.note ? '已存至写作笔记' : '存为写作笔记'}
                </button>
              </div>

              <div className="space-y-3">
                <h4 className="text-xs font-bold text-[var(--text-primary)]">
                  检出风险明细（<span className="font-num">{complianceResult.issues.length}</span>）
                </h4>
                {complianceResult.issues.length === 0 ? (
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-6 text-center text-xs text-[var(--text-secondary)]">
                    未检测到明显过审风险点，仍建议发布前做一次常规错别字与敏感人名复查。
                  </div>
                ) : (
                  <div className="space-y-3">
                    {complianceResult.issues.map((issue) => {
                      const sev = SEVERITY_META[issue.severity];
                      return (
                        <div
                          key={issue.id}
                          className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-[var(--text-primary)]">
                              <span className={`mr-2 inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold border ${sev.className}`}>
                                {sev.label}
                              </span>
                              {issue.category}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopy(issue.rewriteSuggestion, '安全改写建议')}
                              className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                            >
                              <Copy className="h-3 w-3" />
                              复制改写建议
                            </button>
                          </div>
                          {issue.quote && (
                            <p className="rounded-lg bg-[var(--surface-muted)]/60 px-3 py-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                              原文定位：{issue.quote}
                            </p>
                          )}
                          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                            <span className="font-semibold text-[var(--text-primary)]">风险原因：</span>
                            {issue.reason}
                          </p>
                          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                            <span className="font-semibold text-accent">安全改写：</span>
                            {issue.rewriteSuggestion}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {complianceResult.checklist.length > 0 && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 space-y-2">
                  <h4 className="text-xs font-bold text-[var(--text-primary)]">投稿前必查清单</h4>
                  <ul className="space-y-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {complianceResult.checklist.map((item, i) => (
                      <li key={i}>· {item}</li>
                    ))}
                  </ul>
                </div>
              )}

              <p className="text-[11px] text-[var(--text-muted)]">
                提示：预检结果仅作创作者自查辅助，不替代各平台最终人工/机审结论。
              </p>
            </div>
          )}

          {/* Report: Style Distillation */}
          {!loading && distillResult && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] pb-4">
                <div className="space-y-1">
                  <p className="text-[11px] text-[var(--text-muted)]">
                    样本来源：{activeEntry?.inputSummary} · 模型：
                    {distillResult.modelUsed || activeEntry?.model}
                  </p>
                  <h3 className="text-base font-bold text-[var(--text-primary)]">
                    {distillResult.cardName}
                  </h3>
                  <p className="max-w-2xl text-xs leading-relaxed text-[var(--text-secondary)]">
                    {distillResult.summary}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => applyStyleStandard(distillResult)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-muted)] whitespace-nowrap shrink-0"
                  >
                    <Check className="h-3.5 w-3.5 text-accent" />
                    {appliedFlags.styleStandard ? '已写回文风标准' : '写回档案文风标准'}
                  </button>
                  {onSaveFusionCard && (
                    <button
                      type="button"
                      onClick={() => saveDistilledCard(distillResult)}
                      className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {appliedFlags.fusionCard ? '已存为文风卡' : '保存为炼字熔炉卡'}
                    </button>
                  )}
                </div>
              </div>

              {onSaveFusionCard && (
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={bindNewCard}
                    onChange={(e) => setBindNewCard(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  保存为「炼字熔炉」文风卡时，同时绑定到当前作品
                </label>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {[
                  { label: '叙事视角', value: distillResult.narrative },
                  { label: '句式风格', value: distillResult.sentenceStyle },
                  { label: '对白比例', value: distillResult.dialogueRatio },
                  { label: '反转/钩子密度', value: distillResult.twistDensity },
                  { label: '行文节奏', value: distillResult.pacing },
                  { label: '情绪锚点', value: distillResult.emotionalHook },
                  { label: '人物张力', value: distillResult.characterTension },
                  { label: '冲突推进模式', value: distillResult.conflictPattern },
                ]
                  .filter((item) => item.value)
                  .map((item) => (
                    <div
                      key={item.label}
                      className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 space-y-1"
                    >
                      <p className="text-[11px] font-medium text-[var(--text-muted)]">{item.label}</p>
                      <p className="text-xs leading-relaxed text-[var(--text-primary)]">{item.value}</p>
                    </div>
                  ))}
              </div>

              {distillResult.bannedCliches.length > 0 && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 space-y-1.5">
                  <h4 className="text-xs font-bold text-[var(--text-primary)]">破坏该文风的高发禁词</h4>
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    {distillResult.bannedCliches.join(' · ')}
                  </p>
                </div>
              )}

              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-[var(--text-primary)]">可复用文风控制指令</h4>
                  <button
                    type="button"
                    onClick={() => handleCopy(distillResult.promptDirective, '文风控制指令')}
                    className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <Copy className="h-3 w-3" />
                    复制指令
                  </button>
                </div>
                <p className="whitespace-pre-wrap rounded-lg bg-[var(--surface-muted)]/60 p-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {distillResult.promptDirective}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
