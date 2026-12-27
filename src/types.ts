export type AccentTheme = 'emerald' | 'blue' | 'violet' | 'rose' | 'orange' | 'red';
export type ColorMode = 'light' | 'dark';

import {
  FREE_MODEL_OPTIONS,
  THINKING_LEVEL_OPTIONS,
  getModelMeta,
  normalizeThinkingLevel,
} from './shared/modelRegistry.ts';
import type {
  FreeModelId,
  FreeModelMeta,
  ModelProvider,
  ThinkingLevelOption,
} from './shared/modelRegistry.ts';

export {
  FREE_MODEL_OPTIONS,
  THINKING_LEVEL_OPTIONS,
  getModelMeta,
  normalizeThinkingLevel,
};
export type {
  FreeModelId,
  FreeModelMeta,
  ModelProvider,
  ThinkingLevelOption,
};

export interface TokenUsageInfo {
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
}

export interface TaskDiagnosticInfo {
  code: string;
  summary: string;
  advice?: string;
  httpStatus?: number;
  provider?: string;
  thinkingDisabled?: boolean;
  firstTokenMs?: number;
}

export interface FallbackNoticeInfo {
  fromModel: string;
  toModel: string;
  reason: string;
}

export type PingProbeStatus =
  | 'ready'
  | 'missing_key'
  | 'blocked_free_tier'
  | 'invalid_key'
  | 'permission_denied'
  | 'rate_limited'
  | 'upstream_busy'
  | 'error';

export interface PingProbeResult {
  modelId: FreeModelId;
  provider?: ModelProvider;
  ok: boolean;
  status: PingProbeStatus;
  latencyMs: number;
  message: string;
  resolvedModel?: string;
}

export interface SkillRecommendationResult {
  recommendedSkillIds: string[];
  strategyNote: string;
  reasons: Array<{ skillId: string; reason: string }>;
}

export type SkillRecommendTaskType =
  | ApprovalTaskType
  | 'worldview_setup'
  | 'outline_brainstorm'
  | 'polish_deai';

export type SceneRouteKey =
  | 'light_utility'
  | 'world_outline'
  | 'audit_logic'
  | 'batch_outline'
  | 'chapter_prose'
  | 'polish_deai'
  | 'approval_diag';

export type SceneModelRoutingMode = 'smart_recommended' | 'follow_global';

export interface SceneModelRoutingConfig {
  mode: SceneModelRoutingMode;
  scenes: Record<SceneRouteKey, AgentRoleRouteEntry>;
}

export type NavPage =
  | 'dashboard'
  | 'novels'
  | 'studio'
  | 'bible'
  | 'polish'
  | 'script';

export type StudioSection = 'info' | 'chapters' | 'bible' | 'outlines' | 'notes';

export type ChapterStatus = 'outline' | 'draft' | 'revised' | 'done';

export type BibleCategory = 'worldview' | 'character' | 'foreshadow' | 'location' | 'item' | 'event';

export const BIBLE_CATEGORY_LABEL: Record<BibleCategory, string> = {
  worldview: '世界观',
  character: '角色',
  foreshadow: '伏笔',
  location: '地点',
  item: '物品',
  event: '事件',
};

export const BIBLE_TARGET_MINIMUMS: Record<BibleCategory, number> = {
  worldview: 3,
  character: 6,
  foreshadow: 5,
  location: 3,
  item: 3,
  event: 5,
};

export const CHAPTER_STATUS_LABEL: Record<ChapterStatus, string> = {
  outline: '细纲',
  draft: '草稿',
  revised: '精修',
  done: '完稿',
};

export type OutlineHookType = '危机' | '信息' | '选择' | '身份' | '主题';

export const OUTLINE_HOOK_TYPES: OutlineHookType[] = ['危机', '信息', '选择', '身份', '主题'];

export interface ChapterOutlineMatrix {
  functionTag?: string;
  coreEvent?: string;
  payoff?: string;
  hookType?: string;
  hookNote?: string;
  trackerReadout?: string;
  foreshadowRefs?: string[];
  chapterSpan?: string;
}

export type EditSource = 'user' | 'ai_apply' | 'import' | 'rollback';

export type KnowledgeSourceType = 'author_setting' | 'prose_fact' | 'ai_inferred' | 'unverified';

export interface Chapter {
  id: string;
  chapterNumber: number;
  title: string;
  outline: string;
  matrix?: ChapterOutlineMatrix;
  content: string;
  summary: string;
  status: ChapterStatus;
  revision?: number;
  contentHash?: string;
  lastEditSource?: EditSource;
  updatedAt: number;
}

export interface Volume {
  id: string;
  title: string;
  arc: string;
  chapters: Chapter[];
}

export interface WorldBibleEntry {
  id: string;
  category: BibleCategory;
  name: string;
  description: string;
  status: string;
  firstChapter?: number;
  targetPayoff?: string;
  resolved?: boolean;
  revision?: number;
  contentHash?: string;
  lastEditSource?: EditSource;
  sourceType?: KnowledgeSourceType;
  updatedAt: number;
}

export interface WritingNote {
  id: string;
  title: string;
  content: string;
  updatedAt: number;
}

export interface ReferenceBook {
  id: string;
  title: string;
  genre?: string;
  isPrimary?: boolean;
  weight: number;
  traits: string;
  excerpt: string;
}

export interface StyleFusionCard {
  id: string;
  name: string;
  books: ReferenceBook[];
  summary: string;
  pacing: string;
  sentenceStyle: string;
  emotionalHook: string;
  characterTension: string;
  conflictPattern: string;
  bannedCliches: string[];
  promptDirective: string;
  updatedAt: number;
}

export interface StyleStandard {
  narrative: string;
  sentenceStyle: string;
  dialogueRatio: string;
  twistDensity: string;
}

export interface ProtagonistProfile {
  appearance: string;
  identity: string;
  upgradePath: string;
}

export type WorkMode = 'long_novel' | 'short_story' | 'interactive_script';

export interface WorkModeMeta {
  id: WorkMode;
  label: string;
  shortLabel: string;
  description: string;
  defaultPlatform: string;
  defaultTargetWordCountWan: number;
  defaultChapterMin: number;
  defaultChapterMax: number;
  outlineTemplate: string;
  studioHint: string;
  assistantDirective: string;
  unitLabel: string;
}

