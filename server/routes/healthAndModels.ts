import { Router } from 'express';
import {
  ALLOWED_MODELS,
  isAgentarModel,
  isOpenRouterModel,
  resolveApiGeminiModel,
} from '../../src/shared/modelRegistry.ts';
import {
  resolveAgentarKey,
  resolveOpenRouterKey,
  resolveServerApiKey,
} from '../config/keys.ts';
import { runTextCompletionWithMeta } from '../providers/textRunner.ts';
import {
  createDiagnosticError,
  extractOpenAICompatErrorText,
  formatApiError,
} from '../utils/errors.ts';

type ProbeStatus =
  | 'ready'
  | 'missing_key'
  | 'blocked_free_tier'
  | 'invalid_key'
  | 'permission_denied'
  | 'rate_limited'
  | 'upstream_busy'
  | 'error';

function classifyProbeError(err: unknown): { status: ProbeStatus; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const formatted = formatApiError(err);

  if (/未检测到有效的 (?:GEMINI_API_KEY|OPENROUTER_API_KEY|Agentar_API_Key)/.test(formatted.message)) {
    return { status: 'missing_key', message: formatted.message };
  }
  if (/free tier is not available for this project/i.test(raw) || /billing/i.test(raw)) {
    return { status: 'blocked_free_tier', message: formatted.message };
  }
  if (/API_KEY_INVALID/i.test(raw) || /invalid api key/i.test(raw) || formatted.status === 401) {
    return { status: 'invalid_key', message: formatted.message };
  }
  if (formatted.status === 403 || /PERMISSION_DENIED/i.test(raw)) {
    return { status: 'permission_denied', message: formatted.message };
  }
  if (formatted.status === 429 || formatted.status === 509 || /RESOURCE_EXHAUSTED|full capacity|overloaded/i.test(raw)) {
    return { status: 'rate_limited', message: formatted.message };
  }
  if (
    formatted.status === 503 ||
    formatted.code === 'UPSTREAM_BUSY' ||
    /503|high demand|service_unavailable|UNAVAILABLE/i.test(raw)
  ) {
    return { status: 'upstream_busy', message: formatted.message };
  }
  return { status: 'error', message: formatted.message };
}

