import { createDiagnosticError } from './errors.ts';

export interface TokenUsagePayload {
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
}

export interface FallbackNoticeInfo {
  fromModel: string;
  toModel: string;
  reason: string;
}

export interface TextStreamResult {
  finishReason?: string;
  truncated: boolean;
  emittedChars: number;
  actualModel?: string;
  fallbackInfo?: FallbackNoticeInfo;
}

export function parseOpenAICompatUsage(raw: unknown): TokenUsagePayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const u = raw as {
    prompt_tokens?: unknown;
    completion_tokens?: unknown;
    total_tokens?: unknown;
    completion_tokens_details?: { reasoning_tokens?: unknown };
  };
  const promptTokens = typeof u.prompt_tokens === 'number' ? u.prompt_tokens : undefined;
  const completionTokens = typeof u.completion_tokens === 'number' ? u.completion_tokens : undefined;
  const reasoningTokens =
    typeof u.completion_tokens_details?.reasoning_tokens === 'number'
      ? u.completion_tokens_details.reasoning_tokens
      : undefined;
  const totalTokens = typeof u.total_tokens === 'number' ? u.total_tokens : undefined;
  if (
    promptTokens === undefined &&
    completionTokens === undefined &&
    reasoningTokens === undefined &&
    totalTokens === undefined
  ) {
    return null;
  }
  return { promptTokens, completionTokens, reasoningTokens, totalTokens };
}

export function mergeUsagePayloads(list: Array<TokenUsagePayload | undefined>): TokenUsagePayload | undefined {
  let hasAny = false;
  let promptTokens = 0;
  let completionTokens = 0;
  let reasoningTokens = 0;
  let totalTokens = 0;
  for (const u of list) {
    if (!u) continue;
    hasAny = true;
    promptTokens += u.promptTokens || 0;
    completionTokens += u.completionTokens || 0;
    reasoningTokens += u.reasoningTokens || 0;
    totalTokens += u.totalTokens || ((u.promptTokens || 0) + (u.completionTokens || 0));
  }
  if (!hasAny) return undefined;
  return {
    ...(promptTokens > 0 ? { promptTokens } : {}),
    ...(completionTokens > 0 ? { completionTokens } : {}),
    ...(reasoningTokens > 0 ? { reasoningTokens } : {}),
    ...(totalTokens > 0 ? { totalTokens } : {}),
  };
}

export function repairTruncatedJson(src: string): string | null {
  const start = src.indexOf('{');
  if (start === -1) return null;
  let s = src.slice(start).trim();
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  let lastValidElementEnd = -1;

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '{' || ch === '[') {
      stack.push(ch);
    } else if (ch === '}' || ch === ']') {
      const top = stack[stack.length - 1];
      if ((ch === '}' && top === '{') || (ch === ']' && top === '[')) {
        stack.pop();
        if (stack.length >= 1) {
          lastValidElementEnd = i;
        }
        if (stack.length === 0) {
          return s.slice(0, i + 1);
        }
      }
    }
  }

  if (lastValidElementEnd > 0) {
    s = s.slice(0, lastValidElementEnd + 1);
  }
  s = s.replace(/,\s*$/, '');
  const rebuildStack: string[] = [];
  inString = false;
  escaped = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === '{' || ch === '[') rebuildStack.push(ch);
    else if (ch === '}' || ch === ']') rebuildStack.pop();
  }
  if (inString) s += '"';
  let suffix = '';
  for (let i = rebuildStack.length - 1; i >= 0; i--) {
    suffix += rebuildStack[i] === '{' ? '}' : ']';
  }
  return s + suffix;
}

export function safeJsonParse<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  const trimmed = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        // fall through to truncated repair
      }
    }
    const repaired = repairTruncatedJson(trimmed);
    if (repaired) {
      try {
        return JSON.parse(repaired) as T;
      } catch {
        // fall through to error
      }
    }
    throw createDiagnosticError({
      message: `模型返回的 JSON 格式解析失败或中途被截断（已收 ${trimmed.length} 字），请重试或切换推荐强模型继续。`,
      statusCode: 502,
      code: 'JSON_PARSE_ERROR',
      advice: '建议切换 DeepSeek V4 Pro / Qwen4 Max / Gemini 4 Hydrogen 从当前断点续跑。',
    });
  }
}
