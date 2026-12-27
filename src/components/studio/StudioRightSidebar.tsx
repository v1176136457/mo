import { Dispatch, MutableRefObject, SetStateAction } from 'react';
import {
  AtSign,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  GitBranch,
  Layers,
  Loader2,
  MessageSquare,
  Search,
  Send,
  Square,
} from 'lucide-react';
import { STORAGE_REVIEWER_SKILL } from '../../hooks/useStudioAssistant';
import {
  AGENT_ROLE_OPTIONS,
  ANTI_AI_SKILL_OPTIONS,
  AgentEditProposal,
  AgentRoleId,
  AgentRoleRoutingConfig,
  AntiAiSkillMode,
  ApprovalTaskType,
  AssistantMessage,
  BIBLE_CATEGORY_LABEL,
  BIBLE_TARGET_MINIMUMS,
  BibleCategory,
  Chapter,
  FREE_MODEL_OPTIONS,
  FreeModelId,
  MemoryExtractionResult,
  RECOMMENDED_AGENT_ROUTING,
  THINKING_LEVEL_OPTIONS,
  ThinkingLevelOption,
  createUniformAgentRouting,
  getModelMeta,
  normalizeThinkingLevel,
} from '../../types';
import { AgentProposalCard } from '../AgentProposalCard';

interface AtRefOption {
  id: string;
  label: string;
  detail: string;
}

