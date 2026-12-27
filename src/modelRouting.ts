import {
  FREE_MODEL_OPTIONS,
  FreeModelId,
  PingProbeResult,
  SceneModelRoutingConfig,
  SceneRouteKey,
  ThinkingLevelOption,
  getModelMeta,
  normalizeThinkingLevel,
} from './types';

export interface SceneRouteMeta {
  key: SceneRouteKey;
  label: string;
  shortLabel: string;
  summary: string;
  recommendedPrimary: FreeModelId;
  recommendedGeminiFallback: FreeModelId;
  defaultThinking: ThinkingLevelOption;
  quotaAdvice: string;
}

export const SCENE_ROUTE_OPTIONS: SceneRouteMeta[] = [
  {
    key: 'light_utility',
    label: '轻任务与工具辅助',
    shortLabel: '抽卡 / 挑Skill / 摘要',
    summary: '灵感抽卡、自动挑选 Skill、记忆提取、参考卡提取等高频轻任务',
    recommendedPrimary: 'gemini-3.5-flash-lite',
    recommendedGeminiFallback: 'gemini-3.5-flash-lite',
    defaultThinking: 'minimal',
    quotaAdvice: '500 RPD 免费高额极速通道，绝不耗费旗舰推理配额',
  },
  {
    key: 'world_outline',
    label: '世界观立项 & 全书总纲',
    shortLabel: '立项定稿 / 总纲蓝图',
    summary: '新书开书总案、多维力量/代价体系设计、全书分卷总大纲推演',
    recommendedPrimary: 'deepseek-v4-pro',
    recommendedGeminiFallback: 'gemini-4-hydrogen',
    defaultThinking: 'auto',
    quotaAdvice: 'DeepSeek V4 Pro 1M 强推理不占 Gemini 20 RPD；无外接密钥时改用 Hydrogen',
  },
  {
    key: 'audit_logic',
    label: '十维自检 & 多轮修BUG',
    shortLabel: '十维体检 / 自审联改',
    summary: '单书十维量化评分、跨章伏笔/时间线一致性审查、外部报告联改补丁',
    recommendedPrimary: 'deepseek-v4-pro',
    recommendedGeminiFallback: 'gemini-4-hydrogen',
    defaultThinking: 'auto',
    quotaAdvice: '强逻辑闭环与 JSON 结构化补丁严谨度最高',
  },
  {
    key: 'batch_outline',
    label: '分卷细纲 & 局部问答改写',
    shortLabel: '批量细纲 / 局部共创',
    summary: '七栏逐章细纲生成、单节大纲 AI 问答发散改写与关联清单推演',
    recommendedPrimary: 'kimi-k3.1-pro',
    recommendedGeminiFallback: 'gemini-3.8-flash',
    defaultThinking: 'auto',
    quotaAdvice: 'Kimi K3.1 Pro 长设定记忆串联稳定；Gemini 备选 3.8 Flash',
  },
  {
    key: 'chapter_prose',
    label: '正文写作 & 黄金三章',
    shortLabel: '开篇 / 续写 / 扩写',
    summary: '黄金三章开篇、正文续写、局部扩写与冲突场景重写',
    recommendedPrimary: 'qwen4-max',
    recommendedGeminiFallback: 'gemini-helium',
    defaultThinking: 'auto',
    quotaAdvice: 'Qwen4 Max 中文网文叙事张力强；Gemini 备选 Helium 均衡直出',
  },
  {
    key: 'polish_deai',
    label: 'AI 消痕精修（单章 / 整卷批量）',
    shortLabel: '去 AI 味 / 批量精修',
    summary: '脱壳白描减法、语义族限频、整卷多章队列批量消痕与 AI 腔定点微调',
    recommendedPrimary: 'glm-5.4',
    recommendedGeminiFallback: 'gemini-helium',
    defaultThinking: 'auto',
    quotaAdvice: 'GLM 5.4 长文控字精准(90%-115%)；Gemini 备选 Helium',
  },
  {
    key: 'approval_diag',
    label: '潜力评估 / 过审预检 / 文风蒸馏',
    shortLabel: '诊断评估 / 分镜转换',
    summary: '平台潜力诊断、过审敏感预检、样章文风蒸馏与短剧漫剧分镜转换',
    recommendedPrimary: 'ling-3.2-air',
    recommendedGeminiFallback: 'gemini-3.8-flash',
    defaultThinking: 'auto',
    quotaAdvice: 'Ling 3.2 Air 百灵旗舰高速吞吐与结构化归纳极稳',
  },
];

export interface ModelCapabilityProfile {
  tierLabel: string;
  quotaLabel: string;
  specialty: string;
}