export const WORK_MODE_OPTIONS: WorkModeMeta[] = [
  {
    id: 'long_novel',
    label: '长篇网文',
    shortLabel: '长篇',
    description: '百万字连载框架，侧重分卷推进、伏笔周期回收与持续钩子',
    defaultPlatform: '番茄爽文',
    defaultTargetWordCountWan: 100,
    defaultChapterMin: 2200,
    defaultChapterMax: 3200,
    outlineTemplate: '【核心目标】\n【冲突阻力】\n【信息差/爽点兑现】\n【伏笔推进】\n【章尾钩子】',
    studioHint: '长篇模式 · 建议单章 2,200–3,200 字，定期回收伏笔并补全章摘要',
    assistantDirective: '当前为【长篇网文】工作空间：注重连载追读钩子、长线伏笔埋收与卷级节奏推进。',
    unitLabel: '万字',
  },
  {
    id: 'short_story',
    label: '短篇 / 知乎体',
    shortLabel: '短篇',
    description: '8k–1.5w 字强反转短篇，侧重开篇导语钩子、双反转与物证闭环',
    defaultPlatform: '知乎短篇',
    defaultTargetWordCountWan: 1.2,
    defaultChapterMin: 1500,
    defaultChapterMax: 3500,
    outlineTemplate: '【开篇导语钩子（结论先行）】\n【表象误导与日常细节】\n【第一次反转/真相撕开】\n【底牌物证与二次反转】\n【冷静余韵收束】',
    studioHint: '短篇知乎体 · 建议单篇 1,500–3,500 字/节，开篇抛出反常结果，结尾物证闭环',
    assistantDirective: '当前为【短篇 / 知乎体】工作空间：强调冷静克制的第一人称或强情绪视角、紧凑信息密度、至少两次反转重排与干净利落的物证收束，禁止长篇式注水铺垫。',
    unitLabel: '万字',
  },
  {
    id: 'interactive_script',
    label: '互动剧本',
    shortLabel: '剧本',
    description: '竖屏短剧/漫剧/分支互动脚本，侧重镜头动作、强对白与抉择节点',
    defaultPlatform: '通用网文',
    defaultTargetWordCountWan: 3,
    defaultChapterMin: 800,
    defaultChapterMax: 1800,
    outlineTemplate: '【场次/地点/时间】\n【登场角色与站位】\n【核心动作冲突（画面可见）】\n【高张力台词交锋】\n【分支抉择 A / B 与后果】\n【集尾卡点】',
    studioHint: '互动剧本 · 建议单场 800–1,800 字，多用可见动作与短句对白，可一键转分镜',
    assistantDirective: '当前为【互动剧本】工作空间：删除冗余心理描写，只保留镜头可见动作、精准短促对白、场景切换及清晰的分支抉择点/集尾卡点。',
    unitLabel: '万字',
  },
];

export function getEffectiveWorkMode(novel?: Pick<Novel, 'workMode'> | null): WorkMode {
  const m = novel?.workMode;
  if (m === 'short_story' || m === 'interactive_script' || m === 'long_novel') return m;
  return 'long_novel';
}

export function getWorkModeMeta(mode?: WorkMode | null): WorkModeMeta {
  return WORK_MODE_OPTIONS.find((opt) => opt.id === mode) || WORK_MODE_OPTIONS[0];
}

export interface Novel {
  id: string;
  title: string;
  workMode?: WorkMode;
  channel: '男频' | '女频' | '通用';
  categoryLine: string;
  genres: string[];
  tags: string[];
  platform: string;
  targetWordCountWan: number;
  tagline: string;
  synopsis: string;
  goldenFinger: string;
  coreConflict: string;
  worldRules: string;
  powerHierarchy: string;
  protagonistProfile: ProtagonistProfile;
  styleStandard: StyleStandard;
  fusionCardId: string | null;
  masterOutline: string;
  volumes: Volume[];
  worldBible: WorldBibleEntry[];
  notes: WritingNote[];
  revision?: number;
  contentHash?: string;
  lastEditSource?: EditSource;
  updatedAt: number;
}

export interface WorkspacePersistenceStatus {
  localSaved: boolean;
  localMode: 'dual' | 'idb_only' | 'local_only' | 'error';
  cloudStatus: 'idle' | 'syncing' | 'synced' | 'partial_truncated' | 'offline' | 'error';
  lastLocalSavedAt?: number;
  lastCloudSyncedAt?: number;
  lastError?: string;
  truncatedFields?: string[];
}

export interface WizardCard {
  title: string;
  description: string;
  axis: string;
  tags: string[];
}

export interface ProjectPitch {
  titles: string[];
  categoryLine: string;
  tags: string[];
  goldenSynopsis: string;
  styleStandard: StyleStandard;
  protagonistAppearance: string;
  protagonistIdentity: string;
  upgradePath: string;
  coreConflict: string;
  worldRules: string;
  powerHierarchy: string;
  goldenFinger: string;
  openingHook: string;
  initialBibleEntries: Array<{
    category: BibleCategory;
    name: string;
    description: string;
    status?: string;
  }>;
}

export type PromptScene =
  | 'golden_opening'
  | 'master_outline'
  | 'batch_outline'
  | 'continue'
  | 'polish'
  | 'review'
  | 'deconstruct';

export type ContextVariableKey =
  | 'platform'
  | 'genre'
  | 'worldview'
  | 'protagonist'
  | 'goldenFinger'
  | 'coreConflict'
  | 'fusionStyle'
  | 'bible'
  | 'foreshadow'
  | 'recentSummaries'
  | 'masterOutline'
  | 'chapterOutline';

export const CONTEXT_VARIABLE_META: Record<
  ContextVariableKey,
  { key: string; label: string; description: string }
> = {
  platform: { key: '@发布平台', label: '@发布平台', description: '目标平台叙事节奏与商业口味约束' },
  genre: { key: '@类型', label: '@类型', description: '频道定位、主赛道与题材标签' },
  worldview: { key: '@世界观', label: '@世界观', description: '底层规则与力量层级体系' },
  protagonist: { key: '@主角', label: '@主角', description: '书名简介与主角核心处境锚点' },
  goldenFinger: { key: '@金手指', label: '@金手指', description: '金手指机制、收益与反噬代价' },
  coreConflict: { key: '@核心冲突', label: '@核心冲突', description: '全书主线矛盾与推进压力' },
  fusionStyle: { key: '@融合风格', label: '@融合风格', description: '当前关联的炼字熔炉风格指令与禁词' },
  bible: { key: '@设定库', label: '@设定库', description: '已匹配的角色、地点、道具等设定条目' },
  foreshadow: { key: '@伏笔', label: '@伏笔', description: '尚未回收的活跃伏笔列表' },
  recentSummaries: { key: '@近章摘要', label: '@近章摘要', description: '前序章节精简摘要与上章结尾衔接' },
  masterOutline: { key: '@总纲', label: '@总纲', description: '全书分卷总纲锚点（细纲推演时注入）' },
  chapterOutline: { key: '@本章细纲', label: '@本章细纲', description: '当前章结构化细纲与逻辑控制台' },
};

