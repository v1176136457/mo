import { useEffect, useMemo, useState } from 'react';
import {
  BookMarked,
  BookmarkCheck,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  Pencil,
  Plus,
  Puzzle,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  ALL_CONTEXT_KEYS,
  SCENE_LABELS,
  getEffectiveVariables,
  inferContextKey,
} from '../prompts';
import {
  CONTEXT_VARIABLE_META,
  ContextVariableKey,
  PromptScene,
  PromptTemplate,
  PromptVariableToggle,
  SKILL_STAGE_LABELS,
  WritingSkill,
  WritingSkillStage,
} from '../types';
import { uid } from '../utils';

interface PromptLibraryModalProps {
  open: boolean;
  initialScene?: PromptScene | 'all';
  initialTab?: 'templates' | 'skills';
  initialFocusSkillId?: string | null;
  templates: PromptTemplate[];
  selectedTemplateId?: string | null;
  sceneDefaults: Partial<Record<PromptScene, string>>;
  templateVarOverrides: Record<string, Record<string, boolean>>;
  skills?: WritingSkill[];
  mountedSkillIds?: string[];
  onToggleMountSkill?: (skillId: string) => void;
  onSaveCustomSkill?: (skill: WritingSkill) => void;
  onSaveSkill?: (skill: WritingSkill) => void;
  onResetSkillToDefault?: (skillId: string) => void;
  onResetAllSkillsToDefault?: () => void;
  onDeleteCustomSkill?: (skillId: string) => void;
  onSetSceneDefault: (scene: PromptScene, templateId: string) => void;
  allMasterDefaultsActive?: boolean;
  onToggleAllMasterDefaults?: () => void;
  onApplyAllMasterDefaults?: () => void;
  onToggleTemplateVar: (
    templateId: string,
    contextKey: ContextVariableKey,
    nextEnabled: boolean
  ) => void;
  onClose: () => void;
  onSelectTemplate: (template: PromptTemplate) => void;
  onSaveTemplate?: (template: PromptTemplate) => void;
  onResetTemplateToDefault?: (templateId: string) => void;
  onResetAllTemplatesToDefault?: () => void;
  onSaveCustomTemplate: (template: PromptTemplate) => void;
  onDeleteCustomTemplate: (id: string) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

const DEFAULT_CREATE_VARS: PromptVariableToggle[] = ALL_CONTEXT_KEYS.map((k) => ({
  contextKey: k,
  ...CONTEXT_VARIABLE_META[k],
  enabled: true,
}));

export function PromptLibraryModal({
  open,
  initialScene = 'all',
  initialTab = 'templates',
  initialFocusSkillId = null,
  templates,
  selectedTemplateId,
  sceneDefaults,
  templateVarOverrides,
  skills = [],
  mountedSkillIds = [],
  onToggleMountSkill,
  onSaveCustomSkill,
  onSaveSkill,
  onResetSkillToDefault,
  onResetAllSkillsToDefault,
  onDeleteCustomSkill,
  onSetSceneDefault,
  allMasterDefaultsActive = false,
  onToggleAllMasterDefaults,
  onApplyAllMasterDefaults,
  onToggleTemplateVar,
  onClose,
  onSelectTemplate,
  onSaveTemplate,
  onResetTemplateToDefault,
  onResetAllTemplatesToDefault,
  onSaveCustomTemplate,
  onDeleteCustomTemplate,
  notify,
}: PromptLibraryModalProps) {
  const [activeTab, setActiveTab] = useState<'templates' | 'skills'>(initialTab);
  const [sceneFilter, setSceneFilter] = useState<PromptScene | 'all'>(initialScene);
  const [sourceFilter, setSourceFilter] = useState<'all' | 'official' | 'custom' | 'modified'>(
    'all'
  );
  const [search, setSearch] = useState('');
  const [activeId, setActiveId] = useState<string>(
    selectedTemplateId ||
      (initialScene !== 'all' ? sceneDefaults[initialScene] : '') ||
      templates[0]?.id ||
      ''
  );

  // Create & edit template mode (supports both official & custom templates)
  const [creating, setCreating] = useState(false);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftScene, setDraftScene] = useState<PromptScene>(
    initialScene === 'all' ? 'continue' : initialScene
  );
  const [draftDesc, setDraftDesc] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [draftWordMin, setDraftWordMin] = useState<number | ''>(1800);
  const [draftWordMax, setDraftWordMax] = useState<number | ''>(2400);
  const [draftVars, setDraftVars] = useState<PromptVariableToggle[]>(DEFAULT_CREATE_VARS);
  const [showOriginalTemplateDiff, setShowOriginalTemplateDiff] = useState(false);
  const [confirmResetAllTemplates, setConfirmResetAllTemplates] = useState(false);

  // Skill repository state (supports creating AND editing both official & custom skills)
  const [skillStageFilter, setSkillStageFilter] = useState<WritingSkillStage | 'all'>('all');
  const [skillSourceFilter, setSkillSourceFilter] = useState<
    'all' | 'official' | 'custom' | 'modified'
  >('all');
  const [skillSearch, setSkillSearch] = useState('');
  const [creatingSkill, setCreatingSkill] = useState(false);
  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [skillDraftName, setSkillDraftName] = useState('');
  const [skillDraftStage, setSkillDraftStage] = useState<WritingSkillStage>('polish');
  const [skillDraftDesc, setSkillDraftDesc] = useState('');
  const [skillDraftInstruction, setSkillDraftInstruction] = useState('');
  const [showOriginalDiff, setShowOriginalDiff] = useState(false);
  const [confirmResetAll, setConfirmResetAll] = useState(false);

  const openSkillEditor = (skill: WritingSkill) => {
    setActiveTab('skills');
    setEditingSkillId(skill.id);
    setSkillDraftName(skill.name);
    setSkillDraftStage(skill.stage);
    setSkillDraftDesc(skill.description);
    setSkillDraftInstruction(skill.instruction);
    setShowOriginalDiff(false);
    setCreatingSkill(true);
  };

