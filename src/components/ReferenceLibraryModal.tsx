import { useMemo, useRef, useState } from 'react';
import {
  BookCopy,
  Check,
  Compass,
  Copy,
  FileUp,
  Flame,
  Layers,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import {
  GENRE_PLAYBOOKS,
  PLOT_DEVICE_CARDS,
  PLOT_DEVICE_CATEGORIES,
  PlotDeviceCategory,
  playbookToRefCard,
  plotDeviceToSkill,
} from '../craftLibrary';
import { SUDUGUU_CATEGORIES, SUDUGUU_TOP30_CARDS, SuduguuCategory } from '../suduguuTop30';
import {
  FreeModelId,
  REFERENCE_BOOK_PRESETS,
  ReferenceCard,
  SKILL_STAGE_LABELS,
  StyleFusionCard,
  ThinkingLevelOption,
  WIZARD_MAIN_GENRES,
  WritingSkill,
} from '../types';
import { countWords, uid } from '../utils';

export type LibraryView = 'refs' | 'devices' | 'playbooks' | 'fusion_cards';

interface ReferenceLibraryModalProps {
  open: boolean;
  initialView?: LibraryView;
  defaultModel: FreeModelId;
  defaultThinkingLevel?: ThinkingLevelOption;
  userRefCards: ReferenceCard[];
  fusionCards?: StyleFusionCard[];
  savedSkillIds?: string[];
  pickerMode?: boolean;
  onClose: () => void;
  onSaveRefCard: (card: ReferenceCard) => void;
  onDeleteRefCard: (id: string) => void;
  onUpdateFusionCard?: (card: StyleFusionCard) => void;
  onDeleteFusionCard?: (id: string) => void;
  onLaunchWithFusionCard?: () => void;
  onSaveCustomSkill?: (skill: WritingSkill) => void;
  onMountSkill?: (skillId: string) => void;
  onPickCard?: (card: ReferenceCard) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

type ChannelTab = '全部' | '速读谷热榜' | '男频' | '女频' | '通用' | '我的参考库';
type PlaybookChannel = '全部' | '男频' | '通用';

const SOURCE_LABEL: Record<ReferenceCard['source'], string> = {
  builtin: '内置流派',
  txt: 'TXT 导入',
  ai: 'AI 生成',
  manual: '手动录入',
};

function inferChannelFromGenreOrText(text: string): '男频' | '女频' | '通用' {
  if (/言情|总裁|宫斗|宅斗|甜宠|大女主|女强|先婚后爱|替身|追妻/.test(text)) return '女频';
  if (/玄幻|仙侠|末世|冰封|神豪|战神|修真|灵异|怪谈|谍战|权谋/.test(text)) return '男频';
  return '通用';
}

function inferGenreFromText(text: string, channel: '男频' | '女频' | '通用'): string {
  for (const g of WIZARD_MAIN_GENRES) {
    if (text.includes(g.slice(0, 2))) return g;
  }
  if (/怪谈|诡异|推理|探案|刑侦/.test(text)) return '悬疑脑洞';
  if (/冰封|末世|丧尸|废土|求生/.test(text)) return '科幻末世';
  if (/修仙|宗门|仙帝|炼丹|修真/.test(text)) return '玄幻脑洞';
  if (/总裁|豪门|甜宠|闪婚/.test(text)) return '豪门总裁';
  if (/宫斗|宅斗|侯府|嫡女/.test(text)) return '宫斗宅斗';
  return channel === '女频' ? '现代言情' : channel === '男频' ? '都市脑洞' : '悬疑脑洞';
}

export function ReferenceLibraryModal({
  open,
  initialView = 'refs',
  defaultModel,
  defaultThinkingLevel = 'auto',
  userRefCards,
  fusionCards = [],
  savedSkillIds = [],
  pickerMode = false,
  onClose,
  onSaveRefCard,
  onDeleteRefCard,
  onUpdateFusionCard,
  onDeleteFusionCard,
  onLaunchWithFusionCard,
  onSaveCustomSkill,
  onMountSkill,
  onPickCard,
  notify,
}: ReferenceLibraryModalProps) {
  const [libraryView, setLibraryView] = useState<LibraryView>(initialView);
  const [editingFusionId, setEditingFusionId] = useState<string | null>(null);
  const [editingDirectiveText, setEditingDirectiveText] = useState('');
  const [channelTab, setChannelTab] = useState<ChannelTab>('全部');
  const [suduguuCat, setSuduguuCat] = useState<SuduguuCategory>('全部');
  const [deviceCat, setDeviceCat] = useState<PlotDeviceCategory | '全部'>('全部');
  const [playbookChannel, setPlaybookChannel] = useState<PlaybookChannel>('全部');
  const [search, setSearch] = useState('');
  const [showAiForm, setShowAiForm] = useState(false);

  // AI Reference Card Generator State
  const [aiQuery, setAiQuery] = useState('');
  const [aiChannel, setAiChannel] = useState<'男频' | '女频' | '通用'>('通用');
  const [aiGenre, setAiGenre] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');

  const [uploading, setUploading] = useState(false);
  const batchInputRef = useRef<HTMLInputElement>(null);

  const builtinCards: ReferenceCard[] = useMemo(
    () => [
      ...SUDUGUU_TOP30_CARDS,
      ...REFERENCE_BOOK_PRESETS.map((p, idx) => ({
        id: `builtin-${idx}`,
        title: p.title,
        channel: p.channel,
        genre: p.genre,
        traits: p.traits,
        excerpt: p.excerpt,
        structureTags: p.structureTags,
        source: 'builtin' as const,
        sourceGroup: 'craft_preset' as const,
        updatedAt: 0,
      })),
    ],
    []
  );

  const allCards = useMemo(() => [...userRefCards, ...builtinCards], [userRefCards, builtinCards]);

  const filteredCards = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allCards.filter((card) => {
      if (channelTab === '我的参考库' && card.source === 'builtin') return false;
      if (channelTab === '速读谷热榜') {
        if (card.sourceGroup !== 'suduguu_top30') return false;
        if (suduguuCat !== '全部' && card.originalCategory !== suduguuCat) return false;
      } else if (
        channelTab !== '全部' &&
        channelTab !== '我的参考库' &&
        card.channel !== channelTab
      ) {
        return false;
      }
      if (!q) return true;
      const haystack = `${card.title} ${card.authorRef || ''} ${card.originalCategory || ''} ${card.genre} ${card.traits} ${(card.structureTags || []).join(' ')}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [allCards, channelTab, suduguuCat, search]);

  const filteredDevices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return PLOT_DEVICE_CARDS.filter((d) => {
      if (deviceCat !== '全部' && d.category !== deviceCat) return false;
      if (!q) return true;
      const haystack = `${d.name} ${d.category} ${d.summary} ${d.coreLogic} ${d.pitfalls}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [deviceCat, search]);

  const filteredPlaybooks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return GENRE_PLAYBOOKS.filter((p) => {
      if (playbookChannel !== '全部' && p.channel !== playbookChannel) return false;
      if (!q) return true;
      const haystack = `${p.name} ${p.channel} ${p.definition} ${p.pitchFormula} ${p.risks} ${p.recommendedDevices.join(' ')}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [playbookChannel, search]);

  const filteredFusionCards = useMemo(() => {
    const q = search.trim().toLowerCase();
    return fusionCards.filter((fc) => {
      if (!q) return true;
      const haystack = `${fc.name} ${fc.summary} ${fc.pacing} ${fc.sentenceStyle} ${fc.promptDirective} ${(fc.books || []).map((b) => b.title).join(' ')}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [fusionCards, search]);

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify(`已复制「${label}」指令`, 'success');
    } catch {
      notify('复制失败，请手动选中复制。', 'error');
    }
  };

  if (!open) return null;

  const handleBatchUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    let okCount = 0;
    try {
      const fileArr = Array.from(files).slice(0, 12);
      for (const file of fileArr) {
        const text = await file.text();
        const cleaned = text.replace(/\r\n/g, '\n').trim();
        if (!cleaned) continue;
        const baseTitle = file.name.replace(/\.(txt|md)$/i, '').trim() || '未命名TXT参考';
        const wc = countWords(cleaned);
        const excerpt = cleaned.slice(0, 3800);
        const sampleForInfer = `${baseTitle} ${excerpt.slice(0, 600)}`;
        const inferredChannel = inferChannelFromGenreOrText(sampleForInfer);
        const inferredGenre = inferGenreFromText(sampleForInfer, inferredChannel);

        const card: ReferenceCard = {
          id: uid('refcard'),
          title: baseTitle.slice(0, 120),
          channel: inferredChannel,
          genre: inferredGenre,
          traits: `本地 TXT 样本导入（约 ${wc.toLocaleString('zh-CN')} 字），保留开头核心节奏与文风片段`,
          excerpt,
          structureTags: ['本地样章', inferredGenre, `${inferredChannel}参考`],
          source: 'txt',
          wordCount: wc,
          updatedAt: Date.now(),
        };
        onSaveRefCard(card);
        okCount++;
      }
      if (okCount > 0) {
        setChannelTab('我的参考库');
        notify(`已批量导入 ${okCount} 份参考书卡（正文已按云端安全上限截取前 3,800 字）`, 'success');
      } else {
        notify('所选文件为空或无法读取。', 'info');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : '批量读取 TXT 失败', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleGenerateAiCard = async () => {
    if (!aiQuery.trim()) {
      setAiError('请输入你想参考的题材、爽点结构或流派关键词。');
      return;
    }
    setAiError('');
    setAiLoading(true);
    try {
      const res = await api.generateRefCard({
        query: aiQuery.trim(),
        channel: aiChannel,
        genre: aiGenre.trim(),
        model: defaultModel,
        thinkingLevel: defaultThinkingLevel,
      });
      const created: ReferenceCard = {
        id: uid('refcard'),
        title: res.title.trim() || aiQuery.trim().slice(0, 22),
        channel: res.channel || aiChannel,
        genre: res.genre || aiGenre.trim() || '都市脑洞',
        traits: res.traits || '',
        excerpt: res.excerpt || '',
        structureTags: Array.isArray(res.structureTags) ? res.structureTags.slice(0, 5) : [],
        source: 'ai',
        updatedAt: Date.now(),
      };
      onSaveRefCard(created);
      setAiQuery('');
      setAiGenre('');
      setShowAiForm(false);
      setChannelTab('我的参考库');
      notify(`已生成原创参考书卡「${created.title}」`, 'success');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI 生成参考卡失败');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="参考书与流派资源库"
    >
      <div className="surface-card flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <BookCopy className="h-5 w-5 text-accent" />
            <div>
              <h2 className="text-base font-bold text-[var(--text-primary)]">
                参考书与网文技法库
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                <span className="font-num">{REFERENCE_BOOK_PRESETS.length}</span> 条流派范本 ·{' '}
                <span className="font-num">{SUDUGUU_TOP30_CARDS.length}</span> 条热榜结构 ·{' '}
                <span className="font-num">{PLOT_DEVICE_CARDS.length}</span> 套剧情套路 ·{' '}
                <span className="font-num">{GENRE_PLAYBOOKS.length}</span> 份立项手册 ·{' '}
                <span className="font-num">{fusionCards.length}</span> 张风格卡 ·{' '}
                <span className="font-num">{userRefCards.length}</span> 张个人书卡
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={uploading}
              onClick={() => batchInputRef.current?.click()}
              className="focus-accent inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-muted)] whitespace-nowrap"
            >
              {uploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileUp className="h-3.5 w-3.5 text-accent" />
              )}
              批量导入 TXT
            </button>
            <input
              ref={batchInputRef}
              type="file"
              accept=".txt,.md,text/plain"
              multiple
              className="hidden"
              onChange={(e) => {
                handleBatchUpload(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => setShowAiForm((v) => !v)}
              className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium whitespace-nowrap"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {showAiForm ? '收起 AI 生成' : 'AI 一键生成参考卡'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
              aria-label="关闭"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* AI Generator Drawer */}
        {showAiForm && (
          <div className="border-b border-[var(--border)] bg-[var(--surface-muted)]/50 px-6 py-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-[var(--text-primary)]">
                AI 提炼原创结构参考卡（只抽象爽点公式与叙事技法，不抄袭受版权保护文本）
              </p>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <input
                type="text"
                value={aiQuery}
                onChange={(e) => setAiQuery(e.target.value)}
                placeholder="输入你想拆解的流派方向，如：低成本规则求生+反差喜剧、先婚后爱职场拉扯"
                className="focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs sm:col-span-6"
              />
              <select
                value={aiChannel}
                onChange={(e) => setAiChannel(e.target.value as '男频' | '女频' | '通用')}
                className="focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-2 text-xs sm:col-span-2"
              >
                <option value="通用">通用频道</option>
                <option value="男频">男频</option>
                <option value="女频">女频</option>
              </select>
              <input
                type="text"
                value={aiGenre}
                onChange={(e) => setAiGenre(e.target.value)}
                placeholder="赛道（选填，如悬疑脑洞）"
                className="focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs sm:col-span-2"
              />
              <button
                type="button"
                disabled={aiLoading}
                onClick={handleGenerateAiCard}
                className="btn-accent inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold sm:col-span-2 whitespace-nowrap"
              >
                {aiLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                {aiLoading ? '生成中…' : '立即生成'}
              </button>
            </div>
            {aiError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{aiError}</p>
            )}
          </div>
        )}

        {/* Top View Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface-muted)]/35 px-6 py-2.5">
          <div className="inline-flex flex-wrap rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-0.5">
            {(
              [
                { id: 'refs', label: '参考书卡', count: allCards.length, icon: BookCopy },
                { id: 'devices', label: '套路与微技巧', count: PLOT_DEVICE_CARDS.length, icon: Layers },
                { id: 'playbooks', label: '流派立项手册', count: GENRE_PLAYBOOKS.length, icon: Compass },
                { id: 'fusion_cards', label: '风格融合卡', count: fusionCards.length, icon: Flame },
              ] as const
            ).map(({ id, label, count, icon: Icon }) => {
              const active = libraryView === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setLibraryView(id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-accent-soft text-accent font-semibold'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                  <span className="font-num opacity-70">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                libraryView === 'refs'
                  ? '搜索标题、赛道或结构标签…'
                  : libraryView === 'devices'
                    ? '搜索套路名、核心逻辑或避坑…'
                    : libraryView === 'fusion_cards'
                      ? '搜索融合卡名、叙事节奏或来源…'
                      : '搜索流派、卖点公式或风险…'
              }
              className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] py-1.5 pl-8 pr-3 text-xs"
            />
          </div>
        </div>

        {/* Sub-Filter Bar */}
        <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border)] px-6 py-2.5">
          {libraryView === 'refs' && (
            <div className="w-full space-y-2">
              <div className="flex flex-wrap items-center gap-1">
                {(['全部', '速读谷热榜', '男频', '女频', '通用', '我的参考库'] as ChannelTab[]).map((tab) => {
                  const active = channelTab === tab;
                  const count =
                    tab === '我的参考库'
                      ? userRefCards.length
                      : tab === '速读谷热榜'
                        ? SUDUGUU_TOP30_CARDS.length
                        : tab === '全部'
                          ? allCards.length
                          : allCards.filter((c) => c.channel === tab).length;
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setChannelTab(tab)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? 'bg-accent-soft text-accent font-semibold'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                      }`}
                    >
                      {tab}
                      <span className="font-num ml-1 opacity-70">{count}</span>
                    </button>
                  );
                })}
              </div>

              {channelTab === '速读谷热榜' && (
                <div className="flex flex-wrap items-center gap-1 border-t border-[var(--border)] pt-2">
                  {SUDUGUU_CATEGORIES.map((cat) => {
                    const active = suduguuCat === cat;
                    const count =
                      cat === '全部'
                        ? SUDUGUU_TOP30_CARDS.length
                        : SUDUGUU_TOP30_CARDS.filter((c) => c.originalCategory === cat).length;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setSuduguuCat(cat)}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                          active
                            ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] font-semibold border border-[var(--border-strong)]'
                            : 'text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {cat === '全部' ? '全部分类' : cat.replace('小说', '')}
                        <span className="font-num ml-1 opacity-75">{count}</span>
                      </button>
                    );
                  })}
                  <span className="ml-auto text-[11px] text-[var(--text-muted)]">
                    仅收录公开榜单信息与原创结构拆解，不含小说正文
                  </span>
                </div>
              )}
            </div>
          )}

          {libraryView === 'devices' &&
            PLOT_DEVICE_CATEGORIES.map((cat) => {
              const active = deviceCat === cat;
              const count =
                cat === '全部'
                  ? PLOT_DEVICE_CARDS.length
                  : PLOT_DEVICE_CARDS.filter((d) => d.category === cat).length;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setDeviceCat(cat)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-accent-soft text-accent font-semibold'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  {cat}
                  <span className="font-num ml-1 opacity-70">{count}</span>
                </button>
              );
            })}

          {libraryView === 'playbooks' &&
            (['全部', '男频', '通用'] as PlaybookChannel[]).map((ch) => {
              const active = playbookChannel === ch;
              const count =
                ch === '全部'
                  ? GENRE_PLAYBOOKS.length
                  : GENRE_PLAYBOOKS.filter((p) => p.channel === ch).length;
              return (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setPlaybookChannel(ch)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-accent-soft text-accent font-semibold'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                  }`}
                >
                  {ch}
                  <span className="font-num ml-1 opacity-70">{count}</span>
                </button>
              );
            })}
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {libraryView === 'refs' &&
            (filteredCards.length === 0 ? (
              <div className="py-16 text-center space-y-2">
                <p className="text-sm font-medium text-[var(--text-secondary)]">
                  {channelTab === '我的参考库' ? '你的个人参考库还是空的' : '未找到匹配的参考卡'}
                </p>
                <p className="text-xs text-[var(--text-muted)]">
                  {channelTab === '我的参考库'
                    ? '点击右上角“批量导入 TXT”上传自有样章，或使用“AI 一键生成参考卡”沉淀原创流派。'
                    : '请调整频道筛选或搜索关键词。'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
                {filteredCards.map((card) => (
                  <div
                    key={card.id}
                    className="flex flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 transition-colors hover:border-[var(--border-strong)]"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2 text-[11px]">
                        <p className="font-medium text-accent">
                          {card.rank ? (
                            <span className="font-num mr-1 font-semibold">
                              #{String(card.rank).padStart(2, '0')}
                            </span>
                          ) : null}
                          {card.originalCategory ? `${card.originalCategory.replace('小说', '')} · ` : ''}
                          {card.channel} · {card.genre}
                        </p>
                        <span className="shrink-0 text-[var(--text-muted)]">
                          {card.sourceGroup === 'suduguu_top30'
                            ? card.serialStatus || '热榜结构'
                            : SOURCE_LABEL[card.source]}
                        </span>
                      </div>
                      <h3 className="text-sm font-bold leading-snug text-[var(--text-primary)]">
                        {card.title}
                      </h3>
                      {card.authorRef && (
                        <p className="text-[11px] text-[var(--text-muted)]">
                          作者参考：{card.authorRef}
                        </p>
                      )}
                      <p className="line-clamp-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                        {card.traits}
                      </p>
                      <p className="line-clamp-3 rounded-lg bg-[var(--surface-muted)]/60 p-2.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                        {card.excerpt}
                      </p>
                      {card.structureTags && card.structureTags.length > 0 && (
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          {card.structureTags.join(' · ')}
                        </p>
                      )}
                    </div>

                    <div className="mt-3 flex items-center justify-between border-t border-[var(--border)] pt-2.5 text-[11px]">
                      <span className="font-num text-[var(--text-muted)]">
                        {card.wordCount
                          ? `原稿约 ${card.wordCount.toLocaleString('zh-CN')} 字`
                          : card.sourceGroup === 'suduguu_top30'
                            ? `速读谷热榜 · 原创拆解`
                            : '结构公式卡'}
                      </span>
                      <div className="flex items-center gap-2">
                        {card.source !== 'builtin' && (
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteRefCard(card.id);
                              notify(`已移除参考书卡「${card.title}」`, 'info');
                            }}
                            className="text-[var(--text-muted)] hover:text-rose-500"
                            aria-label="删除参考书卡"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {onPickCard && (
                          <button
                            type="button"
                            onClick={() => {
                              onPickCard(card);
                              if (pickerMode) onClose();
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-accent-soft px-2.5 py-1 font-semibold text-accent hover:opacity-90"
                          >
                            <Check className="h-3 w-3" />
                            投入参考
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ))}

          {libraryView === 'devices' &&
            (filteredDevices.length === 0 ? (
              <div className="py-16 text-center text-xs text-[var(--text-muted)]">
                未找到匹配的套路或微技巧，请调整筛选词。
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 lg:grid-cols-3">
                {filteredDevices.map((dev) => {
                  const targetSkillId = `skill-${dev.id}`;
                  const alreadySaved = savedSkillIds.includes(targetSkillId);
                  return (
                    <div
                      key={dev.id}
                      className="flex flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 transition-colors hover:border-[var(--border-strong)]"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-medium text-accent">{dev.category}</span>
                          <span className="text-[var(--text-muted)]">
                            阶段：{SKILL_STAGE_LABELS[dev.stage]}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold leading-snug text-[var(--text-primary)]">
                          {dev.name}
                        </h3>
                        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                          {dev.summary}
                        </p>
                        <div className="space-y-1.5 rounded-lg bg-[var(--surface-muted)]/60 p-2.5 text-[11px] leading-relaxed">
                          <p className="text-[var(--text-primary)]">
                            <span className="font-semibold">核心逻辑：</span>
                            {dev.coreLogic}
                          </p>
                          <p className="text-[var(--text-muted)]">
                            <span className="font-semibold text-[var(--text-secondary)]">避坑：</span>
                            {dev.pitfalls}
                          </p>
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => handleCopyText(dev.promptSnippet, dev.name)}
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] px-2.5 py-1 font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                        >
                          <Copy className="h-3 w-3" />
                          复制指令
                        </button>
                        {onSaveCustomSkill && (
                          <button
                            type="button"
                            onClick={() => {
                              const skill = plotDeviceToSkill(dev);
                              onSaveCustomSkill(skill);
                              if (!alreadySaved && onMountSkill) onMountSkill(skill.id);
                              notify(
                                alreadySaved
                                  ? `已更新写作 Skill「${dev.name}」`
                                  : `已存为写作 Skill「${dev.name}」并尝试挂载`,
                                'success'
                              );
                            }}
                            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-semibold ${
                              alreadySaved
                                ? 'tint-ok border'
                                : 'bg-accent-soft text-accent hover:opacity-90'
                            }`}
                          >
                            {alreadySaved ? (
                              <>
                                <Check className="h-3 w-3" />
                                已存为 Skill
                              </>
                            ) : (
                              <>
                                <Plus className="h-3 w-3" />
                                存为 Skill 并挂载
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}

          {libraryView === 'playbooks' &&
            (filteredPlaybooks.length === 0 ? (
              <div className="py-16 text-center text-xs text-[var(--text-muted)]">
                未找到匹配的流派立项手册，请调整筛选词。
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                {filteredPlaybooks.map((pb) => {
                  const fullSnippet = `【${pb.name}立项框架】\n一句话卖点：${pb.pitchFormula}\n前三章：${pb.firstThreeChapters}\n长线：${pb.longArc}\n避坑：${pb.risks}`;
                  return (
                    <div
                      key={pb.id}
                      className="flex flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 transition-colors hover:border-[var(--border-strong)]"
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-[11px] font-medium text-accent">{pb.channel}</p>
                            <h3 className="text-sm font-bold text-[var(--text-primary)]">
                              {pb.name}
                            </h3>
                          </div>
                        </div>
                        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                          {pb.definition}
                        </p>
                        <div className="space-y-1.5 rounded-lg bg-[var(--surface-muted)]/60 p-3 text-[11px] leading-relaxed">
                          <p className="text-[var(--text-primary)]">
                            <span className="font-semibold">一句话卖点：</span>
                            {pb.pitchFormula}
                          </p>
                          <p className="text-[var(--text-secondary)]">
                            <span className="font-semibold text-[var(--text-primary)]">前三章：</span>
                            {pb.firstThreeChapters}
                          </p>
                          <p className="text-[var(--text-secondary)]">
                            <span className="font-semibold text-[var(--text-primary)]">长线推进：</span>
                            {pb.longArc}
                          </p>
                          <p className="text-[var(--text-muted)]">
                            <span className="font-semibold text-[var(--text-secondary)]">常见风险：</span>
                            {pb.risks}
                          </p>
                        </div>
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          搭配套路：{pb.recommendedDevices.join(' · ')}
                        </p>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => handleCopyText(fullSnippet, `${pb.name}立项框架`)}
                          className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] px-2.5 py-1 font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                        >
                          <Copy className="h-3 w-3" />
                          复制立项公式
                        </button>
                        {onPickCard && (
                          <button
                            type="button"
                            onClick={() => {
                              onPickCard(playbookToRefCard(pb));
                              if (pickerMode) onClose();
                            }}
                            className="inline-flex items-center gap-1 rounded-md bg-accent-soft px-2.5 py-1 font-semibold text-accent hover:opacity-90"
                          >
                            <Check className="h-3 w-3" />
                            投入参考
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}

          {libraryView === 'fusion_cards' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/40 px-4 py-3 text-xs">
                <p className="text-[var(--text-secondary)]">
                  风格融合卡用于跨作品复用 6 维叙事配方与禁词；可通过「作品信息 → 文风蒸馏」或「创作向导 → 炼字熔炉」沉淀生成。
                </p>
                {onLaunchWithFusionCard && (
                  <button
                    type="button"
                    onClick={onLaunchWithFusionCard}
                    className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    <Flame className="h-3.5 w-3.5" />
                    打开炼字熔炉融合 / 立项
                  </button>
                )}
              </div>

              {filteredFusionCards.length === 0 ? (
                <div className="py-14 text-center text-xs text-[var(--text-muted)]">
                  暂无保存的风格融合卡，请前往「创作向导 → 炼字熔炉」混搭生成或使用「文风蒸馏」沉淀。
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {filteredFusionCards.map((fc) => {
                    const isEditing = editingFusionId === fc.id;
                    return (
                      <div
                        key={fc.id}
                        className="flex flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 space-y-3"
                      >
                        <div className="space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <h3 className="text-sm font-bold text-[var(--text-primary)]">{fc.name}</h3>
                              <p className="mt-0.5 text-[11px] text-accent">
                                {(fc.books || []).map((b) => `${b.title}(${b.weight}%)`).join(' + ')}
                              </p>
                            </div>
                            {onDeleteFusionCard && (
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteFusionCard(fc.id);
                                  notify(`已删除风格卡「${fc.name}」`, 'info');
                                }}
                                className="rounded p-1 text-[var(--text-muted)] hover:text-rose-500"
                                title="删除风格卡"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>

                          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{fc.summary}</p>

                          <div className="grid grid-cols-1 gap-1.5 rounded-lg bg-[var(--surface-muted)]/60 p-2.5 text-[11px] sm:grid-cols-2">
                            <p><strong className="text-[var(--text-primary)]">叙事节奏：</strong>{fc.pacing}</p>
                            <p><strong className="text-[var(--text-primary)]">句式呼吸：</strong>{fc.sentenceStyle}</p>
                            <p><strong className="text-[var(--text-primary)]">情绪钩子：</strong>{fc.emotionalHook}</p>
                            <p><strong className="text-[var(--text-primary)]">冲突张力：</strong>{fc.conflictPattern}</p>
                          </div>

                          {isEditing ? (
                            <div className="space-y-1.5">
                              <textarea
                                rows={3}
                                value={editingDirectiveText}
                                onChange={(e) => setEditingDirectiveText(e.target.value)}
                                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] p-2 text-xs leading-relaxed"
                              />
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingFusionId(null)}
                                  className="rounded border border-[var(--border)] px-2.5 py-1 text-[11px] text-[var(--text-muted)]"
                                >
                                  取消
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onUpdateFusionCard?.({
                                      ...fc,
                                      promptDirective: editingDirectiveText.trim(),
                                      updatedAt: Date.now(),
                                    });
                                    setEditingFusionId(null);
                                    notify('已更新风格指令', 'success');
                                  }}
                                  className="btn-accent rounded px-3 py-1 text-[11px] font-semibold"
                                >
                                  保存修改
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-[11px] text-[var(--text-secondary)]">
                              <span className="font-semibold text-[var(--text-primary)]">正文约束指令：</span>
                              {fc.promptDirective}
                            </div>
                          )}

                          {fc.bannedCliches.length > 0 && (
                            <p className="text-[11px] text-[var(--text-muted)]">
                              联动禁用套话：{fc.bannedCliches.join(' · ')}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => handleCopyText(fc.promptDirective, fc.name)}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-strong)] px-2.5 py-1 font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                          >
                            <Copy className="h-3 w-3" />
                            复制约束指令
                          </button>
                          {onUpdateFusionCard && !isEditing && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingFusionId(fc.id);
                                setEditingDirectiveText(fc.promptDirective);
                              }}
                              className="rounded-md bg-accent-soft px-2.5 py-1 font-semibold text-accent hover:opacity-90"
                            >
                              编辑文风指令
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