export interface PromptVariableToggle {
  key: string;
  contextKey?: ContextVariableKey;
  label: string;
  description: string;
  enabled: boolean;
}

export interface TemplateContentSnapshot {
  name: string;
  scene: PromptScene;
  description: string;
  content: string;
  wordMin?: number;
  wordMax?: number;
  genreScope?: string;
  variables: PromptVariableToggle[];
}

export interface TemplateOverride extends TemplateContentSnapshot {
  id: string;
  updatedAt: number;
}

export interface PromptTemplate {
  id: string;
  name: string;
  author: string;
  isOfficial?: boolean;
  isFusionMaster?: boolean;
  genreScope?: string;
  scene: PromptScene;
  description: string;
  content: string;
  variables: PromptVariableToggle[];
  wordMin?: number;
  wordMax?: number;
  isModified?: boolean;
  hasDefaultSnapshot?: boolean;
  defaultSnapshot?: TemplateContentSnapshot;
  updatedAt: number;
}

export type ApprovalTaskType =
  | 'master_outline'
  | 'batch_outline'
  | 'golden_opening'
  | 'continue'
  | 'expand'
  | 'rewrite'
  | 'review'
  | 'deconstruct'
  | 'comments'
  | 'ai_rate';

export type AgentRoleId = 'writer' | 'architect' | 'reviewer';

export interface AgentRoleMeta {
  id: AgentRoleId;
  label: string;
  fullTitle: string;
  summary: string;
  recommendedModel: FreeModelId;
}

export const AGENT_ROLE_OPTIONS: AgentRoleMeta[] = [
  {
    id: 'writer',
    label: '执笔手',
    fullTitle: '正文执笔手',
    summary: '专注场景重写、对话拉扯、细节打磨与局部 Diff 改稿提案',
    recommendedModel: 'qwen4-max',
  },
  {
    id: 'architect',
    label: '架构师',
    fullTitle: '剧情架构师',
    summary: '专注冲突升级、伏笔检索回收、细纲微调与人设防崩盘',
    recommendedModel: 'deepseek-v4-pro',
  },
  {
    id: 'reviewer',
    label: '审稿官',
    fullTitle: '审稿润色官',
    summary: '专注去 AI 味消痕、超140字大段拆句、控字精简与逻辑纠偏',
    recommendedModel: 'glm-5.4',
  },
];

export interface AgentRoleRouteEntry {
  model: FreeModelId;
  thinkingLevel: ThinkingLevelOption;
}

export type AgentRoleRoutingConfig = Record<AgentRoleId, AgentRoleRouteEntry>;

export const RECOMMENDED_AGENT_ROUTING: AgentRoleRoutingConfig = {
  writer: { model: 'qwen4-max', thinkingLevel: 'auto' },
  architect: { model: 'deepseek-v4-pro', thinkingLevel: 'auto' },
  reviewer: { model: 'glm-5.4', thinkingLevel: 'auto' },
};

export function createUniformAgentRouting(
  model: FreeModelId,
  thinkingLevel: ThinkingLevelOption
): AgentRoleRoutingConfig {
  const safeThinking = normalizeThinkingLevel(model, thinkingLevel);
  return {
    writer: { model, thinkingLevel: safeThinking },
    architect: { model, thinkingLevel: safeThinking },
    reviewer: { model, thinkingLevel: safeThinking },
  };
}

export type AgentReadToolName =
  | 'read_chapter_prose'
  | 'search_world_bible'
  | 'read_chapter_outline';

export interface AgentTraceItem {
  id: string;
  toolName: AgentReadToolName;
  summary: string;
  timestamp: number;
}

export type AgentProposalStatus = 'pending' | 'applied' | 'dismissed' | 'conflict';

export type AgentEditProposal =
  | {
      id: string;
      kind: 'prose_patch';
      title: string;
      mode: 'replace' | 'append';
      targetChapterId?: string;
      beforeHash?: string;
      expectedRevision?: number;
      targetExcerpt: string;
      replacementText: string;
      reason: string;
      status: AgentProposalStatus;
      conflictNote?: string;
    }
  | {
      id: string;
      kind: 'outline_update';
      title: string;
      chapterNumber: number;
      targetChapterId?: string;
      beforeHash?: string;
      expectedRevision?: number;
      nextOutline: string;
      reason: string;
      status: AgentProposalStatus;
      conflictNote?: string;
    }
  | {
      id: string;
      kind: 'bible_upsert';
      title: string;
      action: 'add' | 'update';
      targetBibleEntryId?: string;
      beforeHash?: string;
      category: BibleCategory;
      name: string;
      description: string;
      statusLabel?: string;
      reason: string;
      status: AgentProposalStatus;
      conflictNote?: string;
    };

export type AntiAiSkillMode = 'default' | 'novel-anti-ai-polish' | 'fusion';

export interface AntiAiSkillModeOption {
  id: AntiAiSkillMode;
  label: string;
  shortLabel: string;
  description: string;
}

export const ANTI_AI_SKILL_OPTIONS: AntiAiSkillModeOption[] = [
  {
    id: 'default',
    label: '默认通用去 AI 味',
    shortLabel: '默认精修',
    description: '清理高频套话与总结腔，保持基础白描自然节奏。',
  },
  {
    id: 'novel-anti-ai-polish',
    label: '网文去 AI 精修（novel-anti-ai-polish 骨架）',
    shortLabel: '原版骨架',
    description: '基于经典网文统计特征校准，支持快速/深度/检测高亮定点微调。',
  },
  {
    id: 'fusion',
    label: '去 AI 味融合版（脱壳说书人 · 朱雀强力拦截）',
    shortLabel: '融合版',
    description: '锁死剧情设定与自然虚词流畅度，强力拦截朱雀高危特征、四大语义族合并限频与解剖词禁用，字数稳控 90%~115%。',
  },
];

