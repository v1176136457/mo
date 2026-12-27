import { BarChart3, ShieldCheck, Sparkles } from 'lucide-react';
import type { DiagnosticKind, NovelDiagnosticBucket } from '../../novelDiagnostics';
import {
  Novel,
  PLATFORM_OPTIONS,
  StyleFusionCard,
  WORK_MODE_OPTIONS,
  WorkMode,
  getEffectiveWorkMode,
  getWorkModeMeta,
} from '../../types';

interface StudioNovelInfoSectionProps {
  novel: Novel;
  fusionCards: StyleFusionCard[];
  diagBucket: NovelDiagnosticBucket;
  onOpenDiagnostic: (kind: DiagnosticKind) => void;
  onUpdateNovel: (updater: (prev: Novel) => Novel) => void;
  notify: (msg: string, kind?: 'success' | 'error' | 'info') => void;
}

export function StudioNovelInfoSection({
  novel,
  fusionCards,
  diagBucket,
  onOpenDiagnostic,
  onUpdateNovel,
  notify,
}: StudioNovelInfoSectionProps) {
  const workMode = getEffectiveWorkMode(novel);
  const workModeMeta = getWorkModeMeta(workMode);

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="mx-auto max-w-4xl space-y-5">
        <div className="flex flex-wrap items-center gap-2.5">
          {(
            [
              { id: 'potential' as const, label: '网文潜力评估', icon: BarChart3, count: diagBucket.potential.length },
              { id: 'compliance' as const, label: '作品过审预检', icon: ShieldCheck, count: diagBucket.compliance.length },
              { id: 'distill' as const, label: '文风蒸馏', icon: Sparkles, count: diagBucket.distill.length },
            ]
          ).map(({ id, label, icon: Icon, count }) => (
            <button
              key={id}
              type="button"
              onClick={() => onOpenDiagnostic(id)}
              className="btn-accent inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-opacity hover:opacity-95"
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{label}</span>
              {count > 0 && (
                <span className="font-num ml-0.5 text-[11px] opacity-80">({count})</span>
              )}
            </button>
          ))}
          <span className="ml-auto text-[11px] text-[var(--text-muted)]">
            支持按平台定向诊断，报告自动缓存于本地
          </span>
        </div>

        <div className="surface-card space-y-4 rounded-xl p-5">
          <h2 className="text-sm font-bold text-accent">基础立项档案</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs text-[var(--text-muted)]">书名</label>
              <input
                type="text"
                value={novel.title}
                onChange={(e) => onUpdateNovel((p) => ({ ...p, title: e.target.value, updatedAt: Date.now() }))}
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-sm font-semibold"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--text-muted)]">频道</label>
              <select
                value={novel.channel}
                onChange={(e) =>
                  onUpdateNovel((p) => ({
                    ...p,
                    channel: e.target.value as '男频' | '女频' | '通用',
                    updatedAt: Date.now(),
                  }))
                }
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
              >
                <option value="男频">男频</option>
                <option value="女频">女频</option>
                <option value="通用">通用</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--text-muted)]">目标平台风格</label>
              <select
                value={novel.platform}
                onChange={(e) => onUpdateNovel((p) => ({ ...p, platform: e.target.value, updatedAt: Date.now() }))}
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
              >
                {PLATFORM_OPTIONS.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs text-[var(--text-muted)]">体裁工作空间</label>
              <select
                value={workMode}
                onChange={(e) => {
                  const nextMode = e.target.value as WorkMode;
                  onUpdateNovel((p) => ({
                    ...p,
                    workMode: nextMode,
                    updatedAt: Date.now(),
                  }));
                  notify(`已切换工作空间为「${getWorkModeMeta(nextMode).label}」`, 'success');
                }}
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs font-medium"
              >
                {WORK_MODE_OPTIONS.map((w) => (
                  <option key={w.id} value={w.id}>{w.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--text-muted)]">赛道定位</label>
              <input
                type="text"
                value={novel.categoryLine}
                onChange={(e) => onUpdateNovel((p) => ({ ...p, categoryLine: e.target.value, updatedAt: Date.now() }))}
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--text-muted)]">目标篇幅（万字）</label>
              <input
                type="number"
                min={0.1}
                step={workMode === 'short_story' ? 0.1 : 1}
                max={10000}
                value={novel.targetWordCountWan}
                onChange={(e) =>
                  onUpdateNovel((p) => ({
                    ...p,
                    targetWordCountWan: Math.max(0.1, Number(e.target.value) || 1),
                    updatedAt: Date.now(),
                  }))
                }
                className="font-num focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-[var(--text-muted)]">关联炼字熔炉风格卡</label>
              <select
                value={novel.fusionCardId || ''}
                onChange={(e) =>
                  onUpdateNovel((p) => ({ ...p, fusionCardId: e.target.value || null, updatedAt: Date.now() }))
                }
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
              >
                <option value="">不使用额外融合卡</option>
                {fusionCards.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="flex items-end">
              <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                {workModeMeta.studioHint}
              </p>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs text-[var(--text-muted)]">一句话卖点</label>
            <input
              type="text"
              value={novel.tagline}
              onChange={(e) => onUpdateNovel((p) => ({ ...p, tagline: e.target.value, updatedAt: Date.now() }))}
              placeholder="用一句抓人的反差或冲突概括全书核心卖点"
              className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-[var(--text-muted)]">黄金简介</label>
            <textarea
              rows={4}
              value={novel.synopsis}
              onChange={(e) => onUpdateNovel((p) => ({ ...p, synopsis: e.target.value, updatedAt: Date.now() }))}
              className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-3 text-xs leading-relaxed"
            />
          </div>
        </div>

        <div className="surface-card space-y-4 rounded-xl p-5">
          <h2 className="text-sm font-bold text-accent">核心设定与主角骨架</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-[var(--text-muted)]">金手指机制与限制</label>
              <textarea
                rows={3}
                value={novel.goldenFinger}
                onChange={(e) => onUpdateNovel((p) => ({ ...p, goldenFinger: e.target.value, updatedAt: Date.now() }))}
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-2.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--text-muted)]">全书核心冲突</label>
              <textarea
                rows={3}
                value={novel.coreConflict}
                onChange={(e) => onUpdateNovel((p) => ({ ...p, coreConflict: e.target.value, updatedAt: Date.now() }))}
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-2.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--text-muted)]">世界规则铁律</label>
              <textarea
                rows={3}
                value={novel.worldRules}
                onChange={(e) => onUpdateNovel((p) => ({ ...p, worldRules: e.target.value, updatedAt: Date.now() }))}
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-2.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--text-muted)]">力量 / 等级体系</label>
              <textarea
                rows={3}
                value={novel.powerHierarchy}
                onChange={(e) => onUpdateNovel((p) => ({ ...p, powerHierarchy: e.target.value, updatedAt: Date.now() }))}
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-2.5 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs text-[var(--text-muted)]">主角身份与性格</label>
              <textarea
                rows={3}
                value={novel.protagonistProfile.identity}
                onChange={(e) =>
                  onUpdateNovel((p) => ({
                    ...p,
                    protagonistProfile: { ...p.protagonistProfile, identity: e.target.value },
                    updatedAt: Date.now(),
                  }))
                }
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-2.5 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-[var(--text-muted)]">三阶段升级路线</label>
              <textarea
                rows={3}
                value={novel.protagonistProfile.upgradePath}
                onChange={(e) =>
                  onUpdateNovel((p) => ({
                    ...p,
                    protagonistProfile: { ...p.protagonistProfile, upgradePath: e.target.value },
                    updatedAt: Date.now(),
                  }))
                }
                className="focus-accent w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface-elevated)] p-2.5 text-xs"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