interface StudioRightSidebarProps {
  rightTab: 'assistant' | 'memory';
  setRightTab: (tab: 'assistant' | 'memory') => void;
  activeChapter: Chapter | null;
  defaultModel: FreeModelId;
  defaultThinkingLevel: ThinkingLevelOption;
  agentRole: AgentRoleId;
  setAgentRole: (role: AgentRoleId) => void;
  reviewerSkillMode: AntiAiSkillMode;
  setReviewerSkillMode: (mode: AntiAiSkillMode) => void;
  agentRouting: AgentRoleRoutingConfig;
  setAgentRouting: (
    next: AgentRoleRoutingConfig | ((prev: AgentRoleRoutingConfig) => AgentRoleRoutingConfig)
  ) => void;
  showRoutingPanel: boolean;
  setShowRoutingPanel: Dispatch<SetStateAction<boolean>>;
  expandedTraces: Record<string, boolean>;
  setExpandedTraces: Dispatch<SetStateAction<Record<string, boolean>>>;
  assistantModel: FreeModelId;
  setAssistantModel: (model: FreeModelId) => void;
  assistantThinking: ThinkingLevelOption;
  setAssistantThinking: Dispatch<SetStateAction<ThinkingLevelOption>>;
  messages: AssistantMessage[];
  chatInput: string;
  setChatInput: (val: string) => void;
  chatLoading: boolean;
  showAtPicker: boolean;
  setShowAtPicker: Dispatch<SetStateAction<boolean>>;
  atRefs: AtRefOption[];
  setAtRefs: Dispatch<SetStateAction<AtRefOption[]>>;
  atOptions: AtRefOption[];
  chatAbortRef: MutableRefObject<AbortController | null>;
  onSendAssistant: (overrideText?: string) => void;
  onLocateProposal: (targetExcerpt: string) => void;
  onApplyProposal: (messageId: string, proposal: AgentEditProposal) => void;
  onApplyAllProposals: (messageId: string, proposals: AgentEditProposal[]) => void;
  onDismissProposal: (messageId: string, proposalId: string) => void;
  onOpenApproval: (taskType: ApprovalTaskType) => void;
  onGoToBibleSection: () => void;
  updateChapter: (chapterId: string, patch: Partial<Chapter>, recordUndo?: boolean) => void;
  bibleCounts: Record<BibleCategory, number>;
  extractLoading: boolean;
  extractError: string;
  memoryDraft: MemoryExtractionResult | null;
  setMemoryDraft: Dispatch<SetStateAction<MemoryExtractionResult | null>>;
  selectedUpdateIdx: number[];
  setSelectedUpdateIdx: Dispatch<SetStateAction<number[]>>;
  selectedResolvedNames: string[];
  setSelectedResolvedNames: Dispatch<SetStateAction<string[]>>;
  onExtractMemory: () => void;
  onApplyMemoryUpdates: () => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

export function StudioRightSidebar({
  rightTab,
  setRightTab,
  activeChapter,
  defaultModel,
  defaultThinkingLevel,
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
  atOptions,
  chatAbortRef,
  onSendAssistant,
  onLocateProposal,
  onApplyProposal,
  onApplyAllProposals,
  onDismissProposal,
  onOpenApproval,
  onGoToBibleSection,
  updateChapter,
  bibleCounts,
  extractLoading,
  extractError,
  memoryDraft,
  setMemoryDraft,
  selectedUpdateIdx,
  setSelectedUpdateIdx,
  selectedResolvedNames,
  setSelectedResolvedNames,
  onExtractMemory,
  onApplyMemoryUpdates,
  notify,
}: StudioRightSidebarProps) {
  return (
    <aside className="flex w-full shrink-0 flex-col border-t border-[var(--border)] bg-[var(--surface)] lg:w-80 xl:w-96 lg:border-l lg:border-t-0">
      <div className="flex border-b border-[var(--border)] p-1.5">
        <button
          type="button"
          onClick={() => setRightTab('assistant')}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
            rightTab === 'assistant'
              ? 'bg-[var(--surface-elevated)] text-accent shadow-sm'
              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
          }`}
        >
          <MessageSquare className="h-3.5 w-3.5" />
          墨枢大师
        </button>
        <button
          type="button"
          onClick={() => setRightTab('memory')}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
            rightTab === 'memory'
              ? 'bg-[var(--surface-elevated)] text-accent shadow-sm'
              : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          设定补齐检查
        </button>
      </div>

      {rightTab === 'assistant' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Role Switcher & Model Routing Drawer */}
          <div className="border-b border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div
                className="flex flex-1 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-0.5"
                role="tablist"
                aria-label="智能体角色分工"
              >
                {AGENT_ROLE_OPTIONS.map((role) => (
                  <button
                    key={role.id}
                    type="button"
                    role="tab"
                    aria-selected={agentRole === role.id}
                    title={role.summary}
                    onClick={() => setAgentRole(role.id)}
                    className={`flex-1 rounded-md px-2 py-1 text-[11px] whitespace-nowrap transition-colors ${
                      agentRole === role.id
                        ? 'border border-[var(--border)] bg-[var(--surface-elevated)] font-semibold text-accent shadow-xs'
                        : 'border border-transparent font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {role.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setShowRoutingPanel((v) => !v)}
                title="配置多角色专属模型路由"
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  showRoutingPanel
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                }`}
              >
                <GitBranch className="h-3 w-3" />
                路由
              </button>
            </div>

            <p className="text-[10px] leading-snug text-[var(--text-muted)]">
              {AGENT_ROLE_OPTIONS.find((r) => r.id === agentRole)?.summary}
            </p>

            {agentRole === 'reviewer' && (
              <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] pt-2">
                <span className="text-[10px] font-medium text-[var(--text-secondary)] whitespace-nowrap">
                  审稿精修依据
                </span>
                <div className="inline-flex items-center gap-0.5 rounded-md border border-[var(--border)] bg-[var(--surface-muted)] p-0.5">
                  {ANTI_AI_SKILL_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      title={opt.description}
                      onClick={() => {
                        setReviewerSkillMode(opt.id);
                        try {
                          localStorage.setItem(STORAGE_REVIEWER_SKILL, opt.id);
                        } catch {
                          // Ignore storage quota error
                        }
                      }}
                      className={`rounded px-2 py-0.5 text-[10px] whitespace-nowrap transition-colors ${
                        reviewerSkillMode === opt.id
                          ? 'bg-[var(--surface-elevated)] font-semibold text-accent shadow-xs'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {showRoutingPanel && (
              <div className="space-y-2 border-t border-[var(--border)] pt-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold text-[var(--text-secondary)]">
                    分角色模型路由表
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setAgentRouting(RECOMMENDED_AGENT_ROUTING);
                        notify('已恢复推荐旗舰分工路由', 'success');
                      }}
                      className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[10px] whitespace-nowrap text-accent hover:bg-accent-soft"
                    >
                      推荐旗舰分工
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAgentRouting(
                          createUniformAgentRouting(defaultModel, defaultThinkingLevel)
                        );
                        notify('已将 3 个角色统一跟随顶栏主力模型', 'info');
                      }}
                      className="rounded border border-[var(--border)] px-1.5 py-0.5 text-[10px] whitespace-nowrap text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                    >
                      全跟顶栏主力
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  {AGENT_ROLE_OPTIONS.map((role) => {
                    const entry = agentRouting[role.id];
                    return (
                      <div
                        key={role.id}
                        className="flex items-center justify-between gap-2 text-[11px]"
                      >
                        <span className="w-12 shrink-0 font-medium text-[var(--text-primary)]">
                          {role.label}
                        </span>
                        <select
                          value={entry.model}
                          onChange={(e) => {
                            const nextModel = e.target.value as FreeModelId;
                            setAgentRouting((prev) => ({
                              ...prev,
                              [role.id]: {
                                model: nextModel,
                                thinkingLevel: normalizeThinkingLevel(
                                  nextModel,
                                  prev[role.id].thinkingLevel
                                ),
                              },
                            }));
                          }}
                          className="min-w-0 flex-1 rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-1 text-[10px]"
                          aria-label={`${role.fullTitle}模型`}
                        >
                          {FREE_MODEL_OPTIONS.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.shortLabel}
                            </option>
                          ))}
                        </select>
                        <select
                          value={entry.thinkingLevel}
                          disabled={getModelMeta(entry.model).supportedThinkingLevels.length <= 1}
                          onChange={(e) => {
                            const nextLevel = e.target.value as ThinkingLevelOption;
                            setAgentRouting((prev) => ({
                              ...prev,
                              [role.id]: {
                                ...prev[role.id],
                                thinkingLevel: normalizeThinkingLevel(
                                  prev[role.id].model,
                                  nextLevel
                                ),
                              },
                            }));
                          }}
                          className="w-14 shrink-0 rounded border border-[var(--border)] bg-[var(--surface)] px-1 py-1 text-[10px] disabled:opacity-55"
                          aria-label={`${role.fullTitle}思考深度`}
                        >
                          {THINKING_LEVEL_OPTIONS.map((opt) => {
                            const supported = getModelMeta(
                              entry.model
                            ).supportedThinkingLevels.includes(opt.id);
                            return (
                              <option key={opt.id} value={opt.id} disabled={!supported}>
                                {opt.shortLabel}
                              </option>
                            );
                          })}
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Quick Starter Action Cards */}
          <div className="grid grid-cols-2 gap-2 border-b border-[var(--border)] px-3 py-2">
            <button
              type="button"
              onClick={() => onOpenApproval('continue')}
              className="rounded-lg border border-accent/40 bg-accent-soft/60 px-2.5 py-1.5 text-left transition-colors hover:border-accent"
            >
              <p className="text-[11px] font-semibold text-accent">继续写作</p>
              <p className="text-[10px] text-[var(--text-muted)]">唤起续写审批台</p>
            </button>
            <button
              type="button"
              onClick={() => onOpenApproval('rewrite')}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-left transition-colors hover:border-accent"
            >
              <p className="text-[11px] font-semibold text-[var(--text-primary)]">帮我重写</p>
              <p className="text-[10px] text-[var(--text-muted)]">换个思路与切入点</p>
            </button>
          </div>