export type BackupMergeStrategy = 'keep_newer' | 'overwrite' | 'duplicate';

export interface MoshuBackupPayload {
  novels: Novel[];
  fusionCards: StyleFusionCard[];
  customTemplates: PromptTemplate[];
  templateOverrides?: Record<string, TemplateOverride>;
  customSkills: WritingSkill[];
  skillOverrides?: Record<string, SkillOverride>;
  userRefCards: ReferenceCard[];
  sceneDefaults: Partial<Record<PromptScene, string>>;
  templateVarOverrides: Record<string, Record<string, boolean>>;
  mountedSkillIds: string[];
  agentRouting?: AgentRoleRoutingConfig;
  sceneRouting?: SceneModelRoutingConfig;
}

export interface MoshuBackupEnvelope {
  app: 'moshu-studio';
  formatVersion: 1;
  exportedAt: number;
  checksumSha256: string;
  summary: {
    novels: number;
    chapters: number;
    worldBible: number;
    fusionCards: number;
    customTemplates: number;
    modifiedOfficialTemplates?: number;
    customSkills: number;
    modifiedOfficialSkills?: number;
    userRefCards: number;
  };
  payload: MoshuBackupPayload;
}

export type ConsistencySeverity = 'high' | 'medium' | 'low';

export type ConsistencyFindingCategory =
  | 'timeline'
  | 'character'
  | 'world_rule'
  | 'foreshadow'
  | 'continuity';

export type EvidenceLevel = 'prose_evidence' | 'outline_inference' | 'objective_stat';

export interface EvidenceRef {
  chapterNumber?: number;
  chapterId?: string;
  quote?: string;
  source?: EvidenceLevel;
  verified?: boolean;
}

export interface ConsistencyFinding {
  id: string;
  severity: ConsistencySeverity;
  category: ConsistencyFindingCategory;
  title: string;
  evidence: string;
  chapterNumbers: number[];
  suggestion: string;
  evidenceLevel?: EvidenceLevel;
  evidenceRefs?: EvidenceRef[];
}

export interface AuditBatchLedgerItem {
  batchIndex: number;
  chapterNumbers: number[];
  status: 'queued' | 'running' | 'completed' | 'failed' | 'skipped';
  error?: string;
  durationMs?: number;
}

export interface AuditCoverageMeta {
  totalChapters: number;
  coveredChapters: number;
  sampledProseChapters?: number[];
  omittedChapters?: number[];
  failedChapters?: number[];
  skippedChapters?: number[];
  coverageRate?: number;
  sampledProseRatio?: number;
  runStatus?: 'completed' | 'partial' | 'failed' | 'cancelled';
  batches?: AuditBatchLedgerItem[];
  truncatedNote?: string;
}

export interface ConsistencyAuditResult {
  overview: string;
  findings: ConsistencyFinding[];
  checkedChapterCount: number;
  coverage?: AuditCoverageMeta;
  novelFingerprint?: string;
  modelUsed?: FreeModelId;
}

export type SyncedChangeTarget =
  | 'novel_field'
  | 'master_outline'
  | 'volume'
  | 'chapter'
  | 'world_bible';

export type NovelEditableField =
  | 'tagline'
  | 'synopsis'
  | 'goldenFinger'
  | 'coreConflict'
  | 'worldRules'
  | 'powerHierarchy'
  | 'protagonistIdentity'
  | 'upgradePath';

export interface SyncedChangeItem {
  id: string;
  target: SyncedChangeTarget;
  action: 'update' | 'add' | 'section_replace' | 'flag_review';
  title: string;
  reason: string;
  severity?: 'critical' | 'important' | 'polish';
  dependencyLevel?: 1 | 2 | 3 | 4 | 5;
  upstreamTrigger?: string;
  downstreamImpacts?: string[];
  targetId?: string;
  chapterId?: string;
  volumeId?: string;
  bibleEntryId?: string;
  expectedRevision?: number;
  beforeHash?: string;
  sourceTaskId?: string;
  novelField?: NovelEditableField;
  sectionHeading?: string;
  volumeIndex?: number;
  volumeTitle?: string;
  chapterNumber?: number;
  chapterTitle?: string;
  bibleCategory?: BibleCategory;
  bibleName?: string;
  bibleAction?: 'add' | 'update' | 'resolve';
  beforePreview: string;
  afterValue: string;
  extraMeta?: {
    functionTag?: string;
    payoff?: string;
    hookType?: string;
    hookNote?: string;
    trackerReadout?: string;
    foreshadowRefs?: string[];
    summary?: string;
    firstChapter?: number;
    targetPayoff?: string;
    statusLabel?: string;
    proseInstruction?: string;
  };
}

export interface LocalBrainstormMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  directions?: Array<{
    title: string;
    summary: string;
    riskNote: string;
  }>;
  changes?: SyncedChangeItem[];
  createdAt: number;
  modelUsed?: FreeModelId;
}

export interface LocalBrainstormResponse {
  reply: string;
  directions: Array<{
    title: string;
    summary: string;
    riskNote: string;
  }>;
  changes: SyncedChangeItem[];
  modelUsed?: FreeModelId;
  usage?: TokenUsageInfo;
}

export type MultiRoundAuditMode = 'self_audit' | 'upstream_cascade' | 'external_report';

export interface MultiRoundAuditRound {
  round: number;
  focus: string;
  summary: string;
  criticalIssues: string[];
  modelUsed?: FreeModelId;
  durationMs?: number;
  usage?: TokenUsageInfo;
}

export interface MultiRoundAuditFinding {
  id: string;
  severity: ConsistencySeverity;
  category: ConsistencyFindingCategory | 'power_ledger' | 'pacing';
  dependencyLevel?: 1 | 2 | 3 | 4 | 5;
  upstreamTrigger?: string;
  downstreamImpacts?: string[];
  title: string;
  evidence: string;
  impactScope: string;
  affectedChapters: number[];
  suggestion: string;
  evidenceLevel?: EvidenceLevel;
  evidenceRefs?: EvidenceRef[];
}

export interface MultiRoundAuditResult {
  mode?: MultiRoundAuditMode;
  overview: string;
  rounds: MultiRoundAuditRound[];
  findings: MultiRoundAuditFinding[];
  changes: SyncedChangeItem[];
  coverage?: AuditCoverageMeta;
  novelFingerprint?: string;
  modelUsed?: FreeModelId;
  totalUsage?: TokenUsageInfo;
}

