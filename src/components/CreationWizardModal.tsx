import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookCopy,
  Check,
  Edit3,
  FileUp,
  Flame,
  Loader2,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { formatModelOptionLabel, resolveSceneModelChoice } from '../modelRouting';
import {
  addBookToSelectionList,
  buildNovelFromPitch,
  buildStyleFusionCardFromPitch,
  filterReferenceCards,
  mergeCombinedReferenceCards,
} from '../services/creationWizardService';
import { OFFICIAL_WRITING_SKILLS } from '../skills';
import {
  FREE_MODEL_OPTIONS,
  FreeModelId,
  Novel,
  PLATFORM_OPTIONS,
  ProjectPitch,
  ReferenceBook,
  ReferenceCard,
  SceneModelRoutingConfig,
  SkillRecommendationResult,
  StyleFusionCard,
  THINKING_LEVEL_OPTIONS,
  ThinkingLevelOption,
  WIZARD_MAIN_GENRES,
  WIZARD_SUB_GENRES,
  WIZARD_TAG_GROUPS,
  WORK_MODE_OPTIONS,
  WorkMode,
  WizardCard,
  WritingSkill,
  getModelMeta,
  normalizeThinkingLevel,
} from '../types';
import { ReferenceLibraryModal } from './ReferenceLibraryModal';
import { SkillMountBar } from './SkillMountBar';

interface CreationWizardModalProps {
  open: boolean;
  initialView?: 'hub' | 'sparks' | 'imitation' | 'import' | 'furnace';
  defaultModel: FreeModelId;
  defaultThinkingLevel?: ThinkingLevelOption;
  sceneRouting?: SceneModelRoutingConfig;
  agentarAvailable?: boolean;
  skills?: WritingSkill[];
  onOpenSkillLibrary?: (focusSkillId?: string) => void;
  onResetSkillToDefault?: (skillId: string) => void;
  fusionCards?: StyleFusionCard[];
  onDeleteFusionCard?: (id: string) => void;
  userRefCards?: ReferenceCard[];
  onSaveRefCard?: (card: ReferenceCard) => void;
  onDeleteRefCard?: (id: string) => void;
  onClose: () => void;
  onCreateNovel: (novel: Novel) => void;
  onSaveFusionCard?: (card: StyleFusionCard) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

type WizardView = 'hub' | 'sparks' | 'imitation' | 'import' | 'furnace' | 'pitch';

export function CreationWizardModal({
  open,
  initialView = 'hub',
  defaultModel,
  defaultThinkingLevel = 'auto',
  sceneRouting,
  agentarAvailable = true,
  skills = OFFICIAL_WRITING_SKILLS,
  onOpenSkillLibrary,
  onResetSkillToDefault,
  fusionCards = [],
  onDeleteFusionCard,
  userRefCards = [],
  onSaveRefCard,
  onDeleteRefCard,
  onClose,
  onCreateNovel,
  onSaveFusionCard,
  notify,
}: CreationWizardModalProps) {
  const [view, setView] = useState<WizardView>(initialView);
  const [userPickedModel, setUserPickedModel] = useState(false);
  const [model, setModel] = useState<FreeModelId>(defaultModel);
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevelOption>(() =>
    normalizeThinkingLevel(defaultModel, defaultThinkingLevel)
  );
  const [wizardSkillIds, setWizardSkillIds] = useState<string[]>([]);
  const [wizardSkillRec, setWizardSkillRec] = useState<SkillRecommendationResult | null>(null);
  const [wizardSkillRecLoading, setWizardSkillRecLoading] = useState(false);
  const [workMode, setWorkMode] = useState<WorkMode>('long_novel');
  const [targetWordCountWan, setTargetWordCountWan] = useState(100);
  const [platform, setPlatform] = useState<string>('番茄爽文');
  const [preferenceNote, setPreferenceNote] = useState('');
  const [showPref, setShowPref] = useState(false);

  // Sparks 5-step state
  const [sparksStep, setSparksStep] = useState<1 | 2 | 3 | 4>(1);
  const [channel, setChannel] = useState<'男频' | '女频'>('男频');
  const [genre, setGenre] = useState<string>('悬疑脑洞');
  const [subGenre, setSubGenre] = useState<string>('规则怪谈');
  const [customSubGenre, setCustomSubGenre] = useState('');
  const [tags, setTags] = useState<string[]>(['推理', '反转', '快节奏']);
  const [customTagInput, setCustomTagInput] = useState('');

  const [cardsLoading, setCardsLoading] = useState(false);
  const [cardsLeadIn, setCardsLeadIn] = useState('');
  const [worldviewCards, setWorldviewCards] = useState<WizardCard[]>([]);
  const [protagonistCards, setProtagonistCards] = useState<WizardCard[]>([]);
  const [gfCards, setGfCards] = useState<WizardCard[]>([]);
  const [selectedWorldview, setSelectedWorldview] = useState<WizardCard | null>(null);
  const [selectedProtagonist, setSelectedProtagonist] = useState<WizardCard | null>(null);
  const [selectedGf, setSelectedGf] = useState<WizardCard | null>(null);
  const [editingCardIdx, setEditingCardIdx] = useState<number | null>(null);
  const [customAnswer, setCustomAnswer] = useState('');

  // Imitation & Furnace book slots
  const [refTab, setRefTab] = useState<'preset' | 'paste' | 'upload'>('preset');
  const [refSearch, setRefSearch] = useState('');
  const [refCategory, setRefCategory] = useState('全部');
  const [refLibOpen, setRefLibOpen] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteTraits, setPasteTraits] = useState('');
  const [pasteExcerpt, setPasteExcerpt] = useState('');
  const [selectedBooks, setSelectedBooks] = useState<ReferenceBook[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Smart import state
  const [importTitle, setImportTitle] = useState('');
  const [importGenre, setImportGenre] = useState('');
  const [importRawText, setImportRawText] = useState('');

  // Pitch generation & editable pitch state
  const [pitchSourceMode, setPitchSourceMode] = useState<'wizard' | 'imitation' | 'import' | 'furnace'>('wizard');
  const [pitchLoading, setPitchLoading] = useState(false);
  const [pitch, setPitch] = useState<ProjectPitch | null>(null);
  const [chosenTitle, setChosenTitle] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const lightChoice = useMemo(
    () =>
      resolveSceneModelChoice(
        sceneRouting,
        'light_utility',
        defaultModel,
        defaultThinkingLevel,
        agentarAvailable
      ),
    [sceneRouting, defaultModel, defaultThinkingLevel, agentarAvailable]
  );

  const worldOutlineChoice = useMemo(
    () =>
      resolveSceneModelChoice(
        sceneRouting,
        'world_outline',
        defaultModel,
        defaultThinkingLevel,
        agentarAvailable
      ),
    [sceneRouting, defaultModel, defaultThinkingLevel, agentarAvailable]
  );

  const activeSceneChoice =
    view === 'sparks' && sparksStep < 4 ? lightChoice : worldOutlineChoice;

  useEffect(() => {
    if (!open || userPickedModel) return;
    setModel(activeSceneChoice.model);
    setThinkingLevel(activeSceneChoice.thinkingLevel);
  }, [open, userPickedModel, activeSceneChoice.model, activeSceneChoice.thinkingLevel]);

  const totalFurnaceWeight = useMemo(
    () => selectedBooks.reduce((s, b) => s + Math.max(1, Number(b.weight || 1)), 0) || 1,
    [selectedBooks]
  );

  if (!open) return null;

  const toggleWizardSkill = (skillId: string) => {
    setWizardSkillIds((prev) =>
      prev.includes(skillId) ? prev.filter((id) => id !== skillId) : [...prev, skillId]
    );
  };

  const mountedWizardSkills = skills
    .filter((s) => wizardSkillIds.includes(s.id))
    .map((s) => ({ name: s.name, instruction: s.instruction }));

  const handleRecommendWizardSkills = async () => {
    setWizardSkillRecLoading(true);
    try {
      const res = await api.recommendSkills({
        taskType: 'worldview_setup',
        model: lightChoice.model,
        novel: {
          title: importTitle.trim() || `${channel} · ${genre}`,
          categoryLine: `${channel} · ${genre}${effectiveSubGenre ? ` · ${effectiveSubGenre}` : ''}`,
          platform,
          coreConflict:
            preferenceNote.trim() ||
            importRawText.slice(0, 600) ||
            selectedBooks.map((b) => `${b.title}：${b.traits}`).join('；'),
          synopsis: selectedWorldview?.description || pasteTraits || '',
        },
        skills: skills.map((s) => ({
          id: s.id,
          name: s.name,
          stage: s.stage,
          description: s.description,
          isFusionMaster: s.isFusionMaster,
          genreScope: s.genreScope,
        })),
        currentlyMountedIds: wizardSkillIds,
      });
      setWizardSkillRec(res);
      if (res.recommendedSkillIds.length > 0) {
        setWizardSkillIds(res.recommendedSkillIds);
        notify(`已为立项推荐 ${res.recommendedSkillIds.length} 枚设定 Skill`, 'success');
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : '立项 Skill 推荐失败', 'error');
    } finally {
      setWizardSkillRecLoading(false);
    }
  };

  const effectiveSubGenre = customSubGenre.trim() || subGenre;

  const toggleTag = (t: string) => {
    setTags((prev) =>
      prev.includes(t) ? prev.filter((x) => x !== t) : prev.length < 10 ? [...prev, t] : prev
    );
  };

  const addCustomTags = () => {
    const parts = customTagInput
      .split(/[，,、\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!parts.length) return;
    setTags((prev) => Array.from(new Set([...prev, ...parts])).slice(0, 12));
    setCustomTagInput('');
  };

  const fetchCardsForStep = async (
    step: 'worldview' | 'protagonist' | 'goldenFinger',
    hint = ''
  ) => {
    setErrorMsg('');
    setCardsLoading(true);
    setEditingCardIdx(null);
    try {
      const res = await api.wizardCards({
        step,
        model: userPickedModel ? model : lightChoice.model,
        thinkingLevel: userPickedModel ? thinkingLevel : lightChoice.thinkingLevel,
        channel,
        genre,
        subGenre: effectiveSubGenre,
        tags,
        selectedWorldview: step === 'worldview' ? null : selectedWorldview,
        selectedProtagonist: step === 'goldenFinger' ? selectedProtagonist : null,
        customHint: hint,
        mountedSkills: mountedWizardSkills,
      });
      setCardsLeadIn(res.leadIn || '');
      if (step === 'worldview') {
        setWorldviewCards(res.cards || []);
      } else if (step === 'protagonist') {
        setProtagonistCards(res.cards || []);
      } else {
        setGfCards(res.cards || []);
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : '抽卡生成失败');
    } finally {
      setCardsLoading(false);
    }
  };

  const generateFinalPitch = async (
    mode: 'wizard' | 'imitation' | 'import' | 'furnace',
    overrides?: { goldenFingerCard?: WizardCard | null }
  ) => {
    setErrorMsg('');
    setPitchSourceMode(mode);
    setPitchLoading(true);
    try {
      const pitchModel = userPickedModel ? model : worldOutlineChoice.model;
      const pitchThinking = userPickedModel ? thinkingLevel : worldOutlineChoice.thinkingLevel;
      const res = await api.generatePitch({
        mode,
        model: pitchModel,
        thinkingLevel: pitchThinking,
        targetWordCountWan,
        platform,
        preferenceNote: preferenceNote.trim(),
        channel,
        genre,
        subGenre: effectiveSubGenre,
        tags,
        worldview: selectedWorldview,
        protagonist: selectedProtagonist,
        goldenFinger: overrides?.goldenFingerCard ?? selectedGf,
        books: selectedBooks.map((b) => ({
          title: b.title,
          genre: b.genre,
          isPrimary: b.isPrimary,
          weight: b.weight,
          traits: b.traits,
          excerpt: b.excerpt,
        })),
        importTitle: importTitle.trim(),
        importGenre: importGenre.trim(),
        rawText: importRawText.trim(),
        mountedSkills: mountedWizardSkills,
      });
      setPitch(res);
      setChosenTitle(res.titles?.[0] || importTitle.trim() || '未命名新书');
      setView('pitch');
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : '生成立项书失败');
    } finally {
      setPitchLoading(false);
    }
  };

  const handleUploadTxt = (file?: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const txt = String(reader.result || '').slice(0, 6000);
      setPasteTitle(file.name.replace(/\.txt$/i, ''));
      setPasteExcerpt(txt);
      setRefTab('paste');
      notify(`已载入《${file.name}》前 ${txt.length} 字符`, 'info');
    };
    reader.readAsText(file, 'utf-8');
  };

