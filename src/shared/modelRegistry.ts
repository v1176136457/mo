export type ModelProvider = 'gemini' | 'openrouter' | 'agentar';

export type FreeModelId =
  | 'gemini-helium'
  | 'gemini-3.8-flash'
  | 'gemini-4-hydrogen'
  | 'gemini-3.5-flash-lite'
  | 'deepseek-v4-pro'
  | 'qwen4-max'
  | 'glm-5.4'
  | 'kimi-k3.1-pro'
  | 'minimax-m4'
  | 'ling-3.2-air'
  | 'qwen3.6-plus'
  | 'DeepSeek-V4.1-Flash-1214'
  | 'openrouter/free';

export type ThinkingLevelOption = 'auto' | 'minimal' | 'low' | 'medium' | 'high';
export type GeminiThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';

export const THINKING_LEVEL_OPTIONS: Array<{
  id: ThinkingLevelOption;
  label: string;
  shortLabel: string;
  hint: string;
}> = [
  { id: 'auto', label: '直出（默认省额）', shortLabel: '直出', hint: '外接模型默认关闭深度思考直出正文；Gemini 按任务自动分配轻量思考' },
  { id: 'minimal', label: '关闭思考（极速）', shortLabel: '关闭', hint: '强制关闭深度思考，首字最快、最省 API 额度' },
  { id: 'low', label: '低思考（快写）', shortLabel: '低', hint: '轻度推理，适合抽卡、续写与消痕' },
  { id: 'medium', label: '中思考（均衡）', shortLabel: '中', hint: '兼顾逻辑质量与 Token 配额' },
  { id: 'high', label: '深度思考（按需）', shortLabel: '深思', hint: '显式开启深度推理，消耗较高且耗时更长，仅建议重难点章节使用' },
];

export interface FreeModelMeta {
  id: FreeModelId;
  provider: ModelProvider;
  label: string;
  shortLabel: string;
  hint: string;
  supportedThinkingLevels: ThinkingLevelOption[];
  requiresSecret?: string;
}

