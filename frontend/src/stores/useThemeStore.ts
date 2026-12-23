import { create } from "zustand";

export type ThemeMode = "light" | "dark";

export type FontPresetId =
  | "editorial-serif"
  | "classic-serif"
  | "system-sans"
  | "humanist-sans"
  | "custom";

export type BuiltinFontPresetId = Exclude<FontPresetId, "custom">;

export type ThemePresetId = string;

export interface ThemeColors {
  canvas: string;
  sidebar: string;
  surface: string;
  elevated: string;
  border: string;
  ink: string;
  accent: string;
}

export interface ThemePreset {
  id: string;
  name: string;
  tagline: string;
  mode: ThemeMode;
  category: "editorial" | "developer" | "vibrant";
  colors: ThemeColors;
}

export interface FontPresetDefinition {
  id: BuiltinFontPresetId;
  name: string;
  description: string;
  headingFont: string;
  uiFont: string;
  previewText: string;
}

export const THEME_STORAGE_KEY = "learning-harness:theme:v1";

export const THEME_PRESETS: ThemePreset[] = [
  // Light Mode Presets (8)
  {
    id: "claude-editorial",
    name: "Claude Editorial",
    tagline: "Warm parchment, soft stone & terracotta",
    mode: "light",
    category: "editorial",
    colors: {
      canvas: "#FAF9F5",
      sidebar: "#F3F1EA",
      surface: "#FFFFFF",
      elevated: "#F0EDE5",
      border: "#E2DDD2",
      ink: "#1F1E1D",
      accent: "#C96442",
    },
  },
  {
    id: "paper-minimal",
    name: "Paper Minimal",
    tagline: "Crisp gallery white with refined charcoal ink",
    mode: "light",
    category: "editorial",
    colors: {
      canvas: "#FFFFFF",
      sidebar: "#F7F7F5",
      surface: "#FFFFFF",
      elevated: "#F0F0EC",
      border: "#E5E5E0",
      ink: "#18181B",
      accent: "#27272A",
    },
  },
  {
    id: "catppuccin-latte",
    name: "Catppuccin Latte",
    tagline: "Soothing pastel daylight with mauve accent",
    mode: "light",
    category: "developer",
    colors: {
      canvas: "#EFF1F5",
      sidebar: "#E6E9EF",
      surface: "#FFFFFF",
      elevated: "#DCE0E8",
      border: "#CCD0DA",
      ink: "#4C4F69",
      accent: "#8839EF",
    },
  },
  {
    id: "github-light",
    name: "GitHub Light",
    tagline: "Clean developer canvas with crisp blue focus",
    mode: "light",
    category: "developer",
    colors: {
      canvas: "#FFFFFF",
      sidebar: "#F6F8FA",
      surface: "#FFFFFF",
      elevated: "#EEF1F4",
      border: "#D0D7DE",
      ink: "#1F2328",
      accent: "#0969DA",
    },
  },
  {
    id: "solar-pop",
    name: "Solar Pop",
    tagline: "Sunlit cream workspace with vibrant tangerine",
    mode: "light",
    category: "vibrant",
    colors: {
      canvas: "#FFFDF7",
      sidebar: "#FDF5E6",
      surface: "#FFFFFF",
      elevated: "#FAECD2",
      border: "#F0D9B5",
      ink: "#292118",
      accent: "#EA580C",
    },
  },
  {
    id: "matcha-jade",
    name: "Matcha & Jade",
    tagline: "Botanical mint canvas with fresh emerald focus",
    mode: "light",
    category: "vibrant",
    colors: {
      canvas: "#F4FAF6",
      sidebar: "#E7F3EB",
      surface: "#FFFFFF",
      elevated: "#DCECE1",
      border: "#C4DFCE",
      ink: "#162B20",
      accent: "#059669",
    },
  },
  {
    id: "electric-cobalt",
    name: "Electric Cobalt",
    tagline: "Luminous sky tint with vivid cobalt blue",
    mode: "light",
    category: "vibrant",
    colors: {
      canvas: "#F6F9FF",
      sidebar: "#EAF0FE",
      surface: "#FFFFFF",
      elevated: "#DEE8FD",
      border: "#C7D7FA",
      ink: "#17213A",
      accent: "#2563EB",
    },
  },
  {
    id: "rose-quartz",
    name: "Rose Quartz",
    tagline: "Soft petal blush with bold rose crimson",
    mode: "light",
    category: "vibrant",
    colors: {
      canvas: "#FFF7FA",
      sidebar: "#FCEBF2",
      surface: "#FFFFFF",
      elevated: "#F8DCE8",
      border: "#F0C4D8",
      ink: "#2E1621",
      accent: "#E11D48",
    },
  },

  // Dark Mode Presets (8)
  {
    id: "warm-dark",
    name: "Warm Dark",
    tagline: "Deep charcoal studio with soft terracotta glow",
    mode: "dark",
    category: "editorial",
    colors: {
      canvas: "#141312",
      sidebar: "#1A1917",
      surface: "#22201E",
      elevated: "#2C2A27",
      border: "#3E3A35",
      ink: "#F4F1EB",
      accent: "#D97757",
    },
  },
  {
    id: "cursor-dark",
    name: "Cursor Dark",
    tagline: "Ultra-sleek obsidian workspace with razor blue",
    mode: "dark",
    category: "developer",
    colors: {
      canvas: "#0B0D10",
      sidebar: "#111318",
      surface: "#161920",
      elevated: "#1E222B",
      border: "#282D38",
      ink: "#EDEFF3",
      accent: "#3B82F6",
    },
  },
  {
    id: "catppuccin-mocha",
    name: "Catppuccin Mocha",
    tagline: "Velvety dark pastel with soft mauve lavender",
    mode: "dark",
    category: "developer",
    colors: {
      canvas: "#1E1E2E",
      sidebar: "#181825",
      surface: "#242438",
      elevated: "#313244",
      border: "#45475A",
      ink: "#CDD6F4",
      accent: "#CBA6F7",
    },
  },
  {
    id: "github-dark",
    name: "GitHub Dark",
    tagline: "Familiar midnight graphite with clear sky blue",
    mode: "dark",
    category: "developer",
    colors: {
      canvas: "#0D1117",
      sidebar: "#161B22",
      surface: "#161B22",
      elevated: "#21262D",
      border: "#30363D",
      ink: "#E6EDF3",
      accent: "#58A6FF",
    },
  },
  {
    id: "midnight-studio",
    name: "Midnight Studio",
    tagline: "Deep night slate with electric indigo focus",
    mode: "dark",
    category: "developer",
    colors: {
      canvas: "#090B10",
      sidebar: "#0D1017",
      surface: "#121620",
      elevated: "#1C2230",
      border: "#283044",
      ink: "#E2E8F0",
      accent: "#818CF8",
    },
  },
  {
    id: "nord-aurora",
    name: "Nord Aurora",
    tagline: "Arctic frost slate with calm glacial cyan",
    mode: "dark",
    category: "developer",
    colors: {
      canvas: "#2E3440",
      sidebar: "#272C36",
      surface: "#3B4252",
      elevated: "#434C5E",
      border: "#4C566A",
      ink: "#ECEFF4",
      accent: "#88C0D0",
    },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    tagline: "Neon dusk skyline with luminous periwinkle",
    mode: "dark",
    category: "vibrant",
    colors: {
      canvas: "#1A1B26",
      sidebar: "#16161E",
      surface: "#24283B",
      elevated: "#2F3549",
      border: "#3B4261",
      ink: "#C0CAF5",
      accent: "#7AA2F7",
    },
  },
  {
    id: "gruvbox-dark",
    name: "Gruvbox Dark",
    tagline: "Retro warm espresso with vivid amber blaze",
    mode: "dark",
    category: "vibrant",
    colors: {
      canvas: "#1D2021",
      sidebar: "#282828",
      surface: "#2E2C2B",
      elevated: "#3C3836",
      border: "#504945",
      ink: "#EBDBB2",
      accent: "#FE8019",
    },
  },
];

