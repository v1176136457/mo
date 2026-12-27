import { useEffect, useState } from 'react';
import {
  ACCENT_PRESETS,
  AccentTheme,
  ColorMode,
  FREE_MODEL_OPTIONS,
  FreeModelId,
  PAPER_TEXTURE_PRESETS,
  PAPER_TEXTURE_STRENGTH_OPTIONS,
  PaperTextureId,
  PaperTextureStrength,
  READING_BG_INTENSITY_DEFAULT,
  READING_BG_INTENSITY_MAX,
  READING_BG_INTENSITY_MIN,
  READING_BG_PRESETS,
  ReadingBgId,
  ThinkingLevelOption,
  normalizeThinkingLevel,
} from '../types';

export const STORAGE_THEME = 'moshu::theme';
export const STORAGE_ACCENT = 'moshu::accent';
export const STORAGE_READING_BG = 'moshu::reading_bg';
export const STORAGE_READING_BG_INTENSITY = 'moshu::reading_bg_intensity';
export const STORAGE_PAPER_TEXTURE = 'moshu::paper_texture';
export const STORAGE_TEXTURE_STRENGTH = 'moshu::texture_strength';
export const STORAGE_MODEL = 'moshu::default_model';
export const STORAGE_THINKING = 'moshu::default_thinking';

export function useThemePreferences() {
  const [colorMode, setColorMode] = useState<ColorMode>(() => {
    try {
      return localStorage.getItem(STORAGE_THEME) === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  const [accent, setAccent] = useState<AccentTheme>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_ACCENT) as AccentTheme | null;
      return ACCENT_PRESETS.some((p) => p.id === saved) ? (saved as AccentTheme) : 'emerald';
    } catch {
      return 'emerald';
    }
  });

  const [readingBg, setReadingBg] = useState<ReadingBgId>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_READING_BG) as ReadingBgId | null;
      return READING_BG_PRESETS.some((p) => p.id === saved) ? (saved as ReadingBgId) : 'default';
    } catch {
      return 'default';
    }
  });

  const [readingBgIntensity, setReadingBgIntensity] = useState<number>(() => {
    try {
      const raw = Number(localStorage.getItem(STORAGE_READING_BG_INTENSITY));
      if (!Number.isFinite(raw) || raw === 0) return READING_BG_INTENSITY_DEFAULT;
      return Math.min(READING_BG_INTENSITY_MAX, Math.max(READING_BG_INTENSITY_MIN, Math.round(raw)));
    } catch {
      return READING_BG_INTENSITY_DEFAULT;
    }
  });

  const [paperTexture, setPaperTexture] = useState<PaperTextureId>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_PAPER_TEXTURE) as PaperTextureId | null;
      return PAPER_TEXTURE_PRESETS.some((p) => p.id === saved) ? (saved as PaperTextureId) : 'none';
    } catch {
      return 'none';
    }
  });

  const [paperTextureStrength, setPaperTextureStrength] = useState<PaperTextureStrength>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_TEXTURE_STRENGTH) as PaperTextureStrength | null;
      return PAPER_TEXTURE_STRENGTH_OPTIONS.some((p) => p.id === saved)
        ? (saved as PaperTextureStrength)
        : 'medium';
    } catch {
      return 'medium';
    }
  });

  const [defaultModel, setDefaultModel] = useState<FreeModelId>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_MODEL) as FreeModelId | null;
      return FREE_MODEL_OPTIONS.some((m) => m.id === saved) ? (saved as FreeModelId) : 'gemini-helium';
    } catch {
      return 'gemini-helium';
    }
  });

  const [defaultThinkingLevel, setDefaultThinkingLevel] = useState<ThinkingLevelOption>(() => {
    try {
      const savedModel = (localStorage.getItem(STORAGE_MODEL) as FreeModelId | null) || 'gemini-helium';
      const savedThinking = localStorage.getItem(STORAGE_THINKING) as ThinkingLevelOption | null;
      return normalizeThinkingLevel(savedModel, savedThinking || 'auto');
    } catch {
      return 'auto';
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-accent', accent);
    root.setAttribute('data-reading-bg', readingBg);
    root.style.setProperty('--rbg-intensity', String(readingBgIntensity));
    root.setAttribute('data-paper-texture', paperTexture);
    root.setAttribute('data-texture-strength', paperTextureStrength);
    if (colorMode === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');

    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', colorMode === 'dark' ? '#0f1214' : '#faf8f4');
    }

    try {
      localStorage.setItem(STORAGE_THEME, colorMode);
      localStorage.setItem(STORAGE_ACCENT, accent);
      localStorage.setItem(STORAGE_READING_BG, readingBg);
      localStorage.setItem(STORAGE_READING_BG_INTENSITY, String(readingBgIntensity));
      localStorage.setItem(STORAGE_PAPER_TEXTURE, paperTexture);
      localStorage.setItem(STORAGE_TEXTURE_STRENGTH, paperTextureStrength);
      localStorage.setItem(STORAGE_MODEL, defaultModel);
      localStorage.setItem(STORAGE_THINKING, defaultThinkingLevel);
    } catch {
      // ignore storage quota errors
    }
  }, [
    colorMode,
    accent,
    readingBg,
    readingBgIntensity,
    paperTexture,
    paperTextureStrength,
    defaultModel,
    defaultThinkingLevel,
  ]);

  return {
    colorMode,
    setColorMode,
    accent,
    setAccent,
    readingBg,
    setReadingBg,
    readingBgIntensity,
    setReadingBgIntensity,
    paperTexture,
    setPaperTexture,
    paperTextureStrength,
    setPaperTextureStrength,
    defaultModel,
    setDefaultModel,
    defaultThinkingLevel,
    setDefaultThinkingLevel,
  };
}
