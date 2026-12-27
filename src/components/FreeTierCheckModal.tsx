import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  FREE_MODEL_OPTIONS,
  FreeModelId,
  PingProbeResult,
  PingProbeStatus,
  getModelMeta,
} from '../types';

interface FreeTierCheckModalProps {
  open: boolean;
  defaultModel: FreeModelId;
  onSelectDefaultModel: (model: FreeModelId) => void;
  onClose: () => void;
  notify: (message: string, kind?: 'success' | 'error' | 'info') => void;
}

const STATUS_META: Record<
  PingProbeStatus,
  { label: string; toneClass: string; Icon: typeof CheckCircle2 }
> = {
  ready: {
    label: '免费层可用',
    toneClass: 'text-emerald-600 dark:text-emerald-400',
    Icon: CheckCircle2,
  },
  blocked_free_tier: {
    label: '项目未开免费层 (403)',
    toneClass: 'text-rose-600 dark:text-rose-400',
    Icon: XCircle,
  },
  missing_key: {
    label: '未配置密钥',
    toneClass: 'text-amber-600 dark:text-amber-400',
    Icon: AlertTriangle,
  },
  invalid_key: {
    label: '密钥无效 (400)',
    toneClass: 'text-rose-600 dark:text-rose-400',
    Icon: XCircle,
  },
  permission_denied: {
    label: '权限受限 (403)',
    toneClass: 'text-rose-600 dark:text-rose-400',
    Icon: XCircle,
  },
  rate_limited: {
    label: '频次受限 (429)',
    toneClass: 'text-amber-600 dark:text-amber-400',
    Icon: AlertTriangle,
  },
  upstream_busy: {
    label: '高峰拥堵 (503)',
    toneClass: 'text-amber-600 dark:text-amber-400',
    Icon: AlertTriangle,
  },
  error: {
    label: '连接异常',
    toneClass: 'text-rose-600 dark:text-rose-400',
    Icon: XCircle,
  },
};