const THEME_PRESET_BY_ID: Record<string, ThemePreset> = Object.fromEntries(
  THEME_PRESETS.map((preset) => [preset.id, preset])
);

const DEFAULT_LIGHT_PRESET = THEME_PRESET_BY_ID["claude-editorial"];
const DEFAULT_DARK_PRESET = THEME_PRESET_BY_ID["warm-dark"];

export const FONT_PRESETS: Record<BuiltinFontPresetId, FontPresetDefinition> = {
  "editorial-serif": {
    id: "editorial-serif",
    name: "Editorial Serif",
    description: "Refined serif headings paired with crisp UI sans",
    headingFont:
      '"Iowan Old Style", "Palatino Linotype", "Book Antiqua", Georgia, serif',
    uiFont:
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", sans-serif',
    previewText: "Master mental models calmly.",
  },
  "classic-serif": {
    id: "classic-serif",
    name: "Classic Serif",
    description: "Bookish serif typography across headings & prose",
    headingFont:
      'Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif',
    uiFont:
      'Georgia, "Iowan Old Style", "Palatino Linotype", serif',
    previewText: "Deep reading & quiet study.",
  },
  "system-sans": {
    id: "system-sans",
    name: "Clean System Sans",
    description: "Crisp native Apple / system sans-serif everywhere",
    headingFont:
      '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", "Segoe UI", sans-serif',
    uiFont:
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", sans-serif',
    previewText: "Focused & modern clarity.",
  },
  "humanist-sans": {
    id: "humanist-sans",
    name: "Humanist Sans",
    description: "Warm geometric humanist letterforms for long sessions",
    headingFont:
      '"Avenir Next", "Gill Sans", "Segoe UI", Optima, sans-serif',
    uiFont:
      '"Avenir Next", "Segoe UI", "Trebuchet MS", sans-serif',
    previewText: "Gentle geometric rhythm.",
  },
};

