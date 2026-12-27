import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  History,
  Loader2,
  MessageSquare,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { formatModelOptionLabel } from '../modelRouting';
import { applySyncedChangesToNovel, saveNovelSnapshot } from '../outlineMatrix';
import {
  buildBrainstormFocusKey,
  canDismissBrainstormOnOutsideAction,
  clearBrainstormDraft,
  hasBrainstormDraftContent,
  loadBrainstormDraft,
  saveBrainstormDraft,
} from '../services/brainstormDraftStore';
import { OFFICIAL_WRITING_SKILLS } from '../skills';
import {
  FREE_MODEL_OPTIONS,
  FreeModelId,
  LocalBrainstormMessage,
  Novel,
  SkillRecommendationResult,
  SyncedChangeItem,
  THINKING_LEVEL_OPTIONS,
  ThinkingLevelOption,
  WritingSkill,
  getModelMeta,
  normalizeThinkingLevel,
} from '../types';
import { getNovelChapters, uid } from '../utils';
import { SkillMountBar } from './SkillMountBar';
import { SyncedChangesReviewList } from './SyncedChangesReviewList';

export interface BrainstormFocusTarget {
  kind: 'master_section' | 'volume' | 'chapter';
  heading?: string;
  volumeIndex?: number;
  volumeTitle?: string;
  chapterNumber?: number;
  chapterTitle?: string;
  content: string;
  surroundingContext?: string;
}