  const openNewSkillForm = () => {
    setEditingSkillId(null);
    setSkillDraftName('');
    setSkillDraftStage('polish');
    setSkillDraftDesc('');
    setSkillDraftInstruction('');
    setShowOriginalDiff(false);
    setCreatingSkill(true);
  };

  useEffect(() => {
    if (!open || !initialFocusSkillId) return;
    const hit = skills.find((s) => s.id === initialFocusSkillId);
    if (hit) {
      openSkillEditor(hit);
    }
  }, [open, initialFocusSkillId]);

  const hasTemplateVarOverride = (tpl: PromptTemplate): boolean => {
    const ov = templateVarOverrides[tpl.id];
    if (!ov) return false;
    return (tpl.variables || []).some((v) => {
      const ck = v.contextKey || inferContextKey(v.key);
      return ck ? typeof ov[ck] === 'boolean' && ov[ck] !== v.enabled : false;
    });
  };

  const isTplModified = (tpl: PromptTemplate): boolean =>
    Boolean(tpl.isModified || hasTemplateVarOverride(tpl));

  const modifiedTemplateCount = useMemo(
    () => templates.filter((t) => isTplModified(t)).length,
    [templates, templateVarOverrides]
  );

  const editingTemplateTarget = useMemo(
    () => (editingTemplateId ? templates.find((t) => t.id === editingTemplateId) || null : null),
    [templates, editingTemplateId]
  );

  const buildDraftVarsForTemplate = (tpl: PromptTemplate): PromptVariableToggle[] => {
    const effective = getEffectiveVariables(tpl, templateVarOverrides);
    const effectiveMap = new Map(effective.map((v) => [v.contextKey, v.enabled]));
    return ALL_CONTEXT_KEYS.map((k) => ({
      contextKey: k,
      ...CONTEXT_VARIABLE_META[k],
      enabled: effectiveMap.has(k) ? Boolean(effectiveMap.get(k)) : true,
    }));
  };

  const openTemplateEditor = (tpl: PromptTemplate) => {
    setActiveTab('templates');
    setEditingTemplateId(tpl.id);
    setDraftName(tpl.name);
    setDraftScene(tpl.scene);
    setDraftDesc(tpl.description);
    setDraftContent(tpl.content);
    setDraftWordMin(typeof tpl.wordMin === 'number' ? tpl.wordMin : '');
    setDraftWordMax(typeof tpl.wordMax === 'number' ? tpl.wordMax : '');
    setDraftVars(buildDraftVarsForTemplate(tpl));
    setShowOriginalTemplateDiff(false);
    setCreating(true);
  };

  const openNewTemplateForm = () => {
    setEditingTemplateId(null);
    setDraftName('');
    setDraftScene(sceneFilter === 'all' ? 'continue' : sceneFilter);
    setDraftDesc('');
    setDraftContent('');
    setDraftWordMin(1800);
    setDraftWordMax(2400);
    setDraftVars(DEFAULT_CREATE_VARS);
    setShowOriginalTemplateDiff(false);
    setCreating(true);
  };

