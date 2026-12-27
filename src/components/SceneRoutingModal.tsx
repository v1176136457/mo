import { useEffect } from 'react';
import { RotateCcw, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import {
  MODEL_CAPABILITY_PROFILES,
  ProviderAvailability,
  SCENE_ROUTE_OPTIONS,
  buildRecommendedSceneRouting,
  formatModelOptionLabel,
} from '../modelRouting';
import {
  FREE_MODEL_OPTIONS,
  FreeModelId,
  SceneModelRoutingConfig,
  SceneRouteKey,
  THINKING_LEVEL_OPTIONS,
  ThinkingLevelOption,
  getModelMeta,
  normalizeThinkingLevel,
} from '../types';

interface SceneRoutingModalProps {
  open: boolean;
  sceneRouting: SceneModelRoutingConfig;
  globalModel: FreeModelId;
  globalThinkingLevel: ThinkingLevelOption;
  providerAvailability: ProviderAvailability;
  onChange: (next: SceneModelRoutingConfig) => void;
  onClose: () => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

export function SceneRoutingModal({
  open,
  sceneRouting,
  globalModel,
  globalThinkingLevel,
  providerAvailability,
  onChange,
  onClose,
  notify,
}: SceneRoutingModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const agentarReady = providerAvailability.agentar;

  const handleUpdateScene = (
    key: SceneRouteKey,
    nextModel: FreeModelId,
    nextThinking?: ThinkingLevelOption
  ) => {
    const safeThinking = normalizeThinkingLevel(
      nextModel,
      nextThinking ?? sceneRouting.scenes[key]?.thinkingLevel ?? 'auto'
    );
    onChange({
      ...sceneRouting,
      mode: 'smart_recommended',
      scenes: {
        ...sceneRouting.scenes,
        [key]: { model: nextModel, thinkingLevel: safeThinking },
      },
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="分场景智能模型调度"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="surface-card flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="h-5 w-5 text-accent" />
            <div>
              <h2 className="text-base font-bold text-[var(--text-primary)]">
                分场景智能模型调度与配额省额策略
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                将高配额 500 RPD 轻量通道分配给抽卡/挑 Skill，旗舰 1M/强推理配额集中用于总纲、十维自检与正文。
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface-muted)]/40 px-6 py-3">
          <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => onChange({ ...sceneRouting, mode: 'smart_recommended' })}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium whitespace-nowrap transition-colors ${
                sceneRouting.mode === 'smart_recommended'
                  ? 'bg-accent text-white font-semibold'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              分场景自动推荐（省额最优）
            </button>
            <button
              type="button"
              onClick={() => onChange({ ...sceneRouting, mode: 'follow_global' })}
              className={`rounded-md px-3 py-1.5 font-medium whitespace-nowrap transition-colors ${
                sceneRouting.mode === 'follow_global'
                  ? 'bg-accent text-white font-semibold'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              全部跟随右上角默认（{getModelMeta(globalModel).shortLabel}）
            </button>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <span className="text-[var(--text-muted)]">
              Agentar MaaS 通道：{agentarReady ? '已就绪（优先调度旗舰）' : '未配置密钥（已自动降级为 Gemini 最优通道）'}
            </span>
            <button
              type="button"
              onClick={() => {
                onChange(buildRecommendedSceneRouting(agentarReady));
                notify('已恢复分场景最佳省额推荐配置', 'success');
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-2.5 py-1.5 font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              一键恢复推荐
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-2.5">
          {sceneRouting.mode === 'follow_global' && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/[0.06] px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200">
              当前已锁定「跟随右上角全局模型」模式（{getModelMeta(globalModel).label} / 思考:
              {THINKING_LEVEL_OPTIONS.find((t) => t.id === globalThinkingLevel)?.shortLabel || '直出'}
              ）。任一工作区下拉仍可单独临场改选，或切回「分场景自动推荐」。
            </div>
          )}

          {SCENE_ROUTE_OPTIONS.map((meta) => {
            const currentEntry = sceneRouting.scenes[meta.key];
            const recModel = agentarReady
              ? meta.recommendedPrimary
              : meta.recommendedGeminiFallback;
            const activeModel =
              sceneRouting.mode === 'follow_global'
                ? globalModel
                : currentEntry?.model || recModel;
            const activeThinking =
              sceneRouting.mode === 'follow_global'
                ? normalizeThinkingLevel(activeModel, globalThinkingLevel)
                : normalizeThinkingLevel(
                    activeModel,
                    currentEntry?.thinkingLevel || meta.defaultThinking
                  );
            const activeProfile = MODEL_CAPABILITY_PROFILES[activeModel];
            const supportedThinking = getModelMeta(activeModel).supportedThinkingLevels;

            return (
              <div
                key={meta.key}
                className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-[var(--text-primary)]">{meta.label}</h3>
                    <span className="text-[11px] font-medium text-accent">{meta.shortLabel}</span>
                    {activeModel === recModel && (
                      <span className="font-num text-[11px] font-semibold text-accent">
                        · ★ 当前采用最佳推荐
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--text-secondary)]">{meta.summary}</p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    配额策略：{meta.quotaAdvice}
                    {activeProfile ? ` ｜ 所选特性：${activeProfile.specialty}` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <select
                    disabled={sceneRouting.mode === 'follow_global'}
                    value={activeModel}
                    onChange={(e) => handleUpdateScene(meta.key, e.target.value as FreeModelId)}
                    className="focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 text-xs disabled:opacity-60"
                    aria-label={`${meta.label}模型选择`}
                  >
                    {FREE_MODEL_OPTIONS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {formatModelOptionLabel(m.id, recModel)}
                      </option>
                    ))}
                  </select>

                  <select
                    disabled={
                      sceneRouting.mode === 'follow_global' || supportedThinking.length <= 1
                    }
                    value={activeThinking}
                    onChange={(e) =>
                      handleUpdateScene(
                        meta.key,
                        activeModel,
                        e.target.value as ThinkingLevelOption
                      )
                    }
                    className="focus-accent rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2 py-1.5 text-xs disabled:opacity-60"
                    aria-label={`${meta.label}思考档位`}
                  >
                    {THINKING_LEVEL_OPTIONS.map((opt) => {
                      const ok = supportedThinking.includes(opt.id);
                      return (
                        <option key={opt.id} value={opt.id} disabled={!ok}>
                          思考:{opt.shortLabel}{!ok ? '(不支持)' : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