export function createHealthAndModelsRouter(): Router {
  const router = Router();

  router.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      freeModels: Array.from(ALLOWED_MODELS),
      hasServerKey: Boolean(resolveServerApiKey()),
      hasOpenRouterKey: Boolean(resolveOpenRouterKey()),
      hasAgentarKey: Boolean(resolveAgentarKey()),
    });
  });

  router.get('/api/agentar/models', async (_req, res) => {
    const apiKey = resolveAgentarKey();
    if (!apiKey) {
      return res.status(400).json({ ok: false, error: 'Agentar_API_Key not configured' });
    }
    try {
      const allModels: Array<Record<string, unknown>> = [];
      let after = '';
      for (let page = 0; page < 10; page++) {
        const qs = new URLSearchParams({ limit: '100' });
        if (after) qs.set('after', after);
        const upstream = await fetch(`https://maas-api.antdigital.com/v1/models?${qs.toString()}`, {
          headers: { Authorization: `Bearer ${apiKey}` },
        });
        const text = await upstream.text();
        if (!upstream.ok) {
          return res.status(upstream.status).json({ ok: false, error: extractOpenAICompatErrorText(text) });
        }
        const parsed = JSON.parse(text) as {
          data?: Array<Record<string, unknown>>;
          has_more?: boolean;
          last_id?: string;
        };
        if (Array.isArray(parsed.data)) {
          allModels.push(...parsed.data);
        }
        if (!parsed.has_more || !parsed.last_id) break;
        after = parsed.last_id;
      }
      return res.json({ ok: true, count: allModels.length, data: allModels });
    } catch (err) {
      return res.status(502).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Probe one or all allowlisted models (Gemini Free Tier + Agentar + OpenRouter free router)
  router.post('/api/ai/ping', async (req, res) => {
    const requestedModel = typeof req.body?.model === 'string' ? req.body.model : '';
    const targetModels =
      requestedModel && ALLOWED_MODELS.has(requestedModel)
        ? [requestedModel]
        : Array.from(ALLOWED_MODELS);

    const hasGeminiKey = Boolean(resolveServerApiKey());
    const hasOpenRouterKey = Boolean(resolveOpenRouterKey());
    const hasAgentarKey = Boolean(resolveAgentarKey());

    const results: Array<{
      modelId: string;
      provider: 'gemini' | 'openrouter' | 'agentar';
      ok: boolean;
      status: ProbeStatus;
      latencyMs: number;
      resolvedModel?: string;
      message: string;
    }> = new Array(targetModels.length);

    const probeSingleModel = async (modelId: string) => {
      const provider: 'gemini' | 'openrouter' | 'agentar' = isAgentarModel(modelId)
        ? 'agentar'
        : isOpenRouterModel(modelId)
          ? 'openrouter'
          : 'gemini';
      const aliasInfo =
        provider === 'gemini' ? resolveApiGeminiModel(modelId) : { apiModel: modelId, aliasedFrom: undefined };

      if (provider === 'gemini' && !hasGeminiKey) {
        return {
          modelId,
          provider,
          ok: false,
          status: 'missing_key' as ProbeStatus,
          latencyMs: 0,
          ...(aliasInfo.aliasedFrom ? { resolvedModel: aliasInfo.apiModel } : {}),
          message: '未检测到有效的 GEMINI_API_KEY 或 Gemini01，请在 Settings > Secrets 面板配置或选择后再重试。',
        };
      }
      if (provider === 'openrouter' && !hasOpenRouterKey) {
        return {
          modelId,
          provider,
          ok: false,
          status: 'missing_key' as ProbeStatus,
          latencyMs: 0,
          message: '未配置 OPENROUTER_API_KEY（预留通道）。如需使用，请在 AI Studio 右上角 Settings > Secrets 中新增该密钥后再测。',
        };
      }
      if (provider === 'agentar' && !hasAgentarKey) {
        return {
          modelId,
          provider,
          ok: false,
          status: 'missing_key' as ProbeStatus,
          latencyMs: 0,
          message: '未检测到 Agentar_API_Key。请在 AI Studio 右上角 Settings > Secrets 中配置后再测。',
        };
      }

      const startedAt = Date.now();
      try {
        const pingRes = await runTextCompletionWithMeta({
          model: modelId,
          thinkingLevel: provider === 'gemini' ? 'minimal' : 'auto',
          autoThinking: 'minimal',
          input: 'Reply with OK.',
          timeoutMs: 16000,
          firstTokenTimeoutMs: 15000,
          maxOutputTokens: 64,
          disableRetry: true,
          disableFailover: true,
        });
        if (!pingRes.text || !pingRes.text.trim()) {
          throw createDiagnosticError({
            message: `模型（${modelId}）未返回任何有效内容。`,
            statusCode: 502,
            code: 'EMPTY_OUTPUT',
            provider,
          });
        }
        return {
          modelId,
          provider,
          ok: true,
          status: 'ready' as ProbeStatus,
          latencyMs: Date.now() - startedAt,
          ...(aliasInfo.aliasedFrom ? { resolvedModel: aliasInfo.apiModel } : {}),
          message: aliasInfo.aliasedFrom
            ? `已兼容映射至 ${aliasInfo.apiModel} 且响应正常（3.8 Flash 原生仅含语音 TTS 通道，工作流失败时将自动降级 Flash Lite）。`
            : provider === 'agentar'
              ? 'Agentar MaaS 独立通道响应正常，可用于全部创作与消痕任务。'
              : provider === 'openrouter'
                ? 'OpenRouter 免费路由响应正常，可用于创作与消痕任务。'
                : '免费层模型响应正常，可用于创作与审批任务。',
        };
      } catch (err) {
        const classified = classifyProbeError(err);
        return {
          modelId,
          provider,
          ok: false,
          status: classified.status,
          latencyMs: Date.now() - startedAt,
          ...(aliasInfo.aliasedFrom ? { resolvedModel: aliasInfo.apiModel } : {}),
          message: aliasInfo.aliasedFrom
            ? `映射通道 ${aliasInfo.apiModel} 探测异常：${classified.message}`
            : classified.message,
        };
      }
    };

    let cursor = 0;
    const workerCount = Math.min(3, Math.max(1, targetModels.length));
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (cursor < targetModels.length) {
          const idx = cursor++;
          results[idx] = await probeSingleModel(targetModels[idx]);
        }
      })
    );

    res.json({
      checkedAt: Date.now(),
      hasServerKey: hasGeminiKey,
      hasOpenRouterKey,
      hasAgentarKey,
      results,
    });
  });

  // Lightweight Provider Availability Status (0-Token env check)
  router.get('/api/ai/provider-status', (_req, res) => {
    res.json({
      gemini: Boolean(resolveServerApiKey()),
      agentar: Boolean(resolveAgentarKey()),
      openrouter: Boolean(resolveOpenRouterKey()),
    });
  });

  return router;
}
