export function extractOpenAICompatErrorText(bodyText: string): string {
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string } | string; message?: string };
    if (typeof parsed.error === 'string') return parsed.error;
    if (parsed.error && typeof parsed.error.message === 'string') return parsed.error.message;
    if (typeof parsed.message === 'string') return parsed.message;
  } catch {
    // ignore JSON parse failure
  }
  return bodyText.slice(0, 220);
}

export function isMaxTokensRejectedError(detail: string): boolean {
  const lower = detail.toLowerCase();
  return /max_tokens|max_output_tokens|maxoutputtokens|output_tokens|completion_tokens|too large|exceeds/.test(lower);
}

export function shouldDisableAgentarThinking(thinkingLevel: unknown): boolean {
  return thinkingLevel !== 'high';
}

export function isParamRejectedError(detail: string, paramName: string): boolean {
  const lower = detail.toLowerCase();
  if (
    paramName === 'enable_thinking' &&
    /reasoning\s*mode|cannot be changed per request|thinking\s*mode|enable_thinking/.test(lower)
  ) {
    return true;
  }
  if (!lower.includes(paramName.toLowerCase())) return false;
  return /unknown|unsupported|unexpected|unrecognized|extra|invalid|not allowed|forbidden|cannot be changed|参数|不支持|无效/.test(
    lower
  );
}

export function createDiagnosticError(opts: {
  message: string;
  statusCode: number;
  code: string;
  advice?: string;
  provider?: string;
  thinkingDisabled?: boolean;
  firstTokenMs?: number;
}): Error {
  return Object.assign(new Error(opts.message), {
    statusCode: opts.statusCode,
    code: opts.code,
    advice: opts.advice,
    provider: opts.provider,
    thinkingDisabled: opts.thinkingDisabled,
    firstTokenMs: opts.firstTokenMs,
  });
}

export function isTransientRetryableError(err: unknown): boolean {
  const errObj = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : {};
  const status =
    typeof errObj.statusCode === 'number'
      ? errObj.statusCode
      : typeof errObj.status === 'number'
        ? errObj.status
        : 0;
  const msg = err instanceof Error ? err.message : String(err);
  if (status === 429 || /RESOURCE_EXHAUSTED|rate limit|429/i.test(msg)) return false;
  return (
    status === 503 ||
    status === 502 ||
    status === 509 ||
    /503|UNAVAILABLE|high demand|overloaded|full capacity|ECONNRESET|ETIMEDOUT|fetch failed|socket hang up/i.test(
      msg
    )
  );
}

export async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw Object.assign(new Error('请求已取消'), { name: 'AbortError' });
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      cleanup();
      reject(Object.assign(new Error('请求已取消'), { name: 'AbortError' }));
    };
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function isGeminiKeyAuthError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  const errObj = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : {};
  const status =
    typeof errObj.statusCode === 'number'
      ? errObj.statusCode
      : typeof errObj.status === 'number'
        ? errObj.status
        : 0;
  return (
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID|invalid api key|PERMISSION_DENIED|free tier is not available/i.test(raw)
  );
}