export interface NovelSnapshotEntry {
  id: string;
  novelId: string;
  createdAt: number;
  label: string;
  fingerprint?: string;
  revision?: number;
  chapterCount?: number;
  totalWords?: number;
  summaryOnly?: boolean;
  masterOutline: string;
  volumes: Volume[];
  worldBible: WorldBibleEntry[];
  coreFields: {
    tagline: string;
    synopsis: string;
    goldenFinger: string;
    coreConflict: string;
    worldRules: string;
    powerHierarchy: string;
    protagonistProfile: ProtagonistProfile;
  };
}

export interface AssistantMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
  agentRole?: AgentRoleId;
  modelUsed?: FreeModelId;
  traces?: AgentTraceItem[];
  proposals?: AgentEditProposal[];
  actionCard?: {
    title: string;
    status: 'pending' | 'done';
    taskType: ApprovalTaskType;
  };
}

export interface ScriptShot {
  shotNumber: number;
  scene: string;
  shotType: string;
  visual: string;
  dialogue: string;
  imagePrompt: string;
}

export interface MemoryExtractionResult {
  summary: string;
  bibleUpdates: Array<{
    action: 'add' | 'update';
    category: BibleCategory;
    name: string;
    description: string;
    status?: string;
  }>;
  resolvedForeshadowNames: string[];
}

export interface ToastItem {
  id: string;
  message: string;
  kind: 'success' | 'error' | 'info';
}

export const WIZARD_MAIN_GENRES = [
  '西方奇幻',
  '东方仙侠',
  '科幻末世',
  '都市日常',
  '都市修真',
  '都市高武',
  '历史古代',
  '战神赘婿',
  '都市种田',
  '传统玄幻',
  '历史脑洞',
  '悬疑脑洞',
  '都市脑洞',
  '玄幻脑洞',
  '悬疑灵异',
  '抗战谍战',
  '游戏体育',
  '动漫衍生',
  '男频衍生',
  '现代言情',
  '古代言情',
  '豪门总裁',
  '宫斗宅斗',
  '快穿系统',
] as const;

export const WIZARD_SUB_GENRES: Record<string, string[]> = {
  悬疑脑洞: ['规则怪谈', '都市异闻', '刑侦探案', '密室逃生', '克苏鲁', '灵异复苏'],
  玄幻脑洞: ['修真商战', '宗门经营', '规则修仙', '幕后黑手', '卡牌进化', '天道审计'],
  科幻末世: ['公路求生', '序列进化', '安全屋囤货', '机械飞升', '星际探索', '废土重建'],
  都市脑洞: ['神豪返利', '黑科技研发', '职业系统', '鉴宝捡漏', '文娱顶流', '灵气复苏'],
};

export const WIZARD_TAG_GROUPS = [
  { group: '分类推荐', tags: ['推理', '反转', '诡异', '规则怪谈', '烧脑', '暗黑', '悬疑'] },
  { group: '剧情 / 爽点', tags: ['重生', '穿越', '退婚打脸', '签到变强', '无敌流', '群像', '成长流', '反套路', '直播', '无系统'] },
  { group: '情绪 / 文风', tags: ['热血', '轻松搞笑', '杀伐果断', '爽文', '慢热', '快节奏', '治愈', '甜宠'] },
  { group: '时空 / 背景', tags: ['现代', '古代', '未来', '异世界', '民国', '校园', '宗门', '职场', '娱乐圈'] },
];

export const PLATFORM_OPTIONS = [
  '番茄爽文',
  '起点厚重',
  '飞卢快节奏',
  '七猫强情绪',
  '知乎短篇',
  '通用网文',
] as const;

export const ACCENT_PRESETS: Array<{ id: AccentTheme; label: string; color: string }> = [
  { id: 'emerald', label: '翡翠绿', color: '#0f8b72' },
  { id: 'blue', label: '深海蓝', color: '#1f4e79' },
  { id: 'violet', label: '暮光紫', color: '#55408f' },
  { id: 'rose', label: '玫瑰红', color: '#a4435c' },
  { id: 'orange', label: '琥珀橙', color: '#a65f16' },
  { id: 'red', label: '绯红', color: '#a13838' },
];

export type ReadingBgId =
  | 'default'
  | 'warm-yellow'
  | 'bean-green'
  | 'parchment'
  | 'soft-pink'
  | 'mist-blue'
  | 'moon-gray'
  | 'lavender-mist'
  | 'frosted-mica'
  | 'frosted-jade';

export interface ReadingBgPreset {
  id: ReadingBgId;
  label: string;
  desc: string;
  swatch: string;
  swatchBorder: string;
  frosted?: boolean;
}

export const READING_BG_PRESETS: ReadingBgPreset[] = [
  {
    id: 'default',
    label: '关闭',
    desc: '素宣米白底色',
    swatch: '#faf8f4',
    swatchBorder: 'rgba(44, 38, 28, 0.16)',
  },
  {
    id: 'warm-yellow',
    label: '暖黄',
    desc: '温润护眼，久读不刺',
    swatch: '#eee0b8',
    swatchBorder: 'rgba(130, 96, 36, 0.28)',
  },
  {
    id: 'bean-green',
    label: '豆绿',
    desc: '经典护眼翠豆绿',
    swatch: '#c4e8c2',
    swatchBorder: 'rgba(42, 102, 52, 0.28)',
  },
  {
    id: 'parchment',
    label: '羊皮纸',
    desc: '复古麦茶，沉浸书感',
    swatch: '#e0cfa9',
    swatchBorder: 'rgba(116, 84, 42, 0.3)',
  },
  {
    id: 'soft-pink',
    label: '淡粉',
    desc: '樱雾暖粉，柔和不腻',
    swatch: '#edd0d8',
    swatchBorder: 'rgba(148, 72, 92, 0.26)',
  },
  {
    id: 'mist-blue',
    label: '雾蓝',
    desc: '清透海雾，沉静舒眼',
    swatch: '#c9ddec',
    swatchBorder: 'rgba(46, 92, 130, 0.28)',
  },
  {
    id: 'moon-gray',
    label: '月灰',
    desc: '云岩素灰，克制专注',
    swatch: '#d5dae2',
    swatchBorder: 'rgba(64, 78, 96, 0.26)',
  },
  {
    id: 'lavender-mist',
    label: '淡紫雾',
    desc: '丁香柔雾，静谧清雅',
    swatch: '#ddd1ec',
    swatchBorder: 'rgba(98, 72, 140, 0.26)',
  },
  {
    id: 'frosted-mica',
    label: '云母磨砂',
    desc: '冷雾通透，柔和磨砂',
    swatch: 'linear-gradient(135deg, #c6dae4 0%, #dce7ec 52%, #c2d6df 100%)',
    swatchBorder: 'rgba(48, 84, 102, 0.28)',
    frosted: true,
  },
  {
    id: 'frosted-jade',
    label: '暖玉磨砂',
    desc: '温润玉光，雾面纸感',
    swatch: 'linear-gradient(135deg, #e2d5bc 0%, #cde0d0 55%, #e4d7bf 100%)',
    swatchBorder: 'rgba(84, 88, 60, 0.28)',
    frosted: true,
  },
];

