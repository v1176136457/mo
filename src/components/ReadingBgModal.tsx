import { useEffect } from 'react';
import { BookOpen, Check, RotateCcw, Sun, X } from 'lucide-react';
import {
  ColorMode,
  PAPER_TEXTURE_PRESETS,
  PAPER_TEXTURE_STRENGTH_OPTIONS,
  PaperTextureId,
  PaperTextureStrength,
  READING_BG_INTENSITY_DEFAULT,
  READING_BG_INTENSITY_MAX,
  READING_BG_INTENSITY_MIN,
  READING_BG_PRESETS,
  ReadingBgId,
} from '../types';

interface ReadingBgModalProps {
  open: boolean;
  colorMode: ColorMode;
  readingBg: ReadingBgId;
  readingBgIntensity: number;
  paperTexture: PaperTextureId;
  paperTextureStrength: PaperTextureStrength;
  onSelectReadingBg: (id: ReadingBgId) => void;
  onChangeIntensity: (value: number) => void;
  onSelectPaperTexture: (id: PaperTextureId) => void;
  onChangeTextureStrength: (strength: PaperTextureStrength) => void;
  onSwitchToLightAndApply: (id: ReadingBgId) => void;
  onClose: () => void;
}

const TEXTURE_THUMB_STYLE: Record<PaperTextureId, { backgroundImage: string; backgroundSize: string }> = {
  none: { backgroundImage: 'none', backgroundSize: 'auto' },
  xuan: {
    backgroundImage:
      'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'120\' height=\'120\'%3E%3Cfilter id=\'n\'%3E%3CfeTurbulence type=\'fractalNoise\' baseFrequency=\'0.05 0.22\' numOctaves=\'2\' seed=\'7\'/%3E%3CfeColorMatrix type=\'matrix\' values=\'0 0 0 0 0.28  0 0 0 0 0.22  0 0 0 0 0.14  0 0 0 0.24 0\'/%3E%3C/filter%3E%3Crect width=\'120\' height=\'120\' filter=\'url(%23n)\'/%3E%3Cg stroke=\'%235a4630\' stroke-opacity=\'0.32\' stroke-width=\'0.7\' fill=\'none\'%3E%3Cpath d=\'M6 18c16-4 28 5 42 1M62 12c14 7 25-4 40 4M14 58c18 5 30-6 48-1M76 52c14-7 28 5 42-2M10 96c20-5 36 4 52-2M74 92c16 5 30-4 44 2\'/%3E%3C/g%3E%3C/svg%3E")',
    backgroundSize: '96px 96px',
  },
  'parchment-stain': {
    backgroundImage:
      'radial-gradient(ellipse 46px 32px at 22% 28%, rgba(126, 86, 38, 0.28), transparent 72%), radial-gradient(ellipse 52px 36px at 80% 72%, rgba(108, 72, 32, 0.24), transparent 70%), radial-gradient(ellipse 36px 26px at 72% 20%, rgba(140, 102, 52, 0.2), transparent 70%)',
    backgroundSize: '100% 100%',
  },
  'matte-grain': {
    backgroundImage:
      'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'90\' height=\'90\'%3E%3Cfilter id=\'g\'%3E%3CfeTurbulence type=\'fractalNoise\' baseFrequency=\'0.9\' numOctaves=\'2\' stitchTiles=\'stitch\'/%3E%3CfeColorMatrix type=\'matrix\' values=\'0 0 0 0 0.2  0 0 0 0 0.17  0 0 0 0 0.13  0 0 0 0.22 0\'/%3E%3C/filter%3E%3Crect width=\'90\' height=\'90\' filter=\'url(%23g)\'/%3E%3C/svg%3E")',
    backgroundSize: '90px 90px',
  },
  'linen-weave': {
    backgroundImage:
      'repeating-linear-gradient(0deg, rgba(48, 40, 28, 0.12) 0px, rgba(48, 40, 28, 0.12) 1px, transparent 1px, transparent 4px), repeating-linear-gradient(90deg, rgba(48, 40, 28, 0.1) 0px, rgba(48, 40, 28, 0.1) 1px, transparent 1px, transparent 5px)',
    backgroundSize: '20px 16px',
  },
  'grid-letter': {
    backgroundImage:
      'linear-gradient(to right, rgba(40, 56, 46, 0.2) 1px, transparent 1px), linear-gradient(to bottom, rgba(40, 56, 46, 0.2) 1px, transparent 1px)',
    backgroundSize: '12px 12px',
  },
};