type RgbTuple = [number, number, number];

function normalizeHex(hex: string, fallback: string): string {
  const cleaned = hex.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) {
    return cleaned.toUpperCase();
  }
  if (/^#[0-9a-fA-F]{3}$/.test(cleaned)) {
    const r = cleaned[1];
    const g = cleaned[2];
    const b = cleaned[3];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return fallback;
}

function hexToRgb(hex: string): RgbTuple {
  const normalized = normalizeHex(hex, "#1F1E1D").slice(1);
  const r = parseInt(normalized.slice(0, 2), 16);
  const g = parseInt(normalized.slice(2, 4), 16);
  const b = parseInt(normalized.slice(4, 6), 16);
  return [r, g, b];
}

function rgbToHex([r, g, b]: RgbTuple): string {
  const toPart = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `#${toPart(r)}${toPart(g)}${toPart(b)}`;
}

function rgbToCssTriplet([r, g, b]: RgbTuple): string {
  return `${Math.round(r)} ${Math.round(g)} ${Math.round(b)}`;
}

function mixRgb(a: RgbTuple, b: RgbTuple, weightB: number): RgbTuple {
  const w = Math.max(0, Math.min(1, weightB));
  return [
    a[0] * (1 - w) + b[0] * w,
    a[1] * (1 - w) + b[1] * w,
    a[2] * (1 - w) + b[2] * w,
  ];
}