export const FREE_MODEL_OPTIONS: FreeModelMeta[] = [
  {
    id: 'gemini-helium',
    provider: 'gemini',
    label: 'Gemini Helium（免费主力）',
    shortLabel: 'Helium',
    hint: '均衡写作与消痕 · 免费限额 5 RPM / 250K TPM / 20 RPD',
    supportedThinkingLevels: ['auto', 'minimal', 'low', 'medium', 'high'],
  },
  {
    id: 'gemini-3.8-flash',
    provider: 'gemini',
    label: 'Gemini 3.8 Flash（免费增强）',
    shortLabel: '3.8 Flash',
    hint: '长文推理增强 · 兼容映射至 Helium 文本通道（失败自动降级 Flash Lite）',
    supportedThinkingLevels: ['auto', 'low', 'medium', 'high'],
  },
  {
    id: 'gemini-4-hydrogen',
    provider: 'gemini',
    label: 'Gemini 4 Hydrogen（免费推理）',
    shortLabel: 'Hydrogen',
    hint: '总纲与复杂规划 · 免费限额 5 RPM / 250K TPM / 20 RPD',
    supportedThinkingLevels: ['auto', 'low', 'medium', 'high'],
  },
  {
    id: 'gemini-3.5-flash-lite',
    provider: 'gemini',
    label: 'Gemini Flash Lite（免费高额）',
    shortLabel: 'Flash Lite',
    hint: '抽卡/预挂/摘要主力 · 免费限额 15 RPM / 250K TPM / 500 RPD',
    supportedThinkingLevels: ['auto', 'minimal', 'low'],
  },
  {
    id: 'deepseek-v4-pro',
    provider: 'agentar',
    label: 'DeepSeek V4 Pro（Agentar 旗舰）',
    shortLabel: 'DS V4 Pro',
    hint: '蚂蚁数科 MaaS 旗舰 · 深度剧情推演与高张力写作（1M 上下文 / 384K 输出）',
    supportedThinkingLevels: ['auto', 'minimal', 'high'],
    requiresSecret: 'Agentar_API_Key',
  },
  {
    id: 'qwen4-max',
    provider: 'agentar',
    label: 'Qwen4 Max（Agentar 旗舰）',
    shortLabel: 'Qwen4 Max',
    hint: '蚂蚁数科 MaaS 旗舰 · 通义千问4满血中文文风与指令遵循（1M 上下文）',
    supportedThinkingLevels: ['auto', 'minimal', 'high'],
    requiresSecret: 'Agentar_API_Key',
  },
  {
    id: 'glm-5.4',
    provider: 'agentar',
    label: 'GLM 5.4（Agentar 旗舰）',
    shortLabel: 'GLM 5.4',
    hint: '蚂蚁数科 MaaS 旗舰 · 智谱长文逻辑与精细控字润色（默认关闭思考直出）',
    supportedThinkingLevels: ['auto', 'minimal', 'high'],
    requiresSecret: 'Agentar_API_Key',
  },
  {
    id: 'kimi-k3.1-pro',
    provider: 'agentar',
    label: 'Kimi K3.1 Pro（Agentar 旗舰）',
    shortLabel: 'Kimi K3.1 Pro',
    hint: '蚂蚁数科 MaaS 旗舰 · 超长设定回忆、拆书与连续章节统筹（默认关闭思考直出）',
    supportedThinkingLevels: ['auto', 'minimal', 'high'],
    requiresSecret: 'Agentar_API_Key',
  },
  {
    id: 'minimax-m4',
    provider: 'agentar',
    label: 'MiniMax M4（Agentar 旗舰）',
    shortLabel: 'MiniMax M4',
    hint: '蚂蚁数科 MaaS 旗舰 · 强角色感、对话拉扯与情绪渲染（1M 上下文）',
    supportedThinkingLevels: ['auto', 'minimal', 'high'],
    requiresSecret: 'Agentar_API_Key',
  },
  {
    id: 'ling-3.2-air',
    provider: 'agentar',
    label: 'Ling 3.2 Air（Agentar 旗舰）',
    shortLabel: 'Ling 3.2 Air',
    hint: '蚂蚁数科 MaaS 百灵旗舰 · 高速响应与百万字长文本处理（1M 上下文）',
    supportedThinkingLevels: ['auto', 'minimal', 'high'],
    requiresSecret: 'Agentar_API_Key',
  },
  {
    id: 'qwen3.6-plus',
    provider: 'agentar',
    label: 'Qwen3.6 Plus（Agentar 独立通道）',
    shortLabel: 'Qwen3.6 Plus',
    hint: '蚂蚁数科 MaaS 通道 · 使用 Secrets Agentar_API_Key，不占用 Gemini 配额',
    supportedThinkingLevels: ['auto', 'minimal', 'high'],
    requiresSecret: 'Agentar_API_Key',
  },
  {
    id: 'DeepSeek-V4.1-Flash-1214',
    provider: 'agentar',
    label: 'DeepSeek V4.1 Flash（Agentar 独立通道）',
    shortLabel: 'DeepSeek V4.1',
    hint: '蚂蚁数科 MaaS 通道 · 使用 Secrets Agentar_API_Key，不占用 Gemini 配额',
    supportedThinkingLevels: ['auto', 'minimal', 'high'],
    requiresSecret: 'Agentar_API_Key',
  },
  {
    id: 'openrouter/free',
    provider: 'openrouter',
    label: 'OpenRouter 免费路由（需密钥）',
    shortLabel: 'OR 免费',
    hint: '通过 Secrets OPENROUTER_API_KEY 自动路由开源免费模型',
    supportedThinkingLevels: ['auto'],
    requiresSecret: 'OPENROUTER_API_KEY',
  },
];

export const GEMINI_FREE_MODELS = new Set<string>(
  FREE_MODEL_OPTIONS.filter((m) => m.provider === 'gemini').map((m) => m.id)
);

export const OPENROUTER_MODELS = new Set<string>(
  FREE_MODEL_OPTIONS.filter((m) => m.provider === 'openrouter').map((m) => m.id)
);