const DARK_TEXTURE_THUMB_STYLE: Record<PaperTextureId, { backgroundImage: string; backgroundSize: string }> = {
  none: { backgroundImage: 'none', backgroundSize: 'auto' },
  xuan: {
    backgroundImage:
      'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'120\' height=\'120\'%3E%3Cfilter id=\'n\'%3E%3CfeTurbulence type=\'fractalNoise\' baseFrequency=\'0.05 0.22\' numOctaves=\'2\' seed=\'7\'/%3E%3CfeColorMatrix type=\'matrix\' values=\'0 0 0 0 0.92  0 0 0 0 0.89  0 0 0 0 0.82  0 0 0 0.16 0\'/%3E%3C/filter%3E%3Crect width=\'120\' height=\'120\' filter=\'url(%23n)\'/%3E%3Cg stroke=\'%23efe9dc\' stroke-opacity=\'0.32\' stroke-width=\'0.7\' fill=\'none\'%3E%3Cpath d=\'M6 18c16-4 28 5 42 1M62 12c14 7 25-4 40 4M14 58c18 5 30-6 48-1M76 52c14-7 28 5 42-2M10 96c20-5 36 4 52-2M74 92c16 5 30-4 44 2\'/%3E%3C/g%3E%3C/svg%3E")',
    backgroundSize: '96px 96px',
  },
  'parchment-stain': {
    backgroundImage:
      'radial-gradient(ellipse 46px 32px at 22% 28%, rgba(218, 190, 140, 0.2), transparent 72%), radial-gradient(ellipse 52px 36px at 80% 72%, rgba(190, 162, 118, 0.18), transparent 70%)',
    backgroundSize: '100% 100%',
  },
  'matte-grain': {
    backgroundImage:
      'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'90\' height=\'90\'%3E%3Cfilter id=\'g\'%3E%3CfeTurbulence type=\'fractalNoise\' baseFrequency=\'0.9\' numOctaves=\'2\' stitchTiles=\'stitch\'/%3E%3CfeColorMatrix type=\'matrix\' values=\'0 0 0 0 0.94  0 0 0 0 0.92  0 0 0 0 0.88  0 0 0 0.2 0\'/%3E%3C/filter%3E%3Crect width=\'90\' height=\'90\' filter=\'url(%23g)\'/%3E%3C/svg%3E")',
    backgroundSize: '90px 90px',
  },
  'linen-weave': {
    backgroundImage:
      'repeating-linear-gradient(0deg, rgba(242, 236, 224, 0.13) 0px, rgba(242, 236, 224, 0.13) 1px, transparent 1px, transparent 4px), repeating-linear-gradient(90deg, rgba(242, 236, 224, 0.1) 0px, rgba(242, 236, 224, 0.1) 1px, transparent 1px, transparent 5px)',
    backgroundSize: '20px 16px',
  },
  'grid-letter': {
    backgroundImage:
      'linear-gradient(to right, rgba(226, 232, 228, 0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(226, 232, 228, 0.18) 1px, transparent 1px)',
    backgroundSize: '12px 12px',
  },
};

