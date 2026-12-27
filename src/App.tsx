import { Component, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  BookCopy,
  BookMarked,
  BookOpen,
  Clapperboard,
  Cloud,
  CloudOff,
  Feather,
  FolderArchive,
  Layers,
  LayoutDashboard,
  ListChecks,
  Loader2,
  LogIn,
  LogOut,
  Menu,
  Moon,
  PenTool,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Wand2,
  X,
} from 'lucide-react';
import { api, subscribeFallbackNotices } from './api';
import { MergedBackupResult } from './backup';
import { ApprovalModal } from './components/ApprovalModal';
import { BackupModal } from './components/BackupModal';
import { CreationWizardModal } from './components/CreationWizardModal';
import { DashboardView } from './components/DashboardView';
import { FreeTierCheckModal } from './components/FreeTierCheckModal';
import { NovelsView } from './components/NovelsView';
import { PolishLabView } from './components/PolishLabView';
import { PromptLibraryModal } from './components/PromptLibraryModal';
import { ReadingBgModal } from './components/ReadingBgModal';
import { ReferenceLibraryModal } from './components/ReferenceLibraryModal';
import { SceneRoutingModal } from './components/SceneRoutingModal';
import { ScriptView } from './components/ScriptView';
import { StudioView } from './components/StudioView';
import { ActiveTaskDock, TaskCenterModal } from './components/TaskCenterModal';
import { WorldBibleView } from './components/WorldBibleView';
import {
  ProviderAvailability,
  isAgentarLikelyReady,
  normalizeSceneRouting,
  resolveSceneModelChoice,
} from './modelRouting';
import {
  dismissGenerationTaskNotice,
  loadSessionPosition,
} from './generationTasks';
import {
  clearCloudSyncCache,
  deleteFusionCardFromCloud,
  deleteNovelFromCloud,
  deletePromptTemplateFromCloud,
  deleteReferenceCardFromCloud,
  deleteWritingSkillFromCloud,
  ensureUserProfile,
  loadCloudWorkspace,
  saveFusionCardToCloud,
  savePromptTemplateToCloud,
  saveReferenceCardToCloud,
  saveWritingSkillToCloud,
} from './cloudSync';
import { STORAGE_AGENT_ROUTING, loadAgentRoutingConfig } from './hooks/useStudioAssistant';
import { useThemePreferences } from './hooks/useThemePreferences';
import { STORAGE_NOVELS, useWorkspacePersistence } from './hooks/useWorkspacePersistence';
import { auth, signInWithGoogle, signOutUser, testFirestoreConnection } from './firebase';
import { extractChapterMatrix, sanitizeChapterMatrix, saveNovelSnapshot } from './outlineMatrix';
import type { PolishUndoSnapshot } from './services/polishQueueService';
import {
  ALL_PROMPT_SCENES,
  CLASSIC_SCENE_DEFAULTS,
  FUSION_MASTER_SCENE_DEFAULTS,
  OFFICIAL_PROMPT_TEMPLATES,
  areAllMasterDefaultsActive,
  extractTemplateSnapshot,
  getBuiltInOfficialTemplate,
  isTemplateContentEqual,
  mergeEffectiveTemplates,
} from './prompts';
import { SEED_FUSION_CARDS, SEED_NOVELS } from './seed';
import {
  OFFICIAL_WRITING_SKILLS,
  extractSkillSnapshot,
  getBuiltInOfficialSkill,
  isSkillContentEqual,
  mergeEffectiveSkills,
  normalizeMountedSkillIds,
} from './skills';
import {
  ACCENT_PRESETS,
  AgentRoleRoutingConfig,
  ApprovalTaskType,
  ContextVariableKey,
  FREE_MODEL_OPTIONS,
  FreeModelId,
  MoshuBackupPayload,
  NavPage,
  Novel,
  PAPER_TEXTURE_PRESETS,
  PromptScene,
  PromptTemplate,
  READING_BG_INTENSITY_MAX,
  READING_BG_INTENSITY_MIN,
  READING_BG_PRESETS,
  ReferenceCard,
  SceneModelRoutingConfig,
  SkillOverride,
  StyleFusionCard,
  THINKING_LEVEL_OPTIONS,
  TemplateOverride,
  ThinkingLevelOption,
  ToastItem,
  WritingSkill,
  getModelMeta,
  normalizeThinkingLevel,
} from './types';
import { computeTextHash, getNovelChapters, uid } from './utils';
import { stampChapterVersion } from './versioning';

const STORAGE_CARDS = 'moshu::fusion_cards::v2';
const STORAGE_TEMPLATES = 'moshu::prompt_templates::v2';
const STORAGE_TEMPLATE_OVERRIDES = 'moshu::template_overrides::v1';
const STORAGE_SCENE_DEFAULTS = 'moshu::scene_defaults::v1';
const STORAGE_PREV_SCENE_DEFAULTS = 'moshu::prev_scene_defaults::v1';
const STORAGE_TEMPLATE_VARS = 'moshu::template_vars::v1';
const STORAGE_REF_CARDS = 'moshu::ref_cards::v1';
const STORAGE_WRITING_SKILLS = 'moshu::writing_skills::v1';
const STORAGE_SKILL_OVERRIDES = 'moshu::skill_overrides::v1';
const STORAGE_MOUNTED_SKILLS = 'moshu::mounted_skills::v1';
const STORAGE_SCENE_ROUTING = 'moshu::scene_routing::v1';

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

class ErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center p-8 text-center">
          <h2 className="text-lg font-bold text-[var(--text-primary)]">页面遇到异常状态</h2>
          <p className="mt-2 max-w-md text-xs text-[var(--text-muted)]">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="btn-accent mt-4 rounded-lg px-4 py-2 text-xs font-medium"
          >
            刷新恢复工作台
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const NAV_ITEMS: Array<{ id: NavPage; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: '工作台首页', icon: LayoutDashboard },
  { id: 'novels', label: '我的作品', icon: BookOpen },
  { id: 'studio', label: '三栏写作台', icon: PenTool },
  { id: 'bible', label: '六维设定库', icon: Layers },
  { id: 'polish', label: '整卷批量消痕', icon: Wand2 },
  { id: 'script', label: '短剧漫剧分镜', icon: Clapperboard },
];