export const AGENTAR_MODELS = new Set<string>(
  FREE_MODEL_OPTIONS.filter((m) => m.provider === 'agentar').map((m) => m.id)
);

export const ALLOWED_MODELS = new Set<string>(FREE_MODEL_OPTIONS.map((m) => m.id));

export const MODEL_THINKING_SUPPORT: Record<string, GeminiThinkingLevel[]> = Object.fromEntries(
  FREE_MODEL_OPTIONS.map((m) => [
    m.id,
    m.provider === 'gemini'
      ? (m.supportedThinkingLevels.filter((lv) => lv !== 'auto') as GeminiThinkingLevel[])
      : [],
  ])
);

export const MODEL_MAX_OUTPUT_TOKENS: Record<string, number> = Object.fromEntries(
  FREE_MODEL_OPTIONS.map((m) => [m.id, 65536])
);

export const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';
export const AGENTAR_ENDPOINT = 'https://maas-api.antdigital.com/v1/chat/completions';

export function getModelMeta(modelId: string): FreeModelMeta {
  return FREE_MODEL_OPTIONS.find((m) => m.id === modelId) || FREE_MODEL_OPTIONS[0];
}

export function normalizeThinkingLevel(
  modelId: string,
  level: ThinkingLevelOption | undefined
): ThinkingLevelOption {
  const safeLevel: ThinkingLevelOption =
    level === 'minimal' || level === 'low' || level === 'medium' || level === 'high'
      ? level
      : 'auto';
  const supported = getModelMeta(modelId).supportedThinkingLevels;
  if (supported.includes(safeLevel)) return safeLevel;
  if (safeLevel === 'minimal' && supported.includes('low')) return 'low';
  if (safeLevel === 'high' && supported.includes('medium')) return 'medium';
  if (safeLevel === 'high' && supported.includes('low')) return 'low';
  return 'auto';
}

export function isOpenRouterModel(modelId: string): boolean {
  return OPENROUTER_MODELS.has(modelId);
}

export function isAgentarModel(modelId: string): boolean {
  return AGENTAR_MODELS.has(modelId);
}

export function isOpenAICompatibleModel(modelId: string): boolean {
  return isOpenRouterModel(modelId) || isAgentarModel(modelId);
}

export function resolveModel(requested?: string, fallback = 'gemini-helium'): string {
  if (requested && ALLOWED_MODELS.has(requested)) return requested;
  return fallback;
}

/**
 * Maps legacy/preset Gemini model IDs to valid @google/genai text model IDs.
 * Note: 'gemini-3.8-flash' is preserved in UI/Firestore presets for backward
 * compatibility, while backend execution maps to valid text channel 'gemini-helium'
 * (only '-tts' variants exist in the 3.8-flash SDK lineup).
 */
export function resolveApiGeminiModel(chosenModel: string): { apiModel: string; aliasedFrom?: string } {
  if (chosenModel === 'gemini-3.8-flash') {
    return { apiModel: 'gemini-helium', aliasedFrom: 'gemini-3.8-flash' };
  }
  return { apiModel: chosenModel };
}

export function resolveThinkingLevel(
  modelId: string,
  requested?: unknown,
  autoPreferred: GeminiThinkingLevel = 'low'
): GeminiThinkingLevel | undefined {
  if (isOpenAICompatibleModel(modelId)) return undefined;
  const { apiModel } = resolveApiGeminiModel(modelId);
  const supported = MODEL_THINKING_SUPPORT[apiModel] || MODEL_THINKING_SUPPORT[modelId] || [];
  if (supported.length === 0) return undefined;

  const raw = typeof requested === 'string' ? requested.trim().toLowerCase() : 'auto';
  const target = !raw || raw === 'auto' ? autoPreferred : raw;

  if (supported.includes(target as GeminiThinkingLevel)) {
    return target as GeminiThinkingLevel;
  }
  if (target === 'minimal' && supported.includes('low')) return 'low';
  if (target === 'high' && supported.includes('medium')) return 'medium';
  if (target === 'high' && supported.includes('low')) return 'low';
  if (target === 'medium' && supported.includes('low')) return 'low';
  return supported[0];
}