          {/* Chat Stream */}
          <div className="flex-1 space-y-3 overflow-y-auto p-3.5">
            {messages.map((msg) => {
              const roleMeta = AGENT_ROLE_OPTIONS.find((r) => r.id === msg.agentRole);
              const modelMeta = msg.modelUsed ? getModelMeta(msg.modelUsed) : null;
              const traces = msg.traces || [];
              const proposals = msg.proposals || [];
              const pendingProposals = proposals.filter((p) => p.status === 'pending');
              const isTraceOpen = !!expandedTraces[msg.id];

              return (
                <div
                  key={msg.id}
                  className={`rounded-xl p-3 text-xs leading-relaxed ${
                    msg.role === 'user'
                      ? 'ml-6 bg-accent-soft text-[var(--text-primary)]'
                      : 'mr-1 border border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]'
                  }`}
                >
                  <div className="mb-1 flex items-center justify-between gap-2 text-[10px] opacity-75">
                    <span className="font-semibold">
                      {msg.role === 'user'
                        ? '作者'
                        : roleMeta
                          ? `${roleMeta.label}${modelMeta ? ` · ${modelMeta.shortLabel}` : ''}`
                          : '墨枢大师'}
                    </span>
                  </div>

                  {/* Controlled Read-Only Tool Execution Trace */}
                  {msg.role === 'assistant' && traces.length > 0 && (
                    <div className="mb-2 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedTraces((prev) => ({ ...prev, [msg.id]: !prev[msg.id] }))
                        }
                        className="flex w-full items-center justify-between gap-1 text-left font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        <span className="inline-flex items-center gap-1">
                          <Search className="h-3 w-3 text-accent" />
                          已调取 {traces.length} 项工作区资料
                        </span>
                        {isTraceOpen ? (
                          <ChevronUp className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                      </button>
                      {isTraceOpen && (
                        <ul className="mt-1.5 space-y-1 border-t border-[var(--border)] pt-1.5 text-[10px] text-[var(--text-muted)]">
                          {traces.map((t, idx) => (
                            <li key={t.id} className="leading-snug">
                              <span className="font-num mr-1 text-accent">{idx + 1}.</span>
                              {t.summary}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  <div className="whitespace-pre-wrap">
                    {msg.content || (chatLoading ? '正在检索设定并推演回复…' : '')}
                  </div>

                  {/* Controlled Local Diff Proposals */}
                  {msg.role === 'assistant' && proposals.length > 0 && (
                    <div className="mt-2.5 space-y-2 border-t border-[var(--border)] pt-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-[var(--text-primary)]">
                          待审阅改稿提案 ({proposals.length})
                        </span>
                        {pendingProposals.length >= 2 && (
                          <button
                            type="button"
                            onClick={() => onApplyAllProposals(msg.id, proposals)}
                            className="btn-accent rounded px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap"
                          >
                            全部应用
                          </button>
                        )}
                      </div>

                      {proposals.map((prop) => (
                        <AgentProposalCard
                          key={prop.id}
                          proposal={prop}
                          onApply={(p) => onApplyProposal(msg.id, p)}
                          onDismiss={(pid) => onDismissProposal(msg.id, pid)}
                          onLocate={onLocateProposal}
                          onCopyText={(txt) => {
                            navigator.clipboard?.writeText(txt);
                            notify('已复制改稿片段', 'success');
                          }}
                        />
                      ))}
                    </div>
                  )}

                  {msg.role === 'assistant' &&
                    msg.content &&
                    activeChapter &&
                    msg.id !== 'welcome-1' && (
                      <div className="mt-2 flex gap-3 border-t border-[var(--border)] pt-2">
                        {proposals.length === 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const next = activeChapter.content
                                ? `${activeChapter.content}\n\n${msg.content}`
                                : msg.content;
                              updateChapter(activeChapter.id, { content: next }, true);
                              notify('已将建议文本追加到本章正文末尾', 'success');
                            }}
                            className="text-[11px] font-medium whitespace-nowrap text-accent hover:underline"
                          >
                            追加到正文
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(msg.content);
                            notify('已复制助手回复', 'success');
                          }}
                          className="text-[11px] whitespace-nowrap text-[var(--text-muted)] hover:underline"
                        >
                          复制回复
                        </button>
                      </div>
                    )}
                </div>
              );
            })}
          </div>

          {/* @ Reference Picker & Chat Composer */}
          <div className="border-t border-[var(--border)] p-3 space-y-2">
            {atRefs.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {atRefs.map((ref) => (
                  <button
                    key={ref.id}
                    type="button"
                    onClick={() => setAtRefs((prev) => prev.filter((x) => x.id !== ref.id))}
                    className="rounded border border-accent/40 bg-accent-soft px-2 py-0.5 text-[10px] text-accent"
                  >
                    @{ref.label} ×
                  </button>
                ))}
              </div>
            )}

            {showAtPicker && (
              <div className="max-h-40 overflow-y-auto rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-1.5 shadow-lg">
                <p className="px-2 py-1 text-[10px] font-semibold text-[var(--text-muted)]">
                  选择要 @ 挂载的作品资料
                </p>
                {atOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      if (!atRefs.some((x) => x.id === opt.id)) {
                        setAtRefs((prev) => [...prev, opt]);
                      }
                      setShowAtPicker(false);
                    }}
                    className="block w-full truncate rounded px-2 py-1 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--surface-muted)]"
                  >
                    @{opt.label}
                  </button>
                ))}
              </div>
            )}