export const MODEL_CAPABILITY_PROFILES: Record<FreeModelId, ModelCapabilityProfile> = {
  'gemini-helium': {
    tierLabel: '均衡主力',
    quotaLabel: '20 RPD',
    specialty: '文风流畅，适合正文写作与消痕精修',
  },
  'gemini-3.8-flash': {
    tierLabel: '长文增强',
    quotaLabel: '20 RPD',
    specialty: '兼容映射 Helium · 拥堵自动降级 Flash Lite',
  },
  'gemini-4-hydrogen': {
    tierLabel: '免费推理',
    quotaLabel: '20 RPD',
    specialty: '强逻辑架构，适合总纲、立项定稿与十维体检',
  },
  'gemini-3.5-flash-lite': {
    tierLabel: '高额极速',
    quotaLabel: '500 RPD',
    specialty: '海量日配额，抽卡/挑Skill/摘要/初筛首选',
  },
  'deepseek-v4-pro': {
    tierLabel: '旗舰强推',
    quotaLabel: 'Agentar 1M',
    specialty: '深度架构逻辑与跨章自审 BUG 修复王者',
  },
  'qwen4-max': {
    tierLabel: '文风旗舰',
    quotaLabel: 'Agentar 1M',
    specialty: '中文网文语感与对话张力最优，适合写正文',
  },
  'glm-5.4': {
    tierLabel: '控字专精',
    quotaLabel: 'Agentar',
    specialty: '控字严格不注水，AI 消痕精修与改稿首选',
  },
  'kimi-k3.1-pro': {
    tierLabel: '长忆统筹',
    quotaLabel: 'Agentar',
    specialty: '百万设定记忆回溯与连续分卷细纲统筹',
  },
  'minimax-m4': {
    tierLabel: '人设情感',
    quotaLabel: 'Agentar 1M',
    specialty: '强角色口吻与情感对话拉扯，适合情感/群像章',
  },
  'ling-3.2-air': {
    tierLabel: '百灵高速',
    quotaLabel: 'Agentar 1M',
    specialty: '高速结构化提炼，适合潜力评估/预检/分镜',
  },
  'qwen3.6-plus': {
    tierLabel: '高性价比',
    quotaLabel: 'Agentar',
    specialty: '均衡中文写作与日常辅助，节省旗舰额度',
  },
  'DeepSeek-V4.1-Flash-1214': {
    tierLabel: '推理快写',
    quotaLabel: 'Agentar',
    specialty: '高性价比快推理，适合细纲推演与批量辅助',
  },
  'openrouter/free': {
    tierLabel: '开源路由',
    quotaLabel: 'OpenRouter',
    specialty: '外接开源免费模型备选通道',
  },
};

export interface ProviderAvailability {
  gemini: boolean;
  agentar: boolean;
  openrouter: boolean;
}

export function buildRecommendedSceneRouting(agentarAvailable = true): SceneModelRoutingConfig {
  const scenes = {} as Record<SceneRouteKey, { model: FreeModelId; thinkingLevel: ThinkingLevelOption }>;
  for (const meta of SCENE_ROUTE_OPTIONS) {
    const model = agentarAvailable ? meta.recommendedPrimary : meta.recommendedGeminiFallback;
    scenes[meta.key] = {
      model,
      thinkingLevel: normalizeThinkingLevel(model, meta.defaultThinking),
    };
  }
  return {
    mode: 'smart_recommended',
    scenes,
  };
}

export function normalizeSceneRouting(
  raw: Partial<SceneModelRoutingConfig> | null | undefined,
  agentarAvailable = true
): SceneModelRoutingConfig {
  const defaults = buildRecommendedSceneRouting(agentarAvailable);
  if (!raw || typeof raw !== 'object') return defaults;
  const mode = raw.mode === 'follow_global' ? 'follow_global' : 'smart_recommended';
  const scenes = { ...defaults.scenes };
  if (raw.scenes && typeof raw.scenes === 'object') {
    for (const meta of SCENE_ROUTE_OPTIONS) {
      const entry = raw.scenes[meta.key];
      if (entry && FREE_MODEL_OPTIONS.some((m) => m.id === entry.model)) {
        scenes[meta.key] = {
          model: entry.model,
          thinkingLevel: normalizeThinkingLevel(entry.model, entry.thinkingLevel),
        };
      }
    }
  }
  return { mode, scenes };
}

export function getSceneMeta(key: SceneRouteKey): SceneRouteMeta {
  return SCENE_ROUTE_OPTIONS.find((s) => s.key === key) || SCENE_ROUTE_OPTIONS[0];
}