function relativeLuminance([r, g, b]: RgbTuple): number {
  const toLinear = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function sanitizeFontName(raw: string): string {
  return raw
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .replace(/["';\\{}<>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveFontStacks(
  fontPreset: FontPresetId,
  customHeadingFont: string,
  customUiFont: string
): { headingFont: string; uiFont: string } {
  if (fontPreset === "custom") {
    const sanitizedHeading = sanitizeFontName(customHeadingFont);
    const sanitizedUi = sanitizeFontName(customUiFont);
    return {
      headingFont: sanitizedHeading
        ? `"${sanitizedHeading}", Georgia, serif`
        : FONT_PRESETS["editorial-serif"].headingFont,
      uiFont: sanitizedUi
        ? `"${sanitizedUi}", -apple-system, BlinkMacSystemFont, sans-serif`
        : FONT_PRESETS["editorial-serif"].uiFont,
    };
  }
  const fontDef = FONT_PRESETS[fontPreset] ?? FONT_PRESETS["editorial-serif"];
  return {
    headingFont: fontDef.headingFont,
    uiFont: fontDef.uiFont,
  };
}

interface PersistedThemeState {
  mode: ThemeMode;
  presetId: string;
  colors: ThemeColors;
  fontPreset: FontPresetId;
  customHeadingFont: string;
  customUiFont: string;
}

const DEFAULT_PERSISTED: PersistedThemeState = {
  mode: "light",
  presetId: "claude-editorial",
  colors: { ...DEFAULT_LIGHT_PRESET.colors },
  fontPreset: "editorial-serif",
  customHeadingFont: "",
  customUiFont: "",
};

const VALID_FONT_PRESETS: FontPresetId[] = [
  "editorial-serif",
  "classic-serif",
  "system-sans",
  "humanist-sans",
  "custom",
];

function readPersistedTheme(): PersistedThemeState {
  if (typeof window === "undefined") return DEFAULT_PERSISTED;
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (!raw) return DEFAULT_PERSISTED;
    const parsed = JSON.parse(raw) as Partial<PersistedThemeState>;

    const mode: ThemeMode = parsed.mode === "dark" ? "dark" : "light";
    const parsedPresetId =
      typeof parsed.presetId === "string" ? parsed.presetId : "";
    const matchedPreset = THEME_PRESET_BY_ID[parsedPresetId];

    const presetId: string =
      parsedPresetId === "custom"
        ? "custom"
        : matchedPreset
        ? matchedPreset.id
        : mode === "dark"
        ? DEFAULT_DARK_PRESET.id
        : DEFAULT_LIGHT_PRESET.id;

    const fallbackColors =
      presetId === "custom"
        ? (mode === "dark" ? DEFAULT_DARK_PRESET : DEFAULT_LIGHT_PRESET).colors
        : THEME_PRESET_BY_ID[presetId].colors;

    const rawColors = (parsed.colors ?? {}) as Partial<ThemeColors>;
    const colors: ThemeColors = {
      canvas: normalizeHex(
        rawColors.canvas ?? fallbackColors.canvas,
        fallbackColors.canvas
      ),
      sidebar: normalizeHex(
        rawColors.sidebar ?? fallbackColors.sidebar,
        fallbackColors.sidebar
      ),
      surface: normalizeHex(
        rawColors.surface ?? fallbackColors.surface,
        fallbackColors.surface
      ),
      elevated: normalizeHex(
        rawColors.elevated ?? fallbackColors.elevated,
        fallbackColors.elevated
      ),
      border: normalizeHex(
        rawColors.border ?? fallbackColors.border,
        fallbackColors.border
      ),
      ink: normalizeHex(
        rawColors.ink ?? fallbackColors.ink,
        fallbackColors.ink
      ),
      accent: normalizeHex(
        rawColors.accent ?? fallbackColors.accent,
        fallbackColors.accent
      ),
    };

    const fontPreset: FontPresetId =
      parsed.fontPreset && VALID_FONT_PRESETS.includes(parsed.fontPreset)
        ? parsed.fontPreset
        : "editorial-serif";

    const customHeadingFont =
      typeof parsed.customHeadingFont === "string"
        ? sanitizeFontName(parsed.customHeadingFont)
        : "";
    const customUiFont =
      typeof parsed.customUiFont === "string"
        ? sanitizeFontName(parsed.customUiFont)
        : "";

    return {
      mode,
      presetId,
      colors,
      fontPreset,
      customHeadingFont,
      customUiFont,
    };
  } catch {
    return DEFAULT_PERSISTED;
  }
}

function writePersistedTheme(state: PersistedThemeState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function applyThemeToDom(
  mode: ThemeMode,
  colors: ThemeColors,
  fontPreset: FontPresetId,
  customHeadingFont = "",
  customUiFont = ""
): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.toggle("dark", mode === "dark");

  const canvasRgb = hexToRgb(colors.canvas);
  const sidebarRgb = hexToRgb(colors.sidebar);
  const surfaceRgb = hexToRgb(colors.surface);
  const elevatedRgb = hexToRgb(colors.elevated);
  const borderRgb = hexToRgb(colors.border);
  const inkRgb = hexToRgb(colors.ink);
  const accentRgb = hexToRgb(colors.accent);

  const inkMutedRgb = mixRgb(inkRgb, canvasRgb, 0.34);
  const inkFaintRgb = mixRgb(inkRgb, canvasRgb, 0.54);
  const accentFgTriplet =
    relativeLuminance(accentRgb) > 0.54 ? "24 23 22" : "255 255 255";

  const { headingFont, uiFont } = resolveFontStacks(
    fontPreset,
    customHeadingFont,
    customUiFont
  );

  root.style.setProperty("--lh-canvas", rgbToCssTriplet(canvasRgb));
  root.style.setProperty("--lh-sidebar", rgbToCssTriplet(sidebarRgb));
  root.style.setProperty("--lh-surface", rgbToCssTriplet(surfaceRgb));
  root.style.setProperty("--lh-elevated", rgbToCssTriplet(elevatedRgb));
  root.style.setProperty("--lh-border", rgbToCssTriplet(borderRgb));
  root.style.setProperty("--lh-ink", rgbToCssTriplet(inkRgb));
  root.style.setProperty("--lh-ink-muted", rgbToCssTriplet(inkMutedRgb));
  root.style.setProperty("--lh-ink-faint", rgbToCssTriplet(inkFaintRgb));
  root.style.setProperty("--lh-accent", rgbToCssTriplet(accentRgb));
  root.style.setProperty("--lh-accent-fg", accentFgTriplet);
  root.style.setProperty("--lh-font-heading", headingFont);
  root.style.setProperty("--lh-font-ui", uiFont);
}

interface ThemeStoreState {
  mode: ThemeMode;
  presetId: string;
  colors: ThemeColors;
  fontPreset: FontPresetId;
  customHeadingFont: string;
  customUiFont: string;
  customizerOpen: boolean;

  initTheme: () => void;
  setMode: (mode: ThemeMode) => void;
  toggleMode: () => void;
  applyPreset: (presetId: string) => void;
  setColor: (key: keyof ThemeColors, hex: string) => void;
  setFontPreset: (fontPreset: FontPresetId) => void;
  setCustomFonts: (headingFont: string, uiFont: string) => void;
  resetTheme: () => void;
  setCustomizerOpen: (open: boolean) => void;
}

const initial = readPersistedTheme();

export const useThemeStore = create<ThemeStoreState>((set, get) => ({
  mode: initial.mode,
  presetId: initial.presetId,
  colors: initial.colors,
  fontPreset: initial.fontPreset,
  customHeadingFont: initial.customHeadingFont,
  customUiFont: initial.customUiFont,
  customizerOpen: false,

  initTheme: () => {
    const hydrated = readPersistedTheme();
    applyThemeToDom(
      hydrated.mode,
      hydrated.colors,
      hydrated.fontPreset,
      hydrated.customHeadingFont,
      hydrated.customUiFont
    );
    set({
      mode: hydrated.mode,
      presetId: hydrated.presetId,
      colors: hydrated.colors,
      fontPreset: hydrated.fontPreset,
      customHeadingFont: hydrated.customHeadingFont,
      customUiFont: hydrated.customUiFont,
    });
  },

  setMode: (mode) => {
    const state = get();
    const currentPreset = THEME_PRESET_BY_ID[state.presetId];
    if (
      state.mode === mode &&
      (!currentPreset || currentPreset.mode === mode)
    ) {
      return;
    }

    const presetMatchesMode =
      Boolean(currentPreset) && currentPreset.mode === mode;
    const targetPreset = presetMatchesMode
      ? currentPreset
      : mode === "dark"
      ? DEFAULT_DARK_PRESET
      : DEFAULT_LIGHT_PRESET;
    const nextColors = presetMatchesMode
      ? state.colors
      : { ...targetPreset.colors };

    applyThemeToDom(
      mode,
      nextColors,
      state.fontPreset,
      state.customHeadingFont,
      state.customUiFont
    );
    writePersistedTheme({
      mode,
      presetId: targetPreset.id,
      colors: nextColors,
      fontPreset: state.fontPreset,
      customHeadingFont: state.customHeadingFont,
      customUiFont: state.customUiFont,
    });
    set({
      mode,
      presetId: targetPreset.id,
      colors: nextColors,
    });
  },

  toggleMode: () => {
    const nextMode: ThemeMode = get().mode === "light" ? "dark" : "light";
    get().setMode(nextMode);
  },

  applyPreset: (presetId) => {
    const preset = THEME_PRESET_BY_ID[presetId];
    if (!preset) return;
    const { fontPreset, customHeadingFont, customUiFont } = get();
    const nextColors = { ...preset.colors };

    applyThemeToDom(
      preset.mode,
      nextColors,
      fontPreset,
      customHeadingFont,
      customUiFont
    );
    writePersistedTheme({
      mode: preset.mode,
      presetId: preset.id,
      colors: nextColors,
      fontPreset,
      customHeadingFont,
      customUiFont,
    });
    set({
      mode: preset.mode,
      presetId: preset.id,
      colors: nextColors,
    });
  },

  setColor: (key, hex) => {
    const state = get();
    const normalized = normalizeHex(hex, state.colors[key]);
    const nextColors: ThemeColors = {
      ...state.colors,
      [key]: normalized,
    };

    // Keep hover/elevated pill tint subtly harmonized when user adjusts sidebar or border
    if (key === "sidebar" || key === "border") {
      const mixed = mixRgb(
        hexToRgb(nextColors.sidebar),
        hexToRgb(nextColors.border),
        0.3
      );
      nextColors.elevated = rgbToHex(mixed);
    }

    const inferredMode: ThemeMode =
      key === "canvas"
        ? relativeLuminance(hexToRgb(normalized)) < 0.25
          ? "dark"
          : "light"
        : state.mode;

    applyThemeToDom(
      inferredMode,
      nextColors,
      state.fontPreset,
      state.customHeadingFont,
      state.customUiFont
    );
    writePersistedTheme({
      mode: inferredMode,
      presetId: "custom",
      colors: nextColors,
      fontPreset: state.fontPreset,
      customHeadingFont: state.customHeadingFont,
      customUiFont: state.customUiFont,
    });
    set({
      mode: inferredMode,
      presetId: "custom",
      colors: nextColors,
    });
  },

  setFontPreset: (fontPreset) => {
    const state = get();
    applyThemeToDom(
      state.mode,
      state.colors,
      fontPreset,
      state.customHeadingFont,
      state.customUiFont
    );
    writePersistedTheme({
      mode: state.mode,
      presetId: state.presetId,
      colors: state.colors,
      fontPreset,
      customHeadingFont: state.customHeadingFont,
      customUiFont: state.customUiFont,
    });
    set({ fontPreset });
  },

  setCustomFonts: (headingFont, uiFont) => {
    const state = get();
    const nextHeading = sanitizeFontName(headingFont);
    const nextUi = sanitizeFontName(uiFont);

    applyThemeToDom(
      state.mode,
      state.colors,
      "custom",
      nextHeading,
      nextUi
    );
    writePersistedTheme({
      mode: state.mode,
      presetId: state.presetId,
      colors: state.colors,
      fontPreset: "custom",
      customHeadingFont: nextHeading,
      customUiFont: nextUi,
    });
    set({
      fontPreset: "custom",
      customHeadingFont: nextHeading,
      customUiFont: nextUi,
    });
  },

  resetTheme: () => {
    const nextColors = { ...DEFAULT_LIGHT_PRESET.colors };
    applyThemeToDom("light", nextColors, "editorial-serif", "", "");
    writePersistedTheme({
      mode: "light",
      presetId: "claude-editorial",
      colors: nextColors,
      fontPreset: "editorial-serif",
      customHeadingFont: "",
      customUiFont: "",
    });
    set({
      mode: "light",
      presetId: "claude-editorial",
      colors: nextColors,
      fontPreset: "editorial-serif",
      customHeadingFont: "",
      customUiFont: "",
    });
  },

  setCustomizerOpen: (open) => set({ customizerOpen: open }),
}));