export function parseGeminiStreamErrorEvent(ev: Record<string, unknown>, modelId: string): Error | null {
  const eventType = typeof ev.event_type === 'string' ? ev.event_type : '';
  let errCode = '';
  let errMsg = '';

  if (eventType === 'error') {
    const errObj = (ev.error && typeof ev.error === 'object' ? ev.error : ev) as Record<string, unknown>;
    errCode = typeof errObj.code === 'string' ? errObj.code : '';
    errMsg = typeof errObj.message === 'string' ? errObj.message : '';
  } else if (eventType === 'interaction.failed' || eventType === 'interaction.completed') {
    const interaction = (ev.interaction && typeof ev.interaction === 'object'
      ? ev.interaction
      : null) as Record<string, unknown> | null;
    const status = typeof interaction?.status === 'string' ? interaction.status : '';
    if (eventType === 'interaction.failed' || status === 'failed' || status === 'cancelled') {
      const iErr = (interaction?.error && typeof interaction.error === 'object'
        ? interaction.error
        : null) as Record<string, unknown> | null;
      errCode = typeof iErr?.code === 'string' ? iErr.code : status || 'failed';
      errMsg =
        typeof iErr?.message === 'string'
          ? iErr.message
          : `Gemini（${modelId}）交互状态异常：${status || 'failed'}`;
    }
  }

  if (!errCode && !errMsg) return null;

  const lower = `${errCode} ${errMsg}`.toLowerCase();
  if (/service_unavailable|unavailable|high demand|overloaded|503/.test(lower)) {
    return createDiagnosticError({
      message: errMsg || `Gemini（${modelId}）当前上游高峰拥堵（503）。`,
      statusCode: 503,
      code: 'UPSTREAM_BUSY',
      advice: '系统支持自动降级至 Gemini 3.5 Flash Lite，或可切换 Agentar 旗舰模型继续。',
      provider: 'gemini',
    });
  }
  if (/resource_exhausted|rate_limit|quota|429/.test(lower)) {
    return createDiagnosticError({
      message: errMsg || `Gemini（${modelId}）触发免费层频率或每日配额限制（429）。`,
      statusCode: 429,
      code: 'RATE_LIMIT',
      advice: '建议切换 Gemini 3.5 Flash Lite（500 RPD）或 Agentar 独立通道。',
      provider: 'gemini',
    });
  }
  if (/not_found|404/.test(lower)) {
    return createDiagnosticError({
      message: errMsg || `Gemini 模型（${modelId}）不可用或未找到（404）。`,
      statusCode: 404,
      code: 'MODEL_NOT_FOUND',
      advice: '请切换 Gemini Helium / 4 Hydrogen / Flash Lite 后重试。',
      provider: 'gemini',
    });
  }
  if (/permission_denied|unauthenticated|api_key_invalid|403|401/.test(lower)) {
    return createDiagnosticError({
      message: errMsg || 'GEMINI_API_KEY 权限或项目配额受限（403）。',
      statusCode: 403,
      code: 'AUTH_ERROR',
      advice: '请在 Settings > Secrets 中核对 GEMINI_API_KEY 或 Gemini01。',
      provider: 'gemini',
    });
  }
  if (/invalid_argument|400/.test(lower)) {
    return createDiagnosticError({
      message: errMsg || `Gemini（${modelId}）请求参数无效（400）。`,
      statusCode: 400,
      code: 'INVALID_ARGUMENT',
      provider: 'gemini',
    });
  }
  return createDiagnosticError({
    message: errMsg || `Gemini（${modelId}）流式返回错误（${errCode || 'error'}）。`,
    statusCode: 502,
    code: 'UPSTREAM_ERROR',
    provider: 'gemini',
  });
}

export function isAutoFailoverEligibleError(err: unknown): boolean {
  if (err instanceof Error && err.name === 'AbortError') return false;
  const raw = err instanceof Error ? err.message : String(err);
  const errObj = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : {};
  const status =
    typeof errObj.statusCode === 'number'
      ? errObj.statusCode
      : typeof errObj.status === 'number'
        ? errObj.status
        : 0;
  const code = typeof errObj.code === 'string' ? errObj.code : '';
  if (
    code === 'UPSTREAM_BUSY' ||
    code === 'FIRST_TOKEN_TIMEOUT' ||
    code === 'IDLE_TIMEOUT' ||
    code === 'TOTAL_TIMEOUT' ||
    code === 'EMPTY_OUTPUT' ||
    code === 'RATE_LIMIT' ||
    code === 'MODEL_NOT_FOUND'
  ) {
    return true;
  }
  if (status === 503 || status === 504 || status === 429 || status === 404 || status === 502) {
    return true;
  }
  return /503|service_unavailable|high demand|overloaded|timed out|timeout|aborted due to timeout|APIConnectionTimeoutError|RequestTimeoutError|RESOURCE_EXHAUSTED|NOT_FOUND/i.test(
    raw
  );
}

export function describeFailoverReason(err: unknown): string {
  const errObj = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : {};
  const code = typeof errObj.code === 'string' ? errObj.code : '';
  const raw = err instanceof Error ? err.message : String(err);
  if (code === 'FIRST_TOKEN_TIMEOUT' || code === 'TOTAL_TIMEOUT' || /timeout|timed out/i.test(raw)) {
    return '主通道响应超时';
  }
  if (code === 'RATE_LIMIT' || /429|RESOURCE_EXHAUSTED/i.test(raw)) {
    return '主通道触发免费额度限流';
  }
  if (code === 'EMPTY_OUTPUT') {
    return '主通道返回空内容';
  }
  if (code === 'MODEL_NOT_FOUND' || /404|NOT_FOUND/i.test(raw)) {
    return '模型通道不可用';
  }
  return '主通道当前高峰拥堵 (503)';
}