export function resolveSceneModelChoice(
  sceneRouting: SceneModelRoutingConfig | undefined,
  sceneKey: SceneRouteKey,
  globalModel: FreeModelId,
  globalThinking: ThinkingLevelOption,
  agentarAvailable = true
): {
  model: FreeModelId;
  thinkingLevel: ThinkingLevelOption;
  recommendedModel: FreeModelId;
  isRecommended: boolean;
  reason: string;
} {
  const meta = getSceneMeta(sceneKey);
  const recommendedModel = agentarAvailable ? meta.recommendedPrimary : meta.recommendedGeminiFallback;

  if (sceneRouting?.mode === 'follow_global') {
    return {
      model: globalModel,
      thinkingLevel: normalizeThinkingLevel(globalModel, globalThinking),
      recommendedModel,
      isRecommended: globalModel === recommendedModel,
      reason: meta.quotaAdvice,
    };
  }

  const entry = sceneRouting?.scenes?.[sceneKey];
  const candidateModel = entry?.model || recommendedModel;
  const candidateMeta = getModelMeta(candidateModel);
  // Auto-fallback if stored scene choice requires Agentar key that is confirmed absent
  const finalModel =
    !agentarAvailable && candidateMeta.provider === 'agentar'
      ? meta.recommendedGeminiFallback
      : candidateModel;
  const finalThinking = normalizeThinkingLevel(
    finalModel,
    entry?.thinkingLevel || meta.defaultThinking
  );

  return {
    model: finalModel,
    thinkingLevel: finalThinking,
    recommendedModel,
    isRecommended: finalModel === recommendedModel,
    reason: meta.quotaAdvice,
  };
}

export function formatModelOptionLabel(
  modelId: FreeModelId,
  recommendedForScene?: FreeModelId
): string {
  const meta = getModelMeta(modelId);
  const profile = MODEL_CAPABILITY_PROFILES[modelId];
  const recMark = recommendedForScene && modelId === recommendedForScene ? '★本场景推荐 · ' : '';
  return `${recMark}${meta.label}${profile ? ` [${profile.tierLabel} · ${profile.quotaLabel}]` : ''}`;
}

export function isAgentarLikelyReady(
  providerAvail?: ProviderAvailability | null,
  probeResults?: PingProbeResult[]
): boolean {
  if (providerAvail) return providerAvail.agentar;
  if (probeResults && probeResults.length > 0) {
    const agentarProbes = probeResults.filter((p) => p.provider === 'agentar');
    if (agentarProbes.some((p) => p.ok || p.status === 'ready')) return true;
    if (agentarProbes.some((p) => p.status === 'missing_key')) return false;
  }
  return true;
}

export const STRONG_AUDIT_MODEL_POOL: FreeModelId[] = [
  'deepseek-v4-pro',
  'qwen4-max',
  'kimi-k3.1-pro',
  'glm-5.4',
  'ling-3.2-air',
  'DeepSeek-V4.1-Flash-1214',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-helium',
  'openrouter/free',
];

export function pickStrongFallbackModels(
  currentModel: FreeModelId,
  opts?: {
    providerAvailability?: ProviderAvailability | null;
    failedModels?: FreeModelId[];
    limit?: number;
  }
): FreeModelId[] {
  const avail = opts?.providerAvailability;
  const failedSet = new Set<FreeModelId>([currentModel, ...(opts?.failedModels || [])]);
  const currentProvider = getModelMeta(currentModel).provider;

  const isProviderAllowed = (modelId: FreeModelId): boolean => {
    const prov = getModelMeta(modelId).provider;
    if (!avail) return prov !== 'openrouter';
    if (prov === 'gemini') return avail.gemini;
    if (prov === 'agentar') return avail.agentar;
    if (prov === 'openrouter') return avail.openrouter;
    return true;
  };

  // Prefer alternate flagship channels first if current provider just errored (e.g. Gemini 503 -> Agentar Pro)
  const crossProviderCandidates = STRONG_AUDIT_MODEL_POOL.filter(
    (id) => !failedSet.has(id) && isProviderAllowed(id) && getModelMeta(id).provider !== currentProvider
  );
  const sameProviderCandidates = STRONG_AUDIT_MODEL_POOL.filter(
    (id) => !failedSet.has(id) && isProviderAllowed(id) && getModelMeta(id).provider === currentProvider
  );

  // If current was Agentar, try top alternate Agentar flagship first, then Gemini Hydrogen/Helium
  const ordered =
    currentProvider === 'agentar'
      ? [...sameProviderCandidates, ...crossProviderCandidates]
      : [...crossProviderCandidates, ...sameProviderCandidates];

  const unique = Array.from(new Set(ordered));
  if (unique.length > 0) {
    return unique.slice(0, opts?.limit ?? 3);
  }

  // Last resort when user already tried every high-tier model: allow remaining non-failed available options
  const fallbackPool = FREE_MODEL_OPTIONS.map((m) => m.id).filter(
    (id) => !failedSet.has(id) && isProviderAllowed(id)
  );
  return fallbackPool.slice(0, opts?.limit ?? 3);
}