export default function App() {
  const [novels, setNovels] = useState<Novel[]>(() => loadJson<Novel[]>(STORAGE_NOVELS, SEED_NOVELS));
  const [fusionCards, setFusionCards] = useState<StyleFusionCard[]>(() =>
    loadJson<StyleFusionCard[]>(STORAGE_CARDS, SEED_FUSION_CARDS)
  );
  const [customTemplates, setCustomTemplates] = useState<PromptTemplate[]>(() =>
    loadJson<PromptTemplate[]>(STORAGE_TEMPLATES, [])
  );
  const [templateOverrides, setTemplateOverrides] = useState<Record<string, TemplateOverride>>(
    () => loadJson<Record<string, TemplateOverride>>(STORAGE_TEMPLATE_OVERRIDES, {})
  );
  const [sceneDefaults, setSceneDefaults] = useState<Partial<Record<PromptScene, string>>>(() =>
    loadJson<Partial<Record<PromptScene, string>>>(STORAGE_SCENE_DEFAULTS, {})
  );
  const [prevSceneDefaultsBeforeMaster, setPrevSceneDefaultsBeforeMaster] = useState<
    Partial<Record<PromptScene, string>>
  >(() => loadJson<Partial<Record<PromptScene, string>>>(STORAGE_PREV_SCENE_DEFAULTS, {}));
  const [templateVarOverrides, setTemplateVarOverrides] = useState<
    Record<string, Record<string, boolean>>
  >(() => loadJson<Record<string, Record<string, boolean>>>(STORAGE_TEMPLATE_VARS, {}));
  const [userRefCards, setUserRefCards] = useState<ReferenceCard[]>(() =>
    loadJson<ReferenceCard[]>(STORAGE_REF_CARDS, [])
  );
  const [customSkills, setCustomSkills] = useState<WritingSkill[]>(() =>
    loadJson<WritingSkill[]>(STORAGE_WRITING_SKILLS, [])
  );
  const [skillOverrides, setSkillOverrides] = useState<Record<string, SkillOverride>>(() =>
    loadJson<Record<string, SkillOverride>>(STORAGE_SKILL_OVERRIDES, {})
  );
  const [mountedSkillIds, setMountedSkillIds] = useState<string[]>(() =>
    normalizeMountedSkillIds(loadJson<string[]>(STORAGE_MOUNTED_SKILLS, []))
  );

  const {
    colorMode,
    setColorMode,
    accent,
    setAccent,
    readingBg,
    setReadingBg,
    readingBgIntensity,
    setReadingBgIntensity,
    paperTexture,
    setPaperTexture,
    paperTextureStrength,
    setPaperTextureStrength,
    defaultModel,
    setDefaultModel,
    defaultThinkingLevel,
    setDefaultThinkingLevel,
  } = useThemePreferences();

  const [page, setPage] = useState<NavPage>(() => {
    const saved = loadSessionPosition();
    if (saved && NAV_ITEMS.some((i) => i.id === saved.page)) {
      return saved.page as NavPage;
    }
    return 'dashboard';
  });
  const [visitedPages, setVisitedPages] = useState<Set<NavPage>>(() => {
    const saved = loadSessionPosition();
    const initialPage: NavPage =
      saved && NAV_ITEMS.some((i) => i.id === saved.page)
        ? (saved.page as NavPage)
        : 'dashboard';
    return new Set<NavPage>(['dashboard', initialPage]);
  });
  const [activeNovelId, setActiveNovelId] = useState<string | null>(() => {
    const initial = loadJson<Novel[]>(STORAGE_NOVELS, SEED_NOVELS);
    const saved = loadSessionPosition();
    if (saved?.activeNovelId && initial.some((n) => n.id === saved.activeNovelId)) {
      return saved.activeNovelId;
    }
    return initial[0]?.id ?? null;
  });
  const [activeChapterId, setActiveChapterId] = useState<string | null>(() => {
    const initial = loadJson<Novel[]>(STORAGE_NOVELS, SEED_NOVELS);
    const saved = loadSessionPosition();
    const targetNovel =
      (saved?.activeNovelId && initial.find((n) => n.id === saved.activeNovelId)) || initial[0];
    if (!targetNovel) return null;
    const chs = getNovelChapters(targetNovel);
    if (saved?.activeChapterId && chs.some((c) => c.id === saved.activeChapterId)) {
      return saved.activeChapterId;
    }
    return chs[0]?.id ?? null;
  });

  // Firebase Auth + Cloud Sync state
  const [user, setUser] = useState<User | null>(null);
  const [cloudReady, setCloudReady] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Modals state
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardInitialView, setWizardInitialView] = useState<
    'hub' | 'sparks' | 'imitation' | 'import' | 'furnace'
  >('hub');
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [approvalMounted, setApprovalMounted] = useState(false);
  const [approvalTask, setApprovalTask] = useState<ApprovalTaskType>('continue');

  const [promptLibOpen, setPromptLibOpen] = useState(false);
  const [promptLibScene, setPromptLibScene] = useState<PromptScene | 'all'>('all');
  const [promptLibInitialTab, setPromptLibInitialTab] = useState<'templates' | 'skills'>('templates');
  const [promptLibFocusSkillId, setPromptLibFocusSkillId] = useState<string | null>(null);
  const promptCallbackRef = useRef<((tpl: PromptTemplate) => void) | null>(null);
  const [refLibOpen, setRefLibOpen] = useState(false);
  const [readingBgOpen, setReadingBgOpen] = useState(false);
  const [freeCheckOpen, setFreeCheckOpen] = useState(false);
  const [sceneRoutingOpen, setSceneRoutingOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const [taskCenterOpen, setTaskCenterOpen] = useState(false);
  const [restoreModalRequest, setRestoreModalRequest] = useState<{
    id: string;
    kind: 'relay' | 'polish' | 'assistant';
  } | null>(null);

  const [providerAvailability, setProviderAvailability] = useState<ProviderAvailability>({
    gemini: true,
    agentar: true,
    openrouter: false,
  });
  const [sceneRouting, setSceneRouting] = useState<SceneModelRoutingConfig>(() =>
    normalizeSceneRouting(loadJson<Partial<SceneModelRoutingConfig> | null>(STORAGE_SCENE_ROUTING, null), true)
  );
  const [agentRouting, setAgentRouting] = useState<AgentRoleRoutingConfig>(loadAgentRoutingConfig);
  const [pendingReviewerPrompt, setPendingReviewerPrompt] = useState<{
    id: string;
    text: string;
  } | null>(null);

  const [scriptSeed, setScriptSeed] = useState<{ title: string; text: string }>({ title: '', text: '' });
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const profileHydratedRef = useRef(false);
  const skipNextProfileSyncRef = useRef(false);
  const novelsRef = useRef<Novel[]>(novels);
  novelsRef.current = novels;
  const activeNovelIdRef = useRef<string | null>(activeNovelId);
  activeNovelIdRef.current = activeNovelId;
  const activeChapterIdRef = useRef<string | null>(activeChapterId);
  activeChapterIdRef.current = activeChapterId;

  const notify = useCallback((message: string, kind: 'success' | 'error' | 'info' = 'info') => {
    const id = uid('toast');
    setToasts((prev) => [...prev.slice(-3), { id, message, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const {
    generationTasks,
    persistenceStatus,
    scheduleCloudNovelSave,
    clearPendingNovelTimer,
    clearAllPendingSyncTimers,
  } = useWorkspacePersistence({
    page,
    activeNovelId,
    activeChapterId,
    novels,
    setNovels,
    novelsRef,
    profileHydratedRef,
    setSyncing,
    notify,
  });

  useEffect(() => {
    return subscribeFallbackNotices((info) => {
      const fromLabel = getModelMeta(info.fromModel).shortLabel;
      const toLabel = getModelMeta(info.toModel).shortLabel;
      notify(`${fromLabel} ${info.reason}，已自动切换至 ${toLabel} 继续完成`, 'info');
    });
  }, [notify]);

  // Test Firestore connectivity and subscribe to Auth state
  useEffect(() => {
    let active = true;
    const syncConnectivity = () => {
      testFirestoreConnection().then((ok) => {
        if (!active) return;
        if (ok || !profileHydratedRef.current) {
          setCloudReady(ok);
        }
      });
    };
    const handleOffline = () => setCloudReady(false);
    syncConnectivity();
    window.addEventListener('online', syncConnectivity);
    window.addEventListener('offline', handleOffline);

    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        setSyncing(true);
        profileHydratedRef.current = false;
        try {
          const reachable = await testFirestoreConnection();
          if (!reachable) {
            setCloudReady(false);
            notify('当前网络暂无法直连云端，已自动使用本地缓存模式', 'info');
            return;
          }
          // Read cloud workspace first so returning users on a new device don't overwrite cloud routing with local defaults
          const cloudData = await loadCloudWorkspace(nextUser.uid);
          const effectiveRouting = cloudData.agentRouting || loadAgentRoutingConfig();
          const profileOk = await ensureUserProfile(nextUser.uid, {
            displayName: nextUser.displayName || nextUser.email || '',
            theme: colorMode,
            accent,
            defaultModel,
            agentRouting: effectiveRouting,
          });
          if (!profileOk || cloudData.offline) {
            setCloudReady(false);
            notify('当前云端暂不可达，已使用本地缓存模式', 'info');
            return;
          }
          setCloudReady(true);
          if (cloudData.agentRouting) {
            skipNextProfileSyncRef.current = true;
            setAgentRouting(cloudData.agentRouting);
          }
          if (cloudData.novels.length > 0) {
            setNovels(cloudData.novels);
            // Keep the user's current novel/chapter focus if it still exists in the cloud list
            const savedNovelId = activeNovelIdRef.current;
            const keepNovel = savedNovelId
              ? cloudData.novels.find((n) => n.id === savedNovelId)
              : undefined;
            const chosenNovel = keepNovel ?? cloudData.novels[0];
            if (!keepNovel) {
              setActiveNovelId(chosenNovel.id);
            }
            const chosenChapters = getNovelChapters(chosenNovel);
            const savedChapId = activeChapterIdRef.current;
            const keepChap = savedChapId
              ? chosenChapters.find((c) => c.id === savedChapId)
              : undefined;
            if (!keepChap) {
              setActiveChapterId(chosenChapters[0]?.id ?? null);
            }
          }
          if (cloudData.fusionCards.length > 0) {
            setFusionCards(cloudData.fusionCards);
          }
          if (cloudData.promptTemplates.length > 0) {
            setCustomTemplates(cloudData.promptTemplates);
          }
          if (cloudData.referenceCards.length > 0) {
            setUserRefCards(cloudData.referenceCards);
          }
          if (cloudData.writingSkills.length > 0) {
            setCustomSkills(cloudData.writingSkills);
          }
          profileHydratedRef.current = true;
          notify('已连接云端作品库', 'success');
        } catch (err) {
          console.error(err);
          setCloudReady(false);
          notify('云端作品库同步受限，当前已自动切换为本地缓存模式', 'error');
        } finally {
          setSyncing(false);
        }
      } else {
        profileHydratedRef.current = false;
        clearAllPendingSyncTimers();
        clearCloudSyncCache();
      }
    });
    return () => {
      active = false;
      window.removeEventListener('online', syncConnectivity);
      window.removeEventListener('offline', handleOffline);
      unsub();
    };
  }, [clearAllPendingSyncTimers]);

  // Track visited pages so views stay mounted & keep streaming alive when switching modules
  useEffect(() => {
    setVisitedPages((prev) => {
      if (prev.has(page)) return prev;
      const next = new Set(prev);
      next.add(page);
      return next;
    });
  }, [page]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CARDS, JSON.stringify(fusionCards));
    } catch {
      // ignore
    }
  }, [fusionCards]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_TEMPLATES, JSON.stringify(customTemplates));
    } catch {
      // ignore
    }
  }, [customTemplates]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_TEMPLATE_OVERRIDES, JSON.stringify(templateOverrides));
    } catch {
      // ignore
    }
  }, [templateOverrides]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SCENE_DEFAULTS, JSON.stringify(sceneDefaults));
    } catch {
      // ignore
    }
  }, [sceneDefaults]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_PREV_SCENE_DEFAULTS,
        JSON.stringify(prevSceneDefaultsBeforeMaster)
      );
    } catch {
      // ignore
    }
  }, [prevSceneDefaultsBeforeMaster]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_TEMPLATE_VARS, JSON.stringify(templateVarOverrides));
    } catch {
      // ignore
    }
  }, [templateVarOverrides]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_REF_CARDS, JSON.stringify(userRefCards));
    } catch {
      // ignore
    }
  }, [userRefCards]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_WRITING_SKILLS, JSON.stringify(customSkills));
    } catch {
      // ignore
    }
  }, [customSkills]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SKILL_OVERRIDES, JSON.stringify(skillOverrides));
    } catch {
      // ignore
    }
  }, [skillOverrides]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_MOUNTED_SKILLS, JSON.stringify(mountedSkillIds));
    } catch {
      // ignore
    }
  }, [mountedSkillIds]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_AGENT_ROUTING, JSON.stringify(agentRouting));
    } catch {
      // ignore quota
    }
  }, [agentRouting]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SCENE_ROUTING, JSON.stringify(sceneRouting));
    } catch {
      // ignore quota
    }
  }, [sceneRouting]);

  useEffect(() => {
    let active = true;
    api
      .providerStatus()
      .then((status) => {
        if (!active) return;
        setProviderAvailability(status);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!user || !profileHydratedRef.current) return;
    if (skipNextProfileSyncRef.current) {
      skipNextProfileSyncRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      ensureUserProfile(user.uid, {
        displayName: user.displayName || user.email || '',
        theme: colorMode,
        accent,
        defaultModel,
        agentRouting,
      }).catch(() => {});
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [colorMode, accent, defaultModel, agentRouting, user]);

  const activeNovel = novels.find((n) => n.id === activeNovelId) ?? novels[0] ?? null;
  const activeChapter = activeNovel
    ? getNovelChapters(activeNovel).find((c) => c.id === activeChapterId) ??
      getNovelChapters(activeNovel)[0] ??
      null
    : null;
  const activeFusionCard = activeNovel
    ? fusionCards.find((c) => c.id === activeNovel.fusionCardId) ?? null
    : null;

  const allTemplates = useMemo(
    () => mergeEffectiveTemplates(OFFICIAL_PROMPT_TEMPLATES, customTemplates, templateOverrides),
    [customTemplates, templateOverrides]
  );
  const allMasterDefaultsActive = useMemo(
    () => areAllMasterDefaultsActive(sceneDefaults),
    [sceneDefaults]
  );
  const allSkills = useMemo(
    () => mergeEffectiveSkills(OFFICIAL_WRITING_SKILLS, customSkills, skillOverrides),
    [customSkills, skillOverrides]
  );
  const agentarAvailable = isAgentarLikelyReady(providerAvailability);
  const polishChoice = resolveSceneModelChoice(
    sceneRouting,
    'polish_deai',
    defaultModel,
    defaultThinkingLevel,
    agentarAvailable
  );
  const lightChoice = resolveSceneModelChoice(
    sceneRouting,
    'light_utility',
    defaultModel,
    defaultThinkingLevel,
    agentarAvailable
  );
  const approvalDiagChoice = resolveSceneModelChoice(
    sceneRouting,
    'approval_diag',
    defaultModel,
    defaultThinkingLevel,
    agentarAvailable
  );

  const openWizard = (
    initialView: 'hub' | 'sparks' | 'imitation' | 'import' | 'furnace' = 'hub'
  ) => {
    setWizardInitialView(initialView);
    setWizardOpen(true);
  };

  const openNovelInStudio = (novelId: string) => {
    const target = novels.find((n) => n.id === novelId);
    if (!target) return;
    setActiveNovelId(target.id);
    const firstCh = getNovelChapters(target)[0];
    setActiveChapterId(firstCh?.id ?? null);
    setPage('studio');
    setMobileMenuOpen(false);
  };

  const jumpToChapter = (novelId: string, chapterNumber: number) => {
    const target = novels.find((n) => n.id === novelId);
    if (!target) return;
    const chapters = getNovelChapters(target);
    const matched = chapters.find((c) => c.chapterNumber === chapterNumber) ?? chapters[0];
    setActiveNovelId(target.id);
    setActiveChapterId(matched?.id ?? null);
    setPage('studio');
    setMobileMenuOpen(false);
  };

  const sendToReviewer = (novelId: string, chapterNumber: number, instruction: string) => {
    jumpToChapter(novelId, chapterNumber);
    setPendingReviewerPrompt({ id: uid('rev'), text: instruction });
  };

  const handleCreateNovel = (novel: Novel) => {
    setNovels((prev) => [novel, ...prev]);
    setActiveNovelId(novel.id);
    setActiveChapterId(novel.volumes[0]?.chapters[0]?.id ?? null);
    setPage('studio');
    scheduleCloudNovelSave(novel);
  };

  const updateNovelById = (novelId: string, updater: (prev: Novel) => Novel) => {
    setNovels((prev) =>
      prev.map((n) => {
        if (n.id !== novelId) return n;
        const updated = updater(n);
        scheduleCloudNovelSave(updated);
        return updated;
      })
    );
  };

  const handleApplyBatchToNovel = useCallback(
    (
      novelId: string,
      items: Array<{
        chapterId: string;
        content: string;
        expectedSourceHash?: string;
        forceOverwrite?: boolean;
      }>
    ): { appliedIds: string[]; missingIds: string[]; staleIds: string[] } => {
      const appliedIds: string[] = [];
      const missingIds: string[] = [];
      const staleIds: string[] = [];
      if (!items.length) return { appliedIds, missingIds, staleIds };

      const targetNovel = novelsRef.current.find((n) => n.id === novelId);
      if (!targetNovel) {
        return {
          appliedIds,
          missingIds: items.map((it) => it.chapterId),
          staleIds,
        };
      }

      const chapterById = new Map(getNovelChapters(targetNovel).map((c) => [c.id, c]));
      const allowedUpdates = new Map<string, string>();

      for (const it of items) {
        const liveCh = chapterById.get(it.chapterId);
        if (!liveCh) {
          missingIds.push(it.chapterId);
          continue;
        }
        if (
          !it.forceOverwrite &&
          it.expectedSourceHash &&
          computeTextHash(liveCh.content) !== it.expectedSourceHash
        ) {
          staleIds.push(it.chapterId);
          continue;
        }
        appliedIds.push(it.chapterId);
        allowedUpdates.set(it.chapterId, it.content);
      }

      if (allowedUpdates.size > 0) {
        const now = Date.now();
        updateNovelById(novelId, (prev) => ({
          ...prev,
          revision: (prev.revision ?? 0) + 1,
          lastEditSource: 'ai_apply',
          updatedAt: now,
          volumes: prev.volumes.map((v) => ({
            ...v,
            chapters: v.chapters.map((c) => {
              const nextText = allowedUpdates.get(c.id);
              if (nextText === undefined) return c;
              return stampChapterVersion(
                { ...c, content: nextText, status: 'revised', updatedAt: now },
                'ai_apply'
              );
            }),
          })),
        }));
      }

      return { appliedIds, missingIds, staleIds };
    },
    []
  );

  const handleUndoPolishSnapshot = useCallback((snapshot: PolishUndoSnapshot) => {
    if (!snapshot || snapshot.entries.length === 0) return;
    const entryByChapId = new Map(snapshot.entries.map((e) => [e.chapterId, e]));
    const now = Date.now();
    updateNovelById(snapshot.novelId, (prev) => ({
      ...prev,
      revision: (prev.revision ?? 0) + 1,
      lastEditSource: 'rollback',
      updatedAt: now,
      volumes: prev.volumes.map((v) => ({
        ...v,
        chapters: v.chapters.map((c) => {
          const entry = entryByChapId.get(c.id);
          if (!entry) return c;
          const rolled = stampChapterVersion(
            {
              ...c,
              content: entry.prevContent,
              status: entry.prevStatus,
              updatedAt: now,
            },
            'rollback',
            now
          );
          return entry.prevRevision !== undefined
            ? { ...rolled, revision: Math.max(entry.prevRevision + 1, rolled.revision ?? 1) }
            : rolled;
        }),
      })),
    }));
  }, []);

  const handleDeleteNovel = (novelId: string) => {
    clearPendingNovelTimer(novelId);
    setNovels((prev) => {
      const next = prev.filter((n) => n.id !== novelId);
      if (activeNovelId === novelId) {
        setActiveNovelId(next[0]?.id ?? null);
        setActiveChapterId(next[0]?.volumes[0]?.chapters[0]?.id ?? null);
      }
      return next;
    });
    if (auth.currentUser) {
      deleteNovelFromCloud(novelId).catch(console.error);
    }
  };

  const handleSaveCard = (card: StyleFusionCard) => {
    setFusionCards((prev) => {
      const exists = prev.some((c) => c.id === card.id);
      if (exists) return prev.map((c) => (c.id === card.id ? card : c));
      return [card, ...prev];
    });
    if (auth.currentUser) {
      saveFusionCardToCloud(card).catch(console.error);
    }
  };

  const handleDeleteCard = (cardId: string) => {
    setFusionCards((prev) => prev.filter((c) => c.id !== cardId));
    setNovels((prev) =>
      prev.map((n) => {
        if (n.fusionCardId !== cardId) return n;
        const detached = { ...n, fusionCardId: null };
        scheduleCloudNovelSave(detached);
        return detached;
      })
    );
    if (auth.currentUser) {
      deleteFusionCardFromCloud(cardId).catch(console.error);
    }
  };

  const handleSaveCustomTemplate = (tpl: PromptTemplate) => {
    let savedTpl: PromptTemplate = tpl;
    setCustomTemplates((prev) => {
      const existing = prev.find((t) => t.id === tpl.id);
      if (existing) {
        const snapshot = existing.defaultSnapshot || extractTemplateSnapshot(existing);
        savedTpl = {
          ...existing,
          ...tpl,
          isOfficial: false,
          defaultSnapshot: snapshot,
          updatedAt: tpl.updatedAt || Date.now(),
        };
        return prev.map((t) => (t.id === tpl.id ? savedTpl : t));
      }
      const snapshot = tpl.defaultSnapshot || extractTemplateSnapshot(tpl);
      savedTpl = {
        ...tpl,
        isOfficial: false,
        defaultSnapshot: snapshot,
        updatedAt: tpl.updatedAt || Date.now(),
      };
      return [savedTpl, ...prev];
    });
    if (auth.currentUser) {
      savePromptTemplateToCloud(savedTpl).catch(console.error);
    }
  };

  const handleSaveTemplate = (tpl: PromptTemplate) => {
    const builtIn = getBuiltInOfficialTemplate(tpl.id);
    setTemplateVarOverrides((prev) => {
      if (!(tpl.id in prev)) return prev;
      const next = { ...prev };
      delete next[tpl.id];
      return next;
    });

    if (tpl.isOfficial || builtIn) {
      const nextSnap = extractTemplateSnapshot(tpl);
      if (builtIn && isTemplateContentEqual(nextSnap, builtIn)) {
        setTemplateOverrides((prev) => {
          if (!(tpl.id in prev)) return prev;
          const copy = { ...prev };
          delete copy[tpl.id];
          return copy;
        });
      } else {
        setTemplateOverrides((prev) => ({
          ...prev,
          [tpl.id]: {
            id: tpl.id,
            ...nextSnap,
            updatedAt: tpl.updatedAt || Date.now(),
          },
        }));
      }
      return;
    }

    handleSaveCustomTemplate(tpl);
  };

  const handleResetTemplateToDefault = (templateId: string) => {
    setTemplateVarOverrides((prev) => {
      if (!(templateId in prev)) return prev;
      const next = { ...prev };
      delete next[templateId];
      return next;
    });

    const builtIn = getBuiltInOfficialTemplate(templateId);
    if (builtIn) {
      setTemplateOverrides((prev) => {
        if (!(templateId in prev)) return prev;
        const copy = { ...prev };
        delete copy[templateId];
        return copy;
      });
      notify(`已将「${builtIn.name}」恢复为默认模板`, 'success');
      return;
    }

    const customTarget = customTemplates.find((t) => t.id === templateId);
    if (!customTarget?.defaultSnapshot) {
      notify('已将该自建模板的 @ 上下文开关恢复默认', 'info');
      return;
    }
    const snap = customTarget.defaultSnapshot;
    const restored: PromptTemplate = {
      ...customTarget,
      name: snap.name,
      scene: snap.scene,
      description: snap.description,
      content: snap.content,
      wordMin: snap.wordMin,
      wordMax: snap.wordMax,
      genreScope: snap.genreScope,
      variables: snap.variables,
      updatedAt: Date.now(),
    };
    setCustomTemplates((prev) => prev.map((t) => (t.id === templateId ? restored : t)));
    if (auth.currentUser) {
      savePromptTemplateToCloud(restored).catch(console.error);
    }
    notify(`已将自建模板「${restored.name}」恢复为初版默认`, 'success');
  };

  const handleResetAllTemplatesToDefault = () => {
    const officialCount = Object.keys(templateOverrides).length;
    const varCount = Object.keys(templateVarOverrides).length;
    const customRestored: PromptTemplate[] = [];
    setTemplateOverrides({});
    setTemplateVarOverrides({});
    setCustomTemplates((prev) =>
      prev.map((t) => {
        if (t.defaultSnapshot && !isTemplateContentEqual(t, t.defaultSnapshot)) {
          const snap = t.defaultSnapshot;
          const restored: PromptTemplate = {
            ...t,
            name: snap.name,
            scene: snap.scene,
            description: snap.description,
            content: snap.content,
            wordMin: snap.wordMin,
            wordMax: snap.wordMax,
            genreScope: snap.genreScope,
            variables: snap.variables,
            updatedAt: Date.now(),
          };
          customRestored.push(restored);
          return restored;
        }
        return t;
      })
    );
    if (auth.currentUser && customRestored.length > 0) {
      customRestored.forEach((t) => savePromptTemplateToCloud(t).catch(console.error));
    }
    const total = officialCount + customRestored.length;
    notify(
      total > 0
        ? `已将 ${total} 项已改写模板恢复为默认配置（已同步全局）`
        : varCount > 0
          ? '已将全部模板的 @ 上下文开关恢复默认'
          : '当前全部提示词模板均已是默认状态',
      total > 0 || varCount > 0 ? 'success' : 'info'
    );
  };

  const handleDeleteCustomTemplate = (tplId: string) => {
    setCustomTemplates((prev) => prev.filter((t) => t.id !== tplId));
    setSceneDefaults((prev) => {
      const next = { ...prev };
      for (const k of Object.keys(next) as PromptScene[]) {
        if (next[k] === tplId) delete next[k];
      }
      return next;
    });
    setTemplateVarOverrides((prev) => {
      if (!prev[tplId]) return prev;
      const next = { ...prev };
      delete next[tplId];
      return next;
    });
    if (auth.currentUser) {
      deletePromptTemplateFromCloud(tplId).catch(console.error);
    }
  };

  const handleSetSceneDefault = (scene: PromptScene, templateId: string) => {
    setSceneDefaults((prev) => ({ ...prev, [scene]: templateId }));
  };

  const handleToggleAllMasterDefaults = () => {
    if (areAllMasterDefaultsActive(sceneDefaults)) {
      const restored: Partial<Record<PromptScene, string>> = {};
      let restoredPrevCount = 0;
      for (const scene of ALL_PROMPT_SCENES) {
        const prevId = prevSceneDefaultsBeforeMaster[scene];
        if (
          prevId &&
          prevId !== FUSION_MASTER_SCENE_DEFAULTS[scene] &&
          allTemplates.some((t) => t.id === prevId)
        ) {
          restored[scene] = prevId;
          restoredPrevCount++;
        } else {
          restored[scene] = CLASSIC_SCENE_DEFAULTS[scene];
        }
      }
      setSceneDefaults(restored);
      notify(
        restoredPrevCount > 0
          ? `已取消全能默认套件，已还原 ${restoredPrevCount} 项原有自定义默认（其余切回经典模板）`
          : '已取消全能默认套件，全部 7 个写作场景已切回经典细分化默认模板',
        'info'
      );
      return;
    }

    setPrevSceneDefaultsBeforeMaster({ ...sceneDefaults });
    setSceneDefaults((prev) => ({ ...prev, ...FUSION_MASTER_SCENE_DEFAULTS }));
    notify(
      '已将全部 7 个写作场景的默认模板切换为「全题材全能超越融合版」（再次点击可一键取消）',
      'success'
    );
  };

  const handleToggleTemplateVar = (
    templateId: string,
    contextKey: ContextVariableKey,
    nextEnabled: boolean
  ) => {
    setTemplateVarOverrides((prev) => ({
      ...prev,
      [templateId]: {
        ...(prev[templateId] || {}),
        [contextKey]: nextEnabled,
      },
    }));
  };

  const handleSaveRefCard = (card: ReferenceCard) => {
    setUserRefCards((prev) => {
      const exists = prev.some((r) => r.id === card.id);
      if (exists) return prev.map((r) => (r.id === card.id ? card : r));
      return [card, ...prev];
    });
    if (auth.currentUser) {
      saveReferenceCardToCloud(card).catch(console.error);
    }
  };

  const handleDeleteRefCard = (cardId: string) => {
    setUserRefCards((prev) => prev.filter((r) => r.id !== cardId));
    if (auth.currentUser) {
      deleteReferenceCardFromCloud(cardId).catch(console.error);
    }
  };

  const handleSaveCustomSkill = (skill: WritingSkill) => {
    let savedSkill: WritingSkill = skill;
    setCustomSkills((prev) => {
      const existing = prev.find((s) => s.id === skill.id);
      if (existing) {
        const snapshot = existing.defaultSnapshot || extractSkillSnapshot(existing);
        savedSkill = {
          ...existing,
          ...skill,
          isOfficial: false,
          defaultSnapshot: snapshot,
          updatedAt: skill.updatedAt || Date.now(),
        };
        return prev.map((s) => (s.id === skill.id ? savedSkill : s));
      }
      const snapshot = skill.defaultSnapshot || extractSkillSnapshot(skill);
      savedSkill = {
        ...skill,
        isOfficial: false,
        defaultSnapshot: snapshot,
        updatedAt: skill.updatedAt || Date.now(),
      };
      return [savedSkill, ...prev];
    });
    if (auth.currentUser) {
      saveWritingSkillToCloud(savedSkill).catch(console.error);
    }
  };

  const handleSaveSkill = (skill: WritingSkill) => {
    const builtIn = getBuiltInOfficialSkill(skill.id);
    if (skill.isOfficial || builtIn) {
      const nextSnap = extractSkillSnapshot(skill);
      if (builtIn && isSkillContentEqual(nextSnap, builtIn)) {
        setSkillOverrides((prev) => {
          if (!(skill.id in prev)) return prev;
          const copy = { ...prev };
          delete copy[skill.id];
          return copy;
        });
      } else {
        setSkillOverrides((prev) => ({
          ...prev,
          [skill.id]: {
            id: skill.id,
            ...nextSnap,
            updatedAt: skill.updatedAt || Date.now(),
          },
        }));
      }
      return;
    }
    handleSaveCustomSkill(skill);
  };

  const handleResetSkillToDefault = (skillId: string) => {
    const builtIn = getBuiltInOfficialSkill(skillId);
    if (builtIn) {
      setSkillOverrides((prev) => {
        if (!(skillId in prev)) return prev;
        const copy = { ...prev };
        delete copy[skillId];
        return copy;
      });
      notify(`已将「${builtIn.name}」恢复为默认架构`, 'success');
      return;
    }
    const customTarget = customSkills.find((s) => s.id === skillId);
    if (!customTarget?.defaultSnapshot) {
      notify('该自建 Skill 暂无可还原的初始快照', 'info');
      return;
    }
    const restored: WritingSkill = {
      ...customTarget,
      ...customTarget.defaultSnapshot,
      updatedAt: Date.now(),
    };
    setCustomSkills((prev) => prev.map((s) => (s.id === skillId ? restored : s)));
    if (auth.currentUser) {
      saveWritingSkillToCloud(restored).catch(console.error);
    }
    notify(`已将自建 Skill「${restored.name}」恢复为初版默认`, 'success');
  };

  const handleResetAllSkillsToDefault = () => {
    const officialCount = Object.keys(skillOverrides).length;
    const customRestored: WritingSkill[] = [];
    setSkillOverrides({});
    setCustomSkills((prev) =>
      prev.map((s) => {
        if (s.defaultSnapshot && !isSkillContentEqual(s, s.defaultSnapshot)) {
          const restored: WritingSkill = {
            ...s,
            ...s.defaultSnapshot,
            updatedAt: Date.now(),
          };
          customRestored.push(restored);
          return restored;
        }
        return s;
      })
    );
    if (auth.currentUser && customRestored.length > 0) {
      customRestored.forEach((s) => saveWritingSkillToCloud(s).catch(console.error));
    }
    const total = officialCount + customRestored.length;
    notify(
      total > 0 ? `已将 ${total} 项已改写 Skill 全部恢复为默认架构（已同步全局）` : '当前全部 Skill 均已是默认状态',
      total > 0 ? 'success' : 'info'
    );
  };

  const openSkillLibrary = useCallback((focusSkillId?: string) => {
    setPromptLibScene('all');
    setPromptLibInitialTab('skills');
    setPromptLibFocusSkillId(focusSkillId ?? null);
    promptCallbackRef.current = null;
    setPromptLibOpen(true);
  }, []);

  const handleDeleteCustomSkill = (skillId: string) => {
    setCustomSkills((prev) => prev.filter((s) => s.id !== skillId));
    setMountedSkillIds((prev) => prev.filter((id) => id !== skillId));
    if (auth.currentUser) {
      deleteWritingSkillFromCloud(skillId).catch(console.error);
    }
  };

  const handleToggleMountSkill = (skillId: string) => {
    setMountedSkillIds((prev) =>
      prev.includes(skillId) ? prev.filter((id) => id !== skillId) : [...prev, skillId]
    );
  };

  const handleSetMountedSkillIds = useCallback(
    (skillIds: string[]) => {
      const validIds = new Set(allSkills.map((s) => s.id));
      const next = Array.from(new Set(skillIds.filter((id) => validIds.has(id))));
      setMountedSkillIds(next);
    },
    [allSkills]
  );

  const handleImportBackup = (data: { novels?: Novel[]; fusionCards?: StyleFusionCard[] }) => {
    if (Array.isArray(data.novels) && data.novels.length > 0) {
      setNovels(data.novels);
      setActiveNovelId(data.novels[0].id);
      setActiveChapterId(data.novels[0].volumes[0]?.chapters[0]?.id ?? null);
      if (auth.currentUser) {
        data.novels.forEach((n) => scheduleCloudNovelSave(n));
      }
    }
    if (Array.isArray(data.fusionCards)) {
      setFusionCards(data.fusionCards);
    }
    notify('已成功导入备份数据', 'success');
  };

  const handleCommitMergedBackup = (merged: MergedBackupResult) => {
    const p = merged.nextPayload;
    setNovels(p.novels);
    if (p.novels.length > 0 && !p.novels.some((n) => n.id === activeNovelId)) {
      setActiveNovelId(p.novels[0].id);
      setActiveChapterId(p.novels[0].volumes[0]?.chapters[0]?.id ?? null);
    }
    setFusionCards(p.fusionCards);
    setCustomTemplates(p.customTemplates);
    setTemplateOverrides(p.templateOverrides || {});
    setCustomSkills(p.customSkills);
    setSkillOverrides(p.skillOverrides || {});
    setUserRefCards(p.userRefCards);
    setSceneDefaults(p.sceneDefaults);
    setTemplateVarOverrides(p.templateVarOverrides);
    setMountedSkillIds(normalizeMountedSkillIds(p.mountedSkillIds));

    if (p.agentRouting) {
      setAgentRouting(p.agentRouting);
      try {
        localStorage.setItem(STORAGE_AGENT_ROUTING, JSON.stringify(p.agentRouting));
      } catch {
        // Ignore storage error
      }
    }
    if (p.sceneRouting) {
      const normalizedScene = normalizeSceneRouting(p.sceneRouting, agentarAvailable);
      setSceneRouting(normalizedScene);
      try {
        localStorage.setItem(STORAGE_SCENE_ROUTING, JSON.stringify(normalizedScene));
      } catch {
        // Ignore storage error
      }
    }

    if (auth.currentUser) {
      merged.changedNovels.forEach((n) => scheduleCloudNovelSave(n));
      merged.changedCards.forEach((c) => saveFusionCardToCloud(c).catch(console.error));
      merged.changedTemplates.forEach((t) => savePromptTemplateToCloud(t).catch(console.error));
      merged.changedSkills.forEach((s) => saveWritingSkillToCloud(s).catch(console.error));
      merged.changedRefs.forEach((r) => saveReferenceCardToCloud(r).catch(console.error));
      if (merged.agentRoutingChanged && p.agentRouting) {
        ensureUserProfile(auth.currentUser.uid, {
          displayName: auth.currentUser.displayName || auth.currentUser.email || '',
          theme: colorMode,
          accent,
          defaultModel,
          agentRouting: p.agentRouting,
        }).catch(console.error);
      }
    }

    const totalUpserted =
      merged.changedNovels.length +
      merged.changedCards.length +
      merged.changedTemplates.length +
      merged.changedSkills.length +
      merged.changedRefs.length +
      (merged.agentRoutingChanged ? 1 : 0) +
      (merged.sceneRoutingChanged ? 1 : 0);
    notify(`已完成备份合并导入（共更新/新增 ${totalUpserted} 项）`, 'success');
  };

  const handleSignIn = async () => {
    try {
      await signInWithGoogle();
    } catch (e) {
      notify(e instanceof Error ? e.message : '登录失败，请检查弹窗设置', 'error');
    }
  };

  const handleSignOut = async () => {
    await signOutUser();
    notify('已退出登录，当前转为本地缓存模式', 'info');
  };

  const pageTitle = NAV_ITEMS.find((item) => item.id === page)?.label || '工作台';

  return (
    <ErrorBoundary>
      <div className="flex min-h-screen">
        {/* Desktop Sidebar */}
        <aside className="hidden w-[236px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)] lg:flex">
          <div className="flex h-14 items-center gap-2.5 border-b border-[var(--border)] px-5">
            <span className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] text-accent">
              <Feather className="h-3.5 w-3.5" />
            </span>
            <span className="font-display-serif text-base font-bold text-[var(--text-primary)] whitespace-nowrap">
              墨枢工坊
            </span>
          </div>

          <nav className="flex-1 space-y-0.5 px-3 py-4" aria-label="主导航">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = page === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPage(item.id)}
                  className={`flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-[13px] whitespace-nowrap transition-colors ${
                    active
                      ? 'border-[var(--border-strong)] bg-[var(--surface-elevated)] font-semibold text-[var(--text-primary)]'
                      : 'border-transparent font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]/70 hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-accent' : 'text-[var(--text-muted)]'}`} />
                  {item.label}
                </button>
              );
            })}

            <div className="my-3 border-t border-[var(--border)] pt-3 space-y-0.5">
              <button
                type="button"
                onClick={() => setRefLibOpen(true)}
                className="flex w-full items-center gap-2.5 rounded-lg border border-transparent px-3 py-2 text-[13px] font-medium text-[var(--text-secondary)] whitespace-nowrap transition-colors hover:bg-[var(--surface-muted)]/70 hover:text-[var(--text-primary)]"
              >
                <BookCopy className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                参考资源库
              </button>

              <button
                type="button"
                onClick={() => {
                  setPromptLibScene('all');
                  setPromptLibInitialTab('templates');
                  promptCallbackRef.current = null;
                  setPromptLibOpen(true);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg border border-transparent px-3 py-2 text-[13px] font-medium text-[var(--text-secondary)] whitespace-nowrap transition-colors hover:bg-[var(--surface-muted)]/70 hover:text-[var(--text-primary)]"
              >
                <BookMarked className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                模板与 Skill 库
              </button>

              <button
                type="button"
                onClick={() => setTaskCenterOpen(true)}
                className="flex w-full items-center justify-between gap-2 rounded-lg border border-transparent px-3 py-2 text-[13px] font-medium text-[var(--text-secondary)] whitespace-nowrap transition-colors hover:bg-[var(--surface-muted)]/70 hover:text-[var(--text-primary)]"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  {generationTasks.some((t) => t.status === 'running') ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" />
                  ) : (
                    <ListChecks className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                  )}
                  生成任务
                </span>
                {(() => {
                  const runningCnt = generationTasks.filter((t) => t.status === 'running').length;
                  const interruptedCnt = generationTasks.filter((t) => t.status === 'interrupted').length;
                  if (runningCnt > 0) {
                    return <span className="font-num text-[11px] font-semibold text-accent">{runningCnt}</span>;
                  }
                  if (interruptedCnt > 0) {
                    return (
                      <span className="font-num text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                        {interruptedCnt}
                      </span>
                    );
                  }
                  return null;
                })()}
              </button>

              <button
                type="button"
                onClick={() => setBackupOpen(true)}
                className="flex w-full items-center gap-2.5 rounded-lg border border-transparent px-3 py-2 text-[13px] font-medium text-[var(--text-secondary)] whitespace-nowrap transition-colors hover:bg-[var(--surface-muted)]/70 hover:text-[var(--text-primary)]"
              >
                <FolderArchive className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                备份与恢复
              </button>
            </div>
          </nav>

          {/* Cloud Account + Theme/Accent Switcher */}
          <div className="border-t border-[var(--border)] px-4 py-3.5 space-y-3">
            <div className="pb-2.5 border-b border-[var(--border)]">
              {user ? (
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {user.displayName || user.email}
                    </p>
                    <p className="flex items-center gap-1 text-[10px] text-accent">
                      <Cloud className="h-3 w-3" />
                      {syncing ? '云端同步中…' : '云端已实时保存'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="rounded p-1 text-[var(--text-muted)] hover:text-rose-500"
                    title="退出登录"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleSignIn}
                  className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--surface-elevated)] py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-accent"
                >
                  <LogIn className="h-3.5 w-3.5 text-accent" />
                  Google 登录云端同步
                </button>
              )}
            </div>

            <div className="flex items-center justify-between">
              <span className="text-xs text-[var(--text-muted)]">主题与墨色</span>
              <button
                type="button"
                onClick={() => setColorMode((m) => (m === 'light' ? 'dark' : 'light'))}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                aria-label="切换深浅主题"
              >
                {colorMode === 'light' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
              </button>
            </div>
            <div className="flex items-center gap-2">
              {ACCENT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setAccent(preset.id)}
                  title={preset.label}
                  aria-label={`切换主题色：${preset.label}`}
                  style={{ backgroundColor: preset.color }}
                  className={`h-4 w-4 rounded-full transition-transform ${
                    accent === preset.id
                      ? 'scale-110 ring-2 ring-[var(--text-primary)] ring-offset-2 ring-offset-[var(--surface)]'
                      : 'opacity-75 hover:opacity-100'
                  }`}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={() => setReadingBgOpen(true)}
              className="focus-accent flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              aria-label="打开阅读背景设置"
            >
              <span className="flex items-center gap-2 min-w-0">
                <span
                  className="h-3.5 w-3.5 shrink-0 rounded border"
                  style={{
                    background:
                      colorMode === 'dark'
                        ? '#1c2430'
                        : (READING_BG_PRESETS.find((p) => p.id === readingBg) || READING_BG_PRESETS[0]).swatch,
                    borderColor:
                      colorMode === 'dark'
                        ? 'rgba(255,255,255,0.18)'
                        : (READING_BG_PRESETS.find((p) => p.id === readingBg) || READING_BG_PRESETS[0]).swatchBorder,
                  }}
                />
                <span className="truncate font-medium">纸张背景</span>
              </span>
              <span className="truncate text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                {colorMode === 'dark'
                  ? paperTexture === 'none'
                    ? '深墨夜写'
                    : `夜写·${(PAPER_TEXTURE_PRESETS.find((t) => t.id === paperTexture)?.label || '').slice(0, 2)}`
                  : (() => {
                      const bgName =
                        readingBg === 'default'
                          ? '素宣'
                          : (READING_BG_PRESETS.find((p) => p.id === readingBg) || READING_BG_PRESETS[0]).label;
                      const texLabel = PAPER_TEXTURE_PRESETS.find((t) => t.id === paperTexture)?.label || '';
                      return paperTexture === 'none' ? bgName : `${bgName}·${texLabel.slice(0, 2)}`;
                    })()}
              </span>
            </button>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div className="fixed inset-0 bg-slate-950/40" onClick={() => setMobileMenuOpen(false)} />
            <aside className="relative z-10 flex w-64 flex-col bg-[var(--surface-elevated)] shadow-xl">
              <div className="flex h-14 items-center justify-between border-b border-[var(--border)] px-4">
                <span className="flex items-center gap-2 font-bold text-[var(--text-primary)]">
                  <Feather className="h-4 w-4 text-accent" />
                  墨枢工坊
                </span>
                <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1 text-[var(--text-muted)]">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <nav className="flex-1 space-y-1 p-3">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setPage(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium ${
                        page === item.id
                          ? 'bg-accent-soft text-accent'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      {item.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setRefLibOpen(true);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-[var(--text-secondary)]"
                >
                  <BookCopy className="h-4 w-4" />
                  参考资源库
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setPromptLibScene('all');
                    setPromptLibInitialTab('templates');
                    promptCallbackRef.current = null;
                    setPromptLibOpen(true);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-[var(--text-secondary)]"
                >
                  <BookMarked className="h-4 w-4" />
                  模板与 Skill 库
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setTaskCenterOpen(true);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-medium text-[var(--text-secondary)]"
                >
                  <span className="flex items-center gap-2.5">
                    {generationTasks.some((t) => t.status === 'running') ? (
                      <Loader2 className="h-4 w-4 animate-spin text-accent" />
                    ) : (
                      <ListChecks className="h-4 w-4" />
                    )}
                    生成任务
                  </span>
                  {generationTasks.some((t) => t.status === 'running' || t.status === 'interrupted') && (
                    <span className="font-num text-xs font-semibold text-accent">
                      {generationTasks.filter((t) => t.status === 'running' || t.status === 'interrupted').length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setBackupOpen(true);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-[var(--text-secondary)]"
                >
                  <FolderArchive className="h-4 w-4" />
                  备份与恢复
                </button>
              </nav>
              <div className="border-t border-[var(--border)] p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[var(--text-muted)]">主题与皮肤</span>
                  <button
                    type="button"
                    onClick={() => setColorMode((m) => (m === 'light' ? 'dark' : 'light'))}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]"
                    aria-label="切换深浅主题"
                  >
                    {colorMode === 'light' ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setReadingBgOpen(true);
                  }}
                  className="focus-accent flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs text-[var(--text-secondary)]"
                >
                  <span className="flex items-center gap-2">
                    <span
                      className="h-3.5 w-3.5 shrink-0 rounded border"
                      style={{
                        background:
                          colorMode === 'dark'
                            ? '#1c2430'
                            : (READING_BG_PRESETS.find((p) => p.id === readingBg) || READING_BG_PRESETS[0]).swatch,
                        borderColor:
                          colorMode === 'dark'
                            ? 'rgba(255,255,255,0.18)'
                            : (READING_BG_PRESETS.find((p) => p.id === readingBg) || READING_BG_PRESETS[0]).swatchBorder,
                      }}
                    />
                    <span className="font-medium">阅读背景</span>
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                    {colorMode === 'dark'
                      ? paperTexture === 'none'
                        ? '深色模式'
                        : `夜写·${(PAPER_TEXTURE_PRESETS.find((t) => t.id === paperTexture)?.label || '').slice(0, 2)}`
                      : (() => {
                          const bgName =
                            readingBg === 'default'
                              ? '默认白'
                              : (READING_BG_PRESETS.find((p) => p.id === readingBg) || READING_BG_PRESETS[0]).label;
                          const texLabel = PAPER_TEXTURE_PRESETS.find((t) => t.id === paperTexture)?.label || '';
                          return paperTexture === 'none' ? bgName : `${bgName}·${texLabel.slice(0, 2)}`;
                        })()}
                  </span>
                </button>
              </div>
            </aside>
          </div>
        )}

        {/* Main content shell */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Top Bar */}
          <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-3 lg:gap-4 lg:px-5">
            <div className="flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--text-secondary)] lg:hidden"
                aria-label="打开菜单"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                <span className="shrink-0 font-semibold text-[var(--text-primary)] whitespace-nowrap">
                  {pageTitle}
                </span>
                {page === 'studio' && activeNovel && (
                  <>
                    <span className="hidden shrink-0 text-[var(--text-muted)] sm:inline">/</span>
                    <span className="font-display-serif hidden min-w-0 truncate whitespace-nowrap text-sm font-medium text-[var(--text-secondary)] sm:inline">
                      《{activeNovel.title}》
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <div className="hidden items-center divide-x divide-[var(--border)] rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] md:flex">
                <select
                  value={defaultModel}
                  onChange={(e) => {
                    const nextModel = e.target.value as FreeModelId;
                    setDefaultModel(nextModel);
                    setDefaultThinkingLevel((prev) => normalizeThinkingLevel(nextModel, prev));
                  }}
                  className="w-[168px] max-w-[215px] truncate rounded-l-lg bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] focus:outline-none xl:w-[210px]"
                  aria-label="全局免费 AI 模型"
                  title={getModelMeta(defaultModel).label}
                >
                  {FREE_MODEL_OPTIONS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <select
                  value={defaultThinkingLevel}
                  onChange={(e) =>
                    setDefaultThinkingLevel(
                      normalizeThinkingLevel(defaultModel, e.target.value as ThinkingLevelOption)
                    )
                  }
                  disabled={getModelMeta(defaultModel).supportedThinkingLevels.length <= 1}
                  title="全局默认思考档位（不支持的档位会自动灰显防错）"
                  className="w-[96px] shrink-0 truncate rounded-r-lg bg-[var(--surface-elevated)] px-2 py-1.5 text-xs font-medium text-[var(--text-secondary)] focus:outline-none disabled:opacity-55 xl:w-[108px]"
                  aria-label="全局默认思考档位"
                >
                  {THINKING_LEVEL_OPTIONS.map((opt) => {
                    const supported = getModelMeta(defaultModel).supportedThinkingLevels.includes(opt.id);
                    return (
                      <option key={opt.id} value={opt.id} disabled={!supported}>
                        思考·{opt.shortLabel}{!supported ? ' (不支持)' : ''}
                      </option>
                    );
                  })}
                </select>
              </div>

              <button
                type="button"
                onClick={() => setSceneRoutingOpen(true)}
                className="focus-accent inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-accent hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
                title={`分场景调度（当前：${sceneRouting.mode === 'smart_recommended' ? '智能省额' : '跟随全局'}）`}
                aria-label="打开分场景模型调度"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-accent" />
                <span className="hidden xl:inline">
                  分场景调度·{sceneRouting.mode === 'smart_recommended' ? '智能' : '全局'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setFreeCheckOpen(true)}
                className="focus-accent inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
                title="通道检测：检测模型与密钥连通性"
                aria-label="通道检测"
              >
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-accent" />
                <span className="hidden xl:inline">通道检测</span>
              </button>

              {!user && (
                <button
                  type="button"
                  onClick={handleSignIn}
                  className="hidden items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] whitespace-nowrap shrink-0 sm:inline-flex"
                  title={cloudReady ? '登录以开启云端跨设备同步' : '本地离线模式'}
                  aria-label="登录同步"
                >
                  {cloudReady ? <Cloud className="h-3.5 w-3.5 text-accent" /> : <CloudOff className="h-3.5 w-3.5" />}
                  <span className="hidden 2xl:inline">登录同步</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => openWizard('hub')}
                className="btn-accent inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 xl:px-4"
              >
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span>创作向导</span>
              </button>
            </div>
          </header>

          {/* Active view (kept alive once visited so switching modules never kills running streams) */}
          <main className="flex-1 overflow-y-auto">
            {visitedPages.has('dashboard') && (
              <div className={page === 'dashboard' ? 'block min-h-full' : 'hidden'}>
                <DashboardView
                  novels={novels}
                  fusionCards={fusionCards}
                  persistenceStatus={persistenceStatus}
                  generationTasks={generationTasks}
                  onOpenTaskCenter={() => setTaskCenterOpen(true)}
                  onNavigate={setPage}
                  onOpenNovel={openNovelInStudio}
                  onOpenWizard={openWizard}
                  onImportBackup={handleImportBackup}
                  notify={notify}
                />
              </div>
            )}

            {visitedPages.has('novels') && (
              <div className={page === 'novels' ? 'block min-h-full' : 'hidden'}>
                <NovelsView
                  novels={novels}
                  fusionCards={fusionCards}
                  onOpenNovel={openNovelInStudio}
                  onOpenCreate={() => openWizard('hub')}
                  onDeleteNovel={handleDeleteNovel}
                  notify={notify}
                />
              </div>
            )}

            {visitedPages.has('studio') && (
              <div className={page === 'studio' ? 'block h-full min-h-full' : 'hidden'}>
                {activeNovel ? (
                  <StudioView
                    novel={activeNovel}
                    fusionCards={fusionCards}
                    activeChapterId={activeChapterId}
                    defaultModel={defaultModel}
                    defaultThinkingLevel={defaultThinkingLevel}
                    agentRouting={agentRouting}
                    sceneRouting={sceneRouting}
                    agentarAvailable={agentarAvailable}
                    providerAvailability={providerAvailability}
                    skills={allSkills}
                    onOpenSkillLibrary={openSkillLibrary}
                    onResetSkillToDefault={handleResetSkillToDefault}
                    onChangeAgentRouting={setAgentRouting}
                    pendingReviewerPrompt={pendingReviewerPrompt}
                    onConsumeReviewerPrompt={() => setPendingReviewerPrompt(null)}
                    restoreModalRequest={restoreModalRequest}
                    onConsumeRestoreModal={() => setRestoreModalRequest(null)}
                    onSelectChapter={setActiveChapterId}
                    onUpdateNovel={(updater) => updateNovelById(activeNovel.id, updater)}
                    onOpenApproval={(task) => {
                      setApprovalTask(task);
                      setApprovalMounted(true);
                      setApprovalOpen(true);
                    }}
                    onOpenWizard={openWizard}
                    onOpenScriptWithChapter={(title, text) => {
                      setScriptSeed({ title, text });
                      setPage('script');
                    }}
                    onSaveFusionCard={handleSaveCard}
                    persistenceStatus={persistenceStatus}
                    generationTasks={generationTasks}
                    onOpenTaskCenter={() => setTaskCenterOpen(true)}
                    notify={notify}
                  />
                ) : (
                  <div className="flex h-full flex-col items-center justify-center p-10 text-center">
                    <BookOpen className="h-8 w-8 text-[var(--text-muted)]" />
                    <p className="mt-3 text-sm font-medium text-[var(--text-primary)]">暂无可编辑的作品</p>
                    <button
                      type="button"
                      onClick={() => openWizard('hub')}
                      className="btn-accent mt-4 rounded-lg px-4 py-2 text-xs font-medium"
                    >
                      启动创作向导
                    </button>
                  </div>
                )}
              </div>
            )}

            {visitedPages.has('bible') && (
              <div className={page === 'bible' ? 'block min-h-full' : 'hidden'}>
                <WorldBibleView
                  novels={novels}
                  activeNovelId={activeNovelId}
                  agentRouting={agentRouting}
                  defaultModel={defaultModel}
                  defaultThinkingLevel={defaultThinkingLevel}
                  onSelectNovel={setActiveNovelId}
                  onUpdateNovel={updateNovelById}
                  onJumpToChapter={jumpToChapter}
                  onSendToReviewer={sendToReviewer}
                  notify={notify}
                />
              </div>
            )}

            {visitedPages.has('polish') && (
              <div className={page === 'polish' ? 'block min-h-full' : 'hidden'}>
                <PolishLabView
                  novels={novels}
                  fusionCards={fusionCards}
                  skills={allSkills}
                  onOpenSkillLibrary={openSkillLibrary}
                  onResetSkillToDefault={handleResetSkillToDefault}
                  defaultModel={polishChoice.model}
                  recommendedModel={polishChoice.recommendedModel}
                  lightUtilityModel={lightChoice.model}
                  defaultThinkingLevel={polishChoice.thinkingLevel}
                  onApplyBatchToNovel={handleApplyBatchToNovel}
                  onUndoPolishSnapshot={handleUndoPolishSnapshot}
                  notify={notify}
                />
              </div>
            )}

            {visitedPages.has('script') && (
              <div className={page === 'script' ? 'block min-h-full' : 'hidden'}>
                <ScriptView
                  key={`${scriptSeed.title}-${scriptSeed.text.length}`}
                  novels={novels}
                  initialTitle={scriptSeed.title}
                  initialText={scriptSeed.text}
                  defaultModel={approvalDiagChoice.model}
                  recommendedModel={approvalDiagChoice.recommendedModel}
                  defaultThinkingLevel={approvalDiagChoice.thinkingLevel}
                  notify={notify}
                />
              </div>
            )}
          </main>
        </div>

        {/* 4-Path Creation Wizard & Pitch Editor */}
        {wizardOpen && (
          <CreationWizardModal
            key={`wizard-${wizardInitialView}`}
            open={wizardOpen}
            initialView={wizardInitialView}
            defaultModel={defaultModel}
            defaultThinkingLevel={defaultThinkingLevel}
            sceneRouting={sceneRouting}
            agentarAvailable={agentarAvailable}
            skills={allSkills}
            onOpenSkillLibrary={openSkillLibrary}
            onResetSkillToDefault={handleResetSkillToDefault}
            fusionCards={fusionCards}
            userRefCards={userRefCards}
            onSaveRefCard={handleSaveRefCard}
            onDeleteRefCard={handleDeleteRefCard}
            onDeleteFusionCard={handleDeleteCard}
            onClose={() => setWizardOpen(false)}
            onCreateNovel={handleCreateNovel}
            onSaveFusionCard={handleSaveCard}
            notify={notify}
          />
        )}

        {/* Approval & Follow-up Stream Modal (kept mounted once opened so minimize preserves live stream) */}
        {approvalMounted && activeNovel && (
          <ApprovalModal
            open={approvalOpen}
            initialTaskType={approvalTask}
            novel={activeNovel}
            activeChapter={activeChapter}
            fusionCard={activeFusionCard}
            defaultModel={defaultModel}
            defaultThinkingLevel={defaultThinkingLevel}
            sceneRouting={sceneRouting}
            agentarAvailable={agentarAvailable}
            templates={allTemplates}
            sceneDefaults={sceneDefaults}
            templateVarOverrides={templateVarOverrides}
            skills={allSkills}
            mountedSkillIds={mountedSkillIds}
            onToggleMountSkill={handleToggleMountSkill}
            onSetMountedSkillIds={handleSetMountedSkillIds}
            onOpenSkillLibrary={openSkillLibrary}
            onResetSkillToDefault={handleResetSkillToDefault}
            onClose={() => setApprovalOpen(false)}
            onOpenPromptLibrary={(scene, onPicked) => {
              setPromptLibScene(scene);
              setPromptLibInitialTab('templates');
              setPromptLibFocusSkillId(null);
              promptCallbackRef.current = onPicked;
              setPromptLibOpen(true);
            }}
            onSaveMasterOutline={(outlineText) => {
              updateNovelById(activeNovel.id, (prev) => ({
                ...prev,
                masterOutline: outlineText,
                updatedAt: Date.now(),
              }));
            }}
            onImportBatchOutlines={(items) => {
              if (!items.length) return;
              updateNovelById(activeNovel.id, (prev) => {
                const targetVol = prev.volumes[0] || {
                  id: uid('vol'),
                  title: '第一卷',
                  arc: '',
                  chapters: [],
                };
                const existingNums = new Set(getNovelChapters(prev).map((c) => c.chapterNumber));
                const buildMatrixForOutline = (chNum: number, title: string, outline: string) => {
                  const extracted = extractChapterMatrix({
                    id: 'tmp',
                    chapterNumber: chNum,
                    title,
                    outline,
                    content: '',
                    summary: '',
                    status: 'outline',
                    updatedAt: Date.now(),
                  });
                  return sanitizeChapterMatrix({
                    functionTag: extracted.functionTag,
                    coreEvent: extracted.coreEvent,
                    payoff: extracted.payoff,
                    hookType: extracted.hookType || extracted.hookTypeRaw,
                    hookNote: extracted.hookNote,
                    trackerReadout: extracted.trackerReadout,
                    foreshadowRefs: extracted.foreshadowRefs,
                    chapterSpan: extracted.chapterSpan,
                  });
                };
                const newChapters = items.map((it) => {
                  const mat = buildMatrixForOutline(it.chapterNumber, it.title, it.outline);
                  return {
                    id: uid('ch'),
                    chapterNumber: it.chapterNumber,
                    title: it.title,
                    outline: it.outline,
                    ...(mat ? { matrix: mat } : {}),
                    content: '',
                    summary: '',
                    status: 'outline' as const,
                    updatedAt: Date.now(),
                  };
                });
                const pickVolumeIndexForNew = (chNum: number) => {
                  for (let i = 0; i < prev.volumes.length; i += 1) {
                    const chs = prev.volumes[i].chapters;
                    if (chs.length === 0) continue;
                    const minV = Math.min(...chs.map((c) => c.chapterNumber));
                    const maxV = Math.max(...chs.map((c) => c.chapterNumber));
                    if (chNum >= minV && chNum <= maxV) return i;
                  }
                  return Math.max(0, prev.volumes.length - 1);
                };
                const newByVolIdx = new Map<number, typeof newChapters>();
                for (const nc of newChapters) {
                  if (existingNums.has(nc.chapterNumber)) continue;
                  const targetIdx = pickVolumeIndexForNew(nc.chapterNumber);
                  const arr = newByVolIdx.get(targetIdx) || [];
                  arr.push(nc);
                  newByVolIdx.set(targetIdx, arr);
                }
                const updatedVols = prev.volumes.length
                  ? prev.volumes.map((v, idx) => {
                      const additions = newByVolIdx.get(idx) || [];
                      return {
                        ...v,
                        chapters: [
                          ...v.chapters.map((c) => {
                            const hit = items.find((it) => it.chapterNumber === c.chapterNumber);
                            if (!hit) return c;
                            const mat = buildMatrixForOutline(
                              c.chapterNumber,
                              hit.title || c.title,
                              hit.outline
                            );
                            return {
                              ...c,
                              title: hit.title || c.title,
                              outline: hit.outline,
                              ...(mat ? { matrix: mat } : {}),
                              updatedAt: Date.now(),
                            };
                          }),
                          ...additions,
                        ].sort((a, b) => a.chapterNumber - b.chapterNumber),
                      };
                    })
                  : [{ ...targetVol, chapters: newChapters.sort((a, b) => a.chapterNumber - b.chapterNumber) }];
                return { ...prev, volumes: updatedVols, updatedAt: Date.now() };
              });
            }}
            onImportGoldenChapters={(items) => {
              if (!items.length) return;
              let firstId: string | null = null;
              updateNovelById(activeNovel.id, (prev) => {
                const now = Date.now();
                const updatedVols = prev.volumes.map((v, idx) => {
                  if (idx !== 0) return v;
                  const existingMap = new Map(v.chapters.map((c) => [c.chapterNumber, c]));
                  for (const it of items) {
                    const exist = existingMap.get(it.chapterNumber);
                    if (exist) {
                      existingMap.set(it.chapterNumber, {
                        ...exist,
                        title: it.title || exist.title,
                        content: it.body,
                        status: 'draft',
                        updatedAt: now,
                      });
                      if (!firstId) firstId = exist.id;
                    } else {
                      const createdId = uid('ch');
                      if (!firstId) firstId = createdId;
                      existingMap.set(it.chapterNumber, {
                        id: createdId,
                        chapterNumber: it.chapterNumber,
                        title: it.title,
                        outline: '',
                        content: it.body,
                        summary: '',
                        status: 'draft',
                        updatedAt: now,
                      });
                    }
                  }
                  return {
                    ...v,
                    chapters: Array.from(existingMap.values()).sort(
                      (a, b) => a.chapterNumber - b.chapterNumber
                    ),
                  };
                });
                return { ...prev, volumes: updatedVols, updatedAt: now };
              });
              if (firstId) setActiveChapterId(firstId);
            }}
            onApplyChapterProse={(chapId, content, mode) => {
              updateNovelById(activeNovel.id, (prev) => ({
                ...prev,
                updatedAt: Date.now(),
                volumes: prev.volumes.map((v) => ({
                  ...v,
                  chapters: v.chapters.map((c) => {
                    if (c.id !== chapId) return c;
                    const nextContent =
                      mode === 'append' && c.content.trim()
                        ? `${c.content.trimEnd()}\n\n${content.trimStart()}`
                        : content;
                    return { ...c, content: nextContent, status: 'draft', updatedAt: Date.now() };
                  }),
                })),
              }));
            }}
            onUpdateChapterOutline={(chapId, outline) => {
              updateNovelById(activeNovel.id, (prev) => ({
                ...prev,
                updatedAt: Date.now(),
                volumes: prev.volumes.map((v) => ({
                  ...v,
                  chapters: v.chapters.map((c) =>
                    c.id === chapId ? { ...c, outline, updatedAt: Date.now() } : c
                  ),
                })),
              }));
            }}
            onSaveNote={(title, content) => {
              updateNovelById(activeNovel.id, (prev) => ({
                ...prev,
                updatedAt: Date.now(),
                notes: [
                  { id: uid('note'), title, content, updatedAt: Date.now() },
                  ...(prev.notes || []),
                ],
              }));
            }}
            notify={notify}
          />
        )}

        {/* Prompt Library & Skill Repository Modal */}
        {promptLibOpen && (
          <PromptLibraryModal
            key={`tpl-${promptLibScene}-${promptLibInitialTab}-${promptLibFocusSkillId || 'list'}`}
            open={promptLibOpen}
            initialScene={promptLibScene}
            initialTab={promptLibInitialTab}
            initialFocusSkillId={promptLibFocusSkillId}
            templates={allTemplates}
            sceneDefaults={sceneDefaults}
            templateVarOverrides={templateVarOverrides}
            skills={allSkills}
            mountedSkillIds={mountedSkillIds}
            onToggleMountSkill={handleToggleMountSkill}
            onSaveCustomSkill={handleSaveCustomSkill}
            onSaveSkill={handleSaveSkill}
            onResetSkillToDefault={handleResetSkillToDefault}
            onResetAllSkillsToDefault={handleResetAllSkillsToDefault}
            onDeleteCustomSkill={handleDeleteCustomSkill}
            onSetSceneDefault={handleSetSceneDefault}
            allMasterDefaultsActive={allMasterDefaultsActive}
            onToggleAllMasterDefaults={handleToggleAllMasterDefaults}
            onToggleTemplateVar={handleToggleTemplateVar}
            onClose={() => {
              setPromptLibOpen(false);
              setPromptLibFocusSkillId(null);
            }}
            onSelectTemplate={(tpl) => {
              if (promptCallbackRef.current) {
                promptCallbackRef.current(tpl);
              } else {
                handleSetSceneDefault(tpl.scene, tpl.id);
                notify(`已将「${tpl.name}」设为对应场景默认模板`, 'success');
              }
            }}
            onSaveTemplate={handleSaveTemplate}
            onResetTemplateToDefault={handleResetTemplateToDefault}
            onResetAllTemplatesToDefault={handleResetAllTemplatesToDefault}
            onSaveCustomTemplate={handleSaveCustomTemplate}
            onDeleteCustomTemplate={handleDeleteCustomTemplate}
            notify={notify}
          />
        )}

        {/* Personal Reference Book & Genre Library Modal */}
        {refLibOpen && (
          <ReferenceLibraryModal
            open={refLibOpen}
            defaultModel={lightChoice.model}
            defaultThinkingLevel={lightChoice.thinkingLevel}
            userRefCards={userRefCards}
            fusionCards={fusionCards}
            savedSkillIds={customSkills.map((s) => s.id)}
            onClose={() => setRefLibOpen(false)}
            onSaveRefCard={handleSaveRefCard}
            onDeleteRefCard={handleDeleteRefCard}
            onUpdateFusionCard={handleSaveCard}
            onDeleteFusionCard={handleDeleteCard}
            onLaunchWithFusionCard={() => {
              setRefLibOpen(false);
              openWizard('furnace');
            }}
            onSaveCustomSkill={handleSaveCustomSkill}
            onMountSkill={(skillId) => {
              if (!mountedSkillIds.includes(skillId)) {
                handleToggleMountSkill(skillId);
              }
            }}
            notify={notify}
          />
        )}

        {/* Scene-Aware Model Routing Config Modal */}
        <SceneRoutingModal
          open={sceneRoutingOpen}
          sceneRouting={sceneRouting}
          globalModel={defaultModel}
          globalThinkingLevel={defaultThinkingLevel}
          providerAvailability={providerAvailability}
          onChange={setSceneRouting}
          onClose={() => setSceneRoutingOpen(false)}
          notify={notify}
        />

        {/* Free-Tier Connectivity Diagnostic Modal */}
        <FreeTierCheckModal
          open={freeCheckOpen}
          defaultModel={defaultModel}
          onSelectDefaultModel={setDefaultModel}
          onClose={() => setFreeCheckOpen(false)}
          notify={notify}
        />

        {/* Eye-Care Reading Background Picker Modal */}
        <ReadingBgModal
          open={readingBgOpen}
          colorMode={colorMode}
          readingBg={readingBg}
          readingBgIntensity={readingBgIntensity}
          paperTexture={paperTexture}
          paperTextureStrength={paperTextureStrength}
          onSelectReadingBg={(id) => {
            setReadingBg(id);
            const label = READING_BG_PRESETS.find((p) => p.id === id)?.label || '默认白';
            notify(id === 'default' ? '已恢复默认素宣背景' : `已切换阅读背景为「${label}」`, 'success');
          }}
          onChangeIntensity={(val) => {
            setReadingBgIntensity(
              Math.min(READING_BG_INTENSITY_MAX, Math.max(READING_BG_INTENSITY_MIN, Math.round(val)))
            );
          }}
          onSelectPaperTexture={(id) => {
            setPaperTexture(id);
            const label = PAPER_TEXTURE_PRESETS.find((t) => t.id === id)?.label || '纯净无纹';
            notify(id === 'none' ? '已关闭书页纸纹' : `已启用纸质纹理「${label}」`, 'success');
          }}
          onChangeTextureStrength={(strength) => setPaperTextureStrength(strength)}
          onSwitchToLightAndApply={(id) => {
            setColorMode('light');
            setReadingBg(id);
            const label = READING_BG_PRESETS.find((p) => p.id === id)?.label || '默认白';
            notify(`已切回白天模式并启用「${label}」`, 'success');
          }}
          onClose={() => setReadingBgOpen(false)}
        />

        {/* Offline Full-Library Backup & Merge Modal */}
        <BackupModal
          open={backupOpen}
          currentPayload={{
            novels,
            fusionCards,
            customTemplates,
            templateOverrides,
            customSkills,
            skillOverrides,
            userRefCards,
            sceneDefaults,
            templateVarOverrides,
            mountedSkillIds,
            agentRouting,
            sceneRouting,
          } as MoshuBackupPayload}
          isCloudSignedIn={Boolean(user)}
          onClose={() => setBackupOpen(false)}
          onCommitMerged={handleCommitMergedBackup}
          notify={notify}
        />

        {/* Generation Task Center & Floating Background Task Dock */}
        <TaskCenterModal
          open={taskCenterOpen}
          tasks={generationTasks}
          novels={novels}
          onClose={() => setTaskCenterOpen(false)}
          onRestoreTask={(task) => {
            if (task.status === 'interrupted') {
              dismissGenerationTaskNotice(task.id);
            }
            if (task.novelId && novels.some((n) => n.id === task.novelId)) {
              setActiveNovelId(task.novelId);
              if (task.chapterId) {
                setActiveChapterId(task.chapterId);
              }
            }
            if (task.kind === 'approval') {
              setPage('studio');
              setApprovalMounted(true);
              setApprovalOpen(true);
            } else if (task.kind === 'relay') {
              setPage('studio');
              setRestoreModalRequest({ id: uid('rst'), kind: 'relay' });
            } else if (task.kind === 'assistant') {
              setPage('studio');
              setRestoreModalRequest({ id: uid('rst'), kind: 'assistant' });
            } else if (task.kind === 'polish') {
              if (task.chapterId) {
                setPage('studio');
                setRestoreModalRequest({ id: uid('rst'), kind: 'polish' });
              } else {
                setPage('polish');
              }
            }
          }}
          onApplyDraftToChapter={(task) => {
            if (!task.novelId || !task.chapterId || !task.outputText.trim()) return;
            const targetNovel = novels.find((n) => n.id === task.novelId);
            if (!targetNovel) {
              notify('未找到目标作品，请先复制断点草稿保存', 'error');
              return;
            }
            const targetChap = getNovelChapters(targetNovel).find((c) => c.id === task.chapterId);
            if (!targetChap) {
              notify('目标章节已不存在，请先复制断点草稿保存', 'error');
              return;
            }
            if (targetChap.content.trim()) {
              saveNovelSnapshot(targetNovel, `任务中心断点写回前备份 · 第${targetChap.chapterNumber}章`);
            }
            const now = Date.now();
            updateNovelById(targetNovel.id, (prev) => ({
              ...prev,
              revision: (prev.revision ?? 0) + 1,
              lastEditSource: 'ai_apply',
              updatedAt: now,
              volumes: prev.volumes.map((v) => ({
                ...v,
                chapters: v.chapters.map((c) =>
                  c.id === task.chapterId
                    ? stampChapterVersion(
                        { ...c, content: task.outputText, status: 'draft', updatedAt: now },
                        'ai_apply',
                        now
                      )
                    : c
                ),
              })),
            }));
            setActiveNovelId(targetNovel.id);
            setActiveChapterId(task.chapterId);
            setPage('studio');
            dismissGenerationTaskNotice(task.id);
            setTaskCenterOpen(false);
            notify(`已将 ${task.wordCount} 字草稿写入第 ${task.chapterNumber ?? ''} 章`, 'success');
          }}
          notify={notify}
        />

        <ActiveTaskDock
          tasks={generationTasks}
          onOpenCenter={() => setTaskCenterOpen(true)}
          onRestoreTask={(task) => {
            if (task.status === 'interrupted') {
              dismissGenerationTaskNotice(task.id);
              setTaskCenterOpen(true);
              return;
            }
            if (task.novelId && novels.some((n) => n.id === task.novelId)) {
              setActiveNovelId(task.novelId);
              if (task.chapterId) {
                setActiveChapterId(task.chapterId);
              }
            }
            if (task.kind === 'approval') {
              setPage('studio');
              setApprovalMounted(true);
              setApprovalOpen(true);
            } else if (task.kind === 'relay') {
              setPage('studio');
              setRestoreModalRequest({ id: uid('rst'), kind: 'relay' });
            } else if (task.kind === 'assistant') {
              setPage('studio');
              setRestoreModalRequest({ id: uid('rst'), kind: 'assistant' });
            } else if (task.kind === 'polish') {
              if (task.chapterId) {
                setPage('studio');
                setRestoreModalRequest({ id: uid('rst'), kind: 'polish' });
              } else {
                setPage('polish');
              }
            }
          }}
        />

        {/* Toast stack */}
        {toasts.length > 0 && (
          <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2">
            {toasts.map((t) => (
              <div
                key={t.id}
                className={`rounded-lg border px-4 py-2.5 text-xs font-medium shadow-lg ${
                  t.kind === 'error'
                    ? 'border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200'
                    : t.kind === 'success'
                      ? 'border-accent bg-[var(--surface-elevated)] text-[var(--text-primary)]'
                      : 'border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]'
                }`}
              >
                {t.message}
              </div>
            ))}
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
}