interface LocalBrainstormDrawerProps {
  open: boolean;
  novel: Novel;
  focus: BrainstormFocusTarget | null;
  defaultModel: FreeModelId;
  recommendedModel?: FreeModelId;
  lightUtilityModel?: FreeModelId;
  defaultThinkingLevel?: ThinkingLevelOption;
  skills?: WritingSkill[];
  onOpenSkillLibrary?: (focusSkillId?: string) => void;
  onResetSkillToDefault?: (skillId: string) => void;
  mountedSkillIds?: string[];
  onToggleMountSkill?: (skillId: string) => void;
  onSetMountedSkillIds?: (ids: string[]) => void;
  onClose: () => void;
  onApplyNovelChanges: (nextNovel: Novel, summaryLines: string[], snapshotLabel: string) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

const QUICK_PROMPTS = [
  {
    label: '反派降智纠偏',
    prompt: '这段剧情里反派或配角是否显得降智/工具人？请给出保留主线爽感但更有智商博弈的改写方向。',
  },
  {
    label: '去注水强推进',
    prompt: '感觉这段节奏拖沓或有过渡注水感，请压缩无效过场、合并冲突并强化章末主钩。',
  },
  {
    label: '补齐代价防崩盘',
    prompt: '检查这段涉及的突破、收获或金手指介入，是否明确标出代价折损与消耗账本，防止战力通胀。',
  },
  {
    label: '强化信息差反转',
    prompt: '如何在这里叠加一层角色信息差或延迟反转，让爽点更痛快且自然衔接前后文伏笔？',
  },
];

export function LocalBrainstormDrawer({
  open,
  novel,
  focus,
  defaultModel,
  recommendedModel,
  lightUtilityModel = 'gemini-3.5-flash-lite',
  defaultThinkingLevel = 'auto',
  skills = OFFICIAL_WRITING_SKILLS,
  onOpenSkillLibrary,
  onResetSkillToDefault,
  mountedSkillIds: mountedSkillIdsProp,
  onToggleMountSkill,
  onSetMountedSkillIds,
  onClose,
  onApplyNovelChanges,
  notify,
}: LocalBrainstormDrawerProps) {
  const [model, setModel] = useState<FreeModelId>(defaultModel);
  const [thinkingLevel, setThinkingLevel] = useState<ThinkingLevelOption>(() =>
    normalizeThinkingLevel(defaultModel, defaultThinkingLevel)
  );
  const [localSkillIds, setLocalSkillIds] = useState<string[]>([]);
  const mountedSkillIds = mountedSkillIdsProp ?? localSkillIds;
  const [skillRec, setSkillRec] = useState<SkillRecommendationResult | null>(null);
  const [skillRecLoading, setSkillRecLoading] = useState(false);

  const [messages, setMessages] = useState<LocalBrainstormMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [showContextPreview, setShowContextPreview] = useState(false);

  const [pendingChanges, setPendingChanges] = useState<SyncedChangeItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [itemFailureReasons, setItemFailureReasons] = useState<Record<string, string>>({});
  const [lastAppliedBackup, setLastAppliedBackup] = useState<{
    preNovel: Novel;
    appliedCount: number;
    label: string;
  } | null>(null);
  const [restoredFromAt, setRestoredFromAt] = useState<number | null>(null);
  const [dismissGuardHint, setDismissGuardHint] = useState<string | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const hydratedKeyRef = useRef<string>('');
  const activeSessionKeyRef = useRef<string>('');
  const dismissHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listBottomRef = useRef<HTMLDivElement | null>(null);

  const focusKey = buildBrainstormFocusKey(focus);
  const sessionKey = novel.id && focusKey ? `${novel.id}::${focusKey}` : '';
  activeSessionKeyRef.current = sessionKey;

  const hasSessionContent = hasBrainstormDraftContent({
    messages,
    pendingChanges,
    input,
  });

  const triggerDismissGuardHint = () => {
    setDismissGuardHint(
      loading
        ? 'AI 正在生成中，已锁定窗口防止误触中断'
        : '已防止误触关闭：当前问答与补丁已自动暂存，如需收起请点击右上角「×」'
    );
    if (dismissHintTimerRef.current) clearTimeout(dismissHintTimerRef.current);
    dismissHintTimerRef.current = setTimeout(() => {
      setDismissGuardHint(null);
    }, 4500);
  };

  useEffect(() => {
    return () => {
      if (dismissHintTimerRef.current) clearTimeout(dismissHintTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setModel(defaultModel);
    setThinkingLevel(normalizeThinkingLevel(defaultModel, defaultThinkingLevel));
  }, [open, defaultModel, defaultThinkingLevel]);

  // Restore saved draft for this (novel, focusKey) instead of wiping content on reopen
  useEffect(() => {
    if (!open || !focus || !focusKey) {
      hydratedKeyRef.current = '';
      setDismissGuardHint(null);
      setConfirmClearOpen(false);
      return;
    }
    const saved = loadBrainstormDraft(novel.id, focusKey);
    if (saved) {
      setMessages(saved.messages);
      setPendingChanges(saved.pendingChanges);
      setSelectedIds(new Set(saved.selectedIds));
      setInput(saved.input);
      setRestoredFromAt(saved.updatedAt);
    } else {
      setMessages([]);
      setPendingChanges([]);
      setSelectedIds(new Set());
      setInput('');
      setRestoredFromAt(null);
    }
    setItemFailureReasons({});
    setLastAppliedBackup(null);
    setShowContextPreview(false);
    setDismissGuardHint(null);
    setConfirmClearOpen(false);
    hydratedKeyRef.current = sessionKey;
  }, [open, novel.id, focusKey, sessionKey]);

  // Persist current node's conversation, pending patches, selection, and input draft automatically
  useEffect(() => {
    if (!open || !focus || !focusKey) return;
    if (hydratedKeyRef.current !== sessionKey) return;
    saveBrainstormDraft(novel.id, focusKey, {
      messages,
      pendingChanges,
      selectedIds: Array.from(selectedIds),
      input,
    });
  }, [open, novel.id, focusKey, sessionKey, messages, pendingChanges, selectedIds, input]);

  useEffect(() => {
    listBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, pendingChanges.length]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (
        canDismissBrainstormOnOutsideAction({
          loading,
          messages,
          pendingChanges,
          input,
        })
      ) {
        onClose();
      } else {
        e.preventDefault();
        triggerDismissGuardHint();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, loading, messages, pendingChanges, input, onClose]);

  const allChapters = useMemo(
    () => getNovelChapters(novel).sort((a, b) => a.chapterNumber - b.chapterNumber),
    [novel]
  );

  const focusLabel = useMemo(() => {
    if (!focus) return '';
    if (focus.kind === 'master_section') {
      return `总纲小节 · ${focus.heading || '未命名小节'}`;
    }
    if (focus.kind === 'volume') {
      return `第 ${focus.volumeIndex || 1} 卷卷纲 · ${focus.volumeTitle || ''}`;
    }
    return `第 ${focus.chapterNumber || '?'} 章细纲 · ${focus.chapterTitle || ''}`;
  }, [focus]);

  const supportedLevels = useMemo(() => {
    const allowed = getModelMeta(model).supportedThinkingLevels;
    return THINKING_LEVEL_OPTIONS.filter((t) => allowed.includes(t.id));
  }, [model]);

  if (!open || !focus) return null;

  const buildPayloadContext = () => ({
    novel: {
      title: novel.title,
      categoryLine: novel.categoryLine,
      platform: novel.platform,
      coreConflict: novel.coreConflict,
      worldRules: novel.worldRules,
      powerHierarchy: novel.powerHierarchy,
      goldenFinger: novel.goldenFinger,
      protagonistIdentity: novel.protagonistProfile?.identity || '',
      upgradePath: novel.protagonistProfile?.upgradePath || '',
      masterOutlineExcerpt: (novel.masterOutline || '').slice(0, 2600),
    },
    focus,
    worldBible: novel.worldBible.slice(0, 40).map((b) => ({
      category: b.category,
      name: b.name,
      description: b.description,
      status: b.status,
      firstChapter: b.firstChapter,
      targetPayoff: b.targetPayoff,
      resolved: b.resolved,
    })),
    volumes: novel.volumes.map((v) => ({
      title: v.title,
      arc: v.arc,
    })),
    chapters: allChapters.slice(0, 45).map((c) => ({
      chapterNumber: c.chapterNumber,
      title: c.title,
      outline: c.outline,
      summary: c.summary,
    })),
  });

  const handleToggleSkill = (skillId: string) => {
    if (onToggleMountSkill) {
      onToggleMountSkill(skillId);
      return;
    }
    setLocalSkillIds((prev) =>
      prev.includes(skillId) ? prev.filter((id) => id !== skillId) : [...prev, skillId]
    );
  };

  const handleSetSkillIds = (ids: string[]) => {
    if (onSetMountedSkillIds) {
      onSetMountedSkillIds(ids);
      return;
    }
    setLocalSkillIds(ids);
  };

  const handleRecommendSkills = async () => {
    setSkillRecLoading(true);
    try {
      const res = await api.recommendSkills({
        taskType: 'outline_brainstorm',
        model: lightUtilityModel,
        novel: {
          title: novel.title,
          categoryLine: novel.categoryLine,
          platform: novel.platform,
          coreConflict: novel.coreConflict,
          goldenFinger: novel.goldenFinger,
          synopsis: novel.synopsis,
          worldRules: novel.worldRules,
        },
        chapter:
          focus.kind === 'chapter'
            ? {
                chapterNumber: focus.chapterNumber || 1,
                title: focus.chapterTitle || '',
                outline: focus.content.slice(0, 1200),
              }
            : {
                chapterNumber: focus.volumeIndex || 1,
                title: focus.heading || focus.volumeTitle || focusLabel,
                outline: focus.content.slice(0, 1200),
              },
        skills: skills.map((s) => ({
          id: s.id,
          name: s.name,
          stage: s.stage,
          description: s.description,
          isFusionMaster: s.isFusionMaster,
          genreScope: s.genreScope,
        })),
        currentlyMountedIds: mountedSkillIds,
      });
      setSkillRec(res);
      if (res.recommendedSkillIds.length > 0) {
        handleSetSkillIds(res.recommendedSkillIds);
        notify(`已匹配 ${res.recommendedSkillIds.length} 枚局部问答 Skill`, 'success');
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Skill 推荐失败', 'error');
    } finally {
      setSkillRecLoading(false);
    }
  };

  const handleSend = async (mode: 'diverge' | 'commit_changes', overridePrompt?: string) => {
    const promptText = (overridePrompt ?? input).trim();
    if (!promptText && mode === 'diverge') {
      notify('请输入对当前片段的疑问或修改想法', 'info');
      return;
    }
    const effectivePrompt =
      promptText ||
      '请结合以上问答讨论确定的最优方案，生成完整的局部改动以及所有受关联前后章、卷纲与设定库的联动补丁清单。';

    const requestNovelId = novel.id;
    const requestFocusKey = focusKey;
    const requestSessionKey = sessionKey;
    const prevPendingChanges = pendingChanges;
    const prevSelectedIds = Array.from(selectedIds);
    const nextInput = overridePrompt ? input : '';

    const userMsg: LocalBrainstormMessage = {
      id: uid('bm'),
      role: 'user',
      content: effectivePrompt,
      createdAt: Date.now(),
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (!overridePrompt) setInput('');
    setRestoredFromAt(null);
    setDismissGuardHint(null);
    setLoading(true);

    // Immediately persist the user prompt so refreshing mid-generation won't lose it
    saveBrainstormDraft(requestNovelId, requestFocusKey, {
      messages: nextHistory,
      pendingChanges: prevPendingChanges,
      selectedIds: prevSelectedIds,
      input: nextInput,
    });

    const mountedSkills = skills
      .filter((s) => mountedSkillIds.includes(s.id))
      .map((s) => ({ name: s.name, instruction: s.instruction }));

    try {
      const res = await api.outlineBrainstorm({
        ...buildPayloadContext(),
        history: messages.map((m) => ({ role: m.role, content: m.content })),
        prompt: effectivePrompt,
        mode,
        mountedSkills,
        model,
        thinkingLevel,
      });

      const assistantMsg: LocalBrainstormMessage = {
        id: uid('bm'),
        role: 'assistant',
        content: res.reply,
        directions: res.directions,
        changes: res.changes,
        createdAt: Date.now(),
        modelUsed: res.modelUsed || model,
      };
      const finalHistory = [...nextHistory, assistantMsg];
      const nextChanges = res.changes && res.changes.length > 0 ? res.changes : prevPendingChanges;
      const nextSelected =
        res.changes && res.changes.length > 0 ? res.changes.map((c) => c.id) : prevSelectedIds;

      // Always save to the originating node's storage slot even if the drawer closed/switched mid-flight
      saveBrainstormDraft(requestNovelId, requestFocusKey, {
        messages: finalHistory,
        pendingChanges: nextChanges,
        selectedIds: nextSelected,
        input: nextInput,
      });

      if (activeSessionKeyRef.current === requestSessionKey) {
        setMessages(finalHistory);
        if (res.changes && res.changes.length > 0) {
          setPendingChanges(res.changes);
          setSelectedIds(new Set(res.changes.map((c) => c.id)));
          notify(`已生成 ${res.changes.length} 项联动修订补丁，请在下方核对后应用`, 'success');
        } else if (mode === 'commit_changes') {
          notify('AI 未输出可写回的结构化补丁，可补充具体修改要求后重试', 'info');
        }
      } else {
        notify('后台局部问答已生成完成，已自动暂存回原节点，重新打开即可查看', 'success');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '问答推演失败';
      notify(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleClearSession = () => {
    clearBrainstormDraft(novel.id, focusKey);
    setMessages([]);
    setPendingChanges([]);
    setSelectedIds(new Set());
    setItemFailureReasons({});
    setLastAppliedBackup(null);
    setInput('');
    setRestoredFromAt(null);
    setConfirmClearOpen(false);
    setDismissGuardHint(null);
    notify('已清空当前节点的问答暂存记录', 'info');
  };

  const handleApplySelected = () => {
    const chosen = pendingChanges.filter((c) => selectedIds.has(c.id));
    if (chosen.length === 0) {
      notify('请先勾选至少一项要应用的改动', 'info');
      return;
    }
    const label = `局部问答联改：${focusLabel}（${chosen.length}项）`;
    const preApplySnapshot = JSON.parse(JSON.stringify(novel)) as Novel;
    saveNovelSnapshot(novel, label);
    const {
      nextNovel,
      appliedCount,
      missingIds,
      staleIds,
      ambiguousIds,
      failedItems,
      summaryLines,
    } = applySyncedChangesToNovel(novel, chosen);
    if (appliedCount === 0) {
      const reasonMap: Record<string, string> = {};
      for (const f of failedItems) reasonMap[f.id] = f.reason;
      setItemFailureReasons(reasonMap);
      const firstReason = failedItems[0]?.reason ? `（${failedItems[0].reason}）` : '';
      notify(`所选 ${chosen.length} 项改动均未命中有效目标${firstReason}，请查看卡片红框或编辑新值`, 'error');
      return;
    }
    onApplyNovelChanges(nextNovel, summaryLines, label);
    setLastAppliedBackup({ preNovel: preApplySnapshot, appliedCount, label });
    if (failedItems.length > 0) {
      const failedIdSet = new Set(failedItems.map((f) => f.id));
      const reasonMap: Record<string, string> = {};
      for (const f of failedItems) reasonMap[f.id] = f.reason;
      setItemFailureReasons(reasonMap);
      const breakdown = [
        staleIds.length ? `版本过期 ${staleIds.length}` : '',
        missingIds.length ? `未找到目标 ${missingIds.length}` : '',
        ambiguousIds.length ? `同名歧义 ${ambiguousIds.length}` : '',
      ]
        .filter(Boolean)
        .join('、');
      const failedPreview = failedItems
        .slice(0, 2)
        .map((f) => `${f.title}：${f.reason}`)
        .join('；');
      setPendingChanges((prev) => prev.filter((c) => failedIdSet.has(c.id)));
      setSelectedIds(failedIdSet);
      notify(
        `已应用 ${appliedCount} 项，另有 ${failedItems.length} 项未应用已保留（${breakdown ? `${breakdown} · ` : ''}${failedPreview}）`,
        'error'
      );
      return;
    }
    setItemFailureReasons({});
    setPendingChanges([]);
    setSelectedIds(new Set());
  };

  const handleUndoApplied = () => {
    if (!lastAppliedBackup) return;
    const restored: Novel = {
      ...lastAppliedBackup.preNovel,
      revision: (novel.revision ?? 0) + 1,
      lastEditSource: 'rollback',
      updatedAt: Date.now(),
    };
    onApplyNovelChanges(restored, [`撤销 ${lastAppliedBackup.label}`], '撤销局部联改');
    setLastAppliedBackup(null);
    notify(`已一键撤销上次应用的 ${lastAppliedBackup.appliedCount} 项局部联改`, 'success');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-[1px]"
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        if (
          canDismissBrainstormOnOutsideAction({
            loading,
            messages,
            pendingChanges,
            input,
          })
        ) {
          onClose();
        } else {
          triggerDismissGuardHint();
        }
      }}
    >
      <div className="flex h-full w-full max-w-3xl xl:max-w-4xl flex-col overflow-hidden border-l border-[var(--border-strong)] bg-[var(--surface)] shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <MessageSquare className="h-4 w-4 shrink-0 text-accent" />
              <h3 className="truncate text-sm font-bold text-[var(--text-primary)]">
                局部剧情 AI 问答发散与联动改写
              </h3>
            </div>
            <p className="mt-0.5 truncate text-xs font-medium text-accent">{focusLabel}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {hasSessionContent && !loading && !confirmClearOpen && (
              <button
                type="button"
                onClick={() => setConfirmClearOpen(true)}
                title="清空当前节点的问答暂存记录"
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--text-muted)] hover:border-rose-400/50 hover:text-rose-600 dark:hover:text-rose-400"
              >
                <Trash2 className="h-3 w-3" />
                清空
              </button>
            )}
            {confirmClearOpen && (
              <div className="flex items-center gap-1 rounded-lg border border-rose-400/50 bg-rose-500/10 px-2 py-1 text-[11px]">
                <span className="text-rose-700 dark:text-rose-300">确认清空？</span>
                <button
                  type="button"
                  onClick={handleClearSession}
                  className="font-semibold text-rose-700 underline dark:text-rose-300"
                >
                  清空
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearOpen(false)}
                  className="ml-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  取消
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              aria-label="收起抽屉（内容自动保留）"
              title="收起抽屉（当前对话与补丁已自动暂存，再次打开可恢复）"
              className="shrink-0 rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Anti-misclick notice or auto-restored session banner */}
        {(dismissGuardHint || (restoredFromAt && hasSessionContent)) && (
          <div
            role="status"
            className={`flex flex-wrap items-center justify-between gap-2 border-b px-5 py-2 text-[11px] ${
              dismissGuardHint
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200'
                : 'border-accent/30 bg-accent-soft/60 text-[var(--text-primary)]'
            }`}
          >
            <span className="inline-flex items-center gap-1.5 font-medium">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              {dismissGuardHint
                ? dismissGuardHint
                : `已自动恢复上次暂存的问答与补丁（${new Date(restoredFromAt!).toLocaleTimeString('zh-CN', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}），收起后内容仍会自动保留。`}
            </span>
            {restoredFromAt && !dismissGuardHint && (
              <button
                type="button"
                onClick={() => setRestoredFromAt(null)}
                className="shrink-0 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                知道了
              </button>
            )}
          </div>
        )}

        {/* Model selector + collapsible focus text */}
        <div className="border-b border-[var(--border)] bg-[var(--surface-muted)]/35 px-5 py-2.5 space-y-2">
          <div className="flex min-w-0 items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <select
                value={model}
                onChange={(e) => {
                  const nextModel = e.target.value as FreeModelId;
                  setModel(nextModel);
                  setThinkingLevel((prev) => normalizeThinkingLevel(nextModel, prev));
                }}
                disabled={loading}
                className="focus-accent min-w-0 flex-1 max-w-[260px] truncate rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-xs"
              >
                {FREE_MODEL_OPTIONS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {formatModelOptionLabel(m.id, recommendedModel || defaultModel)}
                  </option>
                ))}
              </select>
              <select
                value={thinkingLevel}
                onChange={(e) => setThinkingLevel(e.target.value as ThinkingLevelOption)}
                disabled={loading}
                className="focus-accent shrink-0 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-xs"
              >
                {supportedLevels.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => setShowContextPreview((v) => !v)}
              className="shrink-0 whitespace-nowrap rounded-md px-1.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-elevated)] hover:text-accent"
            >
              {showContextPreview ? '收起原文' : '查看原文'}
            </button>
          </div>

          {showContextPreview && (
            <div className="max-h-36 overflow-y-auto rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-2.5 text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
              {focus.content || '（当前节点内容为空，将围绕目标与设定上下文进行发散构思）'}
            </div>
          )}

          {skills.length > 0 && (
            <SkillMountBar
              compact
              title="局部问答 Skill"
              skills={skills}
              preferredStages={['plot', 'outline', 'character', 'worldview']}
              mountedIds={mountedSkillIds}
              onToggle={handleToggleSkill}
              onSetMountedIds={handleSetSkillIds}
              recommendation={skillRec}
              recommendLoading={skillRecLoading}
              onTriggerRecommend={handleRecommendSkills}
              onOpenSkillLibrary={onOpenSkillLibrary}
              onResetSkillToDefault={onResetSkillToDefault}
            />
          )}
        </div>

        {/* Body: chat + optional patch review */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {messages.length === 0 && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/30 p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                <Sparkles className="h-3.5 w-3.5 text-accent" />
                <span>对话式局部发散：哪里不满意，直接发问</span>
              </div>
              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                支持先多轮问答探讨 2–3 套备选剧情走向，满意后再一键生成「局部改动 + 所有关联设定与前后章细纲」联动补丁，确认前绝不擅自覆盖原文。
              </p>
              <div className="flex flex-wrap gap-2">
                {QUICK_PROMPTS.map((q) => (
                  <button
                    key={q.label}
                    type="button"
                    disabled={loading}
                    onClick={() => handleSend('diverge', q.prompt)}
                    className="whitespace-nowrap shrink-0 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-accent hover:text-accent"
                  >
                    {q.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`space-y-2.5 ${
                msg.role === 'user' ? 'flex flex-col items-end' : ''
              }`}
            >
              <div
                className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                  msg.role === 'user'
                    ? 'bg-[var(--accent)] text-white'
                    : 'border border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--text-primary)]'
                }`}
              >
                <p className="whitespace-pre-wrap">{msg.content}</p>
              </div>

              {msg.directions && msg.directions.length > 0 && (
                <div className="grid grid-cols-1 gap-2.5">
                  {msg.directions.map((dir, idx) => (
                    <div
                      key={`${msg.id}-dir-${idx}`}
                      className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)]/35 p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <h4 className="text-xs font-bold text-[var(--text-primary)]">
                          方向 {idx + 1}：{dir.title}
                        </h4>
                      </div>
                      <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                        {dir.summary}
                      </p>
                      {dir.riskNote && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-300">
                          联动影响提示：{dir.riskNote}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() =>
                            setInput(
                              `采用「${dir.title}」方向，我想进一步微调：`
                            )
                          }
                          className="whitespace-nowrap shrink-0 rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:border-accent"
                        >
                          追问细化此方向
                        </button>
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() =>
                            handleSend(
                              'commit_changes',
                              `确定采用「${dir.title}」方案（${dir.summary}）。请立即输出本节点及所有连带受影响章节、卷纲、世界观与角色设定的完整结构化联动修改补丁！`
                            )
                          }
                          className="btn-accent inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-[11px] font-semibold"
                        >
                          <Wand2 className="h-3 w-3" />
                          按此生成联动补丁
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}

          {loading && (
            <div className="flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
              <span>AI 正在结合全书设定推演并检索关联影响……</span>
            </div>
          )}

          {lastAppliedBackup && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs">
              <span className="text-[var(--text-primary)]">
                刚刚已同步应用 <strong>{lastAppliedBackup.appliedCount}</strong> 项联动修改
              </span>
              <button
                type="button"
                onClick={handleUndoApplied}
                className="inline-flex items-center gap-1 rounded-md border border-amber-500/50 bg-[var(--surface-elevated)] px-2.5 py-1 text-[11px] font-semibold text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
              >
                <History className="h-3 w-3" />
                撤销本次联改
              </button>
            </div>
          )}

          {pendingChanges.length > 0 && (
            <div className="space-y-3 rounded-xl border border-accent/40 bg-[var(--surface)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold text-[var(--text-primary)]">
                    待确认写回的联动修改清单
                  </h4>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    应用前将自动生成当前全书回退快照，可随时一键撤销。
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                  <History className="h-3 w-3" />
                  自动保护快照
                </span>
              </div>

              <SyncedChangesReviewList
                changes={pendingChanges}
                selectedIds={selectedIds}
                itemFailureReasons={itemFailureReasons}
                onToggleId={(id) =>
                  setSelectedIds((prev) => {
                    const next = new Set(prev);
                    if (next.has(id)) next.delete(id);
                    else next.add(id);
                    return next;
                  })
                }
                onSelectIds={(ids, checked) =>
                  setSelectedIds((prev) => {
                    const next = new Set(prev);
                    for (const id of ids) {
                      if (checked) next.add(id);
                      else next.delete(id);
                    }
                    return next;
                  })
                }
                onEditAfterValue={(id, nextVal) =>
                  setPendingChanges((prev) =>
                    prev.map((c) => (c.id === id ? { ...c, afterValue: nextVal } : c))
                  )
                }
              />

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setPendingChanges([]);
                    setSelectedIds(new Set());
                  }}
                  className="whitespace-nowrap shrink-0 rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                >
                  放弃本次补丁
                </button>
                <button
                  type="button"
                  onClick={handleApplySelected}
                  disabled={selectedIds.size === 0}
                  className="btn-accent inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg px-4 py-1.5 text-xs font-semibold disabled:opacity-45"
                >
                  <Check className="h-3.5 w-3.5" />
                  确认应用并同步全书（{selectedIds.size} 项）
                </button>
              </div>
            </div>
          )}

          <div ref={listBottomRef} />
        </div>

        {/* Footer composer */}
        <div className="border-t border-[var(--border)] bg-[var(--surface-elevated)] p-4 space-y-2.5">
          <textarea
            rows={3}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !loading) {
                e.preventDefault();
                handleSend('diverge');
              }
            }}
            placeholder="输入你对这段剧情的不满或修改想法（Ctrl/Cmd + Enter 发散讨论）……"
            className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] p-2.5 text-xs leading-relaxed"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--text-muted)]">
              先「发散探讨」对比方案，确认后再「生成联动补丁」写回
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => handleSend('commit_changes')}
                className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-accent disabled:opacity-50"
              >
                <ArrowRight className="h-3.5 w-3.5 text-accent" />
                生成联动补丁
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => handleSend('diverge')}
                className="btn-accent inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-lg px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50"
              >
                {loading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                AI 发散讨论
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