export function FreeTierCheckModal({
  open,
  defaultModel,
  onSelectDefaultModel,
  onClose,
  notify,
}: FreeTierCheckModalProps) {
  const [probingAll, setProbingAll] = useState(false);
  const [probingModel, setProbingModel] = useState<FreeModelId | null>(null);
  const [probingSet, setProbingSet] = useState<Set<FreeModelId>>(() => new Set());
  const [results, setResults] = useState<PingProbeResult[]>([]);
  const [hasServerKey, setHasServerKey] = useState<boolean | null>(null);
  const [hasOpenRouterKey, setHasOpenRouterKey] = useState<boolean | null>(null);
  const [hasAgentarKey, setHasAgentarKey] = useState<boolean | null>(null);
  const [checkedAt, setCheckedAt] = useState<number | null>(null);
  const [requestError, setRequestError] = useState<string>('');
  const probeAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) {
      probeAbortRef.current?.abort();
      probeAbortRef.current = null;
      setProbingAll(false);
      setProbingModel(null);
      setProbingSet(new Set());
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !probingAll) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('keydown', handleKey);
    };
  }, [open, probingAll, onClose]);

  useEffect(() => {
    return () => {
      probeAbortRef.current?.abort();
      probeAbortRef.current = null;
    };
  }, []);

  const mergeProbeResult = useCallback((incoming: PingProbeResult[]) => {
    setResults((prev) => {
      const map = new Map(prev.map((item) => [item.modelId, item]));
      for (const item of incoming) map.set(item.modelId, item);
      return FREE_MODEL_OPTIONS.map((opt) => map.get(opt.id)).filter(
        (item): item is PingProbeResult => Boolean(item)
      );
    });
  }, []);

  const runProbe = useCallback(
    async (targetModel?: FreeModelId) => {
      probeAbortRef.current?.abort();
      const ctrl = new AbortController();
      probeAbortRef.current = ctrl;

      setRequestError('');
      const targets = targetModel ? [targetModel] : FREE_MODEL_OPTIONS.map((m) => m.id);
      if (targetModel) {
        setProbingModel(targetModel);
      } else {
        setProbingAll(true);
      }
      setProbingSet(new Set(targets));

      const collected: PingProbeResult[] = [];
      let anyErrorMsg = '';

      const probeOne = async (modelId: FreeModelId) => {
        try {
          const res = await fetch('/api/ai/ping', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: modelId }),
            signal: ctrl.signal,
          });
          const data = (await res.json().catch(() => ({}))) as {
            checkedAt?: number;
            hasServerKey?: boolean;
            hasOpenRouterKey?: boolean;
            hasAgentarKey?: boolean;
            results?: PingProbeResult[];
            error?: string;
          };
          if (!res.ok) {
            throw new Error(data.error || `检测 ${modelId} 失败`);
          }
          const incoming = Array.isArray(data.results) ? data.results : [];
          if (typeof data.hasServerKey === 'boolean') setHasServerKey(data.hasServerKey);
          if (typeof data.hasOpenRouterKey === 'boolean') setHasOpenRouterKey(data.hasOpenRouterKey);
          if (typeof data.hasAgentarKey === 'boolean') setHasAgentarKey(data.hasAgentarKey);
          setCheckedAt(data.checkedAt || Date.now());
          if (incoming.length > 0) {
            collected.push(...incoming);
            mergeProbeResult(incoming);
          }
        } catch (err) {
          if ((err as Error).name === 'AbortError') return;
          const msg = err instanceof Error ? err.message : '网络异常，无法连接后端检测服务';
          anyErrorMsg = msg;
          const fallbackErrRow: PingProbeResult = {
            modelId,
            provider: getModelMeta(modelId).provider,
            ok: false,
            status: 'error',
            latencyMs: 0,
            message: msg,
          };
          collected.push(fallbackErrRow);
          mergeProbeResult([fallbackErrRow]);
        } finally {
          setProbingSet((prev) => {
            const next = new Set(prev);
            next.delete(modelId);
            return next;
          });
        }
      };

      try {
        if (targetModel) {
          await probeOne(targetModel);
        } else {
          // Run up to 3 probes concurrently so rows stream in live without overwhelming upstream RPM
          let cursor = 0;
          const workers = Array.from({ length: Math.min(3, targets.length) }, async () => {
            while (cursor < targets.length && !ctrl.signal.aborted) {
              const idx = cursor++;
              await probeOne(targets[idx]);
            }
          });
          await Promise.all(workers);
        }

        if (ctrl.signal.aborted) return;

        if (anyErrorMsg && collected.every((r) => !r.ok)) {
          setRequestError(anyErrorMsg);
          notify(anyErrorMsg, 'error');
        } else {
          const readyCount = collected.filter((r) => r.ok).length;
          if (readyCount > 0 && readyCount === collected.length) {
            notify('所选模型通道连通正常，可正常使用 AI 创作功能', 'success');
          } else if (!targetModel && readyCount > 0) {
            notify(`全部检测完成：${readyCount} / ${collected.length} 个通道可用`, 'info');
          }
        }
      } finally {
        if (probeAbortRef.current === ctrl) {
          probeAbortRef.current = null;
        }
        setProbingAll(false);
        setProbingModel(null);
        setProbingSet(new Set());
      }
    },
    [mergeProbeResult, notify]
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            hasServerKey?: boolean;
            hasOpenRouterKey?: boolean;
            hasAgentarKey?: boolean;
          } | null
        ) => {
          if (!data || cancelled) return;
          if (typeof data.hasServerKey === 'boolean') setHasServerKey(data.hasServerKey);
          if (typeof data.hasOpenRouterKey === 'boolean') setHasOpenRouterKey(data.hasOpenRouterKey);
          if (typeof data.hasAgentarKey === 'boolean') setHasAgentarKey(data.hasAgentarKey);
        }
      )
      .catch(() => {
        // ignore transient health check error
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  if (!open) return null;

  const getProvider = (r: PingProbeResult) => r.provider || getModelMeta(r.modelId).provider;
  const geminiOptions = FREE_MODEL_OPTIONS.filter((m) => m.provider === 'gemini');
  const agentarOptions = FREE_MODEL_OPTIONS.filter((m) => m.provider === 'agentar');
  const geminiReadyCount = results.filter((r) => getProvider(r) === 'gemini' && r.ok).length;
  const openRouterReady = results.some((r) => getProvider(r) === 'openrouter' && r.ok);
  const agentarReadyCount = results.filter((r) => getProvider(r) === 'agentar' && r.ok).length;
  const hasGeminiBlocked = results.some(
    (r) =>
      getProvider(r) === 'gemini' &&
      (r.status === 'blocked_free_tier' ||
        r.status === 'missing_key' ||
        r.status === 'invalid_key' ||
        r.status === 'permission_denied')
  );
  const showOpenRouterGuide =
    hasOpenRouterKey === false ||
    results.some(
      (r) =>
        r.modelId === 'openrouter/free' &&
        (r.status === 'missing_key' || r.status === 'invalid_key' || r.status === 'permission_denied')
    );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="free-tier-modal-title"
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] px-6 py-4">
          <div className="min-w-0">
            <h2
              id="free-tier-modal-title"
              className="flex items-center gap-2 text-base font-bold text-[var(--text-primary)]"
            >
              <ShieldCheck className="h-4 w-4 shrink-0 text-accent" />
              免费模型与预留通道连通性诊断
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              白名单锁定 Gemini 免费层、Agentar MaaS 与 OpenRouter 免费路由 · 所有密钥均由服务端 Secrets 托管
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="focus-accent inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
            aria-label="关闭诊断窗口"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Summary Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface-muted)] px-6 py-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)]">
            <span className="font-medium text-[var(--text-primary)]">
              {probingAll
                ? '正在探测全部模型通道…'
                : results.length === 0
                  ? '已按需节流（打开不再自动群发探测，防止耗尽每日 20 次免费额度）'
                  : `Gemini 免费层 ${geminiReadyCount} / ${geminiOptions.length} 可用`}
            </span>
            {results.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[var(--text-secondary)]">
                  Agentar MaaS：{agentarReadyCount > 0 ? `${agentarReadyCount} / ${agentarOptions.length} 可用` : hasAgentarKey ? '异常' : '未配置密钥'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-[var(--text-secondary)]">
                  OpenRouter：{openRouterReady ? '已连通' : hasOpenRouterKey ? '异常' : '未配置密钥'}
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>当前主力：{FREE_MODEL_OPTIONS.find((m) => m.id === defaultModel)?.label}</span>
            {checkedAt && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-num text-[var(--text-muted)]">
                  最近检测 {new Date(checkedAt).toLocaleTimeString('zh-CN', { hour12: false })}
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void runProbe(defaultModel)}
              disabled={probingAll || probingModel !== null}
              className="focus-accent inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--surface)] whitespace-nowrap disabled:opacity-50"
            >
              {probingModel === defaultModel ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Activity className="h-3.5 w-3.5" />
              )}
              测当前主力
            </button>
            <button
              type="button"
              onClick={() => void runProbe()}
              disabled={probingAll || probingModel !== null}
              className="btn-accent focus-accent inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium whitespace-nowrap"
              title="会向每个模型各发送 1 次极简测试请求"
            >
              {probingAll ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              检测全部通道
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="max-h-[70vh] overflow-y-auto px-6 py-5 space-y-5">
          {requestError && (
            <div className="tint-danger flex items-start gap-2.5 rounded-lg border px-4 py-3 text-xs">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{requestError}</span>
            </div>
          )}

          {/* Model Probe Table/List */}
          <div className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
            {FREE_MODEL_OPTIONS.map((opt) => {
              const result = results.find((r) => r.modelId === opt.id);
              const isBusy = probingSet.has(opt.id) || probingModel === opt.id;
              const isDefault = defaultModel === opt.id;
              const meta = result ? STATUS_META[result.status] || STATUS_META.error : null;
              const StatusIcon = meta?.Icon || Activity;

              return (
                <div
                  key={opt.id}
                  className="flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-semibold text-[var(--text-primary)]">{opt.label}</span>
                      <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                      <span className="text-xs font-medium text-[var(--text-secondary)]">
                        {opt.provider === 'openrouter'
                          ? 'OpenRouter'
                          : opt.provider === 'agentar'
                            ? 'Agentar MaaS'
                            : 'Gemini'}
                      </span>
                      <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                      <span className="font-num text-xs text-[var(--text-muted)]">{opt.id}</span>
                      {result?.resolvedModel && result.resolvedModel !== opt.id && (
                        <span className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 font-num text-[11px] text-[var(--text-secondary)]">
                          映射 {result.resolvedModel}
                        </span>
                      )}
                      {isDefault && (
                        <>
                          <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                          <span className="text-xs font-medium text-accent">当前默认</span>
                        </>
                      )}
                    </div>
                    <p className="text-xs text-[var(--text-secondary)]">
                      {opt.hint}
                      {result?.message ? ` — ${result.message}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-3 sm:justify-end shrink-0">
                    {isBusy ? (
                      <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)] whitespace-nowrap">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        探测中
                      </span>
                    ) : result && meta ? (
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${meta.toneClass}`}
                      >
                        <StatusIcon className="h-3.5 w-3.5 shrink-0" />
                        {meta.label}
                        {result.latencyMs > 0 && (
                          <span className="font-num text-[var(--text-muted)]">
                            {result.latencyMs}ms
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="text-xs text-[var(--text-muted)] whitespace-nowrap">未检测</span>
                    )}

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void runProbe(opt.id)}
                        disabled={probingAll || probingModel !== null}
                        className="focus-accent rounded-md border border-[var(--border-strong)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)] disabled:opacity-50 whitespace-nowrap"
                      >
                        单测
                      </button>
                      {result?.ok && !isDefault && (
                        <button
                          type="button"
                          onClick={() => {
                            onSelectDefaultModel(opt.id);
                            notify(`已切换全局免费模型为 ${opt.label}`, 'success');
                          }}
                          className="focus-accent rounded-md bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent hover:opacity-90 whitespace-nowrap"
                        >
                          设为默认
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Actionable Guidance for Settings > Secrets (Gemini) */}
          {(hasGeminiBlocked || hasServerKey === false) && (
            <div className="tint-warn space-y-3 rounded-lg border px-4 py-4 text-xs">
              <div className="flex items-center gap-2 font-semibold text-amber-900 dark:text-amber-200">
                <KeyRound className="h-4 w-4 shrink-0" />
                如何切换到支持免费层的 Gemini API Key
              </div>
              <ol className="list-decimal space-y-1.5 pl-4 leading-relaxed text-amber-900/90 dark:text-amber-100/90">
                <li>
                  打开 Google AI Studio API Keys 页面，选择或新建一个<strong>未绑定付费受限项目、且所在区域支持免费额度</strong>的项目并复制 API Key。
                </li>
                <li>
                  点击本页右上角 AI Studio 菜单中的 <strong>Settings &gt; Secrets</strong>：在{' '}
                  <code className="font-num rounded bg-amber-200/60 px-1.5 py-0.5 text-[11px] dark:bg-amber-900/60">
                    GEMINI_API_KEY
                  </code>{' '}
                  下拉框选择可用项目，或直接新建名为{' '}
                  <code className="font-num rounded bg-amber-200/60 px-1.5 py-0.5 text-[11px] dark:bg-amber-900/60">
                    Gemini01
                  </code>{' '}
                  的变量粘贴密钥（系统已支持自动优先读取）。
                </li>
                <li>
                  保存 Secrets 后等待约 1–2 秒环境变量生效，直接点击上方「重新检测免费层」即可验证连通性。
                </li>
              </ol>
            </div>
          )}

          {/* Actionable Guidance for OpenRouter free channel */}
          {showOpenRouterGuide && (
            <div className="space-y-2 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-muted)] px-4 py-3.5 text-xs text-[var(--text-secondary)]">
              <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
                <KeyRound className="h-4 w-4 shrink-0 text-accent" />
                OpenRouter 免费开源模型预留通道说明
              </div>
              <p className="leading-relaxed">
                若要启用 <code className="font-num rounded bg-[var(--surface-elevated)] px-1 py-0.5 text-[11px]">openrouter/free</code> 动态免费路由，请在右上角{' '}
                <strong>Settings &gt; Secrets</strong> 中新增{' '}
                <code className="font-num rounded bg-[var(--surface-elevated)] px-1 py-0.5 text-[11px]">
                  OPENROUTER_API_KEY
                </code>
                （仅服务端读取，不会出现在前端界面或浏览器缓存中）。
              </p>
              <p className="leading-relaxed text-[var(--text-muted)]">
                说明：蚂蚁数科 Agentar MaaS 独立通道已接入{' '}
                <code className="font-num text-[var(--text-secondary)]">deepseek-v4-pro</code>、
                <code className="font-num text-[var(--text-secondary)]">qwen4-max</code>、
                <code className="font-num text-[var(--text-secondary)]">glm-5.4</code>、
                <code className="font-num text-[var(--text-secondary)]">kimi-k3.1-pro</code>、
                <code className="font-num text-[var(--text-secondary)]">minimax-m4</code>、
                <code className="font-num text-[var(--text-secondary)]">ling-3.2-air</code> 等主力文字模型（读取{' '}
                <code className="font-num text-[var(--text-secondary)]">Agentar_API_Key</code>），可在下方点击「单测」分别验证连通状态。
              </p>
            </div>
          )}

          {!showOpenRouterGuide && (
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3 text-xs text-[var(--text-muted)] leading-relaxed">
              说明：蚂蚁数科 Agentar MaaS（已接入 <code className="font-num text-[var(--text-secondary)]">deepseek-v4-pro</code>、
              <code className="font-num text-[var(--text-secondary)]">qwen4-max</code>、
              <code className="font-num text-[var(--text-secondary)]">glm-5.4</code>、
              <code className="font-num text-[var(--text-secondary)]">kimi-k3.1-pro</code>、
              <code className="font-num text-[var(--text-secondary)]">minimax-m4</code>、
              <code className="font-num text-[var(--text-secondary)]">ling-3.2-air</code> 及原有{' '}
              <code className="font-num text-[var(--text-secondary)]">qwen3.6-plus</code> /{' '}
              <code className="font-num text-[var(--text-secondary)]">DeepSeek-V4.1-Flash-1214</code>）使用独立的{' '}
              <code className="font-num text-[var(--text-secondary)]">Agentar_API_Key</code>，不占用 Gemini 每日免费配额；预留的{' '}
              <code className="font-num text-[var(--text-secondary)]">openrouter/free</code> 仅路由当前平台实时免费开放的开源权重模型。
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
