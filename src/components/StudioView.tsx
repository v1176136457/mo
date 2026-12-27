import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FilePlus,
  FolderPlus,
  ListOrdered,
  Maximize2,
  Minimize2,
  Plus,
  Redo2,
  Replace,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Undo2,
  Workflow,
} from 'lucide-react';
import {
  deleteChapterFromNovel,
  detectSequenceAnomalies,
  getNextSuggestedChapterNumber,
  insertChapterIntoVolume,
  parsePositiveChapterNumber,
  renumberAllChaptersSequentially,
  sortChaptersByNumber,
  updateChapterSequenceAndVolume,
} from '../chapterOrder';
import { useChapterHistory } from '../hooks/useChapterHistory';
import { useStudioAssistant } from '../hooks/useStudioAssistant';
import { GenerationTaskRecord } from '../generationTasks';
import {
  AgentRoleRoutingConfig,
  ApprovalTaskType,
  BibleCategory,
  CHAPTER_STATUS_LABEL,
  Chapter,
  ChapterStatus,
  FreeModelId,
  Novel,
  SceneModelRoutingConfig,
  StudioSection,
  StyleFusionCard,
  ThinkingLevelOption,
  Volume,
  WorkspacePersistenceStatus,
  WritingSkill,
  getEffectiveWorkMode,
  getWorkModeMeta,
} from '../types';
import {
  computeAiStyleMetrics,
  countCliches,
  countWords,
  DEFAULT_CLICHE_LIST,
  downloadTextFile,
  exportNovelAsText,
  getNovelChapters,
  getTopFrequentWords,
  smartFormatProse,
  uid,
} from '../utils';
import {
  DiagnosticKind,
  NovelDiagnosticBucket,
  getNovelDiagnostics,
} from '../novelDiagnostics';
import { ProviderAvailability, resolveSceneModelChoice } from '../modelRouting';
import { OFFICIAL_WRITING_SKILLS } from '../skills';
import { ConsistencyAuditPanel } from './ConsistencyAuditPanel';
import { NovelDiagnosticModal } from './NovelDiagnosticModal';
import { OutlineWorkspaceSection } from './OutlineWorkspaceSection';
import { DeAiDiffModal } from './PolishLabView';
import { RelayPipelineModal } from './RelayPipelineModal';
import {
  ChapterSequenceModals,
  DeleteChapterDialogState,
  EditChapterSeqDialogState,
  InsertChapterDialogState,
} from './studio/ChapterSequenceModals';
import { StudioNovelInfoSection } from './studio/StudioNovelInfoSection';
import { StudioRightSidebar } from './studio/StudioRightSidebar';
import { NovelHealthModal } from './NovelHealthModal';
import { WorkspaceStatusStrip } from './WorkspaceStatusStrip';
import { WorldBibleView } from './WorldBibleView';

interface StudioViewProps {
  novel: Novel;
  fusionCards: StyleFusionCard[];
  activeChapterId: string | null;
  defaultModel: FreeModelId;
  defaultThinkingLevel?: ThinkingLevelOption;
  sceneRouting?: SceneModelRoutingConfig;
  agentarAvailable?: boolean;
  providerAvailability?: ProviderAvailability;
  skills?: WritingSkill[];
  onOpenSkillLibrary?: (focusSkillId?: string) => void;
  onResetSkillToDefault?: (skillId: string) => void;
  agentRouting?: AgentRoleRoutingConfig;
  onChangeAgentRouting?: (next: AgentRoleRoutingConfig | ((prev: AgentRoleRoutingConfig) => AgentRoleRoutingConfig)) => void;
  pendingReviewerPrompt?: { id: string; text: string } | null;
  onConsumeReviewerPrompt?: () => void;
  restoreModalRequest?: { id: string; kind: 'relay' | 'polish' | 'assistant' } | null;
  onConsumeRestoreModal?: () => void;
  onSelectChapter: (chapterId: string) => void;
  onUpdateNovel: (updater: (prev: Novel) => Novel) => void;
  onOpenApproval: (taskType: ApprovalTaskType) => void;
  onOpenWizard: (initialView?: 'hub' | 'sparks' | 'imitation' | 'import' | 'furnace') => void;
  onOpenScriptWithChapter: (title: string, text: string) => void;
  onSaveFusionCard?: (card: StyleFusionCard) => void;
  persistenceStatus?: WorkspacePersistenceStatus;
  generationTasks?: GenerationTaskRecord[];
  onOpenTaskCenter?: () => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

const AI_ACTION_BAR: Array<{
  id: string;
  label: string;
  task?: ApprovalTaskType;
  kind?: 'deai' | 'memory' | 'wizard';
}> = [
  { id: 'opening', label: '开篇', task: 'golden_opening' },
  { id: 'continue', label: '续写', task: 'continue' },
  { id: 'expand', label: '优化', task: 'expand' },
  { id: 'ai_rate', label: 'AI率检测', task: 'ai_rate' },
  { id: 'deai', label: 'AI消痕', kind: 'deai' },
  { id: 'review', label: '审稿', task: 'review' },
  { id: 'polish', label: '润色', kind: 'deai' },
  { id: 'comments', label: '神评', task: 'comments' },
  { id: 'deconstruct', label: '拆书', task: 'deconstruct' },
  { id: 'rewrite', label: '重写', task: 'rewrite' },
  { id: 'sparks', label: '灵感', kind: 'wizard' },
  { id: 'memory', label: '设定更新', kind: 'memory' },
];

export function StudioView({
  novel,
  fusionCards,
  activeChapterId,
  defaultModel,
  defaultThinkingLevel = 'auto',
  sceneRouting,
  agentarAvailable = true,
  providerAvailability,
  skills = OFFICIAL_WRITING_SKILLS,
  onOpenSkillLibrary,
  onResetSkillToDefault,
  agentRouting: agentRoutingProp,
  onChangeAgentRouting,
  pendingReviewerPrompt,
  onConsumeReviewerPrompt,
  restoreModalRequest,
  onConsumeRestoreModal,
  onSelectChapter,
  onUpdateNovel,
  onOpenApproval,
  onOpenWizard,
  onOpenScriptWithChapter,
  onSaveFusionCard,
  persistenceStatus,
  generationTasks,
  onOpenTaskCenter,
  notify,
}: StudioViewProps) {
  const studioPolishChoice = useMemo(
    () =>
      resolveSceneModelChoice(
        sceneRouting,
        'polish_deai',
        defaultModel,
        defaultThinkingLevel,
        agentarAvailable
      ),
    [sceneRouting, defaultModel, defaultThinkingLevel, agentarAvailable]
  );
  const studioLightChoice = useMemo(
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
  const studioDiagChoice = useMemo(
    () =>
      resolveSceneModelChoice(
        sceneRouting,
        'approval_diag',
        defaultModel,
        defaultThinkingLevel,
        agentarAvailable
      ),
    [sceneRouting, defaultModel, defaultThinkingLevel, agentarAvailable]
  );
  const workMode = getEffectiveWorkMode(novel);
  const workModeMeta = getWorkModeMeta(workMode);
  const [section, setSection] = useState<StudioSection>('chapters');
  const [rightTab, setRightTab] = useState<'assistant' | 'memory'>('assistant');
  const [serifMode, setSerifMode] = useState(true);
  const [phonePreview, setPhonePreview] = useState(false);
  const [showOutlinePanel, setShowOutlinePanel] = useState(false);
  const [focusMode, setFocusMode] = useState(false);

  // Frequent word & Find-Replace drawers
  const [showFreqPanel, setShowFreqPanel] = useState(false);
  const [showReplaceBar, setShowReplaceBar] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceText, setReplaceText] = useState('');

  // De-AI diff modal, 3-role relay pipeline modal, consistency audit modal & health modal
  const [showDeAiModal, setShowDeAiModal] = useState(false);
  const [showRelayModal, setShowRelayModal] = useState(false);
  const [showAuditModal, setShowAuditModal] = useState(false);
  const [showHealthModal, setShowHealthModal] = useState(false);

  // Novel diagnostics modals (网文潜力评估 / 作品过审预检 / 文风蒸馏)
  const [diagKind, setDiagKind] = useState<DiagnosticKind | null>(null);
  const [diagBucket, setDiagBucket] = useState<NovelDiagnosticBucket>(() =>
    getNovelDiagnostics(novel.id)
  );
  useEffect(() => {
    setDiagBucket(getNovelDiagnostics(novel.id));
  }, [novel.id]);

  const proseTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Writing Notes state
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');

  // Directory sequence dialogs (insert at custom/missing seq, delete w/ optional renumber, move/edit seq)
  const [insertDialog, setInsertDialog] = useState<InsertChapterDialogState | null>(null);
  const [deleteDialog, setDeleteDialog] = useState<DeleteChapterDialogState | null>(null);
  const [editSeqDialog, setEditSeqDialog] = useState<EditChapterSeqDialogState | null>(null);

  const allChapters = useMemo(
    () => getNovelChapters(novel).sort((a, b) => a.chapterNumber - b.chapterNumber),
    [novel]
  );

  const sequenceAnomaly = useMemo(() => detectSequenceAnomalies(novel), [novel]);

  const currentLocation = useMemo(() => {
    for (const v of novel.volumes) {
      const ch = v.chapters.find((c) => c.id === activeChapterId);
      if (ch) return { volume: v, chapter: ch };
    }
    const firstVol = novel.volumes[0];
    const firstCh = firstVol?.chapters[0];
    if (firstVol && firstCh) return { volume: firstVol, chapter: firstCh };
    return null;
  }, [novel, activeChapterId]);

  const activeChapter = currentLocation?.chapter ?? null;
  const activeVolume = currentLocation?.volume ?? null;
  const currentChapIdx = allChapters.findIndex((c) => c.id === activeChapter?.id);
  const prevChapter = currentChapIdx > 0 ? allChapters[currentChapIdx - 1] : null;
  const nextChapter =
    currentChapIdx >= 0 && currentChapIdx < allChapters.length - 1
      ? allChapters[currentChapIdx + 1]
      : null;

  const linkedCard = useMemo(
    () => fusionCards.find((c) => c.id === novel.fusionCardId) || null,
    [fusionCards, novel.fusionCardId]
  );

  const updateChapterRaw = (chapterId: string, patch: Partial<Chapter>) => {
    onUpdateNovel((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      volumes: prev.volumes.map((v) => ({
        ...v,
        chapters: v.chapters.map((c) =>
          c.id === chapterId ? { ...c, ...patch, updatedAt: Date.now() } : c
        ),
      })),
    }));
  };