export type PaperTextureId =
  | 'none'
  | 'xuan'
  | 'parchment-stain'
  | 'matte-grain'
  | 'linen-weave'
  | 'grid-letter';

export type PaperTextureStrength = 'soft' | 'medium' | 'strong';

export interface PaperTexturePreset {
  id: PaperTextureId;
  label: string;
  desc: string;
}

export const PAPER_TEXTURE_PRESETS: PaperTexturePreset[] = [
  { id: 'none', label: '纯净无纹', desc: '平滑纯色护眼' },
  { id: 'xuan', label: '古籍宣纸纤维', desc: '柔和细纤维肌理' },
  { id: 'parchment-stain', label: '羊皮旧纸斑驳', desc: '复古云雾暖调' },
  { id: 'matte-grain', label: '哑光书页颗粒', desc: '细腻印刷纸感' },
  { id: 'linen-weave', label: '再生麻纸细纹', desc: '自然横竖织纹' },
  { id: 'grid-letter', label: '淡雅方格信笺', desc: '微弱辅助格线' },
];

export const PAPER_TEXTURE_STRENGTH_OPTIONS: Array<{
  id: PaperTextureStrength;
  label: string;
}> = [
  { id: 'soft', label: '轻柔' },
  { id: 'medium', label: '适中' },
  { id: 'strong', label: '清晰' },
];

export const READING_BG_INTENSITY_MIN = 40;
export const READING_BG_INTENSITY_MAX = 150;
export const READING_BG_INTENSITY_DEFAULT = 100;

export type ReferenceSource = 'builtin' | 'txt' | 'ai' | 'manual';
export type ReferenceSourceGroup = 'craft_preset' | 'suduguu_top30';

export interface ReferenceCard {
  id: string;
  title: string;
  channel: '男频' | '女频' | '通用';
  genre: string;
  traits: string;
  excerpt: string;
  structureTags?: string[];
  source: ReferenceSource;
  sourceGroup?: ReferenceSourceGroup;
  rank?: number;
  authorRef?: string;
  serialStatus?: '连载中' | '已完结';
  originalCategory?: string;
  wordCount?: number;
  updatedAt: number;
}

export const DIAGNOSTIC_PLATFORMS = ['番茄', '起点', '晋江', '七猫'] as const;
export type DiagnosticPlatform = (typeof DIAGNOSTIC_PLATFORMS)[number];

export interface PotentialDimensionScore {
  key: 'market_heat' | 'opening_hook' | 'selling_point' | 'pacing' | 'monetization';
  label: string;
  score: number;
  comment: string;
}

export interface PotentialAssessmentResult {
  platform: DiagnosticPlatform;
  overallScore: number;
  grade: string;
  summary: string;
  dimensions: PotentialDimensionScore[];
  strengths: string[];
  risks: string[];
  actionPlan: string[];
  optimizedTagline: string;
  optimizedSynopsis: string;
  modelUsed?: string;
}

export type ComplianceSeverity = 'high' | 'medium' | 'low';

export interface ComplianceIssue {
  id: string;
  severity: ComplianceSeverity;
  category: string;
  quote: string;
  reason: string;
  rewriteSuggestion: string;
}

export interface ComplianceCheckResult {
  platform: DiagnosticPlatform;
  riskLevel: 'safe' | 'caution' | 'high_risk';
  summary: string;
  issues: ComplianceIssue[];
  checklist: string[];
  modelUsed?: string;
}

export interface DistilledStyleResult {
  cardName: string;
  summary: string;
  narrative: string;
  sentenceStyle: string;
  dialogueRatio: string;
  twistDensity: string;
  pacing: string;
  emotionalHook: string;
  characterTension: string;
  conflictPattern: string;
  bannedCliches: string[];
  promptDirective: string;
  modelUsed?: string;
}

export type WritingSkillStage =
  | 'worldview'
  | 'outline'
  | 'opening'
  | 'character'
  | 'plot'
  | 'dialogue'
  | 'polish'
  | 'script';

export const SKILL_STAGE_LABELS: Record<WritingSkillStage, string> = {
  worldview: '立项世界观',
  outline: '大纲卷纲',
  opening: '开篇钩子',
  character: '人物弧光',
  plot: '悬念与节奏',
  dialogue: '对话张力',
  polish: '去 AI 感精修',
  script: '镜头分镜感',
};

export interface SkillContentSnapshot {
  name: string;
  stage: WritingSkillStage;
  description: string;
  instruction: string;
}

export interface SkillOverride extends SkillContentSnapshot {
  id: string;
  updatedAt: number;
}

export interface WritingSkill {
  id: string;
  name: string;
  stage: WritingSkillStage;
  description: string;
  instruction: string;
  isOfficial?: boolean;
  isFusionMaster?: boolean;
  genreScope?: string;
  isModified?: boolean;
  hasDefaultSnapshot?: boolean;
  defaultSnapshot?: SkillContentSnapshot;
  updatedAt: number;
}

export type TenDimKey =
  | 'genre_positioning'
  | 'character_arc'
  | 'world_cost_consistency'
  | 'plot_logic'
  | 'pacing_rhythm'
  | 'payoff_conflict'
  | 'suspense_hooks'
  | 'emotion_stops'
  | 'chapter_planning'
  | 'style_commercial_retention';

export type TenDimStatus = '优' | '良' | '薄弱' | '高危';

export interface TenDimScoreItem {
  key: TenDimKey;
  label: string;
  score: number;
  maxScore: 10;
  status: TenDimStatus;
  basis: string;
  weaknessHint: string;
  delta?: number;
  evidenceLevel?: EvidenceLevel;
  sampledChapterCount?: number;
}

