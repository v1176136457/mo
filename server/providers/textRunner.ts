import {
  AGENTAR_ENDPOINT,
  GEMINI_FREE_MODELS,
  MODEL_MAX_OUTPUT_TOKENS,
  OPENROUTER_ENDPOINT,
  isAgentarModel,
  isOpenAICompatibleModel,
  resolveApiGeminiModel,
  resolveModel,
  resolveThinkingLevel,
} from '../../src/shared/modelRegistry.ts';
import type { GeminiThinkingLevel } from '../../src/shared/modelRegistry.ts';
import {
  getAgentarKeyOrThrow,
  getAvailableGeminiKeys,
  getClient,
  getOpenRouterKeyOrThrow,
  resolveAgentarKey,
  resolveServerApiKey,
} from '../config/keys.ts';
import {
  createDiagnosticError,
  describeFailoverReason,
  extractOpenAICompatErrorText,
  isAutoFailoverEligibleError,
  isGeminiKeyAuthError,
  isMaxTokensRejectedError,
  isParamRejectedError,
  isTransientRetryableError,
  parseGeminiStreamErrorEvent,
  shouldDisableAgentarThinking,
  sleepWithAbort,
} from '../utils/errors.ts';
import { parseOpenAICompatUsage } from '../utils/json.ts';
import type {
  FallbackNoticeInfo,
  TextStreamResult,
  TokenUsagePayload,
} from '../utils/json.ts';

const agentarUnsupportedEnableThinking = new Set<string>();
const agentarUnsupportedStreamOptions = new Set<string>();
const modelMaxOutputOverride = new Map<string, number | null>();

export function resolveMaxOutputTokens(modelId: string): number | undefined {
  if (modelMaxOutputOverride.has(modelId)) {
    const ov = modelMaxOutputOverride.get(modelId);
    return typeof ov === 'number' && ov > 0 ? ov : undefined;
  }
  return MODEL_MAX_OUTPUT_TOKENS[modelId] ?? 65536;
}

export function stepDownMaxOutputTokens(
  modelId: string,
  current: number | undefined,
  detail: string
): number | null {
  if (!current) return null;
  const match = detail.match(/(?:max(?:imum)?|limit|range|<=|at most|exceeds?)\D{0,18}(\d{4,6})/i);
  if (match) {
    const parsedLimit = Number(match[1]);
    if (Number.isFinite(parsedLimit) && parsedLimit >= 1024 && parsedLimit < current) {
      modelMaxOutputOverride.set(modelId, parsedLimit);
      return parsedLimit;
    }
  }
  const lower = detail.toLowerCase();
  if (/unknown|unsupported|unexpected|unrecognized|not allowed|forbidden/.test(lower)) {
    modelMaxOutputOverride.set(modelId, null);
    return null;
  }
  const ladder = [32768, 16384, 8192];
  for (const next of ladder) {
    if (next < current) {
      modelMaxOutputOverride.set(modelId, next);
      return next;
    }
  }
  modelMaxOutputOverride.set(modelId, null);
  return null;
}

export function pickAutoFailoverCandidates(
  chosenModel: string,
  preferStructured = false,
  options?: { allowWeakFallback?: boolean; hasGemini?: boolean; hasAgentar?: boolean }
): string[] {
  const candidates: string[] = [];
  const hasGemini = options?.hasGemini ?? Boolean(resolveServerApiKey());
  const hasAgentar = options?.hasAgentar ?? Boolean(resolveAgentarKey());
  const allowWeakFallback = options?.allowWeakFallback ?? !preferStructured;

  if (GEMINI_FREE_MODELS.has(chosenModel)) {
    if (preferStructured) {
      // Structured reasoning / audits: only fail over to peer strong models first,
      // never silently downgrade to Flash Lite unless explicitly allowed.
      if (hasAgentar) {
        candidates.push('deepseek-v4-pro', 'qwen4-max');
      }
      if (
        hasGemini &&
        (chosenModel === 'gemini-4-hydrogen' || chosenModel === 'gemini-3.8-flash')
      ) {
        candidates.push('gemini-helium');
      }
      if (allowWeakFallback && chosenModel !== 'gemini-3.5-flash-lite' && hasGemini) {
        candidates.push('gemini-3.5-flash-lite');
      }
    } else {
      // Non-structured writing/chat: still prefer strong peer models before Flash Lite
      // when the user chose a flagship/reasoning Gemini model.
      if (hasAgentar && chosenModel !== 'gemini-3.5-flash-lite') {
        candidates.push('qwen4-max', 'deepseek-v4-pro');
      }
      if (allowWeakFallback && chosenModel !== 'gemini-3.5-flash-lite' && hasGemini) {
        candidates.push('gemini-3.5-flash-lite');
      }
      if (!hasAgentar && !allowWeakFallback && chosenModel === 'gemini-4-hydrogen' && hasGemini) {
        candidates.push('gemini-helium');
      }
    }
  }
  return Array.from(new Set(candidates.filter((id) => id !== chosenModel)));
}

export interface RunTextCompletionOptions {
  model?: string;
  defaultModel?: string;
  thinkingLevel?: unknown;
  autoThinking?: GeminiThinkingLevel;
  input: string;
  systemInstruction?: string;
  abortSignal?: AbortSignal;
  timeoutMs?: number;
  firstTokenTimeoutMs?: number;
  maxOutputTokens?: number;
  disableRetry?: boolean;
  disableFailover?: boolean;
  allowWeakFallback?: boolean;
  onProgress?: (info: { phase: 'thinking' | 'text'; chars: number; preview?: string }) => void;
  onFallback?: (info: FallbackNoticeInfo) => void;
  jsonSchema?: {
    name?: string;
    schema: Record<string, unknown>;
  };
}