  const {
    undoStack,
    redoStack,
    recordUndoSnapshot,
    resetHistoryBaseline,
    handleContentChange,
    handleUndo,
    handleRedo,
  } = useChapterHistory({
    activeChapter,
    onApplyChapterContent: (chapterId, content, status) => {
      updateChapterRaw(chapterId, status ? { content, status } : { content });
    },
  });

  const updateChapter = (chapterId: string, patch: Partial<Chapter>, recordUndo = false) => {
    if (recordUndo && activeChapter && patch.content !== undefined) {
      recordUndoSnapshot(activeChapter.content);
    }
    updateChapterRaw(chapterId, patch);
  };

  const {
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
  } = useStudioAssistant({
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
  });

  // Accept cross-chapter consistency audit handoff prompt into Reviewer role
  useEffect(() => {
    if (!pendingReviewerPrompt) return;
    setSection('chapters');
    setRightTab('assistant');
    setFocusMode(false);
    setAgentRole('reviewer');
    setChatInput(pendingReviewerPrompt.text);
    onConsumeReviewerPrompt?.();
  }, [pendingReviewerPrompt, onConsumeReviewerPrompt, setAgentRole, setChatInput]);

  // Restore minimized relay/polish modal or assistant drawer from Generation Task Center
  useEffect(() => {
    if (!restoreModalRequest) return;
    setSection('chapters');
    setFocusMode(false);
    if (restoreModalRequest.kind === 'relay') {
      setShowRelayModal(true);
    } else if (restoreModalRequest.kind === 'polish') {
      setShowDeAiModal(true);
    } else {
      setRightTab('assistant');
    }
    onConsumeRestoreModal?.();
  }, [restoreModalRequest, onConsumeRestoreModal]);

  const bibleCounts = useMemo(() => {
    const counts: Record<BibleCategory, number> = {
      worldview: 0,
      character: 0,
      foreshadow: 0,
      location: 0,
      item: 0,
      event: 0,
    };
    for (const e of novel.worldBible) {
      counts[e.category] = (counts[e.category] || 0) + 1;
    }
    return counts;
  }, [novel.worldBible]);

  const frequentWords = useMemo(
    () => getTopFrequentWords(activeChapter?.content || '', 12),
    [activeChapter?.content]
  );

  const mergedClicheList = useMemo(() => {
    const extra = linkedCard?.bannedCliches || [];
    return Array.from(new Set([...DEFAULT_CLICHE_LIST, ...extra].map((s) => s.trim()).filter(Boolean)));
  }, [linkedCard]);

  const clicheHits = useMemo(() => {
    if (!activeChapter?.content) return [];
    return countCliches(activeChapter.content, mergedClicheList);
  }, [activeChapter?.content, mergedClicheList]);

  const activeChapterMetrics = useMemo(
    () => computeAiStyleMetrics(activeChapter?.content || '', mergedClicheList),
    [activeChapter?.content, mergedClicheList]
  );

