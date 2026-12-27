import { GoogleGenAI } from '@google/genai';

export function getAvailableGeminiKeys(): Array<{ apiKey: string; source: string }> {
  const candidates: Array<{ name: string; value: string | undefined }> = [
    { name: 'Gemini01', value: process.env.Gemini01 },
    { name: 'GEMINI01', value: process.env.GEMINI01 },
    { name: 'GEMINI_API_KEY', value: process.env.GEMINI_API_KEY },
  ];
  const seen = new Set<string>();
  const out: Array<{ apiKey: string; source: string }> = [];
  for (const item of candidates) {
    const val = item.value?.trim();
    if (val && val !== 'MY_GEMINI_API_KEY' && !/no key selected/i.test(val) && !seen.has(val)) {
      seen.add(val);
      out.push({ apiKey: val, source: item.name });
    }
  }
  return out;
}

export function resolveServerApiKey(): { apiKey: string; source: string } | null {
  return getAvailableGeminiKeys()[0] || null;
}

export function resolveOpenRouterKey(): string | null {
  const val = process.env.OPENROUTER_API_KEY?.trim();
  if (!val || val === 'MY_OPENROUTER_API_KEY' || /no key selected/i.test(val)) {
    return null;
  }
  return val;
}

export function resolveAgentarKey(): string | null {
  const candidates = [process.env.Agentar_API_Key, process.env.AGENTAR_API_KEY];
  for (const raw of candidates) {
    const val = raw?.trim();
    if (val && val !== 'YOUR_API_KEY' && val !== 'MY_AGENTAR_API_KEY' && !/no key selected/i.test(val)) {
      return val;
    }
  }
  return null;
}

export function createGeminiClientForKey(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
      // Disable default 5-attempt SDK retry loop so 429/503 never multiply RPM/TPM/RPD usage.
      retryOptions: { attempts: 1 },
    },
  });
}

export function getClient(keyIndex = 0): GoogleGenAI {
  const keys = getAvailableGeminiKeys();
  const resolved = keys[keyIndex] || keys[0];
  if (!resolved) {
    throw Object.assign(
      new Error('未检测到有效的 GEMINI_API_KEY 或 Gemini01，请在 Settings > Secrets 面板配置或选择后再重试。'),
      { statusCode: 400 }
    );
  }
  return createGeminiClientForKey(resolved.apiKey);
}

export function getOpenRouterKeyOrThrow(): string {
  const key = resolveOpenRouterKey();
  if (!key) {
    throw Object.assign(
      new Error('未检测到有效的 OPENROUTER_API_KEY。请在 AI Studio 右上角 Settings > Secrets 中添加 OPENROUTER_API_KEY 后再使用 OpenRouter 免费路由模型。'),
      { statusCode: 400 }
    );
  }
  return key;
}

export function getAgentarKeyOrThrow(): string {
  const key = resolveAgentarKey();
  if (!key) {
    throw Object.assign(
      new Error('未检测到有效的 Agentar_API_Key。请在 AI Studio 右上角 Settings > Secrets 中配置 Agentar_API_Key 后再使用蚂蚁数科 MaaS 通道。'),
      { statusCode: 400 }
    );
  }
  return key;
}