export async function runTextCompletionWithMeta(
  opts: RunTextCompletionOptions
): Promise<{
  text: string;
  usage?: TokenUsagePayload;
  actualModel: string;
  fallbackInfo?: FallbackNoticeInfo;
}> {
  const requestedModel = resolveModel(opts.model, opts.defaultModel || 'gemini-helium');

  const executeForModel = async (
    chosenModel: string,
    overrideThinking?: unknown,
    overrideTotalTimeoutMs?: number,
    overrideFirstTokenMs?: number
  ): Promise<{ text: string; usage?: TokenUsagePayload }> => {
    const effectiveThinkingReq = overrideThinking !== undefined ? overrideThinking : opts.thinkingLevel;

    if (isOpenAICompatibleModel(chosenModel)) {
      const provider = isAgentarModel(chosenModel) ? 'agentar' : 'openrouter';
      const providerLabel = provider === 'agentar' ? 'Agentar' : 'OpenRouter';
      const apiKey = provider === 'agentar' ? getAgentarKeyOrThrow() : getOpenRouterKeyOrThrow();
      const endpoint = provider === 'agentar' ? AGENTAR_ENDPOINT : OPENROUTER_ENDPOINT;
      const disableThinking = provider === 'agentar' && shouldDisableAgentarThinking(effectiveThinkingReq);

      const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
      const schemaFieldsNote = opts.jsonSchema
        ? `\n请严格只输出一个合法 JSON 对象，字段结构必须符合：\n${JSON.stringify(opts.jsonSchema.schema)}\n不要附加任何 Markdown 代码块解释或多余文字。`
        : '';

      if (opts.systemInstruction || schemaFieldsNote) {
        messages.push({
          role: 'system',
          content: `${opts.systemInstruction || ''}${schemaFieldsNote}`.trim(),
        });
      }
      messages.push({ role: 'user', content: opts.input });

      let sendEnableThinking =
        provider === 'agentar' && !agentarUnsupportedEnableThinking.has(chosenModel);
      let sendStreamOptions =
        provider === 'agentar' && !agentarUnsupportedStreamOptions.has(chosenModel);
      let maxTokensToSend = opts.maxOutputTokens ?? resolveMaxOutputTokens(chosenModel);

      const startedAt = Date.now();
      let firstTokenMs: number | undefined;
      let thinkingChars = 0;
      let emittedTextChars = 0;
      let lastProgressAt = 0;
      let timeoutReason: 'FIRST_TOKEN_TIMEOUT' | 'IDLE_TIMEOUT' | 'TOTAL_TIMEOUT' | null = null;
      let capturedUsage: TokenUsagePayload | undefined;

      const TOTAL_CEILING_MS = overrideTotalTimeoutMs ?? opts.timeoutMs ?? 240000;
      const FIRST_TOKEN_MS = Math.min(
        TOTAL_CEILING_MS,
        overrideFirstTokenMs ?? opts.firstTokenTimeoutMs ?? 100000
      );
      const IDLE_TIMEOUT_MS = Math.min(TOTAL_CEILING_MS, 95000);

      const controller = new AbortController();
      const onExternalAbort = () => controller.abort();
      opts.abortSignal?.addEventListener('abort', onExternalAbort, { once: true });
      if (opts.abortSignal?.aborted) controller.abort();

      let idleTimer: ReturnType<typeof setTimeout> | null = null;
      const totalTimer = setTimeout(() => {
        timeoutReason = 'TOTAL_TIMEOUT';
        controller.abort();
      }, TOTAL_CEILING_MS);

      const clearIdle = () => {
        if (idleTimer) {
          clearTimeout(idleTimer);
          idleTimer = null;
        }
      };

      const armIdle = () => {
        clearIdle();
        const waitMs = firstTokenMs === undefined ? FIRST_TOKEN_MS : IDLE_TIMEOUT_MS;
        const reason = firstTokenMs === undefined ? 'FIRST_TOKEN_TIMEOUT' : 'IDLE_TIMEOUT';
        idleTimer = setTimeout(() => {
          timeoutReason = reason;
          controller.abort();
        }, waitMs);
      };

      const notifyProgress = (phase: 'thinking' | 'text', chars: number) => {
        const now = Date.now();
        if (lastProgressAt === 0 || now - lastProgressAt >= 900) {
          lastProgressAt = now;
          opts.onProgress?.({ phase, chars });
        }
      };

      const throwIfTimedOut = () => {
        if (!timeoutReason) return;
        const sec = Math.round(
          (timeoutReason === 'FIRST_TOKEN_TIMEOUT'
            ? FIRST_TOKEN_MS
            : timeoutReason === 'IDLE_TIMEOUT'
              ? IDLE_TIMEOUT_MS
              : TOTAL_CEILING_MS) / 1000
        );
        throw createDiagnosticError({
          message: `${providerLabel}（${chosenModel}）在 ${sec} 秒内未完成流式输出（${timeoutReason}），已保留断点止损。`,
          statusCode: 504,
          code: timeoutReason,
          advice: '建议切换其他推荐强模型接力完成剩余批次，或保持「直出（默认省额）」重试。',
          provider,
          thinkingDisabled: disableThinking,
          firstTokenMs,
        });
      };

      try {
        armIdle();
        let response: Response | null = null;
        for (let attempt = 0; attempt < 5; attempt++) {
          const body: Record<string, unknown> = {
            model: chosenModel,
            messages,
            stream: true,
          };
          if (maxTokensToSend) body.max_tokens = maxTokensToSend;
          if (sendEnableThinking) body.enable_thinking = !disableThinking;
          if (sendStreamOptions) body.stream_options = { include_usage: true };
          if (opts.jsonSchema && provider === 'openrouter') {
            body.response_format = { type: 'json_object' };
          }

          const resTry = await fetch(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              ...(provider === 'openrouter' ? { 'X-Title': 'Moshu Studio' } : {}),
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          });

          if (resTry.ok && resTry.body) {
            response = resTry;
            break;
          }

          const errText = await resTry.text().catch(() => '');
          const detail = extractOpenAICompatErrorText(errText);
          let retried = false;
          if (attempt < 4 && (resTry.status === 400 || resTry.status === 422)) {
            if (sendEnableThinking && isParamRejectedError(detail, 'enable_thinking')) {
              agentarUnsupportedEnableThinking.add(chosenModel);
              sendEnableThinking = false;
              retried = true;
            }
            if (sendStreamOptions && isParamRejectedError(detail, 'stream_options')) {
              agentarUnsupportedStreamOptions.add(chosenModel);
              sendStreamOptions = false;
              retried = true;
            }
            if (maxTokensToSend && isMaxTokensRejectedError(detail)) {
              maxTokensToSend = stepDownMaxOutputTokens(chosenModel, maxTokensToSend, detail) ?? undefined;
              retried = true;
            }
          }
          if (retried) continue;

          throw Object.assign(
            new Error(`${providerLabel} 上游错误（${resTry.status}）：${detail}`),
            { statusCode: resTry.status, provider, thinkingDisabled: disableThinking, firstTokenMs }
          );
        }

        if (!response || !response.body) {
          throw Object.assign(new Error(`${providerLabel} 未返回有效流式响应体。`), {
            statusCode: 502,
            provider,
            thinkingDisabled: disableThinking,
          });
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        let insideThink = false;
        let thinkCarry = '';
        const textChunks: string[] = [];

        const appendBody = (chunk: string) => {
          if (!chunk) return;
          if (firstTokenMs === undefined) firstTokenMs = Date.now() - startedAt;
          emittedTextChars += chunk.length;
          textChunks.push(chunk);
          armIdle();
          notifyProgress('text', emittedTextChars);
        };

        const appendFiltered = (rawDelta: string) => {
          let text = thinkCarry + rawDelta;
          thinkCarry = '';
          let out = '';

          while (text.length > 0) {
            if (insideThink) {
              const endIdx = text.indexOf('</think>');
              if (endIdx !== -1) {
                const hidden = text.slice(0, endIdx);
                if (hidden) {
                  thinkingChars += hidden.length;
                  armIdle();
                  notifyProgress('thinking', thinkingChars);
                }
                insideThink = false;
                text = text.slice(endIdx + 8).replace(/^\s*\n?/, '');
                continue;
              }
              const lastOpen = text.lastIndexOf('<');
              if (lastOpen !== -1 && '</think>'.startsWith(text.slice(lastOpen))) {
                const hidden = text.slice(0, lastOpen);
                if (hidden) {
                  thinkingChars += hidden.length;
                  armIdle();
                  notifyProgress('thinking', thinkingChars);
                }
                thinkCarry = text.slice(lastOpen);
              } else {
                thinkingChars += text.length;
                armIdle();
                notifyProgress('thinking', thinkingChars);
              }
              text = '';
            } else {
              const startIdx = text.indexOf('<think>');
              if (startIdx !== -1) {
                out += text.slice(0, startIdx);
                insideThink = true;
                text = text.slice(startIdx + 7);
                continue;
              }
              const lastOpen = text.lastIndexOf('<');
              if (lastOpen !== -1 && '<think>'.startsWith(text.slice(lastOpen))) {
                out += text.slice(0, lastOpen);
                thinkCarry = text.slice(lastOpen);
                text = '';
              } else {
                out += text;
                text = '';
              }
            }
          }
          if (out.length > 0) appendBody(out);
        };

        while (!opts.abortSignal?.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const payloadStr = line.slice(5).trim();
            if (!payloadStr || payloadStr === '[DONE]') continue;
            try {
              const parsed = JSON.parse(payloadStr) as {
                choices?: Array<{ delta?: { content?: string; reasoning_content?: string } }>;
                usage?: unknown;
                error?: { message?: string };
              };
              if (parsed.error?.message) {
                throw Object.assign(
                  new Error(`${providerLabel} 流式错误：${parsed.error.message}`),
                  { statusCode: 502, provider, thinkingDisabled: disableThinking, firstTokenMs }
                );
              }
              const usage = parseOpenAICompatUsage(parsed.usage);
              if (usage) capturedUsage = usage;
              const reasoningChunk = parsed.choices?.[0]?.delta?.reasoning_content;
              if (typeof reasoningChunk === 'string' && reasoningChunk.length > 0) {
                thinkingChars += reasoningChunk.length;
                armIdle();
                notifyProgress('thinking', thinkingChars);
              }
              const chunk = parsed.choices?.[0]?.delta?.content;
              if (typeof chunk === 'string' && chunk.length > 0) {
                appendFiltered(chunk);
              }
            } catch (innerErr) {
              if (innerErr instanceof Error && /(?:OpenRouter|Agentar) 流式错误/.test(innerErr.message)) {
                throw innerErr;
              }
            }
          }
        }

        if (!insideThink && thinkCarry.length > 0) {
          appendBody(thinkCarry);
        }
        throwIfTimedOut();
        const combined = textChunks.join('').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
        return { text: combined, usage: capturedUsage };
      } catch (err) {
        throwIfTimedOut();
        throw err;
      } finally {
        clearIdle();
        clearTimeout(totalTimer);
        opts.abortSignal?.removeEventListener('abort', onExternalAbort);
      }
    }

    // Gemini Interactions API (stream-collected with fallback output_text & idle/first-token watchdog)
    const { apiModel } = resolveApiGeminiModel(chosenModel);
    const thinking = resolveThinkingLevel(apiModel, effectiveThinkingReq, opts.autoThinking || 'low');
    const TOTAL_CEILING_MS = overrideTotalTimeoutMs ?? opts.timeoutMs ?? 240000;
    const defaultFirstToken =
      !opts.disableFailover && apiModel !== 'gemini-3.5-flash-lite'
        ? thinking === 'high' || thinking === 'medium'
          ? 55000
          : 40000
        : 90000;
    const FIRST_TOKEN_MS = Math.min(
      TOTAL_CEILING_MS,
      overrideFirstTokenMs ?? opts.firstTokenTimeoutMs ?? defaultFirstToken
    );
    const IDLE_TIMEOUT_MS = Math.min(TOTAL_CEILING_MS, 95000);

    const runWithGeminiKey = async (keyIndex: number): Promise<{ text: string; usage?: TokenUsagePayload }> => {
      const ai = getClient(keyIndex);
      const startedAt = Date.now();
      let geminiMaxOut = opts.maxOutputTokens ?? resolveMaxOutputTokens(apiModel);
      let firstTokenMs: number | undefined;
      let emittedTextChars = 0;
      let thinkingChars = 0;
      let lastProgressAt = 0;
      let capturedUsage: TokenUsagePayload | undefined;
      const textChunks: string[] = [];

      const reqAbortCtrl = new AbortController();
      const onExternalAbort = () => reqAbortCtrl.abort();
      opts.abortSignal?.addEventListener('abort', onExternalAbort, { once: true });
      if (opts.abortSignal?.aborted) reqAbortCtrl.abort();

      const notifyProgress = (phase: 'thinking' | 'text', chars: number, preview?: string) => {
        const now = Date.now();
        if (lastProgressAt === 0 || now - lastProgressAt >= 800) {
          lastProgressAt = now;
          opts.onProgress?.(preview ? { phase, chars, preview } : { phase, chars });
        }
      };

      const raceWithTimeout = <T,>(
        promise: Promise<T>,
        waitMs: number,
        code: 'FIRST_TOKEN_TIMEOUT' | 'IDLE_TIMEOUT' | 'TOTAL_TIMEOUT'
      ): Promise<T> => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        let onAbort: (() => void) | null = null;
        return Promise.race([
          promise,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              reqAbortCtrl.abort();
              reject(
                createDiagnosticError({
                  message: `Gemini（${chosenModel}）在 ${Math.round(waitMs / 1000)} 秒内未返回进度（${code}），已保留断点止损。`,
                  statusCode: 504,
                  code,
                  advice: '当前 Gemini 模型可能处于高峰拥堵；系统可自动降级至 Gemini 3.5 Flash Lite 或切换强模型继续。',
                  provider: 'gemini',
                  firstTokenMs,
                })
              );
            }, waitMs);
            if (opts.abortSignal) {
              if (opts.abortSignal.aborted) {
                reject(Object.assign(new Error('请求已取消'), { name: 'AbortError' }));
                return;
              }
              onAbort = () => reject(Object.assign(new Error('请求已取消'), { name: 'AbortError' }));
              opts.abortSignal.addEventListener('abort', onAbort, { once: true });
            }
          }),
        ]).finally(() => {
          if (timer) clearTimeout(timer);
          if (onAbort && opts.abortSignal) {
            opts.abortSignal.removeEventListener('abort', onAbort);
          }
        });
      };

      const remainingTotalMs = () => Math.max(1000, TOTAL_CEILING_MS - (Date.now() - startedAt));

      const createGeminiStream = (stepTimeoutMs: number) => {
        const genConfig: Record<string, unknown> = {};
        if (thinking) genConfig.thinking_level = thinking;
        if (geminiMaxOut) genConfig.max_output_tokens = geminiMaxOut;
        return ai.interactions.create(
          {
            model: apiModel,
            input: opts.input,
            ...(opts.systemInstruction ? { system_instruction: opts.systemInstruction } : {}),
            stream: true,
            store: false,
            ...(opts.disableFailover || opts.disableRetry ? { automatic_continuation: false } : {}),
            ...(Object.keys(genConfig).length > 0 ? { generation_config: genConfig } : {}),
            ...(opts.jsonSchema
              ? {
                  response_format: {
                    type: 'text',
                    mime_type: 'application/json',
                    schema: opts.jsonSchema.schema,
                  },
                }
              : {}),
          },
          {
            timeout_ms: stepTimeoutMs,
            signal: reqAbortCtrl.signal,
            fetchOptions: { signal: reqAbortCtrl.signal },
            retries: { strategy: 'none' },
          }
        );
      };

      let stream: unknown;
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const openTimeout = Math.min(FIRST_TOKEN_MS, remainingTotalMs());
            stream = await raceWithTimeout(
              createGeminiStream(openTimeout),
              openTimeout,
              'FIRST_TOKEN_TIMEOUT'
            );
            break;
          } catch (err) {
            const detail = err instanceof Error ? err.message : String(err);
            if (attempt < 2 && geminiMaxOut && isMaxTokensRejectedError(detail)) {
              geminiMaxOut = stepDownMaxOutputTokens(apiModel, geminiMaxOut, detail) ?? undefined;
              continue;
            }
            throw err;
          }
        }

        const iterator = (stream as AsyncIterable<Record<string, unknown>>)[Symbol.asyncIterator]();
        let finalOutputText = '';
        try {
          while (!opts.abortSignal?.aborted) {
            const elapsed = Date.now() - startedAt;
            if (elapsed >= TOTAL_CEILING_MS) {
              reqAbortCtrl.abort();
              throw createDiagnosticError({
                message: `Gemini（${chosenModel}）总耗时超过 ${Math.round(TOTAL_CEILING_MS / 1000)} 秒上限，已自动中止止损。`,
                statusCode: 504,
                code: 'TOTAL_TIMEOUT',
                advice: '建议切换 Gemini 3.5 Flash Lite 或推荐强模型从当前断点继续剩余批次。',
                provider: 'gemini',
                firstTokenMs,
              });
            }
            const hasStreamActivity = firstTokenMs !== undefined || thinkingChars > 0;
            const stepTimeout = !hasStreamActivity
              ? Math.min(FIRST_TOKEN_MS, remainingTotalMs())
              : Math.min(IDLE_TIMEOUT_MS, remainingTotalMs());
            const stepCode = !hasStreamActivity ? 'FIRST_TOKEN_TIMEOUT' : 'IDLE_TIMEOUT';
            const { value: ev, done } = await raceWithTimeout(iterator.next(), stepTimeout, stepCode);
            if (done || !ev) break;

            const streamErr = parseGeminiStreamErrorEvent(ev, chosenModel);
            if (streamErr) {
              throw streamErr;
            }

            const eventType = typeof ev.event_type === 'string' ? ev.event_type : '';
            const delta = (ev.delta && typeof ev.delta === 'object' ? ev.delta : null) as Record<string, unknown> | null;

            if (eventType === 'step.delta' && delta) {
              if (delta.type === 'text' && typeof delta.text === 'string' && delta.text.length > 0) {
                if (firstTokenMs === undefined) firstTokenMs = Date.now() - startedAt;
                emittedTextChars += delta.text.length;
                textChunks.push(delta.text);
                const tail = textChunks.slice(-4).join('').slice(-140);
                notifyProgress('text', emittedTextChars, tail);
              } else if (delta.type === 'thought' || delta.type === 'thought_summary') {
                let tLen = 0;
                if (typeof delta.text === 'string') tLen = delta.text.length;
                else if (Array.isArray(delta.summary)) {
                  tLen = delta.summary.reduce(
                    (acc, b) =>
                      acc +
                      (b && typeof b === 'object' && typeof (b as { text?: unknown }).text === 'string'
                        ? (b as { text: string }).text.length
                        : 0),
                    0
                  );
                }
                if (tLen > 0) {
                  thinkingChars += tLen;
                  notifyProgress('thinking', thinkingChars);
                }
              }
            } else if (eventType === 'interaction.completed') {
              const interaction = (ev.interaction && typeof ev.interaction === 'object'
                ? ev.interaction
                : null) as Record<string, unknown> | null;
              if (interaction && typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
                finalOutputText = interaction.output_text;
              }
              const iUsageRaw = (interaction?.usage && typeof interaction.usage === 'object'
                ? interaction.usage
                : null) as {
                total_input_tokens?: number;
                total_output_tokens?: number;
                total_thought_tokens?: number;
                total_tokens?: number;
              } | null;
              if (iUsageRaw) {
                capturedUsage = {
                  promptTokens: iUsageRaw.total_input_tokens,
                  completionTokens: iUsageRaw.total_output_tokens,
                  reasoningTokens: iUsageRaw.total_thought_tokens,
                  totalTokens: iUsageRaw.total_tokens,
                };
              }
            }
          }
        } finally {
          if ((opts.abortSignal?.aborted || reqAbortCtrl.signal.aborted) && typeof iterator.return === 'function') {
            iterator.return().catch(() => {});
          }
        }

        const joined = textChunks.join('').trim() || finalOutputText.trim();
        if (!joined && !opts.abortSignal?.aborted) {
          throw createDiagnosticError({
            message: `Gemini（${chosenModel}）流已结束但未返回任何有效内容${thinkingChars > 0 ? `（仅产生 ${thinkingChars} 思考字）` : ''}。`,
            statusCode: 502,
            code: 'EMPTY_OUTPUT',
            advice: '建议切换 Gemini 3.5 Flash Lite 或 Agentar 推荐模型重试。',
            provider: 'gemini',
            firstTokenMs,
          });
        }
        return { text: joined, usage: capturedUsage };
      } finally {
        opts.abortSignal?.removeEventListener('abort', onExternalAbort);
      }
    };

    const availableKeys = getAvailableGeminiKeys();
    try {
      return await runWithGeminiKey(0);
    } catch (err) {
      if (availableKeys.length > 1 && isGeminiKeyAuthError(err) && !opts.abortSignal?.aborted) {
        return await runWithGeminiKey(1);
      }
      throw err;
    }
  };

  const runWithOptionalRetry = async (): Promise<{ text: string; usage?: TokenUsagePayload }> => {
    try {
      return await executeForModel(requestedModel);
    } catch (err) {
      if (opts.disableRetry || opts.abortSignal?.aborted || !isTransientRetryableError(err)) {
        throw err;
      }
      const isGemini503 = GEMINI_FREE_MODELS.has(requestedModel) && !opts.disableFailover;
      if (isGemini503) {
        throw err;
      }
      await sleepWithAbort(1200, opts.abortSignal);
      return await executeForModel(requestedModel);
    }
  };

  try {
    const primaryRes = await runWithOptionalRetry();
    return { ...primaryRes, actualModel: requestedModel };
  } catch (primaryErr) {
    if (opts.disableFailover || opts.abortSignal?.aborted || !isAutoFailoverEligibleError(primaryErr)) {
      throw primaryErr;
    }

    const candidates = pickAutoFailoverCandidates(requestedModel, Boolean(opts.jsonSchema), {
      allowWeakFallback: opts.allowWeakFallback,
    });
    if (candidates.length === 0) {
      throw primaryErr;
    }

    const reason = describeFailoverReason(primaryErr);
    let lastErr: unknown = primaryErr;

    for (const fallbackModel of candidates) {
      if (opts.abortSignal?.aborted) break;
      try {
        const fbThinking = fallbackModel === 'gemini-3.5-flash-lite' ? 'low' : 'auto';
        const fbRes = await executeForModel(fallbackModel, fbThinking, opts.timeoutMs ?? 180000, 45000);
        const fallbackInfo: FallbackNoticeInfo = {
          fromModel: requestedModel,
          toModel: fallbackModel,
          reason,
        };
        opts.onFallback?.(fallbackInfo);
        return {
          ...fbRes,
          actualModel: fallbackModel,
          fallbackInfo,
        };
      } catch (fbErr) {
        lastErr = fbErr;
      }
    }

    throw lastErr;
  }
}