export interface TenDimFixOption {
  label: string;
  strategy: string;
  impactScope: string;
}

export interface TenDimDefectItem {
  id: string;
  severity: 'P0' | 'P1' | 'P2';
  dimensionKey: TenDimKey;
  title: string;
  locationHint: string;
  description: string;
  fixOptions: TenDimFixOption[];
  evidenceLevel?: EvidenceLevel;
  evidenceRefs?: EvidenceRef[];
}

export interface TenDimObjectiveStats {
  volumeCount: number;
  chapterCount: number;
  outlinedRatio: number;
  draftedRatio: number;
  avgOutlineWords: number;
  hookStreakCount: number;
  maxPayoffGap: number;
  foreshadowClosedCount: number;
  foreshadowOpenCount: number;
  foreshadowIssueCount: number;
  bibleCount: number;
}

export interface TenDimAuditReport {
  id: string;
  novelId: string;
  novelFingerprint?: string;
  createdAt: number;
  modelUsed: FreeModelId;
  totalScore: number;
  verdict: string;
  objectiveStats: TenDimObjectiveStats;
  dimensions: TenDimScoreItem[];
  defects: TenDimDefectItem[];
  previousTotalScore?: number;
  coverage?: AuditCoverageMeta;
}

export const REFERENCE_BOOK_PRESETS: Array<{
  title: string;
  channel: '男频' | '女频' | '通用';
  genre: string;
  traits: string;
  excerpt: string;
  structureTags: string[];
}> = [
  // —— 男频爆款流派（12 条）——
  {
    title: '全球冰封：规则求生与安全屋囤货流',
    channel: '男频',
    genre: '科幻末世',
    traits: '开篇倒计时危机感、物资数值具象化、前期苟住发育后反向收割',
    excerpt: '强调时间倒计时与生存物资精准计算，每次交易或冲突都有清晰筹码与回报，绝不圣母软弱。',
    structureTags: ['倒计时压迫', '数值囤货', '利己反杀'],
  },
  {
    title: '规则怪谈：细思极恐与条款反杀流',
    channel: '男频',
    genre: '悬疑脑洞',
    traits: '条款留白、红字警告与心理压迫、利用逻辑漏洞反将一军',
    excerpt: '重视细节线索埋设，每一次看似平常的对话与告示都藏着下一章破局的支点。',
    structureTags: ['条款漏洞', '细节回收', '心理压迫'],
  },
  {
    title: '修真商战：现代金融与宗门制度反差流',
    channel: '男频',
    genre: '玄幻脑洞',
    traits: '把现代股权/审计/做空硬核移植进传统修仙，一本正经荒诞幽默',
    excerpt: '短句为主，每段一个信息钩子，用账本报价与法宝反差制造强喜感与降维打击爽感。',
    structureTags: ['制度反差', '降维打击', '冷幽默'],
  },
  {
    title: '公路求生：载具升级与随机事件盲盒流',
    channel: '男频',
    genre: '科幻末世',
    traits: '强反馈升级链、未知驿站遭遇战、高密度爽点循环',
    excerpt: '每抵达一个站点或开启一个物资箱必有新变数，严禁原地水日常。',
    structureTags: ['盲盒循环', '载具进化', '强正反馈'],
  },
  {
    title: '群像权谋：多方博弈与信息差智斗流',
    channel: '男频',
    genre: '历史古代',
    traits: '人物各有算盘、对话带潜台词、以弱胜强借势破局',
    excerpt: '禁止降智反派，所有反转在前期都有草蛇灰线可循，对话字面与里意双层推进。',
    structureTags: ['多方博弈', '信息差', '反派不降智'],
  },
  {
    title: '都市异闻：日常烟火气与隐秘里世界',
    channel: '男频',
    genre: '都市脑洞',
    traits: '接地气的市井细节与突然降临的超凡规则形成鲜明撕裂感',
    excerpt: '从柴米油盐、房租账单与通勤压力切入，让奇幻规则长在真实生活肌理上。',
    structureTags: ['市井反差', '双层世界', '现实锚点'],
  },
  {
    title: '底层逆袭：职业神豪与专业技能打脸流',
    channel: '男频',
    genre: '都市日常',
    traits: '行业黑话真实、先抑后扬节奏利落、靠硬本事而非嘴炮翻身',
    excerpt: '冲突必须落在具体业务场景与公开场合，打脸过程层层加码，不拖泥带水。',
    structureTags: ['行业细节', '公开反杀', '层层加码'],
  },
  {
    title: '克系仙侠：污染代价与理智值博弈流',
    channel: '男频',
    genre: '东方仙侠',
    traits: '长生伴随畸变、修行需要献祭认知、越强越接近非人恐惧',
    excerpt: '将传统灵气替换为不可直视的污染源，每次突破既给力量也埋下疯狂倒计时。',
    structureTags: ['代价硬锁', '诡谲氛围', '双刃升级'],
  },
  {
    title: '高武校园：模拟推演与面板加点流',
    channel: '男频',
    genre: '都市高武',
    traits: '阶段考核倒计时、数据成长直观、同辈竞争与越级斩杀清晰',
    excerpt: '每一次模拟失败都转化为精确情报，实战阶段精准避坑并打出碾压级差值。',
    structureTags: ['模拟试错', '阶段考核', '越级爆发'],
  },
  {
    title: '历史基建：技术降维与民生强国流',
    channel: '男频',
    genre: '历史脑洞',
    traits: '小作坊起步滚雪球、从盐铁纸药撬动地方格局、群臣心态渐进',
    excerpt: '不直接发明现代黑科技，而是遵循时代材料与人力边界完成一步步工艺跃迁。',
    structureTags: ['工艺攀升', '格局扩张', '群臣反应'],
  },
  {
    title: '谍战智斗：多重身份与死局求生流',
    channel: '男频',
    genre: '抗战谍战',
    traits: '一句口误即生死、审讯室心理拉锯、随时面临队友与上司双重怀疑',
    excerpt: '高度控制视角信息差，把惊险藏在喝茶、递烟与核对日期的微动作里。',
    structureTags: ['高压审讯', '身份危机', '微动作'],
  },
  {
    title: '无限流副本：规则解谜与阵营背刺流',
    channel: '男频',
    genre: '悬疑灵异',
    traits: '短周期高强度副本、玩家间脆弱合作与暗中算计、通关结算升级',
    excerpt: '每个副本设计独立规则谜题与隐藏真结局，打破常规思路才能拿最高评价。',
    structureTags: ['副本解谜', '阵营博弈', '隐藏路线'],
  },

  // —— 女频爆款流派（8 条）——
  {
    title: '大女主复仇：重生清醒与筹码置换流',
    channel: '女频',
    genre: '历史古代',
    traits: '开局果断止损、情感彻底冷却、用利益捆绑替代恋爱脑期待',
    excerpt: '主角绝不原地纠缠渣男绿茶，每一次反击都直击对方的名声、银钱或前程命门。',
    structureTags: ['清醒止损', '筹码置换', '利落打脸'],
  },
  {
    title: '年代重生：七八十年代搞钱与家庭反差流',
    channel: '女频',
    genre: '都市种田',
    traits: '时代烟火气浓、物价与凭票细节真实、先改善生活再清算极品亲戚',
    excerpt: '从做小吃、倒腾布料或考大学切入，用实实在在的存款和生活变化让周围人改口。',
    structureTags: ['时代质感', '稳步致富', '邻里众生'],
  },
  {
    title: '先婚后爱：契约关系与极限推拉流',
    channel: '女频',
    genre: '都市日常',
    traits: '双方各有所图却逐渐越界、对话锋芒带暧昧、职场与感情线双推进',
    excerpt: '拒绝无理由一见钟情，每次心动都发生在共同危机处理与对方克制的细节退让中。',
    structureTags: ['利益契约', '克制心动', '双强推拉'],
  },
  {
    title: '宅斗宫斗：礼法借刀与绵里藏针流',
    channel: '女频',
    genre: '历史古代',
    traits: '表面温顺得体、内里步步算计、用规矩礼数让对手自吞苦果',
    excerpt: '长辈的态度与家族体面是最高砝码，女主擅长顺水推舟、放大对手自身漏洞。',
    structureTags: ['借刀规矩', '潜台词', '局中局'],
  },
  {
    title: '女频快穿/系统：反套路整顿剧本流',
    channel: '女频',
    genre: '悬疑脑洞',
    traits: '拒绝原剧情虐身虐心、用现代打工人逻辑拆解荒诞设定、爽感干脆',
    excerpt: '每个小世界前三百字亮明原主憋屈点，立刻以意想不到的冷静解法打破僵局。',
    structureTags: ['反套路', '打工人思维', '快速翻盘'],
  },
  {
    title: '豪门真假千金：全能马甲与无声碾压流',
    channel: '女频',
    genre: '都市脑洞',
    traits: '表面安静低配、关键时刻身份揭晓反差极大、拒绝自证陷入泥潭',
    excerpt: '面对质疑不急于辩白，而是直接切入更高维度的圈层规则，让对方自己看清差距。',
    structureTags: ['拒绝自证', '身份反差', '层层揭秘'],
  },
  {
    title: '甜宠治愈：慢热日常与创伤修补流',
    channel: '女频',
    genre: '都市日常',
    traits: '情绪细腻真实、配角温暖立体、冲突克制但不失生活推进感',
    excerpt: '重点打磨两人相处的呼吸感、共享的小习惯与各自面对旧伤时的笨拙真诚。',
    structureTags: ['情绪细腻', '生活流', '双向治愈'],
  },
  {
    title: '末世大女主：空间囤货与独狼建城流',
    channel: '女频',
    genre: '科幻末世',
    traits: '冷静果决不降智、物资规划细致、只与有价值的伙伴建立平等盟约',
    excerpt: '把生存效率与人性考验并置，女性角色之间同样存在高质量的并肩协作与锋芒。',
    structureTags: ['清醒独狼', '精致囤货', '并肩同盟'],
  },

  // —— 通用 / 短剧漫剧高密度节奏流派（6 条）——
  {
    title: '竖屏短剧：3 秒强钩子与 60 秒小高潮流',
    channel: '通用',
    genre: '都市日常',
    traits: '零废话开场、极度浓缩台词、每集结尾必卡身份揭晓或冲突爆发点',
    excerpt: '删去所有心理旁白与环境散文，每个画面都承担推进冲突、反转关系或制造悬念的职责。',
    structureTags: ['3秒钩子', '高频反转', '纯画面感'],
  },
  {
    title: '知乎短篇：冷静第一人称与底牌反转流',
    channel: '通用',
    genre: '悬疑脑洞',
    traits: '开篇即结论倒叙、克制陈述荒诞真相、中后段连续两次信息重排',
    excerpt: '叙事者语气越平静、荒诞感越强；用精准的时间线和日常物证完成无懈可击的收尾。',
    structureTags: ['冷静自白', '物证收束', '双重反转'],
  },
  {
    title: '赛博朋克：霓虹底层与记忆黑市流',
    channel: '通用',
    genre: '科幻末世',
    traits: '高科技低生活强烈对比、义体与债务绑定、冷硬侦探式旁白',
    excerpt: '让雨水、广告光污染、劣质合成食物与昂贵公司医疗契约共同构成压抑世界。',
    structureTags: ['冷硬侦探', '债务义体', '感官反差'],
  },
  {
    title: '经营种田：开店美食与奇幻客流流',
    channel: '通用',
    genre: '都市种田',
    traits: '烟火菜品描写诱人、顾客自带微型故事线、口碑从冷清到爆满',
    excerpt: '每一道新菜或新商品都对应一位有执念的顾客，兼顾治愈感与轻度经营数字升级。',
    structureTags: ['单元顾客', '感官烟火', '口碑升级'],
  },
  {
    title: '动漫衍生/综漫：跨设定碰撞与名场面改写流',
    channel: '通用',
    genre: '动漫衍生',
    traits: '熟知原作遗憾点、利用跨体系能力重构名场面、人物 OOC 控制严苛',
    excerpt: '抓准原作角色最具辨识度的说话腔调与执念，用合理变量撬动悲剧走向。',
    structureTags: ['遗憾改写', '还原人设', '能力碰撞'],
  },
  {
    title: '悬疑刑侦：双线物证与密室人性流',
    channel: '通用',
    genre: '悬疑灵异',
    traits: '尸检/痕迹推理扎实、审讯突破口来自细微习惯矛盾、真相直指人性弱点',
    excerpt: '严禁机械降神找凶手，所有破案线索必须在案发及走访阶段公平抛给读者。',
    structureTags: ['公平推理', '痕迹细节', '人性深挖'],
  },
];