  const addBookToSelection = (book: Omit<ReferenceBook, 'id'>, maxCount: number) => {
    setSelectedBooks((prev) =>
      addBookToSelectionList(prev, book, maxCount, (limit) =>
        notify(`最多选择 ${limit} 本参考书`, 'info')
      )
    );
  };

  const handleCommitToStudio = () => {
    if (!pitch) return;
    const now = Date.now();
    let linkedFusionId: string | null = null;

    if (pitchSourceMode === 'furnace' && selectedBooks.length > 0 && onSaveFusionCard) {
      const card = buildStyleFusionCardFromPitch({
        chosenTitle,
        books: selectedBooks,
        pitch,
        now,
      });
      onSaveFusionCard(card);
      linkedFusionId = card.id;
    }

    const novel = buildNovelFromPitch({
      chosenTitle,
      workMode,
      channel,
      genre,
      effectiveSubGenre,
      targetWordCountWan,
      platform,
      tags,
      linkedFusionId,
      pitch,
      now,
    });

    onCreateNovel(novel);
    notify(`《${novel.title}》已写入创作台`, 'success');
    onClose();
  };

  const currentSparksCards =
    sparksStep === 2 ? worldviewCards : sparksStep === 3 ? protagonistCards : gfCards;
  const currentSelectedCard =
    sparksStep === 2 ? selectedWorldview : sparksStep === 3 ? selectedProtagonist : selectedGf;

  const progressPct =
    view === 'hub'
      ? 10
      : view === 'pitch'
        ? 100
        : view === 'sparks'
          ? sparksStep * 20
          : 55;