export async function runTextCompletion(opts: RunTextCompletionOptions): Promise<string> {
  const res = await runTextCompletionWithMeta(opts);
  return res.text;
}

export interface RunTextStreamOptions {
  model?: string;
  defaultModel?: string;
  thinkingLevel?: unknown;
  autoThinking?: GeminiThinkingLevel;
  input: string;
  systemInstruction?: string;
  isClosed: () => boolean;
  abortSignal?: AbortSignal;
  disableFailover?: boolean;
  allowWeakFallback?: boolean;
  onDelta: (text: string) => void;
  onThinking?: (info: { chars: number; preview?: string }) => void;
  onUsage?: (usage: TokenUsagePayload) => void;
  onFallback?: (info: FallbackNoticeInfo) => void;
}

export async function runTextStream(opts: RunTextStreamOptions): Promise<TextStreamResult> {
  const requestedModel = resolveModel(opts.model, opts.defaultModel || 'gemini-helium');

  let hasEmittedBody = false;
  const emitDeltaTracked = (text: string) => {
    if (!text) return;
    hasEmittedBody = true;
    opts.onDelta(text);
  };

  const executeStreamForModel = async (
    chosenModel: string,
    overrideThinking?: unknown
  ): Promise<TextStreamResult> => {
    const effectiveThinkingReq = overrideThinking !== undefined ? overrideThinking : opts.thinkingLevel;

    if (isOpenAICompatibleModel(chosenModel)) {
      const provider = isAgentarModel(chosenModel) ? 'agentar' : 'openrouter';
      const providerLabel = provider === 'agentar' ? 'Agentar' : 'OpenRouter';
      const apiKey = provider === 'agentar' ? getAgentarKeyOrThrow() : getOpenRouterKeyOrThrow();
      const endpoint = provider === 'agentar' ? AGENTAR_ENDPOINT : OPENROUTER_ENDPOINT;
      const disableThinking = provider === 'agentar' && shouldDisableAgentarThinking(effectiveThinkingReq);

      const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
      if (opts.systemInstruction) {
        messages.push({ role: 'system', content: opts.systemInstruction });
      }
      messages.push({ role: 'user', content: opts.input });

      const startedAt = Date.now();
      let firstTokenMs: number | undefined;
      let thinkingChars = 0;
      let thinkingPreview = '';
      let lastThinkingEmitAt = 0;
      let timeoutReason: 'FIRST_TOKEN_TIMEOUT' | 'IDLE_TIMEOUT' | 'TOTAL_TIMEOUT' | null = null;

      const controller = new AbortController();
      const onExternalAbort = () => controller.abort();
      opts.abortSignal?.addEventListener('abort', onExternalAbort, { once: true });
      if (opts.abortSignal?.aborted) controller.abort();

      const FIRST_TOKEN_MS = 90000;
      const IDLE_THINKING_MS = 90000;
      const TOTAL_CEILING_MS = 360000;

      let idleTimer: ReturnType<typeof setTimeout> | null = null;
      const totalTimer = setTimeout(() => {
        timeoutReason = 'TOTAL_TIMEOUT';
        controller.abort();
      }, TOTAL_CEILING_MS);

      const clearIdleTimer = () => {
        if (idleTimer) {
          clearTimeout(idleTimer);
          idleTimer = null;
        }
      };

      const armIdleTimer = () => {
        clearIdleTimer();
        const waitMs = disableThinking ? FIRST_TOKEN_MS : IDLE_THINKING_MS;
        const reason = firstTokenMs === undefined && disableThinking ? 'FIRST_TOKEN_TIMEOUT' : 'IDLE_TIMEOUT';
        idleTimer = setTimeout(() => {
          timeoutReason = reason;
          controller.abort();
        }, waitMs);
      };

      const emitThinkingProgress = (chunkText: string) => {
        if (!chunkText) return;
        thinkingChars += chunkText.length;
        thinkingPreview = `${thinkingPreview}${chunkText}`.replace(/\s+/g, ' ').slice(-80);
        const now = Date.now();
        if (lastThinkingEmitAt === 0 || now - lastThinkingEmitAt >= 700) {
          lastThinkingEmitAt = now;
          opts.onThinking?.({ chars: thinkingChars, preview: thinkingPreview });
        }
        if (!disableThinking || firstTokenMs !== undefined) {
          armIdleTimer();
        }
      };

      const throwIfTimedOut = () => {
        if (!timeoutReason) return;
        if (timeoutReason === 'FIRST_TOKEN_TIMEOUT') {
          throw createDiagnosticError({
            message: `${providerLabel}（${chosenModel}）在 ${Math.round(FIRST_TOKEN_MS / 1000)} 秒内未返回任何正文首字，已自动熔断止损。`,
            statusCode: 504,
            code: 'FIRST_TOKEN_TIMEOUT',
            advice: disableThinking
              ? '当前已默认关闭思考直出；上游可能处于拥堵或忽略了关闭参数，建议切换 DeepSeek V4 Pro / Qwen4 Max / Ling 3.2 Air 或稍后再试。'
              : '建议切换为「直出（默认省额）」模式后重试，避免长时间等待消耗 Token。',
            provider,
            thinkingDisabled: disableThinking,
            firstTokenMs,
          });
        }
        if (timeoutReason === 'IDLE_TIMEOUT') {
          throw createDiagnosticError({
            message: `${providerLabel}（${chosenModel}）连续 ${Math.round(IDLE_THINKING_MS / 1000)} 秒无新输出，已自动熔断止损（已接收 ${thinkingChars} 思考字）。`,
            statusCode: 504,
            code: 'IDLE_TIMEOUT',
            advice: '模型长时间停留在隐式思考或上游卡顿；建议保持「直出（默认省额）」或切换更快的模型。',
            provider,
            thinkingDisabled: disableThinking,
            firstTokenMs,
          });
        }
        throw createDiagnosticError({
          message: `${providerLabel}（${chosenModel}）总耗时超过 ${Math.round(TOTAL_CEILING_MS / 1000)} 秒上限，已自动中止以防止持续扣费。`,
          statusCode: 504,
          code: 'TOTAL_TIMEOUT',
          advice: '可缩短单次任务字数、拆分批量细纲，或改用速度更快的模型分批执行。',
          provider,
          thinkingDisabled: disableThinking,
          firstTokenMs,
        });
      };

      let sendEnableThinking =
        provider === 'agentar' && !agentarUnsupportedEnableThinking.has(chosenModel);
      let sendStreamOptions =
        provider === 'agentar' && !agentarUnsupportedStreamOptions.has(chosenModel);
      let maxTokensToSend = resolveMaxOutputTokens(chosenModel);
      let openAiFinishReason: string | undefined;
      let openAiEmittedChars = 0;

      try {
        armIdleTimer();
        let response: Response | null = null;
        for (let attempt = 0; attempt < 5; attempt++) {
          const body: Record<string, unknown> = {
            model: chosenModel,
            messages,
            stream: true,
          };
          if (maxTokensToSend) body.max_tokens = maxTokensToSend;
          if (sendEnableThinking) body.enable_thinking = !disableThinking;
          if (sendStreamOptions) body.stream_options = { include_usage: true };

          const resTry = await fetch(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              ...(provider === 'openrouter' ? { 'X-Title': 'Moshu Studio' } : {}),
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          });

          if (resTry.ok && resTry.body) {
            response = resTry;
            break;
          }

          const errText = await resTry.text().catch(() => '');
          const detail = extractOpenAICompatErrorText(errText);
          let retried = false;
          if (attempt < 4 && (resTry.status === 400 || resTry.status === 422)) {
            if (sendEnableThinking && isParamRejectedError(detail, 'enable_thinking')) {
              agentarUnsupportedEnableThinking.add(chosenModel);
              sendEnableThinking = false;
              retried = true;
            }
            if (sendStreamOptions && isParamRejectedError(detail, 'stream_options')) {
              agentarUnsupportedStreamOptions.add(chosenModel);
              sendStreamOptions = false;
              retried = true;
            }
            if (maxTokensToSend && isMaxTokensRejectedError(detail)) {
              maxTokensToSend = stepDownMaxOutputTokens(chosenModel, maxTokensToSend, detail) ?? undefined;
              retried = true;
            }
          }
          if (retried) continue;

          throw Object.assign(
            new Error(`${providerLabel} 上游错误（${resTry.status}）：${detail}`),
            { statusCode: resTry.status, provider, thinkingDisabled: disableThinking, firstTokenMs }
          );
        }

        if (!response || !response.body) {
          throw Object.assign(new Error(`${providerLabel} 未返回有效流式响应体。`), {
            statusCode: 502,
            provider,
            thinkingDisabled: disableThinking,
          });
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        let insideThink = false;
        let thinkCarry = '';

        const emitBodyDelta = (out: string) => {
          if (!out) return;
          if (firstTokenMs === undefined) {
            firstTokenMs = Date.now() - startedAt;
          }
          openAiEmittedChars += out.length;
          armIdleTimer();
          emitDeltaTracked(out);
        };

        const emitFilteredDelta = (rawDelta: string) => {
          let text = thinkCarry + rawDelta;
          thinkCarry = '';
          let out = '';

          while (text.length > 0) {
            if (insideThink) {
              const endIdx = text.indexOf('</think>');
              if (endIdx !== -1) {
                const hiddenPiece = text.slice(0, endIdx);
                if (hiddenPiece) emitThinkingProgress(hiddenPiece);
                insideThink = false;
                text = text.slice(endIdx + 8).replace(/^\s*\n?/, '');
                continue;
              }
              const lastOpen = text.lastIndexOf('<');
              if (lastOpen !== -1 && '</think>'.startsWith(text.slice(lastOpen))) {
                const hiddenPiece = text.slice(0, lastOpen);
                if (hiddenPiece) emitThinkingProgress(hiddenPiece);
                thinkCarry = text.slice(lastOpen);
              } else {
                emitThinkingProgress(text);
              }
              text = '';
            } else {
              const startIdx = text.indexOf('<think>');
              if (startIdx !== -1) {
                out += text.slice(0, startIdx);
                insideThink = true;
                text = text.slice(startIdx + 7);
                continue;
              }
              const lastOpen = text.lastIndexOf('<');
              if (lastOpen !== -1 && '<think>'.startsWith(text.slice(lastOpen))) {
                out += text.slice(0, lastOpen);
                thinkCarry = text.slice(lastOpen);
                text = '';
              } else {
                out += text;
                text = '';
              }
            }
          }

          if (out.length > 0) {
            emitBodyDelta(out);
          }
        };

        while (!opts.isClosed()) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line.startsWith('data:')) continue;
            const payloadStr = line.slice(5).trim();
            if (!payloadStr || payloadStr === '[DONE]') continue;
            try {
              const parsed = JSON.parse(payloadStr) as {
                choices?: Array<{
                  finish_reason?: string | null;
                  delta?: { content?: string; reasoning_content?: string };
                }>;
                usage?: unknown;
                error?: { message?: string };
              };
              if (parsed.error?.message) {
                throw Object.assign(
                  new Error(`${providerLabel} 流式错误：${parsed.error.message}`),
                  { statusCode: 502, provider, thinkingDisabled: disableThinking, firstTokenMs }
                );
              }
              const chunkFinish = parsed.choices?.[0]?.finish_reason;
              if (typeof chunkFinish === 'string' && chunkFinish.trim()) {
                openAiFinishReason = chunkFinish.trim();
              }
              const usage = parseOpenAICompatUsage(parsed.usage);
              if (usage) {
                opts.onUsage?.(usage);
              }
              const reasoningChunk = parsed.choices?.[0]?.delta?.reasoning_content;
              if (typeof reasoningChunk === 'string' && reasoningChunk.length > 0) {
                emitThinkingProgress(reasoningChunk);
              }
              const chunk = parsed.choices?.[0]?.delta?.content;
              if (typeof chunk === 'string' && chunk.length > 0) {
                emitFilteredDelta(chunk);
              }
            } catch (innerErr) {
              if (innerErr instanceof Error && /(?:OpenRouter|Agentar) 流式错误/.test(innerErr.message)) {
                throw innerErr;
              }
            }
          }
        }
        if (thinkingChars > 0) {
          opts.onThinking?.({ chars: thinkingChars, preview: thinkingPreview });
        }
        if (!insideThink && thinkCarry.length > 0 && !opts.isClosed()) {
          emitBodyDelta(thinkCarry);
        }
        if (opts.isClosed()) {
          await reader.cancel().catch(() => {});
        }
        throwIfTimedOut();
        if (openAiEmittedChars === 0 && !opts.isClosed() && !opts.abortSignal?.aborted) {
          throw createDiagnosticError({
            message: `${providerLabel}（${chosenModel}）流已结束但未返回任何正文内容。`,
            statusCode: 502,
            code: 'EMPTY_OUTPUT',
            provider,
            thinkingDisabled: disableThinking,
            firstTokenMs,
          });
        }
        const openAiTruncated =
          typeof openAiFinishReason === 'string' &&
          /^(length|max_tokens|incomplete)$/i.test(openAiFinishReason);
        return {
          finishReason: openAiFinishReason,
          truncated: openAiTruncated,
          emittedChars: openAiEmittedChars,
        };
      } catch (err) {
        throwIfTimedOut();
        throw err;
      } finally {
        clearIdleTimer();
        clearTimeout(totalTimer);
        opts.abortSignal?.removeEventListener('abort', onExternalAbort);
      }
    }

    // Gemini Interactions API with alias resolution, multi-key auth fallback, & real request abort
    const { apiModel } = resolveApiGeminiModel(chosenModel);
    const thinking = resolveThinkingLevel(apiModel, effectiveThinkingReq, opts.autoThinking || 'medium');
    const defaultFirstToken =
      !opts.disableFailover && apiModel !== 'gemini-3.5-flash-lite'
        ? thinking === 'high' || thinking === 'medium'
          ? 55000
          : 40000
        : 90000;
    const FIRST_TOKEN_MS = defaultFirstToken;
    const IDLE_TIMEOUT_MS = 90000;
    const TOTAL_CEILING_MS = 360000;

    const runWithGeminiKey = async (keyIndex: number): Promise<TextStreamResult> => {
      const ai = getClient(keyIndex);
      const startedAt = Date.now();
      let firstTokenMs: number | undefined;
      let emittedTextChars = 0;
      let thinkingChars = 0;
      let thinkingPreview = '';
      let lastThinkingEmitAt = 0;
      let lastStatus = '';
      let finalOutputText = '';

      const reqAbortCtrl = new AbortController();
      const onExternalAbort = () => reqAbortCtrl.abort();
      opts.abortSignal?.addEventListener('abort', onExternalAbort, { once: true });
      if (opts.abortSignal?.aborted) reqAbortCtrl.abort();

      const raceWithTimeout = <T,>(
        promise: Promise<T>,
        waitMs: number,
        code: 'FIRST_TOKEN_TIMEOUT' | 'IDLE_TIMEOUT' | 'TOTAL_TIMEOUT'
      ): Promise<T> => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        let onAbort: (() => void) | null = null;
        return Promise.race([
          promise,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              reqAbortCtrl.abort();
              const message =
                code === 'FIRST_TOKEN_TIMEOUT'
                  ? `Gemini（${chosenModel}）在 ${Math.round(waitMs / 1000)} 秒内未返回任何正文首字，已自动熔断止损。`
                  : code === 'IDLE_TIMEOUT'
                    ? `Gemini（${chosenModel}）连续 ${Math.round(waitMs / 1000)} 秒无新输出，已自动熔断止损${thinkingChars > 0 ? `（已接收 ${thinkingChars} 思考字）` : ''}。`
                    : `Gemini（${chosenModel}）总耗时超过 ${Math.round(TOTAL_CEILING_MS / 1000)} 秒上限，已自动中止。`;
              reject(
                createDiagnosticError({
                  message,
                  statusCode: 504,
                  code,
                  advice:
                    '当前 Gemini 模型可能处于高峰拥堵或长思考排队中；系统可自动降级至「Gemini Flash Lite」，或切换「DeepSeek V4 Pro / Qwen4 Max」重试。',
                  provider: 'gemini',
                  firstTokenMs,
                })
              );
            }, waitMs);
            if (opts.abortSignal) {
              if (opts.abortSignal.aborted) {
                reject(Object.assign(new Error('请求已取消'), { name: 'AbortError' }));
                return;
              }
              onAbort = () => reject(Object.assign(new Error('请求已取消'), { name: 'AbortError' }));
              opts.abortSignal.addEventListener('abort', onAbort, { once: true });
            }
          }),
        ]).finally(() => {
          if (timer) clearTimeout(timer);
          if (onAbort && opts.abortSignal) {
            opts.abortSignal.removeEventListener('abort', onAbort);
          }
        });
      };

      const remainingTotalMs = () => Math.max(1000, TOTAL_CEILING_MS - (Date.now() - startedAt));

      let geminiMaxOut = resolveMaxOutputTokens(apiModel);
      const createGeminiStream = (stepTimeoutMs: number) => {
        const genConfig: Record<string, unknown> = {};
        if (thinking) genConfig.thinking_level = thinking;
        if (geminiMaxOut) genConfig.max_output_tokens = geminiMaxOut;
        return ai.interactions.create(
          {
            model: apiModel,
            input: opts.input,
            ...(opts.systemInstruction ? { system_instruction: opts.systemInstruction } : {}),
            stream: true,
            store: false,
            ...(Object.keys(genConfig).length > 0 ? { generation_config: genConfig } : {}),
          },
          {
            timeout_ms: stepTimeoutMs,
            signal: reqAbortCtrl.signal,
            fetchOptions: { signal: reqAbortCtrl.signal },
            retries: { strategy: 'none' },
          }
        );
      };

      let stream: unknown;
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const openTimeout = Math.min(FIRST_TOKEN_MS, remainingTotalMs());
            stream = await raceWithTimeout(
              createGeminiStream(openTimeout),
              openTimeout,
              'FIRST_TOKEN_TIMEOUT'
            );
            break;
          } catch (err) {
            const detail = err instanceof Error ? err.message : String(err);
            if (attempt < 2 && geminiMaxOut && isMaxTokensRejectedError(detail)) {
              geminiMaxOut = stepDownMaxOutputTokens(apiModel, geminiMaxOut, detail) ?? undefined;
              continue;
            }
            throw err;
          }
        }

        const iterator = (stream as AsyncIterable<Record<string, unknown>>)[Symbol.asyncIterator]();
        try {
          while (!opts.isClosed() && !opts.abortSignal?.aborted) {
            const elapsed = Date.now() - startedAt;
            if (elapsed >= TOTAL_CEILING_MS) {
              reqAbortCtrl.abort();
              throw createDiagnosticError({
                message: `Gemini（${chosenModel}）总耗时超过 ${Math.round(TOTAL_CEILING_MS / 1000)} 秒上限，已自动中止。`,
                statusCode: 504,
                code: 'TOTAL_TIMEOUT',
                advice: '可拆分批量章数，或切换「Gemini Flash Lite」或「DeepSeek V4 Pro / Qwen4 Max」重试。',
                provider: 'gemini',
                firstTokenMs,
              });
            }
            const stepTimeout =
              firstTokenMs === undefined
                ? Math.min(FIRST_TOKEN_MS, remainingTotalMs())
                : Math.min(IDLE_TIMEOUT_MS, remainingTotalMs());
            const stepCode =
              elapsed + stepTimeout >= TOTAL_CEILING_MS &&
              remainingTotalMs() < (firstTokenMs === undefined ? FIRST_TOKEN_MS : IDLE_TIMEOUT_MS)
                ? 'TOTAL_TIMEOUT'
                : firstTokenMs === undefined
                  ? 'FIRST_TOKEN_TIMEOUT'
                  : 'IDLE_TIMEOUT';

            const { value: ev, done } = await raceWithTimeout(iterator.next(), stepTimeout, stepCode);
            if (done || !ev) break;

            const streamErr = parseGeminiStreamErrorEvent(ev, chosenModel);
            if (streamErr) {
              throw streamErr;
            }

            const eventType = typeof ev.event_type === 'string' ? ev.event_type : '';
            const delta = (ev.delta && typeof ev.delta === 'object' ? ev.delta : null) as Record<string, unknown> | null;

            if (eventType === 'step.delta' && delta) {
              if (delta.type === 'text' && typeof delta.text === 'string' && delta.text.length > 0) {
                if (firstTokenMs === undefined) {
                  firstTokenMs = Date.now() - startedAt;
                }
                emittedTextChars += delta.text.length;
                emitDeltaTracked(delta.text);
              } else if (delta.type === 'thought' || delta.type === 'thought_summary') {
                let thoughtText = '';
                if (typeof delta.text === 'string') {
                  thoughtText = delta.text;
                } else if (Array.isArray(delta.summary)) {
                  thoughtText = delta.summary
                    .filter((b): b is { type?: string; text?: string } => Boolean(b && typeof b === 'object'))
                    .filter((b) => b.type === 'text' && typeof b.text === 'string')
                    .map((b) => b.text as string)
                    .join('');
                }
                if (thoughtText) {
                  thinkingChars += thoughtText.length;
                  thinkingPreview = `${thinkingPreview}${thoughtText}`.replace(/\s+/g, ' ').slice(-80);
                  const now = Date.now();
                  if (lastThinkingEmitAt === 0 || now - lastThinkingEmitAt >= 700) {
                    lastThinkingEmitAt = now;
                    opts.onThinking?.({ chars: thinkingChars, preview: thinkingPreview });
                  }
                }
              }
            } else if (eventType === 'interaction.completed') {
              const interaction = (ev.interaction && typeof ev.interaction === 'object' ? ev.interaction : null) as Record<string, unknown> | null;
              if (interaction && typeof interaction.status === 'string') {
                lastStatus = interaction.status;
              }
              if (interaction && typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
                finalOutputText = interaction.output_text;
              }
              const iUsageRaw = (interaction?.usage && typeof interaction.usage === 'object' ? interaction.usage : null) as {
                total_input_tokens?: number;
                total_output_tokens?: number;
                total_thought_tokens?: number;
                total_tokens?: number;
              } | null;
              if (iUsageRaw) {
                opts.onUsage?.({
                  promptTokens: iUsageRaw.total_input_tokens,
                  completionTokens: iUsageRaw.total_output_tokens,
                  reasoningTokens: iUsageRaw.total_thought_tokens,
                  totalTokens: iUsageRaw.total_tokens,
                });
              }
            }
          }
        } finally {
          if ((opts.isClosed() || opts.abortSignal?.aborted || reqAbortCtrl.signal.aborted) && typeof iterator.return === 'function') {
            iterator.return().catch(() => {});
          }
        }

        if (thinkingChars > 0) {
          opts.onThinking?.({ chars: thinkingChars, preview: thinkingPreview });
        }

        if (emittedTextChars === 0 && finalOutputText.trim() && !opts.isClosed() && !opts.abortSignal?.aborted) {
          emittedTextChars += finalOutputText.length;
          emitDeltaTracked(finalOutputText);
        }

        let geminiFinishReason: string | undefined;
        if (lastStatus) {
          geminiFinishReason = lastStatus;
        }
        const geminiTruncated =
          typeof geminiFinishReason === 'string' &&
          /(incomplete|max_tokens|length|truncat)/i.test(geminiFinishReason);

        if (emittedTextChars === 0 && !opts.isClosed() && !opts.abortSignal?.aborted) {
          throw createDiagnosticError({
            message: `Gemini（${chosenModel}）流已结束但未返回任何正文内容${thinkingChars > 0 ? `（仅产生 ${thinkingChars} 思考字）` : ''}${lastStatus ? `，状态：${lastStatus}` : ''}。`,
            statusCode: 502,
            code: 'EMPTY_OUTPUT',
            advice:
              '可能是上游模型空返回、触发安全过滤或隐式思考占满输出。建议切换「Gemini Flash Lite（高额快写）」或「DeepSeek V4 Pro / Qwen4 Max」，或调整思考档位后重试。',
            provider: 'gemini',
            firstTokenMs,
          });
        }
        return {
          finishReason: geminiFinishReason,
          truncated: geminiTruncated,
          emittedChars: emittedTextChars,
        };
      } finally {
        opts.abortSignal?.removeEventListener('abort', onExternalAbort);
      }
    };

    const availableKeys = getAvailableGeminiKeys();
    try {
      return await runWithGeminiKey(0);
    } catch (err) {
      if (!hasEmittedBody && availableKeys.length > 1 && isGeminiKeyAuthError(err) && !opts.isClosed() && !opts.abortSignal?.aborted) {
        return await runWithGeminiKey(1);
      }
      throw err;
    }
  };

  try {
    const res = await executeStreamForModel(requestedModel);
    return { ...res, actualModel: requestedModel };
  } catch (primaryErr) {
    if (
      hasEmittedBody ||
      opts.disableFailover ||
      opts.isClosed() ||
      opts.abortSignal?.aborted ||
      !isAutoFailoverEligibleError(primaryErr)
    ) {
      throw primaryErr;
    }

    const candidates = pickAutoFailoverCandidates(requestedModel, false, {
      allowWeakFallback: opts.allowWeakFallback,
    });
    if (candidates.length === 0) {
      throw primaryErr;
    }

    const reason = describeFailoverReason(primaryErr);
    let lastErr: unknown = primaryErr;

    for (const fallbackModel of candidates) {
      if (opts.isClosed() || opts.abortSignal?.aborted) break;
      const fallbackInfo: FallbackNoticeInfo = {
        fromModel: requestedModel,
        toModel: fallbackModel,
        reason,
      };
      opts.onFallback?.(fallbackInfo);
      try {
        const fbThinking = fallbackModel === 'gemini-3.5-flash-lite' ? 'low' : 'auto';
        const fbRes = await executeStreamForModel(fallbackModel, fbThinking);
        return {
          ...fbRes,
          actualModel: fallbackModel,
          fallbackInfo,
        };
      } catch (fbErr) {
        lastErr = fbErr;
        if (hasEmittedBody) throw fbErr;
      }
    }

    throw lastErr;
  }
}
