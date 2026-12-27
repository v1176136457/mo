import { RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import {
  finishGenerationTask,
  startGenerationTask,
  updateGenerationTaskCheckpoint,
} from '../generationTasks';
import {
  AGENT_ROLE_OPTIONS,
  AgentEditProposal,
  AgentRoleId,
  AgentRoleRoutingConfig,
  AntiAiSkillMode,
  AssistantMessage,
  BIBLE_CATEGORY_LABEL,
  Chapter,
  FREE_MODEL_OPTIONS,
  FreeModelId,
  MemoryExtractionResult,
  Novel,
  RECOMMENDED_AGENT_ROUTING,
  TaskDiagnosticInfo,
  ThinkingLevelOption,
  TokenUsageInfo,
  getModelMeta,
  normalizeThinkingLevel,
} from '../types';
import {
  applyProsePatch,
  computeTextHash,
  findAnchoredExcerptRange,
  uid,
} from '../utils';
import { stampBibleEntryVersion, stampChapterVersion } from '../versioning';

export const STORAGE_AGENT_ROUTING = 'moshu::agent_routing';
export const STORAGE_REVIEWER_SKILL = 'moshu::reviewer_anti_ai_skill';

export function loadAgentRoutingConfig(): AgentRoleRoutingConfig {
  try {
    const raw = localStorage.getItem(STORAGE_AGENT_ROUTING);
    if (!raw) return RECOMMENDED_AGENT_ROUTING;
    const parsed = JSON.parse(raw) as Partial<AgentRoleRoutingConfig>;
    const validIds = new Set<string>(FREE_MODEL_OPTIONS.map((m) => m.id));
    const sanitize = (
      role: AgentRoleId
    ): { model: FreeModelId; thinkingLevel: ThinkingLevelOption } => {
      const candidate = parsed?.[role];
      const model =
        candidate?.model && validIds.has(candidate.model)
          ? candidate.model
          : RECOMMENDED_AGENT_ROUTING[role].model;
      return {
        model,
        thinkingLevel: normalizeThinkingLevel(model, candidate?.thinkingLevel),
      };
    };
    return {
      writer: sanitize('writer'),
      architect: sanitize('architect'),
      reviewer: sanitize('reviewer'),
    };
  } catch {
    return RECOMMENDED_AGENT_ROUTING;
  }
}

interface UseStudioAssistantParams {
  novel: Novel;
  allChapters: Chapter[];
  activeChapter: Chapter | null;
  defaultModel: FreeModelId;
  defaultThinkingLevel: ThinkingLevelOption;
  agentRoutingProp?: AgentRoleRoutingConfig;
  onChangeAgentRouting?: (
    next: AgentRoleRoutingConfig | ((prev: AgentRoleRoutingConfig) => AgentRoleRoutingConfig)
  ) => void;
  phonePreview: boolean;
  setPhonePreview: (val: boolean) => void;
  proseTextareaRef: RefObject<HTMLTextAreaElement | null>;
  updateChapter: (chapterId: string, patch: Partial<Chapter>, recordUndo?: boolean) => void;
  recordUndoSnapshot: (snapshot: string) => void;
  resetHistoryBaseline: (nextContent: string) => void;
  onUpdateNovel: (updater: (prev: Novel) => Novel) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

export function useStudioAssistant({
  novel,
  allChapters,
  activeChapter,
  defaultModel,
  defaultThinkingLevel,
  agentRoutingProp,
  onChangeAgentRouting,
  phonePreview,
  setPhonePreview,
  proseTextareaRef,
  updateChapter,
  recordUndoSnapshot,
  resetHistoryBaseline,
  onUpdateNovel,
  notify,
}: UseStudioAssistantParams) {
  const [agentRole, setAgentRole] = useState<AgentRoleId>('writer');
  const [reviewerSkillMode, setReviewerSkillMode] = useState<AntiAiSkillMode>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_REVIEWER_SKILL) as AntiAiSkillMode | null;
      return saved === 'default' || saved === 'novel-anti-ai-polish' || saved === 'fusion'
        ? saved
        : 'fusion';
    } catch {
      return 'fusion';
    }
  });
  const [localAgentRouting, setLocalAgentRouting] = useState<AgentRoleRoutingConfig>(() =>
    loadAgentRoutingConfig()
  );
  const agentRouting = agentRoutingProp ?? localAgentRouting;
  const setAgentRouting = (
    next: AgentRoleRoutingConfig | ((prev: AgentRoleRoutingConfig) => AgentRoleRoutingConfig)
  ) => {
    if (onChangeAgentRouting) {
      onChangeAgentRouting(next);
    } else {
      setLocalAgentRouting(next);
    }
  };
  const [showRoutingPanel, setShowRoutingPanel] = useState(false);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const [assistantModel, setAssistantModel] = useState<FreeModelId>(
    () => (agentRoutingProp ?? loadAgentRoutingConfig()).writer.model
  );
  const [assistantThinking, setAssistantThinking] = useState<ThinkingLevelOption>(() => {
    const cfg = (agentRoutingProp ?? loadAgentRoutingConfig()).writer;
    return normalizeThinkingLevel(cfg.model, cfg.thinkingLevel);
  });
  const [messages, setMessages] = useState<AssistantMessage[]>([
    {
      id: 'welcome-1',
      role: 'assistant',
      content:
        '创作已就绪。切换上方「执笔手 / 架构师 / 审稿官」可调用分角色模型，助手会自动调取正文与设定库，并在需要改稿时发起局部 Diff 审批卡片。',
      createdAt: Date.now(),
    },
  ]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [showAtPicker, setShowAtPicker] = useState(false);
  const [atRefs, setAtRefs] = useState<Array<{ id: string; label: string; detail: string }>>([]);
  const chatAbortRef = useRef<AbortController | null>(null);

  // Memory extractor state
  const [extractLoading, setExtractLoading] = useState(false);
  const [extractError, setExtractError] = useState('');
  const [memoryDraft, setMemoryDraft] = useState<MemoryExtractionResult | null>(null);
  const [selectedUpdateIdx, setSelectedUpdateIdx] = useState<number[]>([]);
  const [selectedResolvedNames, setSelectedResolvedNames] = useState<string[]>([]);

  // Persist local fallback role routing only when uncontrolled
  useEffect(() => {
    if (agentRoutingProp) return;
    try {
      localStorage.setItem(STORAGE_AGENT_ROUTING, JSON.stringify(localAgentRouting));
    } catch {
      // Ignore storage quota errors
    }
  }, [agentRoutingProp, localAgentRouting]);

  useEffect(() => {
    const route = agentRouting[agentRole];
    if (route) {
      setAssistantModel(route.model);
      setAssistantThinking(normalizeThinkingLevel(route.model, route.thinkingLevel));
    }
  }, [agentRole, agentRouting]);

  const updateProposalInMessage = (
    messageId: string,
    proposalId: string,
    updater: (prev: AgentEditProposal) => AgentEditProposal
  ) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId && m.proposals
          ? { ...m, proposals: m.proposals.map((p) => (p.id === proposalId ? updater(p) : p)) }
          : m
      )
    );
  };

  const handleLocateProposal = (targetExcerpt: string) => {
    if (!activeChapter) return;
    const found = findAnchoredExcerptRange(activeChapter.content, targetExcerpt);
    if (!found.ok) {
      notify(
        found.error === 'ambiguous'
          ? '正文中存在多处相同片段，请手动定位核对。'
          : '当前正文中未找到该原文片段（可能已修改）。',
        'info'
      );
      return;
    }
    if (phonePreview) setPhonePreview(false);
    requestAnimationFrame(() => {
      const el = proseTextareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(found.start, found.end);
      const ratio = found.start / Math.max(1, activeChapter.content.length);
      el.scrollTop = Math.max(0, el.scrollHeight * ratio - el.clientHeight * 0.35);
    });
  };

  const handleApplyProposal = (messageId: string, proposal: AgentEditProposal) => {
    if (proposal.status !== 'pending') return;

    if (proposal.kind === 'prose_patch') {
      if (!activeChapter) {
        notify('当前未选中任何章节，无法应用正文补丁。', 'error');
        return;
      }
      if (proposal.targetChapterId && proposal.targetChapterId !== activeChapter.id) {
        updateProposalInMessage(messageId, proposal.id, (p) => ({
          ...p,
          status: 'conflict',
          conflictNote: '当前打开的章节与提案原目标章节不一致，请切回原章后再应用。',
        }));
        notify('当前打开的章节与提案目标章不一致，已拦截误写回。', 'error');
        return;
      }
      const patched = applyProsePatch(
        activeChapter.content,
        proposal.mode,
        proposal.targetExcerpt,
        proposal.replacementText
      );
      if (!patched.ok) {
        updateProposalInMessage(messageId, proposal.id, (p) => ({
          ...p,
          status: 'conflict',
          conflictNote: patched.conflictNote,
        }));
        notify(patched.conflictNote, 'error');
        return;
      }
      if (
        proposal.mode === 'append' &&
        proposal.beforeHash &&
        computeTextHash(activeChapter.content || '') !== proposal.beforeHash
      ) {
        const conflictNote = '原文自提案生成后已被修改，为防追加错位已拦截，请重新生成或手动复制。';
        updateProposalInMessage(messageId, proposal.id, (p) => ({
          ...p,
          status: 'conflict',
          conflictNote,
        }));
        notify(conflictNote, 'error');
        return;
      }
      updateChapter(activeChapter.id, { content: patched.nextContent }, true);
      resetHistoryBaseline(patched.nextContent);
      updateProposalInMessage(messageId, proposal.id, (p) => ({
        ...p,
        status: 'applied',
        conflictNote: undefined,
      }));
      notify(`已应用改稿「${proposal.title}」，可随时点击上方撤销。`, 'success');
      return;
    }

    if (proposal.kind === 'outline_update') {
      let targetChap: Chapter | undefined;
      if (proposal.targetChapterId) {
        targetChap = allChapters.find((c) => c.id === proposal.targetChapterId);
        if (!targetChap) {
          updateProposalInMessage(messageId, proposal.id, (p) => ({
            ...p,
            status: 'conflict',
            conflictNote: `原目标章节已不存在或被删除（第 ${proposal.chapterNumber} 章）`,
          }));
          notify(`原目标章节已不存在，无法更新细纲。`, 'error');
          return;
        }
      } else {
        const numHits = allChapters.filter((c) => c.chapterNumber === proposal.chapterNumber);
        if (numHits.length > 1) {
          updateProposalInMessage(messageId, proposal.id, (p) => ({
            ...p,
            status: 'conflict',
            conflictNote: `存在 ${numHits.length} 个重复的第 ${proposal.chapterNumber} 章，无法唯一确定写回目标`,
          }));
          notify(`存在重复章号，无法唯一确定第 ${proposal.chapterNumber} 章目标。`, 'error');
          return;
        }
        targetChap = numHits[0];
      }
      if (!targetChap) {
        notify(`未找到第 ${proposal.chapterNumber} 章，无法更新细纲。`, 'error');
        return;
      }
      if (
        proposal.beforeHash &&
        computeTextHash(targetChap.outline || '') !== proposal.beforeHash
      ) {
        const conflictNote = `第 ${targetChap.chapterNumber} 章细纲在提案生成后已被修改，已拦截旧提案`;
        updateProposalInMessage(messageId, proposal.id, (p) => ({
          ...p,
          status: 'conflict',
          conflictNote,
        }));
        notify(conflictNote, 'error');
        return;
      }
      updateChapter(targetChap.id, { outline: proposal.nextOutline });
      updateProposalInMessage(messageId, proposal.id, (p) => ({ ...p, status: 'applied' }));
      notify(`已更新第 ${targetChap.chapterNumber} 章细纲。`, 'success');
      return;
    }

    // bible_upsert (category-strict + forbid update -> auto-add)
    const now = Date.now();
    const cleanName = proposal.name.trim().toLowerCase();
    const existingEntry = proposal.targetBibleEntryId
      ? novel.worldBible.find((e) => e.id === proposal.targetBibleEntryId)
      : novel.worldBible.find(
          (e) => e.category === proposal.category && e.name.trim().toLowerCase() === cleanName
        );

    if (proposal.action === 'update' && !existingEntry) {
      const conflictNote = `分类「${BIBLE_CATEGORY_LABEL[proposal.category]}」下未找到「${proposal.name}」，更新操作不自动新建词条`;
      updateProposalInMessage(messageId, proposal.id, (p) => ({
        ...p,
        status: 'conflict',
        conflictNote,
      }));
      notify(conflictNote, 'error');
      return;
    }

    onUpdateNovel((prev) => {
      const nextBible = [...prev.worldBible];
      const idx = proposal.targetBibleEntryId
        ? nextBible.findIndex((e) => e.id === proposal.targetBibleEntryId)
        : nextBible.findIndex(
            (e) => e.category === proposal.category && e.name.trim().toLowerCase() === cleanName
          );
      if (idx >= 0) {
        nextBible[idx] = stampBibleEntryVersion(
          {
            ...nextBible[idx],
            category: proposal.category,
            description: proposal.description,
            status: proposal.statusLabel || nextBible[idx].status,
          },
          'ai_apply',
          now
        );
      } else {
        nextBible.push(
          stampBibleEntryVersion(
            {
              id: uid('wb'),
              category: proposal.category,
              name: proposal.name,
              description: proposal.description,
              status: proposal.statusLabel || (proposal.category === 'foreshadow' ? '待回收' : '生效中'),
              firstChapter: activeChapter?.chapterNumber,
              resolved: false,
              sourceType: 'ai_inferred',
              updatedAt: now,
            },
            'ai_apply',
            now
          )
        );
      }
      return { ...prev, updatedAt: now, worldBible: nextBible };
    });
    updateProposalInMessage(messageId, proposal.id, (p) => ({ ...p, status: 'applied' }));
    notify(`已同步设定「${proposal.name}」至设定库。`, 'success');
  };

  const handleApplyAllProposals = (messageId: string, proposals: AgentEditProposal[]) => {
    const pendingList = proposals.filter((p) => p.status === 'pending');
    if (pendingList.length === 0) return;

    let runningContent = activeChapter?.content ?? '';
    let proseChanged = false;
    let appliedCount = 0;
    let conflictCount = 0;
    const statusMap = new Map<string, { status: 'applied' | 'conflict'; conflictNote?: string }>();
    const pendingOutlineUpdates: Array<{ targetChapterId: string; nextOutline: string }> = [];
    const pendingBibleUpserts: Array<Extract<AgentEditProposal, { kind: 'bible_upsert' }>> = [];

    for (const proposal of pendingList) {
      if (proposal.kind === 'prose_patch') {
        if (!activeChapter) {
          statusMap.set(proposal.id, { status: 'conflict', conflictNote: '未选中目标章节。' });
          conflictCount++;
          continue;
        }
        if (proposal.targetChapterId && proposal.targetChapterId !== activeChapter.id) {
          statusMap.set(proposal.id, {
            status: 'conflict',
            conflictNote: '当前章节与提案原目标章不一致，已拦截。',
          });
          conflictCount++;
          continue;
        }
        const patched = applyProsePatch(
          runningContent,
          proposal.mode,
          proposal.targetExcerpt,
          proposal.replacementText
        );
        if (!patched.ok) {
          statusMap.set(proposal.id, { status: 'conflict', conflictNote: patched.conflictNote });
          conflictCount++;
        } else {
          runningContent = patched.nextContent;
          proseChanged = true;
          statusMap.set(proposal.id, { status: 'applied' });
          appliedCount++;
        }
      } else if (proposal.kind === 'outline_update') {
        const numHits = proposal.targetChapterId
          ? allChapters.filter((c) => c.id === proposal.targetChapterId)
          : allChapters.filter((c) => c.chapterNumber === proposal.chapterNumber);
        if (numHits.length !== 1) {
          statusMap.set(proposal.id, {
            status: 'conflict',
            conflictNote:
              numHits.length === 0
                ? `未找到第 ${proposal.chapterNumber} 章`
                : `存在 ${numHits.length} 个同名/重号章节`,
          });
          conflictCount++;
        } else if (
          proposal.beforeHash &&
          computeTextHash(numHits[0].outline || '') !== proposal.beforeHash
        ) {
          statusMap.set(proposal.id, {
            status: 'conflict',
            conflictNote: `第 ${numHits[0].chapterNumber} 章细纲在提案后已被修改`,
          });
          conflictCount++;
        } else {
          pendingOutlineUpdates.push({
            targetChapterId: numHits[0].id,
            nextOutline: proposal.nextOutline,
          });
          statusMap.set(proposal.id, { status: 'applied' });
          appliedCount++;
        }
      } else if (proposal.kind === 'bible_upsert') {
        const cleanName = proposal.name.trim().toLowerCase();
        const existsSameCat = novel.worldBible.some(
          (e) =>
            (proposal.targetBibleEntryId && e.id === proposal.targetBibleEntryId) ||
            (e.category === proposal.category && e.name.trim().toLowerCase() === cleanName)
        );
        if (proposal.action === 'update' && !existsSameCat) {
          statusMap.set(proposal.id, {
            status: 'conflict',
            conflictNote: `同分类下未找到设定「${proposal.name}」，禁止更新误转为新增`,
          });
          conflictCount++;
        } else {
          pendingBibleUpserts.push(proposal);
          statusMap.set(proposal.id, { status: 'applied' });
          appliedCount++;
        }
      }
    }

    if (proseChanged && activeChapter) {
      recordUndoSnapshot(activeChapter.content);
      resetHistoryBaseline(runningContent);
    }

    if (proseChanged || pendingOutlineUpdates.length > 0 || pendingBibleUpserts.length > 0) {
      const now = Date.now();
      onUpdateNovel((prev) => {
        const nextBible = [...prev.worldBible];
        for (const item of pendingBibleUpserts) {
          const cleanName = item.name.trim().toLowerCase();
          const idx = item.targetBibleEntryId
            ? nextBible.findIndex((e) => e.id === item.targetBibleEntryId)
            : nextBible.findIndex(
                (e) => e.category === item.category && e.name.trim().toLowerCase() === cleanName
              );
          if (idx >= 0) {
            nextBible[idx] = stampBibleEntryVersion(
              {
                ...nextBible[idx],
                category: item.category,
                description: item.description,
                status: item.statusLabel || nextBible[idx].status,
              },
              'ai_apply',
              now
            );
          } else {
            nextBible.push(
              stampBibleEntryVersion(
                {
                  id: uid('wb'),
                  category: item.category,
                  name: item.name,
                  description: item.description,
                  status: item.statusLabel || (item.category === 'foreshadow' ? '待回收' : '生效中'),
                  firstChapter: activeChapter?.chapterNumber,
                  resolved: false,
                  sourceType: 'ai_inferred',
                  updatedAt: now,
                },
                'ai_apply',
                now
              )
            );
          }
        }

        return {
          ...prev,
          updatedAt: now,
          worldBible: nextBible,
          volumes: prev.volumes.map((v) => ({
            ...v,
            chapters: v.chapters.map((c) => {
              let nextC = c;
              if (proseChanged && activeChapter && c.id === activeChapter.id) {
                nextC = stampChapterVersion({ ...nextC, content: runningContent }, 'ai_apply', now);
              }
              const outUpd = pendingOutlineUpdates.find((u) => u.targetChapterId === c.id);
              if (outUpd) {
                nextC = stampChapterVersion({ ...nextC, outline: outUpd.nextOutline }, 'ai_apply', now);
              }
              return nextC;
            }),
          })),
        };
      });
    }

    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId && m.proposals
          ? {
              ...m,
              proposals: m.proposals.map((p) => {
                const res = statusMap.get(p.id);
                return res ? { ...p, status: res.status, conflictNote: res.conflictNote } : p;
              }),
            }
          : m
      )
    );

    if (conflictCount > 0) {
      notify(`已应用 ${appliedCount} 项提案，另有 ${conflictCount} 项存在定位或版本冲突请核对。`, 'info');
    } else {
      notify(`已批量应用全部 ${appliedCount} 项提案！`, 'success');
    }
  };

  const handleDismissProposal = (messageId: string, proposalId: string) => {
    updateProposalInMessage(messageId, proposalId, (p) => ({ ...p, status: 'dismissed' }));
  };

  const handleSendAssistant = async (overrideText?: string) => {
    const promptText = (overrideText ?? chatInput).trim();
    if (!promptText || chatLoading) return;

    const currentRole = agentRole;
    const currentModel = assistantModel;
    const userMsg: AssistantMessage = {
      id: uid('msg'),
      role: 'user',
      content: promptText,
      createdAt: Date.now(),
    };
    const assistantId = uid('msg');
    const nextMessages = [...messages, userMsg];
    setMessages([
      ...nextMessages,
      {
        id: assistantId,
        role: 'assistant',
        content: '',
        agentRole: currentRole,
        modelUsed: currentModel,
        traces: [],
        proposals: [],
        createdAt: Date.now(),
      },
    ]);
    if (!overrideText) setChatInput('');
    setChatLoading(true);

    const controller = new AbortController();
    chatAbortRef.current = controller;

    const roleLabel = AGENT_ROLE_OPTIONS.find((r) => r.id === currentRole)?.label || currentRole;
    const runTaskId = `assistant_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    startGenerationTask(
      {
        id: runTaskId,
        kind: 'assistant',
        title: `${roleLabel} · ${promptText.slice(0, 26)}${promptText.length > 26 ? '…' : ''}`,
        novelId: novel.id,
        novelTitle: novel.title,
        chapterId: activeChapter?.id ?? null,
        chapterNumber: activeChapter?.chapterNumber ?? null,
        chapterTitle: activeChapter?.title || '',
        model: currentModel,
        stageLabel: '助理流式回复中',
        outputText: '',
        secondaryText: promptText,
      },
      controller
    );

    const activeChapNum = activeChapter?.chapterNumber ?? 1;
    const workspaceSnapshot = {
      chapters: allChapters.slice(-24).map((c) => ({
        chapterNumber: c.chapterNumber,
        title: c.title,
        outline: c.outline,
        summary: c.summary,
        content:
          Math.abs(c.chapterNumber - activeChapNum) <= 2
            ? c.content.slice(0, 6500)
            : c.content.slice(0, 1200),
      })),
      worldBible: novel.worldBible.slice(0, 60).map((b) => ({
        category: b.category,
        name: b.name,
        description: b.description.slice(0, 360),
        status: b.status,
        resolved: b.resolved,
      })),
    };

    const capturedTargetChapId = activeChapter?.id ?? undefined;
    const capturedTargetContentHash = activeChapter ? computeTextHash(activeChapter.content || '') : undefined;
    const capturedTargetOutlineHash = activeChapter ? computeTextHash(activeChapter.outline || '') : undefined;

    let acc = '';
    const streamStartedAt = Date.now();
    let capturedFirstTokenMs: number | undefined;
    let capturedThinkingChars = 0;
    let capturedUsage: TokenUsageInfo | undefined;
    let capturedProposalsCount = 0;
    try {
      await api.assistantStream(
        {
          model: currentModel,
          thinkingLevel: assistantThinking,
          agentRole: currentRole,
          antiAiSkillMode: currentRole === 'reviewer' ? reviewerSkillMode : 'default',
          novel: {
            title: novel.title,
            categoryLine: novel.categoryLine,
            platform: novel.platform,
            synopsis: novel.synopsis,
            coreConflict: novel.coreConflict,
            goldenFinger: novel.goldenFinger,
          },
          activeChapter: activeChapter
            ? {
                chapterNumber: activeChapter.chapterNumber,
                title: activeChapter.title,
                outline: activeChapter.outline,
                content: activeChapter.content,
              }
            : null,
          messages: nextMessages.map((m) => ({ role: m.role, content: m.content })),
          referencedItems: atRefs.map((r) => ({ label: r.label, detail: r.detail })),
          workspaceSnapshot,
        },
        (delta) => {
          if (capturedFirstTokenMs === undefined) {
            capturedFirstTokenMs = Date.now() - streamStartedAt;
          }
          acc += delta;
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, content: acc } : m))
          );
          updateGenerationTaskCheckpoint(runTaskId, {
            outputText: acc,
            firstTokenMs: capturedFirstTokenMs,
            thinkingChars: capturedThinkingChars || undefined,
          });
        },
        controller.signal,
        {
          onTrace: (trace) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, traces: [...(m.traces || []), trace] }
                  : m
              )
            );
          },
          onProposals: (proposals) => {
            if (proposals.length > 0) {
              capturedProposalsCount += proposals.length;
            }
            const boundProposals: AgentEditProposal[] = proposals.map((p) => {
              if (p.kind === 'prose_patch') {
                return {
                  ...p,
                  targetChapterId: p.targetChapterId ?? capturedTargetChapId,
                  beforeHash: p.beforeHash ?? capturedTargetContentHash,
                };
              }
              if (p.kind === 'outline_update' && p.chapterNumber === activeChapter?.chapterNumber) {
                return {
                  ...p,
                  targetChapterId: p.targetChapterId ?? capturedTargetChapId,
                  beforeHash: p.beforeHash ?? capturedTargetOutlineHash,
                };
              }
              return p;
            });
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, proposals: boundProposals } : m))
            );
          },
          onThinking: ({ chars }) => {
            capturedThinkingChars = chars;
            updateGenerationTaskCheckpoint(runTaskId, {
              thinkingChars: chars,
              stageLabel: `深度思考中 · 已生成 ${chars} 思考字`,
            });
          },
          onUsage: (usage) => {
            capturedUsage = usage;
            updateGenerationTaskCheckpoint(runTaskId, { usage });
          },
          onFallback: (info) => {
            updateGenerationTaskCheckpoint(runTaskId, {
              model: info.toModel as FreeModelId,
              stageLabel: `已自动降级至 ${getModelMeta(info.toModel).shortLabel} 回复`,
            });
          },
        }
      );
      if (!acc.trim() && capturedProposalsCount === 0) {
        const emptyErr = new Error(
          `模型（${currentModel}）本次未返回任何回复内容，建议切换「Gemini Flash Lite」或「DeepSeek V4 Pro」后重试。`
        ) as Error & { diagnostic?: TaskDiagnosticInfo };
        emptyErr.diagnostic = {
          code: 'EMPTY_OUTPUT',
          summary: '上游未返回有效回复',
          advice: '建议切换速度更快的模型后重新发送。',
          firstTokenMs: capturedFirstTokenMs,
        };
        throw emptyErr;
      }
      setAtRefs([]);
      finishGenerationTask(runTaskId, 'completed', {
        outputText: acc,
        stageLabel: '助理回复已完成',
        firstTokenMs: capturedFirstTokenMs,
        thinkingChars: capturedThinkingChars || undefined,
        usage: capturedUsage,
      });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        const msg = e instanceof Error ? e.message : '对话请求失败';
        const diag = (e as { diagnostic?: TaskDiagnosticInfo }).diagnostic;
        finishGenerationTask(runTaskId, 'error', {
          outputText: acc,
          errorMessage: msg,
          firstTokenMs: capturedFirstTokenMs ?? diag?.firstTokenMs,
          thinkingChars: capturedThinkingChars || undefined,
          usage: capturedUsage,
          diagnostic: diag,
        });
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  content: `请求出错：${msg}${diag?.advice ? `\n建议：${diag.advice}` : ''}`,
                }
              : m
          )
        );
      } else {
        finishGenerationTask(runTaskId, 'stopped', {
          outputText: acc,
          stageLabel: '已停止回复，保留已有内容',
          firstTokenMs: capturedFirstTokenMs,
          thinkingChars: capturedThinkingChars || undefined,
          usage: capturedUsage,
        });
      }
    } finally {
      setChatLoading(false);
      chatAbortRef.current = null;
    }
  };

  const handleExtractMemory = async () => {
    if (!activeChapter) return;
    setExtractError('');
    setExtractLoading(true);
    try {
      const res = await api.extractMemory({
        novelTitle: novel.title,
        model: defaultModel,
        thinkingLevel: defaultThinkingLevel,
        chapter: {
          chapterNumber: activeChapter.chapterNumber,
          title: activeChapter.title,
          content: activeChapter.content,
        },
        existingBible: novel.worldBible.map((e) => ({ category: e.category, name: e.name })),
      });
      setMemoryDraft(res);
      setSelectedUpdateIdx((res.bibleUpdates || []).map((_, i) => i));
      setSelectedResolvedNames(res.resolvedForeshadowNames || []);
      notify('已提取本章摘要与 6 类设定变动，请勾选确认合并。', 'success');
    } catch (e) {
      setExtractError(e instanceof Error ? e.message : '提取设定失败');
    } finally {
      setExtractLoading(false);
    }
  };

  const applyMemoryUpdates = () => {
    if (!activeChapter || !memoryDraft) return;
    const now = Date.now();
    onUpdateNovel((prev) => {
      const nextBible = [...prev.worldBible];
      for (const idx of selectedUpdateIdx) {
        const upd = memoryDraft.bibleUpdates[idx];
        if (!upd) continue;
        const cleanUpdName = upd.name.trim().toLowerCase();
        const existIdx = nextBible.findIndex(
          (e) => e.category === upd.category && e.name.trim().toLowerCase() === cleanUpdName
        );
        if (existIdx >= 0) {
          nextBible[existIdx] = stampBibleEntryVersion(
            {
              ...nextBible[existIdx],
              description: upd.description,
              status: upd.status || nextBible[existIdx].status,
            },
            'ai_apply',
            now
          );
        } else if (upd.action === 'add') {
          nextBible.push(
            stampBibleEntryVersion(
              {
                id: uid('wb'),
                category: upd.category,
                name: upd.name,
                description: upd.description,
                status: upd.status || (upd.category === 'foreshadow' ? '待回收' : '新出场'),
                firstChapter: activeChapter.chapterNumber,
                resolved: false,
                sourceType: 'prose_fact',
                updatedAt: now,
              },
              'ai_apply',
              now
            )
          );
        }
      }

      const resolvedLower = new Set(
        selectedResolvedNames.map((n) => n.trim().toLowerCase()).filter(Boolean)
      );
      const finalBible = nextBible.map((entry) => {
        if (
          entry.category === 'foreshadow' &&
          resolvedLower.has(entry.name.trim().toLowerCase())
        ) {
          return stampBibleEntryVersion(
            { ...entry, resolved: true, status: '已回收' },
            'ai_apply',
            now
          );
        }
        return entry;
      });

      return {
        ...prev,
        updatedAt: now,
        worldBible: finalBible,
        volumes: prev.volumes.map((v) => ({
          ...v,
          chapters: v.chapters.map((c) =>
            c.id === activeChapter.id
              ? stampChapterVersion({ ...c, summary: memoryDraft.summary || c.summary }, 'ai_apply', now)
              : c
          ),
        })),
      };
    });

    setMemoryDraft(null);
    notify('已合并摘要与六维设定更新，后续创作将自动挂载！', 'success');
  };

  const atOptions = useMemo(() => {
    const bibleOpts = novel.worldBible.slice(0, 20).map((e) => ({
      id: `wb-${e.id}`,
      label: `${BIBLE_CATEGORY_LABEL[e.category]}：${e.name}`,
      detail: e.description,
    }));
    const chapOpts = allChapters.slice(-8).map((c) => ({
      id: `ch-${c.id}`,
      label: `第${c.chapterNumber}章：${c.title}`,
      detail: c.summary || c.outline || c.content.slice(0, 240),
    }));
    return [...bibleOpts, ...chapOpts];
  }, [novel.worldBible, allChapters]);

  return {
    agentRole,
    setAgentRole,
    reviewerSkillMode,
    setReviewerSkillMode,
    agentRouting,
    setAgentRouting,
    showRoutingPanel,
    setShowRoutingPanel,
    expandedTraces,
    setExpandedTraces,
    assistantModel,
    setAssistantModel,
    assistantThinking,
    setAssistantThinking,
    messages,
    chatInput,
    setChatInput,
    chatLoading,
    showAtPicker,
    setShowAtPicker,
    atRefs,
    setAtRefs,
    chatAbortRef,
    atOptions,
    handleSendAssistant,
    handleLocateProposal,
    handleApplyProposal,
    handleApplyAllProposals,
    handleDismissProposal,
    extractLoading,
    extractError,
    memoryDraft,
    setMemoryDraft,
    selectedUpdateIdx,
    setSelectedUpdateIdx,
    selectedResolvedNames,
    setSelectedResolvedNames,
    handleExtractMemory,
    applyMemoryUpdates,
  };
}