export function formatApiError(err: unknown): {
  status: number;
  message: string;
  code: string;
  advice?: string;
  provider?: string;
  thinkingDisabled?: boolean;
  firstTokenMs?: number;
} {
  const raw = err instanceof Error ? err.message : String(err);
  const errName = err instanceof Error ? err.name : '';
  const errObj = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : {};
  const statusCode =
    typeof errObj.statusCode === 'number'
      ? errObj.statusCode
      : typeof errObj.status === 'number'
        ? errObj.status
        : 500;
  const code = typeof errObj.code === 'string' ? errObj.code : '';
  const advice = typeof errObj.advice === 'string' ? errObj.advice : undefined;
  const provider = typeof errObj.provider === 'string' ? errObj.provider : undefined;
  const thinkingDisabled =
    typeof errObj.thinkingDisabled === 'boolean' ? errObj.thinkingDisabled : undefined;
  const firstTokenMs = typeof errObj.firstTokenMs === 'number' ? errObj.firstTokenMs : undefined;

  if (
    code === 'FIRST_TOKEN_TIMEOUT' ||
    code === 'IDLE_TIMEOUT' ||
    code === 'TOTAL_TIMEOUT' ||
    code === 'EMPTY_OUTPUT'
  ) {
    return {
      status: code === 'EMPTY_OUTPUT' ? 502 : 504,
      message: raw,
      code,
      advice,
      provider,
      thinkingDisabled,
      firstTokenMs,
    };
  }

  if (
    /APIConnectionTimeoutError|RequestTimeoutError|TimeoutError/i.test(errName) ||
    /Request timed out|aborted due to timeout|ETIMEDOUT/i.test(raw)
  ) {
    return {
      status: 504,
      message: '模型上游连接或首字响应超时（504），已触发自动保护熔断。',
      code: 'FIRST_TOKEN_TIMEOUT',
      advice: '系统支持自动降级至 Gemini 3.5 Flash Lite，或请切换 Agentar 旗舰模型重试。',
      provider: provider || 'gemini',
      thinkingDisabled,
      firstTokenMs,
    };
  }

  const isOpenRouterErr =
    provider === 'openrouter' || /OpenRouter|OPENROUTER_API_KEY/i.test(raw);
  const isAgentarErr =
    provider === 'agentar' || /Agentar|Agentar_API_Key|AGENTAR_API_KEY|antdigital/i.test(raw);

  if (/未检测到有效的 OPENROUTER_API_KEY/.test(raw) || /未检测到有效的 Agentar_API_Key/.test(raw)) {
    return {
      status: 400,
      message: raw,
      code: 'MISSING_KEY',
      advice: '请在 AI Studio 右上角 Settings > Secrets 中配置对应 API Key。',
      provider: isAgentarErr ? 'agentar' : isOpenRouterErr ? 'openrouter' : undefined,
    };
  }
  if (isAgentarErr) {
    if (statusCode === 401 || statusCode === 403) {
      return {
        status: statusCode,
        message: 'Agentar_API_Key 无效或权限不足（401/403），请在 Settings > Secrets 中核对密钥后再试。',
        code: 'AUTH_ERROR',
        advice: '请核对蚂蚁数科 MaaS 密钥是否过期、余额是否充足，以及是否已开通该模型权限。',
        provider: 'agentar',
        thinkingDisabled,
        firstTokenMs,
      };
    }
    if (statusCode === 429) {
      return {
        status: 429,
        message: 'Agentar MaaS 通道当前请求频率或配额受限（429），请稍后再试。',
        code: 'RATE_LIMIT',
        advice: '建议稍等片刻或切换到 Gemini 3.5 Flash Lite 分流高频任务。',
        provider: 'agentar',
        thinkingDisabled,
        firstTokenMs,
      };
    }
    if (statusCode === 509 || statusCode === 503 || /full capacity|overloaded/i.test(raw)) {
      return {
        status: statusCode === 509 ? 509 : 503,
        message: `Agentar MaaS 当前上游算力满载拥堵（${statusCode}），模型通道已打通但暂时繁忙，请稍后再试或切换其他模型。`,
        code: 'UPSTREAM_BUSY',
        advice: '可切换 DeepSeek V4 Pro / Qwen4 Max / Ling 3.2 Air，或稍后重试。',
        provider: 'agentar',
        thinkingDisabled,
        firstTokenMs,
      };
    }
    return {
      status: statusCode >= 400 && statusCode < 600 ? statusCode : 502,
      message: raw || 'Agentar 通道暂时不可用，请稍后重试。',
      code: code || 'UPSTREAM_ERROR',
      advice: advice || '请检查模型可用性或切换「直出（默认省额）」后重试。',
      provider: 'agentar',
      thinkingDisabled,
      firstTokenMs,
    };
  }
  if (isOpenRouterErr) {
    if (statusCode === 401 || statusCode === 403) {
      return {
        status: statusCode,
        message: 'OPENROUTER_API_KEY 无效或权限不足（401/403），请在 Settings > Secrets 中检查密钥后再重试。',
        code: 'AUTH_ERROR',
        provider: 'openrouter',
      };
    }
    if (statusCode === 429) {
      return {
        status: 429,
        message: 'OpenRouter 免费路由当前频率或每日额度已达上限（429），请稍后重试或切换 Gemini 免费模型。',
        code: 'RATE_LIMIT',
        provider: 'openrouter',
      };
    }
    return {
      status: statusCode >= 400 && statusCode < 600 ? statusCode : 502,
      message: raw || 'OpenRouter 免费路由暂时不可用，请稍后重试或切换 Gemini 模型。',
      code: code || 'UPSTREAM_ERROR',
      provider: 'openrouter',
    };
  }

  if (/free tier is not available for this project/i.test(raw) || /billing/i.test(raw)) {
    return {
      status: 403,
      message:
        '当前 Secrets 密钥所属的 Google Cloud 项目未开启免费层额度（上游返回 403）。请在 AI Studio 右上角 Settings > Secrets 中切换为支持免费层或已启用计费的 Gemini Key 后重试。',
      code: 'AUTH_ERROR',
      provider: 'gemini',
    };
  }
  if (/API_KEY_INVALID/i.test(raw) || /invalid api key/i.test(raw)) {
    return {
      status: 400,
      message: 'GEMINI_API_KEY 格式无效，请在 Settings > Secrets 面板重新配置。',
      code: 'AUTH_ERROR',
      provider: 'gemini',
    };
  }
  if (statusCode === 403 || /PERMISSION_DENIED/i.test(raw)) {
    return {
      status: 403,
      message: `API 权限受限（403）：${raw.slice(0, 180)}`,
      code: 'AUTH_ERROR',
      provider: 'gemini',
    };
  }
  if (statusCode === 404 || /NOT_FOUND/i.test(raw)) {
    return {
      status: 404,
      message: `模型标识未找到或不支持当前文本接口（404）：${raw.slice(0, 160)}`,
      code: 'MODEL_NOT_FOUND',
      advice: '请切换 Gemini Helium / 4 Hydrogen / 3.5 Flash Lite 重试。',
      provider: 'gemini',
    };
  }
  if (statusCode === 429 || /RESOURCE_EXHAUSTED/i.test(raw)) {
    return {
      status: 429,
      message:
        '已触发免费层配额限制（429）：Helium / 3.8 Flash / 4 Hydrogen 免费限额为每分钟 5 次请求、250K Token、每日 20 次；Flash Lite 为每分钟 15 次、每日 500 次。请等待约 1 分钟再试，或切换为 Gemini Flash Lite（并可将思考档位调为“低”或“关闭”）。',
      code: 'RATE_LIMIT',
      advice: '建议切换 Gemini Flash Lite（500 RPD）或 Agentar 独立通道。',
      provider: 'gemini',
    };
  }
  if (statusCode === 503 || /service_unavailable|high demand|UNAVAILABLE/i.test(raw)) {
    return {
      status: 503,
      message: '该免费模型当前上游高峰拥堵（503），系统可自动降级至 Gemini 3.5 Flash Lite，或请切换 Agentar 通道重试。',
      code: 'UPSTREAM_BUSY',
      advice: '建议切换 Gemini 3.5 Flash Lite 或 DeepSeek V4 Pro / Qwen4 Max。',
      provider: 'gemini',
    };
  }
  if (/未检测到有效的 GEMINI_API_KEY/.test(raw)) {
    return { status: 400, message: raw, code: 'MISSING_KEY', provider: 'gemini' };
  }
  return {
    status: statusCode >= 400 && statusCode < 600 ? statusCode : 500,
    message: raw || '生成服务暂时不可用，请稍后重试。',
    code: code || 'UNKNOWN_ERROR',
    advice,
    provider,
    thinkingDisabled,
    firstTokenMs,
  };
}