  const addVolume = () => {
    const nextIdx = novel.volumes.length + 1;
    const newVol: Volume = {
      id: uid('vol'),
      title: `第${nextIdx}卷：新篇章`,
      arc: '',
      chapters: [],
    };
    onUpdateNovel((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      volumes: [...prev.volumes, newVol],
    }));
    notify(`已新建「${newVol.title}」`, 'success');
  };

  const deleteVolume = (volumeId: string) => {
    if (novel.volumes.length <= 1) {
      notify('至少保留一个分卷。', 'info');
      return;
    }
    const target = novel.volumes.find((v) => v.id === volumeId);
    if (!target) return;
    if (target.chapters.length > 0) {
      notify('请先将该卷内的章节移至其他分卷或删除后再移除空卷。', 'info');
      return;
    }
    onUpdateNovel((prev) => ({
      ...prev,
      updatedAt: Date.now(),
      volumes: prev.volumes.filter((v) => v.id !== volumeId),
    }));
    notify(`已删除空分卷「${target.title}」`, 'info');
  };

  const openInsertChapterDialog = (volumeId: string, preferredNumber?: number) => {
    const { suggested } = getNextSuggestedChapterNumber(novel, volumeId);
    const num = preferredNumber && preferredNumber >= 1 ? preferredNumber : suggested;
    setInsertDialog({
      volumeId,
      chapterNumber: num,
      title: '',
      conflictMode: 'shift',
    });
  };

  const confirmInsertChapter = () => {
    if (!insertDialog) return;
    const targetNum = parsePositiveChapterNumber(insertDialog.chapterNumber);
    if (targetNum === null) {
      notify('请输入 1 到 50000 之间的有效正整数章号', 'error');
      return;
    }
    const res = insertChapterIntoVolume(novel, {
      volumeId: insertDialog.volumeId,
      chapterNumber: targetNum,
      title: insertDialog.title,
      conflictMode: insertDialog.conflictMode,
    });
    if (!res.ok) {
      notify(res.error || '插入章节失败', 'error');
      return;
    }
    onUpdateNovel(() => res.nextNovel);
    onSelectChapter(res.createdChapter.id);
    setInsertDialog(null);
    notify(
      res.shiftedCount > 0
        ? `已插入第 ${res.createdChapter.chapterNumber} 章，后续 ${res.shiftedCount} 章已自动顺延 +1`
        : `已新增第 ${res.createdChapter.chapterNumber} 章`,
      'success'
    );
  };

  const performDeleteChapter = (volumeId: string, chapterId: string, renumberFollowing: boolean) => {
    if (allChapters.length <= 1) {
      notify('至少保留一个章节。', 'info');
      return;
    }
    const res = deleteChapterFromNovel(novel, {
      volumeId,
      chapterId,
      renumberFollowing,
    });
    if (!res.ok) {
      notify(res.error || '删除章节失败', 'error');
      return;
    }
    onUpdateNovel(() => res.nextNovel);
    const nextRemaining = getNovelChapters(res.nextNovel).sort(
      (a, b) => a.chapterNumber - b.chapterNumber
    );
    if (activeChapter?.id === chapterId && nextRemaining[0]) {
      onSelectChapter(nextRemaining[0].id);
    }
    setDeleteDialog(null);
    notify(
      res.shiftedCount > 0
        ? `已删除第 ${res.deletedChapterNumber} 章，后续 ${res.shiftedCount} 章已顺移 -1`
        : `已删除第 ${res.deletedChapterNumber ?? ''} 章（原章号保留为空缺，可随时补插）`,
      'info'
    );
  };

  const requestDeleteChapter = (volumeId: string, chapter: Chapter) => {
    if (allChapters.length <= 1) {
      notify('至少保留一个章节。', 'info');
      return;
    }
    const hasLater = allChapters.some(
      (c) => c.id !== chapter.id && c.chapterNumber > chapter.chapterNumber
    );
    if (!hasLater) {
      performDeleteChapter(volumeId, chapter.id, false);
      return;
    }
    setDeleteDialog({ volumeId, chapter });
  };

  const openEditChapterSeq = (volumeId: string, chapter: Chapter) => {
    setEditSeqDialog({
      chapter,
      currentVolumeId: volumeId,
      targetVolumeId: volumeId,
      nextChapterNumber: chapter.chapterNumber,
      conflictMode: 'shift',
    });
  };

  const confirmEditChapterSeq = () => {
    if (!editSeqDialog) return;
    const nextNum = parsePositiveChapterNumber(editSeqDialog.nextChapterNumber);
    if (nextNum === null) {
      notify('目标章号必须是 1 到 50000 之间的有效正整数', 'error');
      return;
    }
    const res = updateChapterSequenceAndVolume(novel, {
      chapterId: editSeqDialog.chapter.id,
      targetVolumeId: editSeqDialog.targetVolumeId,
      nextChapterNumber: nextNum,
      conflictMode: editSeqDialog.conflictMode,
    });
    if (!res.ok) {
      notify(res.error || '调整章序失败', 'error');
      return;
    }
    onUpdateNovel(() => res.nextNovel);
    setEditSeqDialog(null);
    notify(res.description, 'success');
  };

  const handleRenumberAll = () => {
    const res = renumberAllChaptersSequentially(novel);
    onUpdateNovel(() => res.nextNovel);
    notify(
      res.changedCount > 0
        ? `已按分卷展示顺序顺排全书章序（共更新 ${res.changedCount} 章编号）`
        : '当前章序已连续，无需重排',
      'success'
    );
  };

  return (
    <div className="flex h-[calc(100vh-56px)] min-h-[620px] flex-col">
      {/* Studio Workspace Sub-Nav Bar (作品信息 | 作品目录 | 设定数据 | 大纲卷纲 | 写作笔记) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-5 py-2.5">
        <div className="flex min-w-0 items-baseline gap-2.5 text-xs">
          <span className="font-display-serif truncate text-sm font-bold text-[var(--text-primary)]">
            《{novel.title}》
          </span>
          <span className="hidden truncate text-[var(--text-muted)] sm:inline">
            {novel.categoryLine || novel.genres.join(' × ')} · {novel.platform}
          </span>
        </div>

        <nav className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] p-0.5" aria-label="作品工作区导航">
          {[
            { id: 'info' as const, label: '作品信息' },
            { id: 'chapters' as const, label: '作品目录' },
            { id: 'bible' as const, label: `设定数据 (${novel.worldBible.length})` },
            { id: 'outlines' as const, label: '大纲卷纲' },
            { id: 'notes' as const, label: `写作笔记 (${novel.notes.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`rounded-md px-3 py-1 text-xs whitespace-nowrap transition-all ${
                section === tab.id
                  ? 'border border-[var(--border)] bg-[var(--surface-elevated)] font-semibold text-[var(--text-primary)] shadow-xs'
                  : 'border border-transparent font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              exportNovelAsText(novel, 'txt');
              notify('已导出整本 TXT', 'success');
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs font-medium whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <Download className="h-3.5 w-3.5" />
            导出章节
          </button>
        </div>
      </div>

      <WorkspaceStatusStrip
        compact
        persistenceStatus={persistenceStatus}
        generationTasks={generationTasks}
        sequenceAnomaly={sequenceAnomaly}
        onOpenTaskCenter={onOpenTaskCenter}
        onOpenHealthPanel={() => setShowHealthModal(true)}
        onFixSequence={() => {
          setSection('chapters');
          if (sequenceAnomaly.missingNumbers.length > 0 && novel.volumes[0]) {
            openInsertChapterDialog(novel.volumes[0].id, sequenceAnomaly.missingNumbers[0]);
          } else {
            handleRenumberAll();
          }
        }}
      />

      {/* SECTION: 作品信息 */}
      {section === 'info' && (
        <StudioNovelInfoSection
          novel={novel}
          fusionCards={fusionCards}
          diagBucket={diagBucket}
          onOpenDiagnostic={setDiagKind}
          onUpdateNovel={onUpdateNovel}
          notify={notify}
        />
      )}

      {/* SECTION: 设定数据 */}
      {section === 'bible' && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto max-w-6xl">
            <WorldBibleView
              novels={[novel]}
              activeNovelId={novel.id}
              onSelectNovel={() => {}}
              onUpdateNovel={(_, updater) => onUpdateNovel(updater)}
              notify={notify}
              embeddedNovel={novel}
            />
          </div>
        </div>
      )}

      {/* SECTION: 大纲卷纲 */}
      {section === 'outlines' && (
        <OutlineWorkspaceSection
          novel={novel}
          defaultModel={defaultModel}
          defaultThinkingLevel={defaultThinkingLevel}
          sceneRouting={sceneRouting}
          agentarAvailable={agentarAvailable}
          providerAvailability={providerAvailability}
          skills={skills}
          onOpenSkillLibrary={onOpenSkillLibrary}
          onResetSkillToDefault={onResetSkillToDefault}
          onUpdateNovel={onUpdateNovel}
          onOpenApproval={onOpenApproval}
          onAddVolume={addVolume}
          onJumpToChapterProse={(chapterId) => {
            onSelectChapter(chapterId);
            setSection('chapters');
          }}
          notify={notify}
        />
      )}

      {/* SECTION: 写作笔记 */}
      {section === 'notes' && (
        <div className="flex-1 overflow-y-auto p-6">
          <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="surface-card h-fit space-y-3 rounded-xl p-5 lg:col-span-5">
              <h2 className="text-sm font-bold text-[var(--text-primary)]">新建创作备忘 / 灵感笔记</h2>
              <input
                type="text"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="笔记标题（如：第20章反转备选）"
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
              />
              <textarea
                rows={8}
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                placeholder="记录灵感片段、参考对话或审稿修改清单……"
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-3 text-xs leading-relaxed"
              />
              <button
                type="button"
                onClick={() => {
                  if (!noteTitle.trim() && !noteContent.trim()) return;
                  onUpdateNovel((p) => ({
                    ...p,
                    updatedAt: Date.now(),
                    notes: [
                      {
                        id: uid('note'),
                        title: noteTitle.trim() || '未命名笔记',
                        content: noteContent.trim(),
                        updatedAt: Date.now(),
                      },
                      ...(p.notes || []),
                    ],
                  }));
                  setNoteTitle('');
                  setNoteContent('');
                  notify('已保存写作笔记', 'success');
                }}
                className="btn-accent flex w-full items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5" />
                添加笔记
              </button>
            </div>

            <div className="space-y-3 lg:col-span-7">
              {(novel.notes || []).length === 0 ? (
                <div className="surface-card rounded-xl p-10 text-center text-xs text-[var(--text-muted)]">
                  暂无写作笔记。在审批台点击“存为笔记”也会自动收纳到这里。
                </div>
              ) : (
                novel.notes.map((n) => (
                  <div key={n.id} className="surface-card space-y-2 rounded-xl p-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-[var(--text-primary)]">{n.title}</h3>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateNovel((p) => ({
                            ...p,
                            notes: p.notes.filter((x) => x.id !== n.id),
                          }));
                          notify('已删除笔记', 'info');
                        }}
                        className="text-[var(--text-muted)] hover:text-rose-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--text-secondary)]">
                      {n.content}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* SECTION: 作品目录 (PRO 3-COLUMN STUDIO) */}
      {section === 'chapters' && (
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {/* LEFT COLUMN: Volume & Chapter Tree */}
          {!focusMode && (
          <aside className="flex w-full shrink-0 flex-col border-b border-[var(--border)] bg-[var(--surface)] lg:w-64 lg:border-b-0 lg:border-r">
            <div className="flex items-center gap-1.5 border-b border-[var(--border)] px-3 py-2.5">
              <span className="font-num text-xs font-semibold text-[var(--text-primary)]">
                目录 ({allChapters.length})
              </span>
              <div className="ml-auto flex items-center gap-1">
                <button
                  type="button"
                  onClick={addVolume}
                  className="inline-flex items-center gap-1 rounded border border-[var(--border)] px-2 py-1 text-[11px] whitespace-nowrap text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                  title="新增分卷"
                >
                  <FolderPlus className="h-3 w-3" />
                  新卷
                </button>
                <button
                  type="button"
                  onClick={() => onOpenApproval('batch_outline')}
                  className="inline-flex items-center gap-1 rounded bg-accent-soft px-2 py-1 text-[11px] font-medium whitespace-nowrap text-accent"
                  title="批量生成细纲"
                >
                  <Sparkles className="h-3 w-3" />
                  批细纲
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-3">
              {(sequenceAnomaly.hasGaps ||
                sequenceAnomaly.hasDuplicates ||
                sequenceAnomaly.hasCrossVolumeDisorder) && (
                <div className="rounded-lg border border-amber-500/35 bg-amber-500/[0.06] p-2.5 text-[11px] space-y-1.5">
                  <div className="flex items-start gap-1.5 font-medium text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span className="leading-snug">
                      {sequenceAnomaly.hasGaps
                        ? `缺第 ${sequenceAnomaly.missingNumbers.slice(0, 4).join('、')} 章`
                        : ''}
                      {sequenceAnomaly.hasGaps &&
                      (sequenceAnomaly.hasDuplicates || sequenceAnomaly.hasCrossVolumeDisorder)
                        ? ' · '
                        : ''}
                      {sequenceAnomaly.hasDuplicates
                        ? `重号第 ${sequenceAnomaly.duplicateNumbers.join('、')} 章`
                        : sequenceAnomaly.hasCrossVolumeDisorder
                          ? '存在跨卷章序错位'
                          : ''}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {sequenceAnomaly.missingNumbers.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const firstGap = sequenceAnomaly.missingNumbers[0];
                          const targetVol =
                            novel.volumes.find((v) => {
                              if (v.chapters.length === 0) return false;
                              const nums = v.chapters.map((c) => c.chapterNumber);
                              return firstGap >= Math.min(...nums) && firstGap <= Math.max(...nums) + 1;
                            }) || novel.volumes[0];
                          if (targetVol) openInsertChapterDialog(targetVol.id, firstGap);
                        }}
                        className="font-num rounded border border-accent/45 bg-[var(--surface-elevated)] px-2 py-0.5 text-[10px] font-semibold text-accent hover:bg-accent-soft"
                      >
                        + 补插第 {sequenceAnomaly.missingNumbers[0]} 章
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleRenumberAll}
                      className="inline-flex items-center gap-1 rounded border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-primary)] hover:border-accent"
                      title="按当前分卷展示顺序重新从第 1 章连续编号"
                    >
                      <ListOrdered className="h-3 w-3" />
                      顺排 1–{allChapters.length}
                    </button>
                  </div>
                </div>
              )}

              {novel.volumes.map((vol) => {
                const sortedChapters = sortChaptersByNumber(vol.chapters);
                return (
                  <div key={vol.id}>
                    <div className="flex items-center justify-between gap-1 px-2 py-1">
                      <span className="truncate text-[11px] font-semibold text-[var(--text-secondary)]">
                        {vol.title}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {vol.chapters.length === 0 && novel.volumes.length > 1 && (
                          <button
                            type="button"
                            onClick={() => deleteVolume(vol.id)}
                            className="rounded p-0.5 text-[var(--text-muted)] hover:text-rose-500"
                            title="删除此空分卷"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openInsertChapterDialog(vol.id)}
                          className="rounded p-0.5 text-[var(--text-muted)] hover:text-accent"
                          title="在此卷新增或按指定章号插入章节"
                        >
                          <FilePlus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="space-y-0.5">
                      {sortedChapters.map((ch) => {
                        const active = ch.id === activeChapter?.id;
                        const words = countWords(ch.content);
                        return (
                          <div
                            key={ch.id}
                            className={`group flex items-center justify-between rounded-lg border px-2.5 py-2 transition-colors ${
                              active
                                ? 'border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-xs'
                                : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => onSelectChapter(ch.id)}
                              className="min-w-0 flex-1 text-left"
                            >
                              <p className={`truncate text-xs ${active ? 'font-semibold' : 'font-medium'}`}>
                                <span className={`font-num mr-1.5 ${active ? 'text-accent font-semibold' : 'opacity-70'}`}>
                                  {ch.chapterNumber}.
                                </span>
                                {ch.title}
                              </p>
                              <p className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[var(--text-muted)]">
                                <span>{CHAPTER_STATUS_LABEL[ch.status]}</span>
                                <span aria-hidden="true">·</span>
                                <span className="font-num">{words} 字</span>
                              </p>
                            </button>
                            <div className="ml-1 hidden items-center gap-0.5 group-hover:flex shrink-0">
                              <button
                                type="button"
                                onClick={() => openEditChapterSeq(vol.id, ch)}
                                className="rounded p-1 text-[var(--text-muted)] hover:text-accent"
                                title="调整章号或移动分卷"
                                aria-label="调整章号或移动分卷"
                              >
                                <ArrowUpDown className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => requestDeleteChapter(vol.id, ch)}
                                className="rounded p-1 text-[var(--text-muted)] hover:text-rose-500"
                                title="删除章节"
                                aria-label="删除章节"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>
          )}

          {/* CENTER COLUMN: 12-Action Bar + Sub-Toolbar + Editor Canvas + Chapter Footer */}
          {!activeChapter || !activeVolume ? (
            <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
              <p className="text-sm text-[var(--text-secondary)]">暂无可编辑章节</p>
              <button
                type="button"
                onClick={() => {
                  if (novel.volumes[0]) openInsertChapterDialog(novel.volumes[0].id, 1);
                  else addVolume();
                }}
                className="btn-accent mt-3 rounded-lg px-4 py-2 text-xs font-medium"
              >
                创建第一章
              </button>
            </div>
          ) : (
            <section className="flex min-w-0 flex-1 flex-col bg-[var(--surface-elevated)]">
              {/* 12-Button AI Action Toolbar */}
              <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border)] bg-[var(--surface)] px-5 py-2.5">
                {AI_ACTION_BAR.filter((act) => ['opening', 'continue', 'expand', 'rewrite'].includes(act.id)).map((act) => (
                  <button
                    key={act.id}
                    type="button"
                    onClick={() => {
                      if (act.task) onOpenApproval(act.task);
                    }}
                    className={`rounded-md border px-2.5 py-1 text-xs whitespace-nowrap transition-colors ${
                      act.id === 'continue'
                        ? 'border-accent/60 bg-accent-soft font-semibold text-accent hover:opacity-90'
                        : 'border-[var(--border)] bg-[var(--surface-elevated)] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    {act.label}
                  </button>
                ))}
                <span className="mx-1 hidden h-4 w-px bg-[var(--border)] sm:inline-block" aria-hidden="true" />
                {AI_ACTION_BAR.filter((act) => !['opening', 'continue', 'expand', 'rewrite'].includes(act.id)).map((act) => (
                  <button
                    key={act.id}
                    type="button"
                    onClick={() => {
                      if (act.task) {
                        onOpenApproval(act.task);
                      } else if (act.kind === 'deai') {
                        if (!activeChapter.content.trim()) {
                          notify('当前章暂无正文，请先续写或写入内容后再消痕。', 'info');
                          return;
                        }
                        setShowDeAiModal(true);
                      } else if (act.kind === 'memory') {
                        setRightTab('memory');
                        setFocusMode(false);
                        handleExtractMemory();
                      } else if (act.kind === 'wizard') {
                        onOpenWizard('sparks');
                      }
                    }}
                    className="rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1 text-xs font-medium whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  >
                    {act.label}
                  </button>
                ))}
                <span className="mx-1 hidden h-4 w-px bg-[var(--border)] sm:inline-block" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => setShowRelayModal(true)}
                  className="inline-flex items-center gap-1 rounded-md border border-accent/55 bg-accent-soft px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-accent transition-colors hover:opacity-90"
                  title="启动架构师→执笔手→审稿官三角色接力流水线"
                >
                  <Workflow className="h-3.5 w-3.5" />
                  三角色接力
                </button>
                <button
                  type="button"
                  onClick={() => setShowAuditModal(true)}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1 text-xs font-medium whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  title="打开跨章一致性与伏笔回收体检面板"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-accent" />
                  全书体检
                </button>
                {workMode === 'interactive_script' && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenScriptWithChapter(activeChapter.title, activeChapter.content)
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1 text-xs font-medium whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:border-accent hover:text-accent"
                  >
                    转分镜脚本
                  </button>
                )}
              </div>

              {/* Editor Sub-Toolbar (Undo/Redo, Copy, Format, Frequent Words, Phone Preview, Find/Replace) */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-4 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    disabled={undoStack.length === 0}
                    onClick={handleUndo}
                    className="rounded border border-[var(--border)] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-35"
                    title="撤销"
                  >
                    <Undo2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={redoStack.length === 0}
                    onClick={handleRedo}
                    className="rounded border border-[var(--border)] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-35"
                    title="重做"
                  >
                    <Redo2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(`第${activeChapter.chapterNumber}章 ${activeChapter.title}`);
                      notify('已复制章节标题', 'success');
                    }}
                    className="rounded border border-[var(--border)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                  >
                    复制标题
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(activeChapter.content || '');
                      notify('已复制本章正文', 'success');
                    }}
                    className="rounded border border-[var(--border)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                  >
                    <Copy className="mr-1 inline h-3 w-3" />
                    复制正文
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const formatted = smartFormatProse(activeChapter.content || '');
                      updateChapter(activeChapter.id, { content: formatted }, true);
                      notify('已完成段落空行智能排版', 'success');
                    }}
                    className="rounded border border-[var(--border)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                  >
                    智能排版
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowFreqPanel((v) => !v)}
                    className={`rounded border px-2 py-1 text-[11px] ${
                      showFreqPanel
                        ? 'border-accent bg-accent-soft text-accent font-medium'
                        : 'border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                    }`}
                  >
                    高频词 ({frequentWords.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowReplaceBar((v) => !v)}
                    className={`rounded border px-2 py-1 text-[11px] ${
                      showReplaceBar
                        ? 'border-accent bg-accent-soft text-accent font-medium'
                        : 'border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                    }`}
                  >
                    <Replace className="mr-1 inline h-3 w-3" />
                    替换
                  </button>
                  <button
                    type="button"
                    onClick={() => setPhonePreview((v) => !v)}
                    className={`rounded border px-2 py-1 text-[11px] ${
                      phonePreview
                        ? 'border-accent bg-accent-soft text-accent font-medium'
                        : 'border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                    }`}
                  >
                    <Smartphone className="mr-1 inline h-3 w-3" />
                    手机预览
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowOutlinePanel((v) => !v)}
                    className={`rounded border px-2 py-1 text-[11px] whitespace-nowrap ${
                      showOutlinePanel
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                    }`}
                  >
                    本章细纲
                  </button>
                  <button
                    type="button"
                    onClick={() => setSerifMode((v) => !v)}
                    className="rounded border border-[var(--border)] px-2 py-1 text-[11px] whitespace-nowrap text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                  >
                    {serifMode ? '衬线' : '无衬线'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setFocusMode((v) => !v)}
                    className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] whitespace-nowrap transition-colors ${
                      focusMode
                        ? 'border-accent bg-accent-soft font-medium text-accent'
                        : 'border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                    }`}
                    title={focusMode ? '恢复左右侧栏' : '隐藏目录与助手，沉浸写作'}
                  >
                    {focusMode ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
                    {focusMode ? '退出专注' : '专注写作'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (!activeChapter.content.trim()) {
                        notify('本章暂无正文，无法转换分镜。', 'info');
                        return;
                      }
                      onOpenScriptWithChapter(activeChapter.title, activeChapter.content);
                    }}
                    className="rounded border border-[var(--border)] px-2 py-1 text-[11px] whitespace-nowrap text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                  >
                    转分镜
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      downloadTextFile(
                        `第${activeChapter.chapterNumber}章-${activeChapter.title}.txt`,
                        activeChapter.content || ''
                      )
                    }
                    className="rounded border border-[var(--border)] p-1 text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                    title="导出本章"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Optional Find & Replace Bar */}
              {showReplaceBar && (
                <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] bg-[var(--surface-muted)]/60 px-4 py-2 text-xs">
                  <input
                    type="text"
                    value={findQuery}
                    onChange={(e) => setFindQuery(e.target.value)}
                    placeholder="查找词句…"
                    className="focus-accent w-40 rounded border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-xs"
                  />
                  <input
                    type="text"
                    value={replaceText}
                    onChange={(e) => setReplaceText(e.target.value)}
                    placeholder="替换为…"
                    className="focus-accent w-40 rounded border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1 text-xs"
                  />
                  <button
                    type="button"
                    disabled={!findQuery}
                    onClick={() => {
                      if (!findQuery) return;
                      const count = (activeChapter.content.split(findQuery).length || 1) - 1;
                      if (count === 0) {
                        notify(`未找到“${findQuery}”`, 'info');
                        return;
                      }
                      const replaced = activeChapter.content.split(findQuery).join(replaceText);
                      updateChapter(activeChapter.id, { content: replaced }, true);
                      notify(`已替换 ${count} 处`, 'success');
                    }}
                    className="btn-accent rounded px-3 py-1 text-xs font-medium disabled:opacity-40"
                  >
                    全部替换
                  </button>
                </div>
              )}

              {/* Optional Frequent Word & Cliche Popover */}
              {showFreqPanel && (
                <div className="border-b border-[var(--border)] bg-[var(--surface-muted)]/50 px-5 py-2.5 text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">正文高频二字词：</span>
                    {frequentWords.length === 0 ? (
                      <span className="text-[var(--text-muted)]">暂无明显重复用词（≥3次）</span>
                    ) : (
                      frequentWords.map((fw) => (
                        <button
                          key={fw.word}
                          type="button"
                          onClick={() => {
                            setFindQuery(fw.word);
                            setShowReplaceBar(true);
                          }}
                          className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-0.5 text-[11px] hover:border-accent"
                        >
                          {fw.word} <span className="font-num text-accent">×{fw.count}</span>
                        </button>
                      ))
                    )}
                  </div>
                  {clicheHits.length > 0 && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-400">
                      AI 套话预警：{clicheHits.map((c) => `${c.phrase}(${c.count})`).join(' · ')}
                    </p>
                  )}
                  {(activeChapterMetrics.longParagraphCount > 0 ||
                    activeChapterMetrics.microActionRepeats.length > 0 ||
                    activeChapterMetrics.halfWidthPunctCount >= 3) && (
                    <p className="font-num text-[11px] text-[var(--text-secondary)]">
                      体例自检：
                      {[
                        activeChapterMetrics.longParagraphCount > 0
                          ? `超140字大段 ${activeChapterMetrics.longParagraphCount} 处（最长 ${activeChapterMetrics.maxParagraphChars} 字）`
                          : '',
                        activeChapterMetrics.microActionRepeats.length > 0
                          ? `微动作重复 ${activeChapterMetrics.microActionRepeats
                              .slice(0, 3)
                              .map((m) => `${m.phrase}×${m.count}`)
                              .join('、')}`
                          : '',
                        activeChapterMetrics.halfWidthPunctCount >= 3
                          ? `混用半角标点 ${activeChapterMetrics.halfWidthPunctCount} 处`
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                </div>
              )}

              {/* Chapter Title & Outline Drawer */}
              <div className="border-b border-[var(--border)] px-6 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-baseline gap-2.5">
                    <button
                      type="button"
                      onClick={() => openEditChapterSeq(activeVolume.id, activeChapter)}
                      className="font-num shrink-0 rounded px-1.5 py-0.5 text-xs font-semibold text-accent hover:bg-accent-soft"
                      title="点击调整章序编号或移动到其他分卷"
                    >
                      第 {activeChapter.chapterNumber} 章
                    </button>
                    <input
                      type="text"
                      value={activeChapter.title}
                      onChange={(e) => updateChapter(activeChapter.id, { title: e.target.value })}
                      className="font-display-serif min-w-0 flex-1 bg-transparent text-base font-bold text-[var(--text-primary)] focus:outline-none"
                      placeholder="输入章节标题"
                    />
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <select
                      value={activeChapter.status}
                      onChange={(e) =>
                        updateChapter(activeChapter.id, { status: e.target.value as ChapterStatus })
                      }
                      className="rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-1 text-[11px] text-[var(--text-primary)]"
                    >
                      {Object.entries(CHAPTER_STATUS_LABEL).map(([k, label]) => (
                        <option key={k} value={k}>{label}</option>
                      ))}
                    </select>
                    <span className="font-num text-xs text-[var(--text-muted)]">
                      {countWords(activeChapter.content)} 字
                    </span>
                    {activeChapterMetrics.longParagraphCount > 0 && (
                      <span
                        className="font-num text-[11px] text-amber-600 dark:text-amber-400"
                        title="手机端单段纯汉字超过 140 字易压迫阅读"
                      >
                        · {activeChapterMetrics.longParagraphCount}段&gt;140字
                      </span>
                    )}
                    {activeChapterMetrics.microActionRepeats.length > 0 && (
                      <span
                        className="font-num text-[11px] text-amber-600 dark:text-amber-400"
                        title="同章微动作反复打卡，建议限 1 次或改用物件动作"
                      >
                        · {activeChapterMetrics.microActionRepeats[0].phrase}×
                        {activeChapterMetrics.microActionRepeats[0].count}
                      </span>
                    )}
                  </div>
                </div>

                {showOutlinePanel && (
                  <div className="mt-2.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                      <span>{workModeMeta.studioHint}</span>
                      <button
                        type="button"
                        onClick={() => {
                          const next = activeChapter.outline.trim()
                            ? `${activeChapter.outline.trimEnd()}\n\n${workModeMeta.outlineTemplate}`
                            : workModeMeta.outlineTemplate;
                          updateChapter(activeChapter.id, { outline: next });
                          notify(`已插入「${workModeMeta.label}」细纲结构模板`, 'info');
                        }}
                        className="font-medium text-accent hover:underline whitespace-nowrap"
                      >
                        插入{workModeMeta.shortLabel}细纲模板
                      </button>
                    </div>
                    <textarea
                      rows={3}
                      value={activeChapter.outline}
                      onChange={(e) => updateChapter(activeChapter.id, { outline: e.target.value })}
                      placeholder={`在本章细纲中写明冲突、推进与钩子（当前体裁：${workModeMeta.label}），点击顶部“续写”时会自动注入……`}
                      className="focus-accent w-full resize-none rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] p-2.5 text-xs leading-relaxed"
                    />
                  </div>
                )}
              </div>

              {/* Prose Writing Canvas (Normal or Mobile Frame Preview) */}
              <div className="paper-prose-surface flex-1 overflow-y-auto px-6 py-7 sm:px-12">
                {phonePreview ? (
                  <div className="paper-prose-surface mx-auto w-[375px] max-w-full rounded-[32px] border-4 border-slate-800 p-5 shadow-xl dark:border-slate-700">
                    <div className="mb-3 flex items-center justify-between border-b border-[var(--border)] pb-2 text-[11px] text-[var(--text-muted)]">
                      <span>手机阅读排版预览</span>
                      <span className="font-num">{countWords(activeChapter.content)} 字</span>
                    </div>
                    <h3 className="font-display-serif mb-3 text-base font-bold text-[var(--text-primary)]">
                      第{activeChapter.chapterNumber}章 {activeChapter.title}
                    </h3>
                    <div className="space-y-3 text-[15px] leading-[1.85] text-[var(--text-primary)]">
                      {(activeChapter.content || '（暂无正文内容）')
                        .split(/\n+/)
                        .filter(Boolean)
                        .map((para, i) => (
                          <p key={i} className="indent-6">
                            {para}
                          </p>
                        ))}
                    </div>
                  </div>
                ) : (
                  <textarea
                    ref={proseTextareaRef}
                    value={activeChapter.content}
                    onChange={(e) => handleContentChange(e.target.value)}
                    placeholder="在此直接写作正文，或点击上方「开篇 / 续写 / 优化」唤醒创作审批流……"
                    className={`mx-auto block min-h-[calc(100vh-300px)] w-full ${
                      focusMode ? 'max-w-[72ch]' : 'max-w-[68ch]'
                    } resize-none bg-transparent text-[16px] leading-[1.95] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none ${
                      serifMode ? 'font-prose-serif' : ''
                    }`}
                  />
                )}
              </div>

              {/* Bottom Chapter Navigation Footer (< 上一章 | 目录 | 下一章 >) */}
              <div className="flex items-center justify-between gap-3 border-t border-[var(--border)] bg-[var(--surface)] px-5 py-2.5 text-xs">
                <button
                  type="button"
                  disabled={!prevChapter}
                  onClick={() => prevChapter && onSelectChapter(prevChapter.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-3 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-35"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  上一章
                </button>

                <button
                  type="button"
                  onClick={() => setSection('outlines')}
                  className="rounded-lg bg-accent-soft px-4 py-1.5 font-medium text-accent"
                >
                  目录 · 第 {activeChapter.chapterNumber} / {allChapters.length} 章
                </button>

                <button
                  type="button"
                  disabled={!nextChapter}
                  onClick={() => nextChapter && onSelectChapter(nextChapter.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] px-3 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] disabled:opacity-35"
                >
                  下一章
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </section>
          )}

          {/* RIGHT COLUMN: 墨枢大师 Conversational Assistant + Post-Write Bible Check Card */}
          {!focusMode && (
            <StudioRightSidebar
              rightTab={rightTab}
              setRightTab={setRightTab}
              activeChapter={activeChapter}
              defaultModel={defaultModel}
              defaultThinkingLevel={defaultThinkingLevel}
              agentRole={agentRole}
              setAgentRole={setAgentRole}
              reviewerSkillMode={reviewerSkillMode}
              setReviewerSkillMode={setReviewerSkillMode}
              agentRouting={agentRouting}
              setAgentRouting={setAgentRouting}
              showRoutingPanel={showRoutingPanel}
              setShowRoutingPanel={setShowRoutingPanel}
              expandedTraces={expandedTraces}
              setExpandedTraces={setExpandedTraces}
              assistantModel={assistantModel}
              setAssistantModel={setAssistantModel}
              assistantThinking={assistantThinking}
              setAssistantThinking={setAssistantThinking}
              messages={messages}
              chatInput={chatInput}
              setChatInput={setChatInput}
              chatLoading={chatLoading}
              showAtPicker={showAtPicker}
              setShowAtPicker={setShowAtPicker}
              atRefs={atRefs}
              setAtRefs={setAtRefs}
              atOptions={atOptions}
              chatAbortRef={chatAbortRef}
              onSendAssistant={handleSendAssistant}
              onLocateProposal={handleLocateProposal}
              onApplyProposal={handleApplyProposal}
              onApplyAllProposals={handleApplyAllProposals}
              onDismissProposal={handleDismissProposal}
              onOpenApproval={onOpenApproval}
              onGoToBibleSection={() => setSection('bible')}
              updateChapter={updateChapter}
              bibleCounts={bibleCounts}
              extractLoading={extractLoading}
              extractError={extractError}
              memoryDraft={memoryDraft}
              setMemoryDraft={setMemoryDraft}
              selectedUpdateIdx={selectedUpdateIdx}
              setSelectedUpdateIdx={setSelectedUpdateIdx}
              selectedResolvedNames={selectedResolvedNames}
              setSelectedResolvedNames={setSelectedResolvedNames}
              onExtractMemory={handleExtractMemory}
              onApplyMemoryUpdates={applyMemoryUpdates}
              notify={notify}
            />
          )}
        </div>
      )}

      {/* Chapter-Scoped De-AI Diff Modal */}
      {activeChapter && (
        <DeAiDiffModal
          open={showDeAiModal}
          chapterTitle={`第${activeChapter.chapterNumber}章 ${activeChapter.title}`}
          chapterContent={activeChapter.content}
          taskContext={{
            novelId: novel.id,
            novelTitle: novel.title,
            chapterId: activeChapter.id,
            chapterNumber: activeChapter.chapterNumber,
            chapterTitle: activeChapter.title,
          }}
          bannedCliches={mergedClicheList}
          skills={skills}
          onOpenSkillLibrary={onOpenSkillLibrary}
          onResetSkillToDefault={onResetSkillToDefault}
          defaultModel={studioPolishChoice.model}
          recommendedModel={studioPolishChoice.recommendedModel}
          lightUtilityModel={studioLightChoice.model}
          defaultThinkingLevel={studioPolishChoice.thinkingLevel}
          onClose={() => setShowDeAiModal(false)}
          onApplyToChapter={(nextText) =>
            updateChapter(activeChapter.id, { content: nextText, status: 'revised' }, true)
          }
          notify={notify}
        />
      )}

      {/* 3-Role Relay Pipeline Modal */}
      {activeChapter && (
        <RelayPipelineModal
          open={showRelayModal}
          novel={novel}
          activeChapter={activeChapter}
          allChapters={allChapters}
          fusionCard={linkedCard}
          agentRouting={agentRouting}
          initialAntiAiMode={reviewerSkillMode}
          onClose={() => setShowRelayModal(false)}
          onCommitChapter={(patch) => {
            updateChapter(
              activeChapter.id,
              {
                content: patch.content,
                outline: patch.outline !== undefined ? patch.outline : activeChapter.outline,
                status: 'revised',
              },
              true
            );
            resetHistoryBaseline(patch.content);
          }}
          notify={notify}
        />
      )}

      {/* Cross-Chapter Consistency & Foreshadowing Audit Modal */}
      {showAuditModal && (
        <ConsistencyAuditPanel
          isModal
          novel={novel}
          agentRouting={agentRouting}
          defaultModel={defaultModel}
          defaultThinkingLevel={defaultThinkingLevel}
          onUpdateNovel={onUpdateNovel}
          onClose={() => setShowAuditModal(false)}
          onJumpToChapter={(_nId, chapNum) => {
            const target = allChapters.find((c) => c.chapterNumber === chapNum) || allChapters[0];
            if (target) {
              onSelectChapter(target.id);
              setSection('chapters');
            }
            setShowAuditModal(false);
          }}
          onSendToReviewer={(_nId, chapNum, instruction) => {
            const target = allChapters.find((c) => c.chapterNumber === chapNum) || allChapters[0];
            if (target) {
              onSelectChapter(target.id);
            }
            setSection('chapters');
            setRightTab('assistant');
            setFocusMode(false);
            setAgentRole('reviewer');
            setChatInput(instruction);
            setShowAuditModal(false);
          }}
          notify={notify}
        />
      )}

      {/* Novel Diagnostic Modals: 网文潜力评估 / 作品过审预检 / 文风蒸馏 */}
      {diagKind && (
        <NovelDiagnosticModal
          open={Boolean(diagKind)}
          kind={diagKind}
          novel={novel}
          allChapters={allChapters}
          defaultModel={studioDiagChoice.model}
          recommendedModel={studioDiagChoice.recommendedModel}
          defaultThinkingLevel={studioDiagChoice.thinkingLevel}
          bucket={diagBucket}
          onBucketChange={setDiagBucket}
          onClose={() => setDiagKind(null)}
          onUpdateNovel={onUpdateNovel}
          onSaveFusionCard={onSaveFusionCard}
          notify={notify}
        />
      )}

      <ChapterSequenceModals
        novel={novel}
        allChapters={allChapters}
        sequenceAnomaly={sequenceAnomaly}
        insertDialog={insertDialog}
        setInsertDialog={setInsertDialog}
        onConfirmInsertChapter={confirmInsertChapter}
        deleteDialog={deleteDialog}
        setDeleteDialog={setDeleteDialog}
        onPerformDeleteChapter={performDeleteChapter}
        editSeqDialog={editSeqDialog}
        setEditSeqDialog={setEditSeqDialog}
        onConfirmEditChapterSeq={confirmEditChapterSeq}
      />

      <NovelHealthModal
        open={showHealthModal}
        novel={novel}
        persistenceStatus={persistenceStatus}
        generationTasks={generationTasks}
        onClose={() => setShowHealthModal(false)}
        onOpenTaskCenter={onOpenTaskCenter}
        onOpenAuditModal={() => setShowAuditModal(true)}
        onOpenOutlineAudit={() => setSection('outlines')}
      />
    </div>
  );
}