            <textarea
              rows={2}
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  onSendAssistant();
                }
              }}
              placeholder="让当前角色检索设定、审查文稿或发起局部改写（Enter 发送）…"
              className="focus-accent w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-2.5 text-xs"
            />

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowAtPicker((v) => !v)}
                  className="inline-flex items-center gap-1 rounded border border-[var(--border)] px-2 py-1 text-[11px] whitespace-nowrap text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                  title="引用设定或章节"
                >
                  <AtSign className="h-3 w-3 text-accent" />
                  引用资料
                </button>
                <select
                  value={assistantModel}
                  onChange={(e) => {
                    const nextModel = e.target.value as FreeModelId;
                    setAssistantModel(nextModel);
                    setAssistantThinking((prev) => normalizeThinkingLevel(nextModel, prev));
                    setAgentRouting((prev) => ({
                      ...prev,
                      [agentRole]: {
                        model: nextModel,
                        thinkingLevel: normalizeThinkingLevel(
                          nextModel,
                          prev[agentRole].thinkingLevel
                        ),
                      },
                    }));
                  }}
                  className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-1.5 py-1 text-[10px]"
                  aria-label="当前角色模型"
                >
                  {FREE_MODEL_OPTIONS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.shortLabel}
                    </option>
                  ))}
                </select>
                <select
                  value={assistantThinking}
                  onChange={(e) => {
                    const nextLevel = normalizeThinkingLevel(
                      assistantModel,
                      e.target.value as ThinkingLevelOption
                    );
                    setAssistantThinking(nextLevel);
                    setAgentRouting((prev) => ({
                      ...prev,
                      [agentRole]: {
                        ...prev[agentRole],
                        thinkingLevel: nextLevel,
                      },
                    }));
                  }}
                  disabled={getModelMeta(assistantModel).supportedThinkingLevels.length <= 1}
                  className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-1 py-1 text-[10px] disabled:opacity-60"
                  aria-label="当前角色思考档位"
                  title="按当前模型自动灰显不支持的思考档位"
                >
                  {THINKING_LEVEL_OPTIONS.map((opt) => {
                    const supported = getModelMeta(
                      assistantModel
                    ).supportedThinkingLevels.includes(opt.id);
                    return (
                      <option key={opt.id} value={opt.id} disabled={!supported}>
                        思:{opt.shortLabel}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                {chatLoading && (
                  <button
                    type="button"
                    onClick={() => chatAbortRef.current?.abort()}
                    className="rounded-md border border-[var(--border-strong)] p-1.5 text-xs"
                  >
                    <Square className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={chatLoading || !chatInput.trim()}
                  onClick={() => onSendAssistant()}
                  className="btn-accent inline-flex items-center gap-1 rounded-md px-3 py-1 text-xs font-semibold whitespace-nowrap"
                >
                  <Send className="h-3 w-3" />
                  发送
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* Post-write Six-Category Bible Completion Check Card & Memory Extractor */
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-[var(--text-primary)]">设定资料达标检查卡</p>
              <button
                type="button"
                onClick={onGoToBibleSection}
                className="text-[11px] font-medium text-accent hover:underline"
              >
                去补充 →
              </button>
            </div>
            <div className="space-y-2">
              {(Object.keys(BIBLE_CATEGORY_LABEL) as BibleCategory[]).map((cat) => {
                const count = bibleCounts[cat];
                const min = BIBLE_TARGET_MINIMUMS[cat];
                const met = count >= min;
                return (
                  <div key={cat} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[var(--text-secondary)]">
                        {BIBLE_CATEGORY_LABEL[cat]}（至少 {min} 条）
                      </span>
                      <span
                        className={`font-num font-semibold ${
                          met ? 'text-accent' : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        已有 {count} 条
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
                      <div
                        className="h-full"
                        style={{
                          width: `${Math.min(100, Math.round((count / min) * 100))}%`,
                          backgroundColor: met ? 'var(--primary)' : '#d97706',
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={onExtractMemory}
            disabled={extractLoading || !activeChapter}
            className="btn-accent flex w-full items-center justify-center gap-1.5 rounded-lg py-2.5 text-xs font-semibold"
          >
            {extractLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <BookOpen className="h-3.5 w-3.5" />
            )}
            {extractLoading ? '正在解析本章设定...' : 'AI 提取本章摘要与 6 类设定更新'}
          </button>

          {extractError && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{extractError}</p>
          )}

          {memoryDraft && (
            <div className="space-y-3 rounded-xl border border-accent bg-[var(--surface-elevated)] p-3.5">
              <div>
                <p className="mb-1 text-[11px] font-semibold text-accent">本章记忆摘要</p>
                <textarea
                  rows={3}
                  value={memoryDraft.summary}
                  onChange={(e) => setMemoryDraft({ ...memoryDraft, summary: e.target.value })}
                  className="focus-accent w-full rounded border border-[var(--border)] bg-[var(--surface)] p-2 text-xs leading-relaxed"
                />
              </div>

              {memoryDraft.bibleUpdates.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-[var(--text-primary)]">
                    新发现 / 状态变化设定（{memoryDraft.bibleUpdates.length} 条）
                  </p>
                  {memoryDraft.bibleUpdates.map((upd, idx) => {
                    const checked = selectedUpdateIdx.includes(idx);
                    return (
                      <label
                        key={idx}
                        className="flex cursor-pointer items-start gap-2 rounded-lg border border-[var(--border)] p-2 text-[11px]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedUpdateIdx((prev) =>
                              e.target.checked ? [...prev, idx] : prev.filter((x) => x !== idx)
                            )
                          }
                          className="mt-0.5 accent-[var(--primary)]"
                        />
                        <div>
                          <p className="font-semibold text-[var(--text-primary)]">
                            [{BIBLE_CATEGORY_LABEL[upd.category]}] {upd.name}
                            {upd.status ? ` · ${upd.status}` : ''}
                          </p>
                          <p className="text-[var(--text-muted)]">{upd.description}</p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}

              {memoryDraft.resolvedForeshadowNames.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[11px] font-semibold text-[var(--text-primary)]">
                    疑似已回收伏笔
                  </p>
                  {memoryDraft.resolvedForeshadowNames.map((name) => {
                    const checked = selectedResolvedNames.includes(name);
                    return (
                      <label key={name} className="flex cursor-pointer items-center gap-2 text-[11px]">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedResolvedNames((prev) =>
                              e.target.checked ? [...prev, name] : prev.filter((x) => x !== name)
                            )
                          }
                          className="accent-[var(--primary)]"
                        />
                        <span>标记回收：{name}</span>
                      </label>
                    );
                  })}
                </div>
              )}

              <button
                type="button"
                onClick={onApplyMemoryUpdates}
                className="btn-accent flex w-full items-center justify-center gap-1 rounded-lg py-2 text-xs font-semibold"
              >
                <Check className="h-3.5 w-3.5" />
                确认合并写入设定库
              </button>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