  const combinedRefCards = mergeCombinedReferenceCards(userRefCards);
  const filteredPresets = filterReferenceCards(combinedRefCards, refCategory, refSearch);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="墨枢创作向导"
    >
      <div className="surface-card flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl shadow-2xl">
        {/* Top Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-6 py-4">
          <div className="flex items-center gap-3">
            {view !== 'hub' && (
              <button
                type="button"
                onClick={() => {
                  setErrorMsg('');
                  if (view === 'sparks' && sparksStep > 1) {
                    setSparksStep((s) => (s - 1) as 1 | 2 | 3 | 4);
                  } else if (view === 'pitch') {
                    setView(pitchSourceMode === 'wizard' ? 'sparks' : pitchSourceMode);
                  } else {
                    setView('hub');
                  }
                }}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                aria-label="返回上一步"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-[var(--text-primary)]">
                <Sparkles className="h-4 w-4 text-accent" />
                {view === 'hub' && '创作向导'}
                {view === 'sparks' && '灵感火花向导 · 九宫格抽卡'}
                {view === 'imitation' && '爆款仿写参考选择'}
                {view === 'import' && '智能导入立项'}
                {view === 'furnace' && '炼字熔炉 · 多书权重融合'}
                {view === 'pitch' && '确认立项书编辑台'}
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                {view === 'hub' && '选择你的创作起点：零灵感抽卡、单本拆书仿写、杂乱想法整理，或 1–3 本熔炉混搭'}
                {view === 'sparks' && '选择赛道 → 世界观 → 主角人设 → 金手指 → 生成立项书'}
                {view === 'imitation' && '选择参考范本或粘贴正文 / 上传 TXT → 拆解结构 → 生成原创立项书'}
                {view === 'import' && '粘贴已有故事梗概、设定或聊天记录，AI 自动整理补全'}
                {view === 'furnace' && '投入 1–3 本参考书 → 拖动权重调整比例 → 融合生成新书立项书'}
                {view === 'pitch' && '可自由修改书名、简介、人设、世界规则后再写入创作台'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={model}
              onChange={(e) => {
                const nextModel = e.target.value as FreeModelId;
                setUserPickedModel(true);
                setModel(nextModel);
                setThinkingLevel((prev) => normalizeThinkingLevel(nextModel, prev));
              }}
              className="focus-accent max-w-[240px] rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)]"
              aria-label="选择免费 AI 模型"
            >
              {FREE_MODEL_OPTIONS.map((m) => (
                <option key={m.id} value={m.id}>
                  {formatModelOptionLabel(m.id, activeSceneChoice.recommendedModel)}
                </option>
              ))}
            </select>
            <select
              value={thinkingLevel}
              onChange={(e) =>
                setThinkingLevel(
                  normalizeThinkingLevel(model, e.target.value as ThinkingLevelOption)
                )
              }
              disabled={getModelMeta(model).supportedThinkingLevels.length <= 1}
              className="focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2 py-1.5 text-xs font-medium text-[var(--text-primary)] disabled:opacity-60"
              aria-label="选择思考档位"
              title="按当前模型自动灰显不支持的思考档位"
            >
              {THINKING_LEVEL_OPTIONS.map((opt) => {
                const supported = getModelMeta(model).supportedThinkingLevels.includes(opt.id);
                return (
                  <option key={opt.id} value={opt.id} disabled={!supported}>
                    思考:{opt.shortLabel}{!supported ? '(不支持)' : ''}
                  </option>
                );
              })}
            </select>
            <div className="hidden items-center gap-2 text-xs text-[var(--text-muted)] sm:flex">
              <span>进度</span>
              <div className="h-1.5 w-20 overflow-hidden rounded-full bg-[var(--surface-muted)]">
                <div
                  className="h-full transition-all"
                  style={{ width: `${progressPct}%`, backgroundColor: 'var(--primary)' }}
                />
              </div>
              <span className="font-num font-semibold text-[var(--text-primary)]">{progressPct}%</span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
              aria-label="关闭窗口"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {errorMsg && (
            <div className="tint-danger rounded-xl border px-4 py-3 text-xs leading-relaxed">
              {errorMsg}
            </div>
          )}

          {/* VIEW 0: 4-PATH CREATION HUB */}
          {view === 'hub' && (
            <div className="space-y-5">
              {/* WorkMode + target word count + platform */}
              <div className="surface-card space-y-4 rounded-xl p-4">
                <div className="flex flex-col gap-3 border-b border-[var(--border)] pb-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">选择体裁工作空间</p>
                    <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                      {WORK_MODE_OPTIONS.find((w) => w.id === workMode)?.description}
                    </p>
                  </div>
                  <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-[var(--surface-muted)] p-1">
                    {WORK_MODE_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setWorkMode(opt.id);
                          setPlatform(opt.defaultPlatform);
                          setTargetWordCountWan(opt.defaultTargetWordCountWan);
                        }}
                        className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                          workMode === opt.id
                            ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-xs'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">预计篇幅与目标平台</p>
                    <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                      可随时调整篇幅与平台口味，影响总纲分卷数与节奏铺垫密度
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <select
                      value={platform}
                      onChange={(e) => setPlatform(e.target.value)}
                      className="rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs font-medium"
                    >
                      {PLATFORM_OPTIONS.map((p) => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                    </select>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={0.1}
                        step={workMode === 'short_story' ? 0.1 : 1}
                        max={2000}
                        value={targetWordCountWan}
                        onChange={(e) => setTargetWordCountWan(Math.max(0.1, Number(e.target.value) || 1))}
                        className="font-num w-24 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-right text-sm font-semibold"
                      />
                      <span className="text-xs text-[var(--text-secondary)]">万字</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* 4 Path Cards */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <button
                  type="button"
                  onClick={() => {
                    setSparksStep(1);
                    setView('sparks');
                  }}
                  className="tint-ok group flex flex-col justify-between rounded-xl border p-5 text-left transition-colors hover:border-accent"
                >
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300">
                      <Sparkles className="h-5 w-5" />
                    </span>
                    <div>
                      <h3 className="text-base font-bold text-[var(--text-primary)]">灵感火花</h3>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                        还没想好写什么？通过 5 步向导与九宫格抽卡组合世界观、人设与金手指。
                      </p>
                      <p className="mt-2.5 text-[11px] text-[var(--text-muted)]">
                        题材选择 · 九宫格抽卡 · 自由组合
                      </p>
                    </div>
                  </div>
                  <div className="mt-4 flex items-center justify-between text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    <span>适合从零构思新故事</span>
                    <span className="group-hover:translate-x-0.5 transition-transform">寻找灵感 →</span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedBooks([]);
                    setView('imitation');
                  }}
                  className="group flex flex-col justify-between rounded-xl border border-indigo-200 bg-indigo-50/40 p-5 text-left transition-colors hover:border-indigo-500 dark:border-indigo-900/60 dark:bg-indigo-950/20"
                >
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300">
                      <BookCopy className="h-5 w-5" />
                    </span>
                    <div>
                      <h3 className="text-base font-bold text-[var(--text-primary)]">爆款仿写</h3>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                        选一部参考作品或粘贴样章/上传 TXT，拆解爆款结构与节奏公式生成原创立项。
                      </p>
                      <p className="mt-2.5 text-[11px] text-[var(--text-muted)]">
                        范本库 · 粘贴正文 · 上传 TXT
                      </p>
                    </div>
                  </div>
                  <div className="mt-4 flex items-center justify-between text-xs font-medium text-indigo-700 dark:text-indigo-400">
                    <span>适合已有明确参考作品</span>
                    <span className="group-hover:translate-x-0.5 transition-transform">选择参考 →</span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setView('import')}
                  className="group flex flex-col justify-between rounded-xl border border-sky-200 bg-sky-50/40 p-5 text-left transition-colors hover:border-sky-500 dark:border-sky-900/60 dark:bg-sky-950/20"
                >
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-100 text-sky-700 dark:bg-sky-900/50 dark:text-sky-300">
                      <Wand2 className="h-5 w-5" />
                    </span>
                    <div>
                      <h3 className="text-base font-bold text-[var(--text-primary)]">智能导入立项</h3>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                        已有故事梗概、备忘录或聊天记录？粘贴进来，AI 自动整理并补全缺失设定。
                      </p>
                      <p className="mt-2.5 text-[11px] text-[var(--text-muted)]">
                        粘贴想法 · 自动补全 · 整理立项书
                      </p>
                    </div>
                  </div>
                  <div className="mt-4 flex items-center justify-between text-xs font-medium text-sky-700 dark:text-sky-400">
                    <span>适合已有故事雏形</span>
                    <span className="group-hover:translate-x-0.5 transition-transform">导入想法 →</span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedBooks([]);
                    setView('furnace');
                  }}
                  className="tint-warn group flex flex-col justify-between rounded-xl border p-5 text-left transition-colors hover:border-amber-500"
                >
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300">
                      <Flame className="h-5 w-5" />
                    </span>
                    <div>
                      <h3 className="text-base font-bold text-[var(--text-primary)]">熔炉仿写</h3>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                        参考 1–3 部作品，设置主/辅参考并拖动权重滑块，跨题材融合成全新立项方案。
                      </p>
                      <p className="mt-2.5 text-[11px] text-[var(--text-muted)]">
                        多书混搭 · 权重调配 · 风格配方入库
                      </p>
                    </div>
                  </div>
                  <div className="mt-4 flex items-center justify-between text-xs font-medium text-amber-700 dark:text-amber-400">
                    <span>适合融合多部作品灵感</span>
                    <span className="group-hover:translate-x-0.5 transition-transform">开始融合 →</span>
                  </div>
                </button>
              </div>

              {/* Optional preference drawer */}
              <div className="tint-warn rounded-xl border p-4">
                <button
                  type="button"
                  onClick={() => setShowPref((s) => !s)}
                  className="flex w-full items-center justify-between text-left"
                >
                  <div>
                    <p className="text-xs font-semibold text-[var(--text-primary)]">补充创作偏好（选填）</p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      写下特定书名意向、人设雷区或故事梗概，供所有向导路径参考
                    </p>
                  </div>
                  <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
                    {showPref ? '收起' : '补充偏好'}
                  </span>
                </button>
                {showPref && (
                  <textarea
                    rows={3}
                    value={preferenceNote}
                    onChange={(e) => setPreferenceNote(e.target.value)}
                    placeholder="例如：不要无脑系统，多描写配角群像，主角偏冷静算计型……"
                    className="focus-accent mt-3 w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-2.5 text-xs"
                  />
                )}
              </div>
            </div>
          )}

          {/* VIEW 1: SPARKS 5-STEP WIZARD */}
          {view === 'sparks' && (
            <div className="space-y-5">
              {/* 5-step progress indicator */}
              <div className="surface-card rounded-xl px-5 py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  {[
                    { num: 1, label: '基本信息' },
                    { num: 2, label: '世界观' },
                    { num: 3, label: '主角人设' },
                    { num: 4, label: '金手指' },
                    { num: 5, label: '生成立项' },
                  ].map((s) => {
                    const done = sparksStep > s.num;
                    const active = sparksStep === s.num;
                    return (
                      <div key={s.num} className="flex items-center gap-2">
                        <span
                          className={`font-num flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold ${
                            active || done
                              ? 'btn-accent'
                              : 'bg-[var(--surface-muted)] text-[var(--text-muted)]'
                          }`}
                        >
                          {done ? <Check className="h-3.5 w-3.5" /> : s.num}
                        </span>
                        <span className={active ? 'font-semibold text-[var(--text-primary)]' : 'text-[var(--text-muted)]'}>
                          {s.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {sparksStep === 1 && (
                <div className="space-y-4">
                  {/* Channel */}
                  <div className="surface-card space-y-3 rounded-xl p-5">
                    <p className="text-xs font-semibold text-accent">01. 选择频道</p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {([
                        { id: '男频', desc: '热血爽感 / 升级流 / 强冲突 / 智斗破局' },
                        { id: '女频', desc: '情感张力 / 人设驱动 / 关系网 / 甜宠权谋' },
                      ] as const).map((ch) => (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => setChannel(ch.id)}
                          className={`rounded-xl border p-4 text-left transition-colors ${
                            channel === ch.id
                              ? 'border-accent bg-accent-soft'
                              : 'border-[var(--border)] hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <p className="text-sm font-bold text-[var(--text-primary)]">{ch.id}</p>
                          <p className="mt-1 text-xs text-[var(--text-muted)]">{ch.desc}</p>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Main genre + subgenre */}
                  <div className="surface-card space-y-3 rounded-xl p-5">
                    <p className="text-xs font-semibold text-accent">02. 选择主赛道与细分类型</p>
                    <div className="flex flex-wrap gap-2">
                      {WIZARD_MAIN_GENRES.map((g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => {
                            setGenre(g);
                            setSubGenre(WIZARD_SUB_GENRES[g]?.[0] || '');
                          }}
                          className={`rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                            genre === g
                              ? 'border-accent btn-accent'
                              : 'border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                          }`}
                        >
                          {g}
                        </button>
                      ))}
                    </div>

                    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/40 p-3.5 space-y-2.5">
                      <p className="text-xs font-medium text-[var(--text-secondary)]">细分类型（可选）</p>
                      {WIZARD_SUB_GENRES[genre] && (
                        <div className="flex flex-wrap gap-1.5">
                          {WIZARD_SUB_GENRES[genre].map((sg) => (
                            <button
                              key={sg}
                              type="button"
                              onClick={() => {
                                setSubGenre(sg);
                                setCustomSubGenre('');
                              }}
                              className={`rounded-md border px-2.5 py-1 text-xs whitespace-nowrap ${
                                subGenre === sg && !customSubGenre
                                  ? 'border-accent bg-accent-soft text-accent font-medium'
                                  : 'border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]'
                              }`}
                            >
                              {sg}
                            </button>
                          ))}
                        </div>
                      )}
                      <input
                        type="text"
                        value={customSubGenre}
                        onChange={(e) => setCustomSubGenre(e.target.value)}
                        placeholder="也可手动输入细分融合类型，例如：修真商战 / 规则怪谈×克苏鲁"
                        className="focus-accent w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs"
                      />
                    </div>
                  </div>

                  {/* Multi-group tags */}
                  <div className="surface-card space-y-3 rounded-xl p-5">
                    <p className="text-xs font-semibold text-accent">03. 标签偏好（可选，最多 10 项）</p>
                    <div className="space-y-2.5">
                      {WIZARD_TAG_GROUPS.map((group) => (
                        <div key={group.group} className="space-y-1.5">
                          <p className="text-[11px] font-medium text-[var(--text-muted)]">{group.group}</p>
                          <div className="flex flex-wrap gap-1.5">
                            {group.tags.map((t) => {
                              const active = tags.includes(t);
                              return (
                                <button
                                  key={t}
                                  type="button"
                                  onClick={() => toggleTag(t)}
                                  className={`rounded-md border px-2.5 py-1 text-xs whitespace-nowrap transition-colors ${
                                    active
                                      ? 'border-accent bg-accent-soft text-accent font-medium'
                                      : 'border-[var(--border)] text-[var(--text-secondary)]'
                                  }`}
                                >
                                  {t}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="flex gap-2 pt-1">
                      <input
                        type="text"
                        value={customTagInput}
                        onChange={(e) => setCustomTagInput(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && addCustomTags()}
                        placeholder="手动输入自定义标签（逗号分隔），如：年代, 群像, 单女主"
                        className="focus-accent flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={addCustomTags}
                        className="rounded-md border border-[var(--border-strong)] px-3 py-1.5 text-xs hover:bg-[var(--surface-muted)]"
                      >
                        添加
                      </button>
                    </div>

                    <p className="text-xs text-[var(--text-muted)]">
                      当前预览：{channel} · {genre}
                      {effectiveSubGenre ? ` · ${effectiveSubGenre}` : ''}
                      {tags.length ? ` · ${tags.join(' / ')}` : ''}
                    </p>
                  </div>

                  {skills.length > 0 && (
                    <SkillMountBar
                      title="立项与世界观 Skill 约束"
                      subtitle="抽卡与定稿阶段自动注入所选规则"
                      skills={skills}
                      preferredStages={['worldview', 'character', 'opening', 'outline']}
                      mountedIds={wizardSkillIds}
                      onToggle={toggleWizardSkill}
                      onSetMountedIds={setWizardSkillIds}
                      recommendation={wizardSkillRec}
                      recommendLoading={wizardSkillRecLoading}
                      onTriggerRecommend={handleRecommendWizardSkills}
                      onOpenSkillLibrary={onOpenSkillLibrary}
                      onResetSkillToDefault={onResetSkillToDefault}
                    />
                  )}
                </div>
              )}

              {/* STEP 2 / 3 / 4: 3x3 NINE-CARD DRAW */}
              {sparksStep >= 2 && (
                <div className="space-y-4">
                  {/* Context anchor banner */}
                  <div className="surface-card rounded-xl border-accent/40 p-4">
                    <p className="text-xs font-semibold text-accent">
                      已锁定：{channel} · {genre}
                      {effectiveSubGenre ? `(${effectiveSubGenre})` : ''}
                      {tags.length ? ` + ${tags.slice(0, 4).join('/')}` : ''}
                    </p>
                    <p className="mt-1 text-sm font-medium text-[var(--text-primary)]">
                      {cardsLeadIn ||
                        (sparksStep === 2
                          ? '九条世界观全部换了底层规则，挑最让你有画面感的一张！'
                          : sparksStep === 3
                            ? '世界观已定，这一步决定主角的立身身份与处事嘴脸！'
                            : '主角已就位，挑选自带代价与高天花板的金手指机制！')}
                    </p>
                    {(selectedWorldview || selectedProtagonist) && (
                      <p className="mt-2 text-xs text-[var(--text-muted)]">
                        {selectedWorldview && <span>世界观：{selectedWorldview.title}</span>}
                        {selectedWorldview && selectedProtagonist && <span aria-hidden="true"> · </span>}
                        {selectedProtagonist && <span>人设：{selectedProtagonist.title}</span>}
                      </p>
                    )}
                  </div>

                  {cardsLoading ? (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                      {Array.from({ length: 9 }).map((_, idx) => (
                        <div key={idx} className="surface-card h-44 animate-pulse rounded-xl p-4">
                          <div className="h-4 w-2/3 rounded bg-[var(--surface-muted)]" />
                          <div className="mt-3 h-3 w-full rounded bg-[var(--surface-muted)]" />
                          <div className="mt-2 h-3 w-5/6 rounded bg-[var(--surface-muted)]" />
                          <div className="mt-6 h-3 w-1/2 rounded bg-[var(--surface-muted)]" />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                      {currentSparksCards.map((card, idx) => {
                        const isSelected = currentSelectedCard?.title === card.title;
                        const isEditing = editingCardIdx === idx;
                        return (
                          <div
                            key={idx}
                            onClick={() => {
                              if (isEditing) return;
                              if (sparksStep === 2) setSelectedWorldview(card);
                              else if (sparksStep === 3) setSelectedProtagonist(card);
                              else setSelectedGf(card);
                            }}
                            className={`flex cursor-pointer flex-col justify-between rounded-xl border p-4 transition-colors ${
                              isSelected
                                ? 'border-accent bg-accent-soft/70'
                                : 'surface-card hover:border-[var(--border-strong)]'
                            }`}
                          >
                            <div>
                              <div className="flex items-start justify-between gap-2">
                                {isEditing ? (
                                  <input
                                    type="text"
                                    value={card.title}
                                    onClick={(e) => e.stopPropagation()}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      const setter =
                                        sparksStep === 2
                                          ? setWorldviewCards
                                          : sparksStep === 3
                                            ? setProtagonistCards
                                            : setGfCards;
                                      setter((prev) =>
                                        prev.map((c, i) => (i === idx ? { ...c, title: val } : c))
                                      );
                                    }}
                                    className="w-full rounded border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2 py-1 text-xs font-semibold"
                                  />
                                ) : (
                                  <h4 className="text-sm font-bold text-[var(--text-primary)]">
                                    {card.title}
                                  </h4>
                                )}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setEditingCardIdx(isEditing ? null : idx);
                                  }}
                                  className="shrink-0 rounded border border-[var(--border)] px-2 py-0.5 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                >
                                  <Edit3 className="mr-0.5 inline h-3 w-3" />
                                  {isEditing ? '完成' : '编辑'}
                                </button>
                              </div>

                              {isEditing ? (
                                <textarea
                                  rows={4}
                                  value={card.description}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    const setter =
                                      sparksStep === 2
                                        ? setWorldviewCards
                                        : sparksStep === 3
                                          ? setProtagonistCards
                                          : setGfCards;
                                    setter((prev) =>
                                      prev.map((c, i) => (i === idx ? { ...c, description: val } : c))
                                    );
                                  }}
                                  className="mt-2 w-full rounded border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-2 text-xs"
                                />
                              ) : (
                                <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                                  {card.description}
                                </p>
                              )}
                            </div>

                            <div className="mt-3 border-t border-[var(--border)] pt-2 text-[11px]">
                              <p className="font-medium text-accent">{card.axis}</p>
                              <p className="mt-0.5 text-[var(--text-muted)]">
                                {card.tags.join(' · ')}
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Redraw / custom answer bar */}
                  <div className="surface-card flex flex-col gap-2 rounded-xl p-3 sm:flex-row sm:items-center">
                    <button
                      type="button"
                      disabled={cardsLoading}
                      onClick={() => {
                        const stepKey =
                          sparksStep === 2
                            ? 'worldview'
                            : sparksStep === 3
                              ? 'protagonist'
                              : 'goldenFinger';
                        fetchCardsForStep(stepKey, customAnswer.trim());
                      }}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3.5 py-2 text-xs font-medium text-accent whitespace-nowrap hover:bg-[var(--surface-muted)]"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${cardsLoading ? 'animate-spin' : ''}`} />
                      换一批（9张）
                    </button>
                    <input
                      type="text"
                      value={customAnswer}
                      onChange={(e) => setCustomAnswer(e.target.value)}
                      placeholder="不合适？输入你的自定义想法（如：幕后黑手+马甲流），直接生成或提交选中"
                      className="focus-accent flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
                    />
                    <button
                      type="button"
                      disabled={!customAnswer.trim()}
                      onClick={() => {
                        const customCard: WizardCard = {
                          title: customAnswer.trim().slice(0, 20),
                          description: customAnswer.trim(),
                          axis: '作者自定义方向',
                          tags: ['自定义'],
                        };
                        if (sparksStep === 2) setSelectedWorldview(customCard);
                        else if (sparksStep === 3) setSelectedProtagonist(customCard);
                        else setSelectedGf(customCard);
                        notify('已应用你的自定义卡片', 'success');
                      }}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-[var(--border-strong)] px-3.5 py-2 text-xs font-medium whitespace-nowrap disabled:opacity-40"
                    >
                      <Send className="h-3.5 w-3.5" />
                      直接选用
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* VIEW 2 & 4: IMITATION (MAX 1) & FURNACE (MAX 3) */}
          {(view === 'imitation' || view === 'furnace') && (
            <div className="space-y-5">
              {/* Top slots */}
              <div className="tint-warn rounded-xl border border-dashed p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                      {view === 'furnace' ? '炼字熔炉槽位（投入 1–3 本参考书并调整权重）' : '已选定参考作品（1 本）'}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                      {view === 'furnace'
                        ? '点击可设为主参考，拖动滑块自由控制每本书在新作中的融合比重'
                        : '从下方参考范本库选择，或粘贴正文 / 上传 TXT 样章'}
                    </p>
                  </div>
                  <span className="font-num text-xs font-semibold text-amber-700 dark:text-amber-400">
                    {selectedBooks.length} / {view === 'furnace' ? 3 : 1} 本
                  </span>
                </div>

                {selectedBooks.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[var(--text-muted)]">
                    尚未投入参考作品，请在下方选择范本、粘贴正文或上传 TXT。
                  </p>
                ) : (
                  <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
                    {selectedBooks.map((book) => {
                      const pct = Math.round((Math.max(1, Number(book.weight || 1)) / totalFurnaceWeight) * 100);
                      return (
                        <div
                          key={book.id}
                          className={`rounded-xl border bg-[var(--surface-elevated)] p-3.5 ${
                            book.isPrimary ? 'border-amber-500' : 'border-[var(--border)]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedBooks((prev) =>
                                  prev.map((b) => ({ ...b, isPrimary: b.id === book.id }))
                                )
                              }
                              className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                                book.isPrimary
                                  ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                                  : 'border border-[var(--border)] text-[var(--text-muted)]'
                              }`}
                            >
                              {book.isPrimary ? '主参考' : '辅助 · 设为主'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedBooks((prev) => prev.filter((b) => b.id !== book.id))
                              }
                              className="text-[var(--text-muted)] hover:text-rose-500"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          <p className="mt-2 line-clamp-1 text-xs font-bold text-[var(--text-primary)]">
                            《{book.title}》
                          </p>
                          <p className="mt-1 line-clamp-2 text-[11px] text-[var(--text-muted)]">
                            {book.traits || book.excerpt.slice(0, 60)}
                          </p>
                          {view === 'furnace' && (
                            <div className="mt-3 space-y-1">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="text-[var(--text-muted)]">融合权重</span>
                                <span className="font-num font-bold text-amber-600">{pct}%</span>
                              </div>
                              <input
                                type="range"
                                min={10}
                                max={100}
                                step={5}
                                value={book.weight}
                                onChange={(e) =>
                                  setSelectedBooks((prev) =>
                                    prev.map((b) =>
                                      b.id === book.id ? { ...b, weight: Number(e.target.value) } : b
                                    )
                                  )
                                }
                                className="h-1.5 w-full cursor-pointer accent-amber-500"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {view === 'furnace' && fusionCards.length > 0 && (
                <div className="surface-card space-y-2.5 rounded-xl p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--text-primary)]">
                      已保存风格融合卡（{fusionCards.length} 张 · 点击直接载入参考配方）
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      完整编辑与管理请前往「参考资源库 → 风格融合卡」
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                    {fusionCards.slice(0, 6).map((card) => (
                      <div
                        key={card.id}
                        className="flex flex-col justify-between rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-xs space-y-2"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-semibold text-[var(--text-primary)] line-clamp-1">
                              {card.name}
                            </span>
                            {onDeleteFusionCard && (
                              <button
                                type="button"
                                onClick={() => onDeleteFusionCard(card.id)}
                                className="text-[var(--text-muted)] hover:text-rose-500"
                                title="删除此风格卡"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                          <p className="mt-1 line-clamp-2 text-[11px] text-[var(--text-muted)]">
                            {card.summary || card.promptDirective}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            if (card.books.length > 0) {
                              setSelectedBooks(card.books.slice(0, 3));
                            }
                            if (card.promptDirective) {
                              setPreferenceNote((prev) =>
                                prev.trim()
                                  ? `${prev.trim()}\n[融合风味卡] ${card.promptDirective}`
                                  : `[融合风味卡] ${card.promptDirective}`
                              );
                            }
                            notify(`已套用「${card.name}」参考配方与文风偏好`, 'success');
                          }}
                          className="rounded-md border border-accent/40 bg-accent-soft px-2.5 py-1 text-[11px] font-medium text-accent hover:opacity-90"
                        >
                          载入此卡配方开新书
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {skills.length > 0 && (
                <SkillMountBar
                  compact
                  title="立项融合 Skill 约束"
                  skills={skills}
                  preferredStages={['worldview', 'character', 'opening', 'outline']}
                  mountedIds={wizardSkillIds}
                  onToggle={toggleWizardSkill}
                  onSetMountedIds={setWizardSkillIds}
                  recommendation={wizardSkillRec}
                  recommendLoading={wizardSkillRecLoading}
                  onTriggerRecommend={handleRecommendWizardSkills}
                  onOpenSkillLibrary={onOpenSkillLibrary}
                  onResetSkillToDefault={onResetSkillToDefault}
                />
              )}

              {/* Input source tabs */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-lg bg-[var(--surface-muted)] p-1">
                  <button
                    type="button"
                    onClick={() => setRefTab('preset')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                      refTab === 'preset' ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    参考范本库
                  </button>
                  <button
                    type="button"
                    onClick={() => setRefTab('paste')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                      refTab === 'paste' ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    粘贴正文 / 书名
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="rounded-md px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <FileUp className="mr-1 inline h-3.5 w-3.5" />
                    上传 TXT
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".txt,text/plain"
                    className="hidden"
                    onChange={(e) => {
                      handleUploadTxt(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {onSaveRefCard && (
                    <button
                      type="button"
                      onClick={() => setRefLibOpen(true)}
                      className="focus-accent inline-flex items-center gap-1 rounded-lg border border-accent bg-accent-soft px-3 py-1.5 text-xs font-medium text-accent whitespace-nowrap hover:opacity-90"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      批量 TXT / AI 建卡
                    </button>
                  )}
                  {refTab === 'preset' && (
                    <input
                      type="text"
                      value={refSearch}
                      onChange={(e) => setRefSearch(e.target.value)}
                      placeholder="搜索范本、赛道或标签…"
                      className="focus-accent w-52 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs"
                    />
                  )}
                </div>
              </div>

              {refTab === 'preset' ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {['全部', '男频', '女频', '通用', '我的参考库'].map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setRefCategory(cat)}
                          className={`rounded-md border px-2.5 py-1 text-xs whitespace-nowrap ${
                            refCategory === cat
                              ? 'border-accent bg-accent-soft text-accent font-medium'
                              : 'border-[var(--border)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {cat}
                          {cat === '我的参考库' && (
                            <span className="font-num ml-1 opacity-75">{userRefCards.length}</span>
                          )}
                        </button>
                      ))}
                    </div>
                    <span className="font-num text-[11px] text-[var(--text-muted)]">
                      共 {filteredPresets.length} 条可参考资源
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    {filteredPresets.map((preset) => {
                      const picked = selectedBooks.some((b) => b.title === preset.title);
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() =>
                            addBookToSelection(
                              {
                                title: preset.title,
                                genre: preset.genre,
                                traits: preset.traits,
                                excerpt: preset.excerpt,
                                weight: 50,
                              },
                              view === 'furnace' ? 3 : 1
                            )
                          }
                          className={`flex flex-col justify-between rounded-xl border p-4 text-left transition-colors ${
                            picked
                              ? 'border-accent bg-accent-soft'
                              : 'surface-card hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-[11px] font-medium text-accent">
                                {preset.channel} · {preset.genre}
                              </p>
                              {preset.source !== 'builtin' && (
                                <span className="text-[10px] text-[var(--text-muted)]">
                                  {preset.source === 'txt' ? 'TXT 导入' : preset.source === 'ai' ? 'AI 生成' : '自建'}
                                </span>
                              )}
                            </div>
                            <h4 className="mt-1 text-sm font-bold text-[var(--text-primary)]">{preset.title}</h4>
                            <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                              {preset.traits}
                            </p>
                            {preset.structureTags && preset.structureTags.length > 0 && (
                              <p className="mt-1.5 text-[10px] text-[var(--text-muted)]">
                                {preset.structureTags.join(' · ')}
                              </p>
                            )}
                          </div>
                          <p className="mt-3 text-[11px] text-[var(--text-muted)]">
                            {picked ? '已投入参考槽（点击移除）' : '点击投入参考'}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="surface-card space-y-3 rounded-xl p-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      type="text"
                      value={pasteTitle}
                      onChange={(e) => setPasteTitle(e.target.value)}
                      placeholder="参考作品名称"
                      className="focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
                    />
                    <input
                      type="text"
                      value={pasteTraits}
                      onChange={(e) => setPasteTraits(e.target.value)}
                      placeholder="想借鉴的核心优点（如节奏/人设/爽点）"
                      className="focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
                    />
                  </div>
                  <textarea
                    rows={6}
                    value={pasteExcerpt}
                    onChange={(e) => setPasteExcerpt(e.target.value)}
                    placeholder="粘贴参考作品前几章样章或剧情简介……"
                    className="focus-accent w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-3 text-xs leading-relaxed"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!pasteTitle.trim() && !pasteExcerpt.trim()) {
                        notify('请至少输入参考书名或样章内容。', 'info');
                        return;
                      }
                      addBookToSelection(
                        {
                          title: pasteTitle.trim() || '自定义粘贴样本',
                          traits: pasteTraits.trim() || '结构与文风提取',
                          excerpt: pasteExcerpt.trim(),
                          weight: 50,
                        },
                        view === 'furnace' ? 3 : 1
                      );
                      setPasteTitle('');
                      setPasteTraits('');
                      setPasteExcerpt('');
                    }}
                    className="btn-accent rounded-lg px-4 py-2 text-xs font-medium"
                  >
                    投入参考槽
                  </button>
                </div>
              )}
            </div>
          )}

          {/* VIEW 3: SMART IMPORT */}
          {view === 'import' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-4 text-xs text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/20 dark:text-sky-200">
                <p className="font-semibold">我有完整或零散想法</p>
                <p className="mt-0.5 opacity-80">
                  尽量保留你提供的原始设定与措辞，缺失的角色、冲突或世界规则由 AI 自动整理补全为可执行立项书。
                </p>
              </div>

              <div className="surface-card space-y-4 rounded-xl p-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">书名（可选）</label>
                    <input
                      type="text"
                      value={importTitle}
                      onChange={(e) => setImportTitle(e.target.value)}
                      placeholder="例如：退婚后，我靠审计修仙封神"
                      className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">类型 / 赛道（可选）</label>
                    <input
                      type="text"
                      value={importGenre}
                      onChange={(e) => setImportGenre(e.target.value)}
                      placeholder="例如：玄幻脑洞 / 修真商战"
                      className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <label className="font-medium text-[var(--text-secondary)]">原始信息（建议粘贴：基础信息 + 核心构架）</label>
                    <span className="font-num text-[var(--text-muted)]">
                      {importRawText.length.toLocaleString('zh-CN')} / 200,000 字
                    </span>
                  </div>
                  <textarea
                    rows={11}
                    value={importRawText}
                    onChange={(e) => setImportRawText(e.target.value.slice(0, 200000))}
                    placeholder={`请把你已有的设定、大纲、人物小传、聊天记录或零散灵感直接粘贴到这里。\n\n也可以按模板填写：\n【基础信息】书名 / 赛道 / 一句话卖点\n【故事核心】背景规则 / 主角人设 / 金手指 / 核心冲突`}
                    className="focus-accent w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-3 text-xs leading-relaxed"
                  />
                </div>
              </div>

              {skills.length > 0 && (
                <SkillMountBar
                  compact
                  title="智能导入整理 Skill 约束"
                  skills={skills}
                  preferredStages={['worldview', 'character', 'opening', 'outline']}
                  mountedIds={wizardSkillIds}
                  onToggle={toggleWizardSkill}
                  onSetMountedIds={setWizardSkillIds}
                  recommendation={wizardSkillRec}
                  recommendLoading={wizardSkillRecLoading}
                  onTriggerRecommend={handleRecommendWizardSkills}
                  onOpenSkillLibrary={onOpenSkillLibrary}
                  onResetSkillToDefault={onResetSkillToDefault}
                />
              )}
            </div>
          )}

          {/* VIEW 5: EDITABLE PROJECT PITCH PROPOSAL */}
          {view === 'pitch' && pitch && (
            <div className="space-y-5">
              {/* 01 Title 9-pick-1 &定位 */}
              <div className="surface-card space-y-4 rounded-xl p-5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-accent">01. 标题与赛道定位</p>
                  <span className="text-xs text-[var(--text-muted)]">点选或自定义最终书名</span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs text-[var(--text-muted)]">当前选中书名</label>
                    <input
                      type="text"
                      value={chosenTitle}
                      onChange={(e) => setChosenTitle(e.target.value)}
                      className="focus-accent w-full rounded-lg border border-accent bg-[var(--surface-elevated)] px-3 py-2 text-sm font-bold"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-[var(--text-muted)]">赛道定位</label>
                    <input
                      type="text"
                      value={pitch.categoryLine}
                      onChange={(e) => setPitch({ ...pitch, categoryLine: e.target.value })}
                      className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-sm"
                    />
                  </div>
                </div>

                <div>
                  <p className="mb-2 text-xs text-[var(--text-muted)]">候选书名九选一</p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {(pitch.titles || []).slice(0, 9).map((t, i) => {
                      const active = chosenTitle === t;
                      return (
                        <button
                          key={i}
                          type="button"
                          onClick={() => setChosenTitle(t)}
                          className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                            active
                              ? 'border-accent bg-accent-soft font-semibold text-[var(--text-primary)]'
                              : 'border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                          }`}
                        >
                          <span className={`font-num flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] ${active ? 'btn-accent' : 'bg-[var(--surface-muted)]'}`}>
                            {i + 1}
                          </span>
                          <span className="truncate">{t}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* 02 市场文案 & 文风标准 */}
              <div className="surface-card space-y-4 rounded-xl p-5">
                <p className="text-xs font-semibold text-accent">02. 市场文案与文风标准</p>
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs text-[var(--text-muted)]">黄金简介</label>
                    <textarea
                      rows={6}
                      value={pitch.goldenSynopsis}
                      onChange={(e) => setPitch({ ...pitch, goldenSynopsis: e.target.value })}
                      className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-3 text-xs leading-relaxed"
                    />
                  </div>
                  <div className="space-y-2.5">
                    <label className="block text-xs text-[var(--text-muted)]">文风执行标准</label>
                    <input
                      type="text"
                      value={pitch.styleStandard.narrative}
                      onChange={(e) =>
                        setPitch({ ...pitch, styleStandard: { ...pitch.styleStandard, narrative: e.target.value } })
                      }
                      placeholder="叙事视角"
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={pitch.styleStandard.sentenceStyle}
                      onChange={(e) =>
                        setPitch({ ...pitch, styleStandard: { ...pitch.styleStandard, sentenceStyle: e.target.value } })
                      }
                      placeholder="句式特征"
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={pitch.styleStandard.dialogueRatio}
                      onChange={(e) =>
                        setPitch({ ...pitch, styleStandard: { ...pitch.styleStandard, dialogueRatio: e.target.value } })
                      }
                      placeholder="对话占比与质感"
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={pitch.styleStandard.twistDensity}
                      onChange={(e) =>
                        setPitch({ ...pitch, styleStandard: { ...pitch.styleStandard, twistDensity: e.target.value } })
                      }
                      placeholder="反转与节奏密度"
                      className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs"
                    />
                  </div>
                </div>
              </div>

              {/* 03 核心设定 */}
              <div className="surface-card space-y-4 rounded-xl p-5">
                <p className="text-xs font-semibold text-accent">03. 主角设定与核心冲突</p>
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <textarea
                    rows={4}
                    value={pitch.protagonistIdentity}
                    onChange={(e) => setPitch({ ...pitch, protagonistIdentity: e.target.value })}
                    placeholder="主角身份与性格底色"
                    className="focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-3 text-xs leading-relaxed"
                  />
                  <textarea
                    rows={4}
                    value={pitch.upgradePath}
                    onChange={(e) => setPitch({ ...pitch, upgradePath: e.target.value })}
                    placeholder="多阶段升级路线"
                    className="focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-3 text-xs leading-relaxed"
                  />
                </div>
                <textarea
                  rows={3}
                  value={pitch.coreConflict}
                  onChange={(e) => setPitch({ ...pitch, coreConflict: e.target.value })}
                  placeholder="全书核心冲突与压迫感"
                  className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-3 text-xs leading-relaxed"
                />
              </div>

              {/* 04 世界规则与金手指 */}
              <div className="surface-card space-y-4 rounded-xl p-5">
                <p className="text-xs font-semibold text-accent">04. 世界规则、力量体系与金手指</p>
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <textarea
                    rows={4}
                    value={pitch.worldRules}
                    onChange={(e) => setPitch({ ...pitch, worldRules: e.target.value })}
                    placeholder="世界观底层运行铁律"
                    className="focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-3 text-xs leading-relaxed"
                  />
                  <textarea
                    rows={4}
                    value={pitch.powerHierarchy}
                    onChange={(e) => setPitch({ ...pitch, powerHierarchy: e.target.value })}
                    placeholder="力量/等级体系说明"
                    className="focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-3 text-xs leading-relaxed"
                  />
                </div>
                <input
                  type="text"
                  value={pitch.goldenFinger}
                  onChange={(e) => setPitch({ ...pitch, goldenFinger: e.target.value })}
                  placeholder="核心金手指与反噬代价"
                  className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
                />
              </div>
            </div>
          )}
        </div>

        {/* Sticky Modal Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] bg-[var(--surface)] px-6 py-3.5">
          <div className="text-xs text-[var(--text-muted)]">
            {view === 'sparks' && sparksStep === 1 && '选定赛道后，将自动为你抽取 9 张差异化世界观卡片'}
            {view === 'sparks' && sparksStep > 1 && '选中任意一张卡片后，点击右侧按钮继续下一步'}
            {view === 'furnace' && '融合配方将自动保存至「参考资源库 → 风格融合卡」，方便后续其他作品复用'}
            {view === 'pitch' && '写入创作台后将自动初始化第 1 章细纲与核心设定库'}
          </div>

          <div className="flex items-center gap-2.5">
            {view === 'sparks' && sparksStep === 1 && (
              <button
                type="button"
                disabled={cardsLoading}
                onClick={async () => {
                  setSparksStep(2);
                  await fetchCardsForStep('worldview');
                }}
                className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-5 py-2 text-xs font-semibold whitespace-nowrap"
              >
                {cardsLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                开始抽卡：世界观定制
              </button>
            )}

            {view === 'sparks' && sparksStep === 2 && (
              <button
                type="button"
                disabled={!selectedWorldview || cardsLoading}
                onClick={async () => {
                  setSparksStep(3);
                  await fetchCardsForStep('protagonist');
                }}
                className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-5 py-2 text-xs font-semibold whitespace-nowrap"
              >
                下一步：主角人设抽卡 →
              </button>
            )}

            {view === 'sparks' && sparksStep === 3 && (
              <button
                type="button"
                disabled={!selectedProtagonist || cardsLoading}
                onClick={async () => {
                  setSparksStep(4);
                  await fetchCardsForStep('goldenFinger');
                }}
                className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-5 py-2 text-xs font-semibold whitespace-nowrap"
              >
                下一步：金手指机制抽卡 →
              </button>
            )}

            {view === 'sparks' && sparksStep === 4 && (
              <button
                type="button"
                disabled={!selectedGf || pitchLoading}
                onClick={() => generateFinalPitch('wizard')}
                className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-5 py-2 text-xs font-semibold whitespace-nowrap"
              >
                {pitchLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                {pitchLoading ? '正在生成立项书...' : '生成完整立项书 →'}
              </button>
            )}

            {view === 'imitation' && (
              <button
                type="button"
                disabled={selectedBooks.length === 0 || pitchLoading}
                onClick={() => generateFinalPitch('imitation')}
                className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-5 py-2 text-xs font-semibold whitespace-nowrap"
              >
                {pitchLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {pitchLoading ? '正在拆解生成...' : '开始仿写立项 →'}
              </button>
            )}

            {view === 'import' && (
              <button
                type="button"
                disabled={!importRawText.trim() || pitchLoading}
                onClick={() => generateFinalPitch('import')}
                className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-5 py-2 text-xs font-semibold whitespace-nowrap"
              >
                {pitchLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {pitchLoading ? '正在整理补全...' : '一键整理成立项书 →'}
              </button>
            )}

            {view === 'furnace' && (
              <button
                type="button"
                disabled={selectedBooks.length === 0 || pitchLoading}
                onClick={() => generateFinalPitch('furnace')}
                className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-5 py-2 text-xs font-semibold whitespace-nowrap"
              >
                {pitchLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Flame className="h-3.5 w-3.5" />}
                {pitchLoading ? '正在熔炉融合...' : '开始熔炉仿写 →'}
              </button>
            )}

            {view === 'pitch' && (
              <>
                <button
                  type="button"
                  disabled={pitchLoading}
                  onClick={() => generateFinalPitch(pitchSourceMode)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-4 py-2 text-xs font-medium hover:bg-[var(--surface-muted)]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${pitchLoading ? 'animate-spin' : ''}`} />
                  重新生成一次
                </button>
                <button
                  type="button"
                  onClick={handleCommitToStudio}
                  className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-5 py-2 text-xs font-semibold whitespace-nowrap"
                >
                  <Check className="h-3.5 w-3.5" />
                  写入创作台
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {refLibOpen && onSaveRefCard && onDeleteRefCard && (
        <ReferenceLibraryModal
          open={refLibOpen}
          defaultModel={model}
          defaultThinkingLevel={thinkingLevel}
          userRefCards={userRefCards}
          pickerMode
          onClose={() => setRefLibOpen(false)}
          onSaveRefCard={onSaveRefCard}
          onDeleteRefCard={onDeleteRefCard}
          onPickCard={(card) => {
            addBookToSelection(
              {
                title: card.title,
                genre: card.genre,
                traits: card.traits,
                excerpt: card.excerpt,
                weight: 50,
              },
              view === 'furnace' ? 3 : 1
            );
            notify(`已投入参考书卡「${card.title}」`, 'success');
          }}
          notify={notify}
        />
      )}
    </div>
  );
}