  const filteredTemplates = useMemo(() => {
    return templates
      .filter((t) => {
        if (sceneFilter !== 'all' && t.scene !== sceneFilter) return false;
        if (sourceFilter === 'official' && !t.isOfficial) return false;
        if (sourceFilter === 'custom' && t.isOfficial) return false;
        if (sourceFilter === 'modified' && !isTplModified(t)) return false;
        if (search.trim()) {
          const q = search.trim().toLowerCase();
          return (
            t.name.toLowerCase().includes(q) ||
            t.description.toLowerCase().includes(q) ||
            t.content.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => (b.isFusionMaster ? 1 : 0) - (a.isFusionMaster ? 1 : 0));
  }, [templates, templateVarOverrides, sceneFilter, sourceFilter, search]);

  const activeTemplate = useMemo(() => {
    const found = templates.find((t) => t.id === activeId);
    return found || filteredTemplates[0] || templates[0] || null;
  }, [templates, filteredTemplates, activeId]);

  const modifiedSkillCount = useMemo(
    () => skills.filter((s) => s.isModified).length,
    [skills]
  );

  const editingSkillTarget = useMemo(
    () => (editingSkillId ? skills.find((s) => s.id === editingSkillId) || null : null),
    [skills, editingSkillId]
  );

  const filteredSkills = useMemo(() => {
    const q = skillSearch.trim().toLowerCase();
    return skills
      .filter((s) => {
        if (skillStageFilter !== 'all' && s.stage !== skillStageFilter) return false;
        if (skillSourceFilter === 'official' && !s.isOfficial) return false;
        if (skillSourceFilter === 'custom' && s.isOfficial) return false;
        if (skillSourceFilter === 'modified' && !s.isModified) return false;
        if (!q) return true;
        return (
          s.name.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q) ||
          s.instruction.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.isFusionMaster ? 1 : 0) - (a.isFusionMaster ? 1 : 0));
  }, [skills, skillStageFilter, skillSourceFilter, skillSearch]);

  if (!open) return null;

  const canSaveSkill = Boolean(onSaveSkill || onSaveCustomSkill);

  const handleSaveSkillFormSubmit = () => {
    if (!skillDraftName.trim() || !skillDraftInstruction.trim()) {
      notify('请填写 Skill 名称与注入指令。', 'info');
      return;
    }

    if (editingSkillTarget) {
      const updated: WritingSkill = {
        ...editingSkillTarget,
        name: skillDraftName.trim().slice(0, 80),
        stage: skillDraftStage,
        description: skillDraftDesc.trim() || editingSkillTarget.description || '自定义写作规则',
        instruction: skillDraftInstruction.trim().slice(0, 6000),
        updatedAt: Date.now(),
      };
      if (onSaveSkill) {
        onSaveSkill(updated);
      } else if (!updated.isOfficial) {
        onSaveCustomSkill?.(updated);
      }
      setCreatingSkill(false);
      setEditingSkillId(null);
      notify(`已保存「${updated.name}」并同步至全站写作模块`, 'success');
      return;
    }

    const created: WritingSkill = {
      id: uid('skill'),
      name: skillDraftName.trim().slice(0, 80),
      stage: skillDraftStage,
      description: skillDraftDesc.trim() || '自定义可叠加写作规则',
      instruction: skillDraftInstruction.trim().slice(0, 6000),
      isOfficial: false,
      defaultSnapshot: {
        name: skillDraftName.trim().slice(0, 80),
        stage: skillDraftStage,
        description: skillDraftDesc.trim() || '自定义可叠加写作规则',
        instruction: skillDraftInstruction.trim().slice(0, 6000),
      },
      updatedAt: Date.now(),
    };
    if (onSaveSkill) {
      onSaveSkill(created);
    } else {
      onSaveCustomSkill?.(created);
    }
    setSkillDraftName('');
    setSkillDraftDesc('');
    setSkillDraftInstruction('');
    setEditingSkillId(null);
    setCreatingSkill(false);
    notify(`已创建写作 Skill「${created.name}」并同步全站`, 'success');
  };

  const activeVariables = getEffectiveVariables(activeTemplate, templateVarOverrides);
  const enabledCount = activeVariables.filter((v) => v.enabled).length;
  const isSceneDefault =
    Boolean(activeTemplate) && sceneDefaults[activeTemplate!.scene] === activeTemplate!.id;
  const activeTemplateModified = Boolean(activeTemplate && isTplModified(activeTemplate));
  const canEditTemplate = (tpl: PromptTemplate) =>
    Boolean(onSaveTemplate) || (!tpl.isOfficial && Boolean(onSaveCustomTemplate));

  const handleCreateOrEditTemplateSubmit = () => {
    if (!draftName.trim() || !draftContent.trim()) {
      notify('请填写模板名称与指令正文。', 'info');
      return;
    }

    const parsedWordMin =
      typeof draftWordMin === 'number' && Number.isFinite(draftWordMin) && draftWordMin > 0
        ? draftWordMin
        : undefined;
    const parsedWordMax =
      typeof draftWordMax === 'number' && Number.isFinite(draftWordMax) && draftWordMax > 0
        ? draftWordMax
        : undefined;

    if (editingTemplateTarget) {
      const updated: PromptTemplate = {
        ...editingTemplateTarget,
        name: draftName.trim().slice(0, 80),
        scene: draftScene,
        description: draftDesc.trim() || editingTemplateTarget.description || '自定义写作指令模板',
        content: draftContent.trim(),
        variables: draftVars,
        ...(parsedWordMin !== undefined ? { wordMin: parsedWordMin } : { wordMin: undefined }),
        ...(parsedWordMax !== undefined ? { wordMax: parsedWordMax } : { wordMax: undefined }),
        updatedAt: Date.now(),
      };
      if (onSaveTemplate) {
        onSaveTemplate(updated);
      } else if (!updated.isOfficial) {
        onSaveCustomTemplate(updated);
      }
      setActiveId(updated.id);
      setCreating(false);
      setEditingTemplateId(null);
      notify(`已保存模板「${updated.name}」并同步全站`, 'success');
      return;
    }

    const baseVars = draftVars;
    const created: PromptTemplate = {
      id: uid('tpl'),
      name: draftName.trim().slice(0, 80),
      author: '我的模板',
      isOfficial: false,
      scene: draftScene,
      description: draftDesc.trim() || '自定义场景写作指令模板',
      content: draftContent.trim(),
      variables: baseVars,
      ...(parsedWordMin !== undefined ? { wordMin: parsedWordMin } : {}),
      ...(parsedWordMax !== undefined ? { wordMax: parsedWordMax } : {}),
      defaultSnapshot: {
        name: draftName.trim().slice(0, 80),
        scene: draftScene,
        description: draftDesc.trim() || '自定义场景写作指令模板',
        content: draftContent.trim(),
        ...(parsedWordMin !== undefined ? { wordMin: parsedWordMin } : {}),
        ...(parsedWordMax !== undefined ? { wordMax: parsedWordMax } : {}),
        variables: baseVars,
      },
      updatedAt: Date.now(),
    };
    if (onSaveTemplate) {
      onSaveTemplate(created);
    } else {
      onSaveCustomTemplate(created);
    }
    setActiveId(created.id);
    setCreating(false);
    setEditingTemplateId(null);
    setDraftName('');
    setDraftDesc('');
    setDraftContent('');
    setDraftVars(DEFAULT_CREATE_VARS);
    notify(`已保存自定义模板「${created.name}」`, 'success');
  };

  const handleConfirmUse = () => {
    if (!activeTemplate) return;
    const configured: PromptTemplate = {
      ...activeTemplate,
      variables: activeVariables,
    };
    onSelectTemplate(configured);
    onClose();
  };

  const handleToggleDefault = () => {
    if (!activeTemplate) return;
    onSetSceneDefault(activeTemplate.scene, activeTemplate.id);
    notify(
      `已将「${activeTemplate.name}」设为【${SCENE_LABELS[activeTemplate.scene]}】默认模板`,
      'success'
    );
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/55 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="原创提示词模板库"
    >
      <div className="surface-card flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-6 py-4">
          <div className="flex items-center gap-3">
            {activeTab === 'templates' ? (
              <BookMarked className="h-5 w-5 text-accent" />
            ) : (
              <Puzzle className="h-5 w-5 text-accent" />
            )}
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-base font-bold text-[var(--text-primary)]">
                  {activeTab === 'templates' ? '原创提示词模板库' : '写作 Skill 仓库'}
                </h2>
                <div className="inline-flex rounded-lg bg-[var(--surface-muted)] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setActiveTab('templates')}
                    className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                      activeTab === 'templates'
                        ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-sm'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    提示词模板
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('skills')}
                    className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                      activeTab === 'skills'
                        ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-sm'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    写作 Skill 仓库
                    <span className="font-num ml-1 opacity-75">
                      {mountedSkillIds.length > 0 ? `已挂 ${mountedSkillIds.length}` : skills.length}
                    </span>
                  </button>
                </div>
              </div>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                {activeTab === 'templates'
                  ? '关闭 @ 变量后会真实从 AI 请求上下文中剔除该段数据 · 支持为每个写作场景绑定默认模板'
                  : '多枚 Skill 可叠加挂载至审批台生成流，随用随装（本地与云端持久保存）'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {activeTab === 'templates' ? (
              <div className="flex flex-wrap items-center gap-2">
                {!creating && (onToggleAllMasterDefaults || onApplyAllMasterDefaults) && (
                  <button
                    type="button"
                    onClick={onToggleAllMasterDefaults || onApplyAllMasterDefaults}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      allMasterDefaultsActive
                        ? 'border-accent bg-accent text-white hover:opacity-90'
                        : 'border-accent/40 bg-accent-soft text-accent hover:opacity-90'
                    }`}
                    title={
                      allMasterDefaultsActive
                        ? '全部 7 个写作场景当前已绑定全能超越融合母舰，点击即可一键取消并还原此前配置'
                        : '将全部 7 个写作场景的默认模板一键切换为全题材全能超越融合版（可随时取消）'
                    }
                  >
                    {allMasterDefaultsActive ? (
                      <>
                        <RotateCcw className="h-3.5 w-3.5" />
                        一键取消全能默认套件
                      </>
                    ) : (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        一键启用全能默认套件
                      </>
                    )}
                  </button>
                )}
                {!creating && modifiedTemplateCount > 0 && onResetAllTemplatesToDefault && (
                  <button
                    type="button"
                    onClick={() => setConfirmResetAllTemplates((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-500/15 dark:text-amber-300 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    全部恢复默认 ({modifiedTemplateCount})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (creating) {
                      setCreating(false);
                      setEditingTemplateId(null);
                    } else {
                      openNewTemplateForm();
                    }
                  }}
                  className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {creating ? '返回浏览模板' : '新建模板'}
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                {!creatingSkill && modifiedSkillCount > 0 && onResetAllSkillsToDefault && (
                  <button
                    type="button"
                    onClick={() => setConfirmResetAll((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-500/15 dark:text-amber-300 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    全部恢复默认 ({modifiedSkillCount})
                  </button>
                )}
                {canSaveSkill && (
                  <button
                    type="button"
                    onClick={() => {
                      if (creatingSkill) {
                        setCreatingSkill(false);
                        setEditingSkillId(null);
                      } else {
                        openNewSkillForm();
                      }
                    }}
                    className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {creatingSkill ? '返回 Skill 列表' : '新建 Skill'}
                  </button>
                )}
              </div>
            )}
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

        {/* Body */}
        {activeTab === 'skills' ? (
          creatingSkill ? (
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/40 px-4 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2 text-[var(--text-secondary)]">
                  <span className="font-semibold text-[var(--text-primary)]">
                    {editingSkillTarget
                      ? editingSkillTarget.isOfficial
                        ? '手动修改官方 Skill（非破坏覆盖，随时可恢复出厂默认）'
                        : '手动修改自建 Skill'
                      : '新建自定义写作 Skill'}
                  </span>
                  {editingSkillTarget?.isModified && (
                    <span className="font-semibold text-amber-600 dark:text-amber-400">
                      · 当前已修改
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {editingSkillTarget?.defaultSnapshot && (
                    <button
                      type="button"
                      onClick={() => setShowOriginalDiff((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-accent whitespace-nowrap"
                    >
                      <Eye className="h-3 w-3" />
                      {showOriginalDiff ? '收起原始架构' : '对照原始默认架构'}
                      {showOriginalDiff ? (
                        <ChevronUp className="h-3 w-3" />
                      ) : (
                        <ChevronDown className="h-3 w-3" />
                      )}
                    </button>
                  )}
                  {editingSkillTarget?.defaultSnapshot && (
                    <button
                      type="button"
                      onClick={() => {
                        const snap = editingSkillTarget.defaultSnapshot!;
                        setSkillDraftName(snap.name);
                        setSkillDraftStage(snap.stage);
                        setSkillDraftDesc(snap.description);
                        setSkillDraftInstruction(snap.instruction);
                        onResetSkillToDefault?.(editingSkillTarget.id);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-700 hover:bg-amber-500/15 dark:text-amber-300 whitespace-nowrap"
                    >
                      <RotateCcw className="h-3 w-3" />
                      恢复此项默认
                    </button>
                  )}
                </div>
              </div>

              {showOriginalDiff && editingSkillTarget?.defaultSnapshot && (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/35 p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                    <span>
                      原始默认架构 · {SKILL_STAGE_LABELS[editingSkillTarget.defaultSnapshot.stage]} ·{' '}
                      {editingSkillTarget.defaultSnapshot.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const snap = editingSkillTarget.defaultSnapshot!;
                        setSkillDraftName(snap.name);
                        setSkillDraftStage(snap.stage);
                        setSkillDraftDesc(snap.description);
                        setSkillDraftInstruction(snap.instruction);
                        notify('已将原始默认内容填入下方编辑框，点击「保存并同步全局」生效', 'info');
                      }}
                      className="font-medium text-accent hover:underline"
                    >
                      一键填充至表单
                    </button>
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    简介：{editingSkillTarget.defaultSnapshot.description}
                  </p>
                  <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                    {editingSkillTarget.defaultSnapshot.instruction}
                  </pre>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    Skill 名称
                  </label>
                  <input
                    type="text"
                    value={skillDraftName}
                    onChange={(e) => setSkillDraftName(e.target.value)}
                    placeholder="例如：冷幽默短句节奏"
                    className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    适用写作阶段
                  </label>
                  <select
                    value={skillDraftStage}
                    onChange={(e) => setSkillDraftStage(e.target.value as WritingSkillStage)}
                    className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
                  >
                    {(Object.keys(SKILL_STAGE_LABELS) as WritingSkillStage[]).map((stage) => (
                      <option key={stage} value={stage}>
                        {SKILL_STAGE_LABELS[stage]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  一句话作用说明
                </label>
                <input
                  type="text"
                  value={skillDraftDesc}
                  onChange={(e) => setSkillDraftDesc(e.target.value)}
                  placeholder="说明挂载后会对正文/大纲产生什么约束效果"
                  className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <label className="font-medium text-[var(--text-secondary)]">
                    实际注入指令（保存后即时同步全站所有写作模块）
                  </label>
                  <span className="font-num text-[11px] text-[var(--text-muted)]">
                    {skillDraftInstruction.length} / 6000 字
                  </span>
                </div>
                <textarea
                  rows={8}
                  value={skillDraftInstruction}
                  onChange={(e) => setSkillDraftInstruction(e.target.value)}
                  placeholder="例如：【Skill·冷幽默短句节奏】尽量使用12字以内的干脆短句推进动作，对话里偶尔用算账或日常物件消解紧张气氛，禁止强行抒情。"
                  className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-3 text-xs leading-relaxed"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <span className="text-[11px] text-[var(--text-muted)]">
                  {editingSkillTarget?.hasDefaultSnapshot
                    ? '提示：修改后随时可恢复原始默认架构，并自动随 JSON 备份导出。'
                    : '新建后会自动记录初版快照，后续改写也可一键恢复初版默认。'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingSkill(false);
                      setEditingSkillId(null);
                    }}
                    className="rounded-lg border border-[var(--border-strong)] px-4 py-2 text-xs"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveSkillFormSubmit}
                    className="btn-accent rounded-lg px-5 py-2 text-xs font-semibold"
                  >
                    保存并同步全局
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex min-h-[460px] flex-1 flex-col overflow-hidden">
              {confirmResetAll && onResetAllSkillsToDefault && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/35 bg-amber-500/10 px-6 py-2.5 text-xs">
                  <span className="text-amber-800 dark:text-amber-200">
                    确认将当前 {modifiedSkillCount} 项已改写 Skill 全部恢复为原始默认架构？（新增的自建 Skill 不会被删除）
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmResetAll(false)}
                      className="rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 text-[11px]"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onResetAllSkillsToDefault();
                        setConfirmResetAll(false);
                      }}
                      className="rounded-md bg-amber-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                    >
                      确认全部恢复默认
                    </button>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-6 py-3">
                <div className="space-y-1.5">
                  <div className="flex flex-wrap gap-1">
                    <button
                      type="button"
                      onClick={() => setSkillStageFilter('all')}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                        skillStageFilter === 'all'
                          ? 'bg-accent-soft text-accent'
                          : 'text-[var(--text-muted)] hover:bg-[var(--surface-muted)]'
                      }`}
                    >
                      全部阶段
                    </button>
                    {(Object.keys(SKILL_STAGE_LABELS) as WritingSkillStage[]).map((stage) => (
                      <button
                        key={stage}
                        type="button"
                        onClick={() => setSkillStageFilter(stage)}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                          skillStageFilter === stage
                            ? 'bg-accent-soft text-accent'
                            : 'text-[var(--text-muted)] hover:bg-[var(--surface-muted)]'
                        }`}
                      >
                        {SKILL_STAGE_LABELS[stage]}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {(
                      [
                        { id: 'all', label: '全部来源' },
                        { id: 'official', label: '官方基准' },
                        { id: 'custom', label: '自建 Skill' },
                        { id: 'modified', label: `已修改 (${modifiedSkillCount})` },
                      ] as const
                    ).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setSkillSourceFilter(s.id)}
                        className={`rounded px-2 py-0.5 whitespace-nowrap ${
                          skillSourceFilter === s.id
                            ? 'bg-[var(--surface-muted)] font-semibold text-[var(--text-primary)]'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="relative w-full sm:w-56">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    type="text"
                    value={skillSearch}
                    onChange={(e) => setSkillSearch(e.target.value)}
                    placeholder="搜索 Skill 名称或规则…"
                    className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] py-1.5 pl-8 pr-3 text-xs"
                  />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-6">
                {filteredSkills.length === 0 ? (
                  <p className="py-12 text-center text-xs text-[var(--text-muted)]">
                    暂无匹配的写作 Skill
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                    {filteredSkills.map((skill) => {
                      const mounted = mountedSkillIds.includes(skill.id);
                      const canEditThis =
                        Boolean(onSaveSkill) || (!skill.isOfficial && Boolean(onSaveCustomSkill));
                      return (
                        <div
                          key={skill.id}
                          className={`flex flex-col justify-between rounded-xl border p-4 transition-colors ${
                            mounted
                              ? 'border-accent bg-accent-soft/60'
                              : skill.isModified
                                ? 'border-amber-500/40 bg-amber-500/[0.04]'
                                : 'border-[var(--border)] bg-[var(--surface-elevated)]'
                          }`}
                        >
                          <div className="space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-[11px] font-medium text-accent">
                                  {SKILL_STAGE_LABELS[skill.stage]} ·{' '}
                                  {skill.isFusionMaster
                                    ? '全能融合母舰'
                                    : skill.isOfficial
                                      ? '墨枢细分'
                                      : '自定义 Skill'}
                                  {skill.genreScope ? ` · ${skill.genreScope}` : ''}
                                  {skill.isModified && (
                                    <span className="ml-1.5 font-semibold text-amber-600 dark:text-amber-400">
                                      · 已修改
                                    </span>
                                  )}
                                </p>
                                <h3 className="mt-0.5 text-sm font-bold text-[var(--text-primary)]">
                                  {skill.name}
                                </h3>
                              </div>
                              {onToggleMountSkill && (
                                <button
                                  type="button"
                                  onClick={() => onToggleMountSkill(skill.id)}
                                  className={`shrink-0 rounded-md px-3 py-1 text-xs font-semibold whitespace-nowrap ${
                                    mounted
                                      ? 'btn-accent'
                                      : 'border border-[var(--border-strong)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                                  }`}
                                >
                                  {mounted ? '已挂载' : '挂载'}
                                </button>
                              )}
                            </div>
                            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                              {skill.description}
                            </p>
                            <p className="line-clamp-4 rounded-lg bg-[var(--surface-muted)]/60 p-2.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                              {skill.instruction}
                            </p>
                          </div>

                          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-2">
                            <div className="flex items-center gap-2">
                              {canEditThis && (
                                <button
                                  type="button"
                                  onClick={() => openSkillEditor(skill)}
                                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-accent hover:text-accent whitespace-nowrap"
                                >
                                  <Pencil className="h-3 w-3" />
                                  手动编辑
                                </button>
                              )}
                              {skill.isModified && onResetSkillToDefault && (
                                <button
                                  type="button"
                                  onClick={() => onResetSkillToDefault(skill.id)}
                                  className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-700 hover:bg-amber-500/15 dark:text-amber-300 whitespace-nowrap"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  恢复默认
                                </button>
                              )}
                            </div>

                            {!skill.isOfficial && onDeleteCustomSkill && (
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteCustomSkill(skill.id);
                                  notify(`已删除 Skill「${skill.name}」`, 'info');
                                }}
                                className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-rose-500"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                删除
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] px-6 py-3 text-xs">
                <span className="font-num text-[var(--text-muted)]">
                  当前已挂载 {mountedSkillIds.length} 枚写作 Skill · 已调优 {modifiedSkillCount} 枚（修改后实时同步全站）
                </span>
                <button
                  type="button"
                  onClick={onClose}
                  className="btn-accent rounded-lg px-4 py-1.5 font-semibold"
                >
                  完成配置
                </button>
              </div>
            </div>
          )
        ) : creating ? (
          <div className="flex-1 overflow-y-auto p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/40 px-4 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2 text-[var(--text-secondary)]">
                <span className="font-semibold text-[var(--text-primary)]">
                  {editingTemplateTarget
                    ? editingTemplateTarget.isOfficial
                      ? '手动修改官方模板（非破坏覆盖，随时可恢复出厂默认）'
                      : '手动修改自建模板'
                    : '新建自定义提示词模板'}
                </span>
                {editingTemplateTarget && isTplModified(editingTemplateTarget) && (
                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                    · 当前已修改
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {editingTemplateTarget?.defaultSnapshot && (
                  <button
                    type="button"
                    onClick={() => setShowOriginalTemplateDiff((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-accent whitespace-nowrap"
                  >
                    <Eye className="h-3 w-3" />
                    {showOriginalTemplateDiff ? '收起原始默认' : '对照原始默认架构'}
                    {showOriginalTemplateDiff ? (
                      <ChevronUp className="h-3 w-3" />
                    ) : (
                      <ChevronDown className="h-3 w-3" />
                    )}
                  </button>
                )}
                {editingTemplateTarget?.defaultSnapshot && (
                  <button
                    type="button"
                    onClick={() => {
                      const snap = editingTemplateTarget.defaultSnapshot!;
                      setDraftName(snap.name);
                      setDraftScene(snap.scene);
                      setDraftDesc(snap.description);
                      setDraftContent(snap.content);
                      setDraftWordMin(typeof snap.wordMin === 'number' ? snap.wordMin : '');
                      setDraftWordMax(typeof snap.wordMax === 'number' ? snap.wordMax : '');
                      const snapMap = new Map(
                        (snap.variables || []).map((v) => [
                          v.contextKey || inferContextKey(v.key),
                          v.enabled,
                        ])
                      );
                      setDraftVars(
                        ALL_CONTEXT_KEYS.map((k) => ({
                          contextKey: k,
                          ...CONTEXT_VARIABLE_META[k],
                          enabled: snapMap.has(k) ? Boolean(snapMap.get(k)) : true,
                        }))
                      );
                      onResetTemplateToDefault?.(editingTemplateTarget.id);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-700 hover:bg-amber-500/15 dark:text-amber-300 whitespace-nowrap"
                  >
                    <RotateCcw className="h-3 w-3" />
                    恢复此项默认
                  </button>
                )}
              </div>
            </div>

            {showOriginalTemplateDiff && editingTemplateTarget?.defaultSnapshot && (
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/35 p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>
                    原始默认 · {SCENE_LABELS[editingTemplateTarget.defaultSnapshot.scene]} ·{' '}
                    {editingTemplateTarget.defaultSnapshot.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const snap = editingTemplateTarget.defaultSnapshot!;
                      setDraftName(snap.name);
                      setDraftScene(snap.scene);
                      setDraftDesc(snap.description);
                      setDraftContent(snap.content);
                      setDraftWordMin(typeof snap.wordMin === 'number' ? snap.wordMin : '');
                      setDraftWordMax(typeof snap.wordMax === 'number' ? snap.wordMax : '');
                      const snapMap = new Map(
                        (snap.variables || []).map((v) => [
                          v.contextKey || inferContextKey(v.key),
                          v.enabled,
                        ])
                      );
                      setDraftVars(
                        ALL_CONTEXT_KEYS.map((k) => ({
                          contextKey: k,
                          ...CONTEXT_VARIABLE_META[k],
                          enabled: snapMap.has(k) ? Boolean(snapMap.get(k)) : true,
                        }))
                      );
                      notify('已将原始默认内容填入编辑框，点击「保存并同步全局」生效', 'info');
                    }}
                    className="font-medium text-accent hover:underline"
                  >
                    一键填充至表单
                  </button>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  说明：{editingTemplateTarget.defaultSnapshot.description}
                </p>
                <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                  {editingTemplateTarget.defaultSnapshot.content}
                </pre>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">模板名称</label>
                <input
                  type="text"
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  placeholder="例如：诡异规则流强钩子续写"
                  className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">适用场景</label>
                <select
                  value={draftScene}
                  onChange={(e) => setDraftScene(e.target.value as PromptScene)}
                  className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
                >
                  {(Object.keys(SCENE_LABELS) as Array<PromptScene | 'all'>)
                    .filter((k) => k !== 'all')
                    .map((k) => (
                      <option key={k} value={k}>
                        {SCENE_LABELS[k]}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">一句话说明</label>
              <input
                type="text"
                value={draftDesc}
                onChange={(e) => setDraftDesc(e.target.value)}
                placeholder="说明该模板擅长的文风、视角或避雷重点"
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  默认字数下限（留空则不限制）
                </label>
                <input
                  type="number"
                  min={200}
                  max={10000}
                  value={draftWordMin}
                  onChange={(e) =>
                    setDraftWordMin(e.target.value === '' ? '' : Number(e.target.value) || 1800)
                  }
                  placeholder="如 1800"
                  className="font-num focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  默认字数上限（留空则不限制）
                </label>
                <input
                  type="number"
                  min={200}
                  max={12000}
                  value={draftWordMax}
                  onChange={(e) =>
                    setDraftWordMax(e.target.value === '' ? '' : Number(e.target.value) || 2400)
                  }
                  placeholder="如 2400"
                  className="font-num focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-xs">
                <label className="font-medium text-[var(--text-secondary)]">
                  指令内容（保存后即时同步全站写作审批台）
                </label>
                <span className="font-num text-[11px] text-[var(--text-muted)]">
                  {draftContent.length} 字
                </span>
              </div>
              <textarea
                rows={8}
                value={draftContent}
                onChange={(e) => setDraftContent(e.target.value)}
                placeholder="例如：采用贴身限知视角，不要全知剧透；动作先行，人物对话中保留潜台词交锋；禁止连续三段纯说明文字……"
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-3 text-xs leading-relaxed"
              />
            </div>

            <div>
              <p className="mb-2 text-xs font-medium text-[var(--text-secondary)]">
                关联 @ 上下文变量（关闭项将从后端请求体真实移除）
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {draftVars.map((v) => (
                  <button
                    key={v.key}
                    type="button"
                    onClick={() =>
                      setDraftVars((prev) =>
                        prev.map((item) =>
                          item.key === v.key ? { ...item, enabled: !item.enabled } : item
                        )
                      )
                    }
                    className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left text-xs ${
                      v.enabled
                        ? 'border-accent bg-accent-soft text-[var(--text-primary)]'
                        : 'border-[var(--border)] text-[var(--text-muted)]'
                    }`}
                  >
                    <span>{v.label}</span>
                    <span className="text-[11px]">{v.enabled ? '注入' : '裁剪'}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <span className="text-[11px] text-[var(--text-muted)]">
                {editingTemplateTarget?.defaultSnapshot
                  ? '提示：修改后可随时单项恢复默认，也会随 JSON 备份包导出迁移。'
                  : '新建后将记录初版快照，后续改写也可一键还原初版。'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCreating(false);
                    setEditingTemplateId(null);
                  }}
                  className="rounded-lg border border-[var(--border-strong)] px-4 py-2 text-xs"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={handleCreateOrEditTemplateSubmit}
                  className="btn-accent rounded-lg px-5 py-2 text-xs font-semibold"
                >
                  {editingTemplateTarget ? '保存并同步全局' : '保存并使用模板'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex min-h-[460px] flex-1 flex-col overflow-hidden">
            {confirmResetAllTemplates && onResetAllTemplatesToDefault && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/35 bg-amber-500/10 px-6 py-2.5 text-xs">
                <span className="text-amber-800 dark:text-amber-200">
                  确认将当前 {modifiedTemplateCount} 项已改写模板（含上下文变量开关）全部恢复为默认配置？（新增的自建模板不会被删除）
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setConfirmResetAllTemplates(false)}
                    className="rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1 text-[11px]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onResetAllTemplatesToDefault();
                      setConfirmResetAllTemplates(false);
                    }}
                    className="rounded-md bg-amber-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                  >
                    确认全部恢复默认
                  </button>
                </div>
              </div>
            )}

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
              {/* Left List */}
              <div className="flex w-full flex-col border-b border-[var(--border)] md:w-[45%] md:border-b-0 md:border-r">
                <div className="space-y-2.5 border-b border-[var(--border)] p-4">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="搜索模板名称或写作规则…"
                      className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] py-1.5 pl-8 pr-3 text-xs"
                    />
                  </div>

                  <div className="flex flex-wrap gap-1">
                    {(Object.keys(SCENE_LABELS) as Array<PromptScene | 'all'>).map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setSceneFilter(key)}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                          sceneFilter === key
                            ? 'bg-accent-soft text-accent'
                            : 'text-[var(--text-muted)] hover:bg-[var(--surface-muted)]'
                        }`}
                      >
                        {SCENE_LABELS[key]}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-1">
                      {(
                        [
                          { id: 'all', label: '全部来源' },
                          { id: 'official', label: '墨枢原创' },
                          { id: 'custom', label: '我的模板' },
                          { id: 'modified', label: `已修改 (${modifiedTemplateCount})` },
                        ] as const
                      ).map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setSourceFilter(s.id)}
                          className={`rounded px-2 py-0.5 whitespace-nowrap ${
                            sourceFilter === s.id
                              ? 'bg-[var(--surface-muted)] font-semibold text-[var(--text-primary)]'
                              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                    <span className="font-num text-[var(--text-muted)]">
                      共 {filteredTemplates.length} 条
                    </span>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-3 space-y-2">
                  {filteredTemplates.length === 0 ? (
                    <p className="py-10 text-center text-xs text-[var(--text-muted)]">
                      暂无匹配的提示词模板
                    </p>
                  ) : (
                    filteredTemplates.map((tpl) => {
                      const selected = activeTemplate?.id === tpl.id;
                      const isDefault = sceneDefaults[tpl.scene] === tpl.id;
                      const tplModified = isTplModified(tpl);
                      const vars = getEffectiveVariables(tpl, templateVarOverrides);
                      const onCount = vars.filter((v) => v.enabled).length;
                      return (
                        <div
                          key={tpl.id}
                          onClick={() => setActiveId(tpl.id)}
                          className={`cursor-pointer rounded-xl border p-3.5 transition-colors ${
                            selected
                              ? 'border-accent bg-accent-soft/70'
                              : tplModified
                                ? 'border-amber-500/40 bg-amber-500/[0.04] hover:border-amber-500/60'
                                : 'border-[var(--border)] bg-[var(--surface-elevated)] hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="text-xs font-bold text-[var(--text-primary)]">
                              {tpl.name}
                            </h3>
                            <span className="shrink-0 text-[11px] font-medium text-accent whitespace-nowrap">
                              {SCENE_LABELS[tpl.scene]}
                            </span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                            {tpl.description}
                          </p>
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span>{tpl.isFusionMaster ? '全能融合 · 推荐' : tpl.author}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-num">
                                {onCount}/{vars.length} 上下文
                              </span>
                              {isDefault && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-semibold text-accent">场景默认</span>
                                </>
                              )}
                              {tplModified && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                                    已修改
                                  </span>
                                </>
                              )}
                            </span>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {canEditTemplate(tpl) && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openTemplateEditor(tpl);
                                  }}
                                  className="inline-flex items-center gap-0.5 rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] hover:border-accent hover:text-accent whitespace-nowrap"
                                  title="手动编辑该模板"
                                >
                                  <Pencil className="h-2.5 w-2.5" />
                                  编辑
                                </button>
                              )}
                              {tplModified && onResetTemplateToDefault && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onResetTemplateToDefault(tpl.id);
                                  }}
                                  className="inline-flex items-center gap-0.5 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 hover:bg-amber-500/15 dark:text-amber-300 whitespace-nowrap"
                                  title="单项恢复为默认模板"
                                >
                                  <RotateCcw className="h-2.5 w-2.5" />
                                  恢复
                                </button>
                              )}
                              {!tpl.isOfficial && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDeleteCustomTemplate(tpl.id);
                                    notify('已删除自定义模板', 'info');
                                  }}
                                  className="text-[var(--text-muted)] hover:text-rose-500"
                                  aria-label="删除模板"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Right Detail & Real Variable Toggles */}
              <div className="flex flex-1 flex-col justify-between overflow-y-auto p-5">
                {activeTemplate ? (
                  <div className="space-y-4">
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-base font-bold text-[var(--text-primary)]">
                          {activeTemplate.name}
                        </h3>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-xs font-medium text-accent whitespace-nowrap">
                            {SCENE_LABELS[activeTemplate.scene]}
                          </span>
                          {canEditTemplate(activeTemplate) && (
                            <button
                              type="button"
                              onClick={() => openTemplateEditor(activeTemplate)}
                              className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-accent hover:text-accent whitespace-nowrap"
                            >
                              <Pencil className="h-3 w-3" />
                              编辑模板
                            </button>
                          )}
                          {activeTemplateModified && onResetTemplateToDefault && (
                            <button
                              type="button"
                              onClick={() => onResetTemplateToDefault(activeTemplate.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-700 hover:bg-amber-500/15 dark:text-amber-300 whitespace-nowrap"
                            >
                              <RotateCcw className="h-3 w-3" />
                              恢复默认
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="mt-1 text-xs text-[var(--text-muted)]">
                        {activeTemplate.author}
                        {activeTemplate.genreScope ? ` · ${activeTemplate.genreScope}` : ''}
                        {activeTemplate.wordMin && activeTemplate.wordMax
                          ? ` · 推荐字数 ${activeTemplate.wordMin}–${activeTemplate.wordMax} 字`
                          : ''}
                        {isSceneDefault ? ' · 当前已设为该场景默认' : ''}
                        {activeTemplateModified ? ' · 已手动调优（可恢复默认）' : ''}
                      </p>
                      <p className="mt-2.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                        {activeTemplate.description}
                      </p>
                    </div>

                    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/50 p-3.5">
                      <p className="mb-1.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                        核心执行指令预览
                      </p>
                      <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--text-primary)]">
                        {activeTemplate.content}
                      </p>
                    </div>

                    <div>
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-[var(--text-primary)]">
                          @ 上下文变量真实裁剪开关
                        </p>
                        <span className="font-num text-[11px] text-[var(--text-muted)]">
                          已启用 {enabledCount} / {activeVariables.length} 项
                        </span>
                      </div>
                      {activeVariables.length === 0 ? (
                        <p className="text-xs text-[var(--text-muted)]">该模板未配置额外变量开关。</p>
                      ) : (
                        <div className="space-y-2">
                          {activeVariables.map((v) => (
                            <button
                              key={v.contextKey}
                              type="button"
                              onClick={() =>
                                onToggleTemplateVar(activeTemplate.id, v.contextKey, !v.enabled)
                              }
                              className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left transition-colors ${
                                v.enabled
                                  ? 'border-accent bg-accent-soft/50'
                                  : 'border-[var(--border)] opacity-65'
                              }`}
                            >
                              <div className="min-w-0 pr-3">
                                <p className="text-xs font-semibold text-[var(--text-primary)]">
                                  {v.label}
                                  <span className="ml-2 text-[11px] font-normal text-[var(--text-muted)]">
                                    {v.enabled ? '发送给 AI' : '已从请求剔除'}
                                  </span>
                                </p>
                                <p className="text-[11px] text-[var(--text-muted)]">
                                  {v.description}
                                </p>
                              </div>
                              <span
                                className={`flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                                  v.enabled
                                    ? 'justify-end bg-[var(--primary)]'
                                    : 'justify-start bg-[var(--border-strong)]'
                                }`}
                              >
                                <span className="h-4 w-4 rounded-full bg-white shadow" />
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-1 items-center justify-center text-xs text-[var(--text-muted)]">
                    请从左侧选择一个模板查看详情
                  </div>
                )}

                <div className="mt-5 flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--border)] pt-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={!activeTemplate || isSceneDefault}
                      onClick={handleToggleDefault}
                      className="focus-accent inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-3.5 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface-muted)] disabled:cursor-default disabled:opacity-60 whitespace-nowrap"
                    >
                      <BookmarkCheck className="h-3.5 w-3.5 text-accent" />
                      {isSceneDefault ? '已设为场景默认' : '设为该场景默认'}
                    </button>
                    {activeTemplate && activeTemplateModified && onResetTemplateToDefault && (
                      <button
                        type="button"
                        onClick={() => onResetTemplateToDefault(activeTemplate.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-700 hover:bg-amber-500/15 dark:text-amber-300 whitespace-nowrap"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        单项恢复默认
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onClose}
                      className="rounded-lg border border-[var(--border-strong)] px-4 py-2 text-xs"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={!activeTemplate}
                      onClick={handleConfirmUse}
                      className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-5 py-2 text-xs font-semibold whitespace-nowrap"
                    >
                      <Check className="h-3.5 w-3.5" />
                      选用此模板
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