export function ReadingBgModal({
  open,
  colorMode,
  readingBg,
  readingBgIntensity,
  paperTexture,
  paperTextureStrength,
  onSelectReadingBg,
  onChangeIntensity,
  onSelectPaperTexture,
  onChangeTextureStrength,
  onSwitchToLightAndApply,
  onClose,
}: ReadingBgModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const isDark = colorMode === 'dark';
  const activePreset = READING_BG_PRESETS.find((p) => p.id === readingBg) || READING_BG_PRESETS[0];
  const activeTexture =
    PAPER_TEXTURE_PRESETS.find((t) => t.id === paperTexture) || PAPER_TEXTURE_PRESETS[0];
  const sliderDisabled = isDark || readingBg === 'default';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="reading-bg-modal-title"
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-elevated)] shadow-2xl transition-colors duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[var(--border)] px-6 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-muted)]">
              <h2
                id="reading-bg-modal-title"
                className="flex items-center gap-2 text-base font-bold text-[var(--text-primary)]"
              >
                <BookOpen className="h-4 w-4 shrink-0 text-accent" />
                阅读背景与纸纹质感
              </h2>
              <span aria-hidden="true">·</span>
              <span>{isDark ? '夜间纸纹可调' : `当前：${activePreset.label} / ${activeTexture.label}`}</span>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              全局统一护眼底色与书页纸纹，正文写作区与长文阅读区自动提升纹理清晰度。
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="focus-accent inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)]"
            aria-label="关闭阅读背景设置"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Dark mode hint bar */}
        {isDark && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-muted)] px-6 py-2.5 text-xs text-[var(--text-secondary)]">
            <span className="flex items-center gap-1.5">
              <Sun className="h-3.5 w-3.5 shrink-0 text-accent" />
              夜间模式保留低反差暗面纸纹；护眼底色与浓度调节在白天模式下生效。
            </span>
            <button
              type="button"
              onClick={() => onSwitchToLightAndApply(readingBg === 'default' ? 'bean-green' : readingBg)}
              className="focus-accent font-medium text-accent hover:underline whitespace-nowrap shrink-0"
            >
              切至白天体验豆绿
            </button>
          </div>
        )}

        {/* Scrollable body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {/* Live book-page preview */}
          <div className="paper-prose-surface rounded-xl border border-[var(--border-strong)] px-5 py-4 transition-colors duration-150">
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
              <span className="font-medium text-[var(--text-secondary)]">书页效果实时预览</span>
              <span className="font-num whitespace-nowrap">
                {isDark ? '夜间暗面' : readingBg === 'default' ? '素宣基准' : `浓度 ${readingBgIntensity}%`}
                {' · '}
                {activeTexture.label}
              </span>
            </div>
            <p className="font-prose-serif text-[15px] leading-[1.8] text-[var(--text-primary)]">
              窗外细雨敲在青石板上，灯影微摇。他合上泛黄的旧册，指腹抚过纸页间细密的纤维与墨痕，忽然想起了三年前那个同样潮湿的夜晚。
            </p>
          </div>

          {/* Color intensity slider */}
          <div className="space-y-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <label htmlFor="reading-bg-intensity" className="text-xs font-semibold text-[var(--text-primary)]">
                  护眼底色浓度
                </label>
                <span className="font-num text-xs font-semibold text-accent">
                  {readingBgIntensity}%
                </span>
              </div>
              <div className="flex items-center gap-3 text-xs">
                {!isDark && readingBg === 'default' && (
                  <button
                    type="button"
                    onClick={() => onSelectReadingBg('bean-green')}
                    className="focus-accent font-medium text-accent hover:underline whitespace-nowrap"
                  >
                    先启用豆绿调节
                  </button>
                )}
                <button
                  type="button"
                  disabled={readingBgIntensity === READING_BG_INTENSITY_DEFAULT}
                  onClick={() => onChangeIntensity(READING_BG_INTENSITY_DEFAULT)}
                  className="focus-accent inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-40 whitespace-nowrap"
                >
                  <RotateCcw className="h-3 w-3" />
                  重置 100%
                </button>
              </div>
            </div>
            <input
              id="reading-bg-intensity"
              type="range"
              min={READING_BG_INTENSITY_MIN}
              max={READING_BG_INTENSITY_MAX}
              step={5}
              value={readingBgIntensity}
              disabled={sliderDisabled}
              onChange={(e) => onChangeIntensity(Number(e.target.value))}
              className="range-accent w-full"
            />
            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span>淡雅 {READING_BG_INTENSITY_MIN}%</span>
              <span>标准 {READING_BG_INTENSITY_DEFAULT}%（推荐护眼）</span>
              <span>浓郁 {READING_BG_INTENSITY_MAX}%</span>
            </div>
          </div>

          {/* Preset 2x5 Grid */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[var(--text-secondary)]">护眼底色预设</h3>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {READING_BG_PRESETS.map((preset) => {
                const selected = readingBg === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      if (isDark) {
                        onSwitchToLightAndApply(preset.id);
                      } else {
                        onSelectReadingBg(preset.id);
                      }
                    }}
                    aria-pressed={selected}
                    className={`focus-accent group flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-all duration-150 ${
                      selected
                        ? 'border-[var(--primary)] bg-[var(--surface-muted)]'
                        : 'border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-muted)]/60'
                    }`}
                  >
                    <span
                      className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border shadow-[inset_0_1px_0_rgba(255,255,255,0.5)]"
                      style={{
                        background: preset.swatch,
                        borderColor: preset.swatchBorder,
                      }}
                    >
                      {selected && (
                        <Check
                          className="h-4 w-4 text-[#152116]"
                          strokeWidth={2.6}
                        />
                      )}
                      {!selected && preset.frosted && (
                        <span
                          aria-hidden="true"
                          className="h-4 w-4 rounded border border-white/60 bg-white/40 backdrop-blur-sm"
                        />
                      )}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`truncate text-sm font-semibold ${
                            selected ? 'text-accent' : 'text-[var(--text-primary)]'
                          }`}
                        >
                          {preset.label}
                        </span>
                        {preset.frosted && (
                          <>
                            <span aria-hidden="true" className="text-[11px] text-[var(--text-muted)]">
                              ·
                            </span>
                            <span className="text-[11px] font-medium text-[var(--text-muted)] whitespace-nowrap">
                              磨砂
                            </span>
                          </>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-xs text-[var(--text-muted)]">
                        {preset.desc}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Paper texture selector */}
          <div className="space-y-3 border-t border-[var(--border)] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[var(--text-secondary)]">纸质书籍纹理</h3>
              <div className="flex items-center gap-1 rounded-lg bg-[var(--surface-muted)] p-0.5">
                {PAPER_TEXTURE_STRENGTH_OPTIONS.map((opt) => {
                  const active = paperTextureStrength === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={paperTexture === 'none'}
                      onClick={() => onChangeTextureStrength(opt.id)}
                      className={`focus-accent rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap disabled:opacity-45 ${
                        active
                          ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-sm'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {PAPER_TEXTURE_PRESETS.map((tex) => {
                const selected = paperTexture === tex.id;
                const thumbStyle = isDark ? DARK_TEXTURE_THUMB_STYLE[tex.id] : TEXTURE_THUMB_STYLE[tex.id];
                return (
                  <button
                    key={tex.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onSelectPaperTexture(tex.id)}
                    className={`focus-accent flex flex-col gap-2 rounded-xl border p-2.5 text-left transition-all duration-150 ${
                      selected
                        ? 'border-[var(--primary)] bg-[var(--surface-muted)]'
                        : 'border-[var(--border)] bg-[var(--surface)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-muted)]/60'
                    }`}
                  >
                    <div
                      className="flex h-11 w-full items-center justify-end rounded-lg border border-[var(--border)] px-2"
                      style={{
                        backgroundColor: isDark ? '#1e242b' : activePreset.id === 'default' ? '#f6f1e6' : activePreset.id === 'frosted-mica' ? '#d4e2ea' : activePreset.id === 'frosted-jade' ? '#ded8c4' : activePreset.swatch,
                        backgroundImage: thumbStyle.backgroundImage,
                        backgroundSize: thumbStyle.backgroundSize,
                      }}
                    >
                      {selected && (
                        <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[var(--primary)] text-white shadow-sm">
                          <Check className="h-3 w-3" strokeWidth={2.8} />
                        </span>
                      )}
                    </div>
                    <div className="min-w-0">
                      <div
                        className={`truncate text-xs font-semibold ${
                          selected ? 'text-accent' : 'text-[var(--text-primary)]'
                        }`}
                      >
                        {tex.label}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                        {tex.desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-[var(--border)] bg-[var(--surface-muted)]/60 px-6 py-3">
          <button
            type="button"
            disabled={
              readingBg === 'default' &&
              readingBgIntensity === READING_BG_INTENSITY_DEFAULT &&
              paperTexture === 'none'
            }
            onClick={() => {
              onSelectReadingBg('default');
              onChangeIntensity(READING_BG_INTENSITY_DEFAULT);
              onSelectPaperTexture('none');
              if (isDark) onClose();
            }}
            className="focus-accent text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 whitespace-nowrap"
          >
            恢复默认素宣
          </button>
          <button
            type="button"
            onClick={onClose}
            className="btn-accent focus-accent rounded-lg px-4 py-1.5 text-xs font-medium whitespace-nowrap"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
