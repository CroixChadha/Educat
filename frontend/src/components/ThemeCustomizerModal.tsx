import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Laptop,
  Loader2,
  Moon,
  Palette,
  Pipette,
  RotateCcw,
  Search,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import {
  FONT_PRESETS,
  THEME_PRESETS,
  type ThemeColors,
  useThemeStore,
} from "../stores/useThemeStore";

type AppearancePage = "overview" | "presets" | "colors" | "typography";
type PresetModeFilter = "all" | "light" | "dark";
type EditableColorKey =
  | "canvas"
  | "sidebar"
  | "surface"
  | "accent"
  | "ink"
  | "border";

interface LocalFontEntry {
  family: string;
}

const COLOR_CONTROLS: Array<{
  key: EditableColorKey;
  label: string;
  hint: string;
}> = [
  { key: "canvas", label: "Canvas Background", hint: "Main workspace backdrop" },
  { key: "sidebar", label: "Sidebar Surface", hint: "Left navigation rail" },
  { key: "surface", label: "Card Surface", hint: "Cards, modals & panels" },
  {
    key: "accent",
    label: "Primary Accent",
    hint: "Buttons, highlights & focus",
  },
  { key: "ink", label: "Text Ink", hint: "Primary editorial reading text" },
  { key: "border", label: "Border Tint", hint: "Hairline dividers & outlines" },
];

const POPULAR_MAC_FONTS: readonly string[] = [
  "Avenir Next",
  "Baskerville",
  "Futura",
  "Optima",
  "Palatino",
  "SF Pro Rounded",
  "Helvetica Neue",
  "Didot",
];

function getPresetTagline(preset: {
  tagline?: string;
  description?: string;
}): string {
  return preset.tagline ?? preset.description ?? "";
}

function getPresetCategory(preset: { category?: string }): string {
  return preset.category ?? "editorial";
}

function getFontPreviewText(font: {
  previewText?: string;
  description?: string;
}): string {
  return font.previewText ?? font.description ?? "Master mental models calmly.";
}

function formatCategoryLabel(category: string): string {
  if (!category) return "Editorial";
  return category.charAt(0).toUpperCase() + category.slice(1);
}

function normalizeValidHex(raw: string): string | null {
  const cleaned = raw.trim();
  const withHash = cleaned.startsWith("#") ? cleaned : `#${cleaned}`;
  if (/^#[0-9a-fA-F]{6}$/.test(withHash)) {
    return withHash.toUpperCase();
  }
  return null;
}

function computeContrastForeground(hex: string): string {
  const normalized = normalizeValidHex(hex);
  if (!normalized) return "#FFFFFF";
  const r = parseInt(normalized.slice(1, 3), 16) / 255;
  const g = parseInt(normalized.slice(3, 5), 16) / 255;
  const b = parseInt(normalized.slice(5, 7), 16) / 255;
  const toLinear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  const luminance =
    0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.54 ? "#181716" : "#FFFFFF";
}

function formatCustomFontStack(rawFont: string, fallback: string): string {
  const trimmed = rawFont.trim();
  if (!trimmed) return fallback;
  if (
    trimmed.includes(",") ||
    trimmed.includes('"') ||
    trimmed.includes("'")
  ) {
    return `${trimmed}, ${fallback}`;
  }
  return `"${trimmed}", ${fallback}`;
}

function buildDraftColors(colors: ThemeColors): Record<EditableColorKey, string> {
  return {
    canvas: colors.canvas.toUpperCase(),
    sidebar: colors.sidebar.toUpperCase(),
    surface: colors.surface.toUpperCase(),
    accent: colors.accent.toUpperCase(),
    ink: colors.ink.toUpperCase(),
    border: colors.border.toUpperCase(),
  };
}

export const ThemeCustomizerModal: React.FC = () => {
  const {
    customizerOpen,
    mode,
    presetId,
    colors,
    fontPreset,
    customHeadingFont,
    customUiFont,
    setMode,
    applyPreset,
    setColor,
    setFontPreset,
    setCustomFonts,
    resetTheme,
    setCustomizerOpen,
  } = useThemeStore();

  const [activePage, setActivePage] = useState<AppearancePage>("overview");
  const [presetModeFilter, setPresetModeFilter] =
    useState<PresetModeFilter>("all");
  const [presetQuery, setPresetQuery] = useState("");

  // Custom colors live hex input drafts
  const [hexDrafts, setHexDrafts] = useState<Record<EditableColorKey, string>>(
    () => buildDraftColors(colors)
  );

  // Custom computer font controls
  const [customFontPanelOpen, setCustomFontPanelOpen] = useState(true);
  const [headingFontInput, setHeadingFontInput] = useState(
    customHeadingFont || ""
  );
  const [uiFontInput, setUiFontInput] = useState(customUiFont || "");
  const [sameFontForBoth, setSameFontForBoth] = useState(
    !customUiFont || customUiFont === customHeadingFont
  );

  // Local installed font scanner state
  const [scannedFonts, setScannedFonts] = useState<string[]>([]);
  const [scanLoading, setScanLoading] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [hasScannedFonts, setHasScannedFonts] = useState(false);
  const [installedFontQuery, setInstalledFontQuery] = useState("");

  const presetList = useMemo(() => Object.values(THEME_PRESETS), []);
  const fontPresetList = useMemo(() => Object.values(FONT_PRESETS), []);

  // Reset to overview when reopening the modal
  useEffect(() => {
    if (customizerOpen) {
      setActivePage("overview");
    }
  }, [customizerOpen]);

  // Escape closes modal cleanly
  useEffect(() => {
    if (!customizerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setCustomizerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [customizerOpen, setCustomizerOpen]);

  // Keep hex text inputs synced with store colors
  useEffect(() => {
    setHexDrafts(buildDraftColors(colors));
  }, [colors]);

  // Sync custom font drafts if store resets or updates externally
  useEffect(() => {
    setHeadingFontInput(customHeadingFont || "");
    setUiFontInput(customUiFont || "");
    if (!customHeadingFont && !customUiFont) {
      setSameFontForBoth(true);
    } else if (customHeadingFont && customUiFont) {
      setSameFontForBoth(customHeadingFont === customUiFont);
    }
  }, [customHeadingFont, customUiFont]);

  const activePreset = useMemo(
    () => presetList.find((preset) => preset.id === presetId) ?? null,
    [presetList, presetId]
  );

  const activeFontPreset = useMemo(
    () => fontPresetList.find((font) => font.id === fontPreset) ?? null,
    [fontPresetList, fontPreset]
  );

  const isCustomFontActive = !activeFontPreset;

  const activeFontSummary = useMemo(() => {
    if (activeFontPreset) return activeFontPreset.name;
    const heading = customHeadingFont.trim();
    const ui = customUiFont.trim();
    if (heading && ui && heading !== ui) {
      return `Custom: ${heading} / ${ui}`;
    }
    if (heading || ui) {
      return `Custom: ${heading || ui}`;
    }
    return "Custom Font";
  }, [activeFontPreset, customHeadingFont, customUiFont]);

  const activeHeadingFontStack = useMemo(() => {
    if (activeFontPreset) return activeFontPreset.headingFont;
    return formatCustomFontStack(
      customHeadingFont || customUiFont,
      '"Iowan Old Style", Georgia, serif'
    );
  }, [activeFontPreset, customHeadingFont, customUiFont]);

  const activeUiFontStack = useMemo(() => {
    if (activeFontPreset) return activeFontPreset.uiFont;
    return formatCustomFontStack(
      customUiFont || customHeadingFont,
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif'
    );
  }, [activeFontPreset, customHeadingFont, customUiFont]);

  const lightPresetCount = useMemo(
    () => presetList.filter((preset) => preset.mode === "light").length,
    [presetList]
  );
  const darkPresetCount = useMemo(
    () => presetList.filter((preset) => preset.mode === "dark").length,
    [presetList]
  );

  const filteredPresets = useMemo(() => {
    const query = presetQuery.trim().toLowerCase();
    return presetList.filter((preset) => {
      if (presetModeFilter !== "all" && preset.mode !== presetModeFilter) {
        return false;
      }
      if (!query) return true;
      const haystack = [
        preset.name,
        getPresetTagline(preset),
        getPresetCategory(preset),
        preset.mode,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [presetList, presetModeFilter, presetQuery]);

  const filteredScannedFonts = useMemo(() => {
    const query = installedFontQuery.trim().toLowerCase();
    if (!query) return scannedFonts;
    return scannedFonts.filter((family) =>
      family.toLowerCase().includes(query)
    );
  }, [scannedFonts, installedFontQuery]);

  if (!customizerOpen) return null;

  const handleHexInputChange = (key: EditableColorKey, rawValue: string) => {
    setHexDrafts((prev) => ({ ...prev, [key]: rawValue.toUpperCase() }));
    const valid = normalizeValidHex(rawValue);
    if (valid) {
      setColor(key, valid);
    }
  };

  const handleHexInputBlur = (key: EditableColorKey) => {
    const valid = normalizeValidHex(hexDrafts[key]);
    if (valid) {
      setHexDrafts((prev) => ({ ...prev, [key]: valid }));
      setColor(key, valid);
    } else {
      setHexDrafts((prev) => ({
        ...prev,
        [key]: colors[key].toUpperCase(),
      }));
    }
  };

  const applyCustomFontSelection = (headingRaw: string, uiRaw?: string) => {
    const heading = headingRaw.trim();
    const ui = sameFontForBoth
      ? heading
      : (uiRaw ?? uiFontInput).trim() || heading;
    if (!heading && !ui) return;
    const resolvedHeading = heading || ui;
    const resolvedUi = ui || heading;
    setHeadingFontInput(resolvedHeading);
    setUiFontInput(resolvedUi);
    setCustomFonts(resolvedHeading, resolvedUi);
  };

  const handleToggleSameFont = (checked: boolean) => {
    setSameFontForBoth(checked);
    if (checked && headingFontInput.trim()) {
      setUiFontInput(headingFontInput.trim());
    }
  };

  const handleQuickFontPick = (family: string) => {
    if (sameFontForBoth) {
      setHeadingFontInput(family);
      setUiFontInput(family);
      setCustomFonts(family, family);
    } else {
      const nextUi = uiFontInput.trim() || family;
      setHeadingFontInput(family);
      setUiFontInput(nextUi);
      setCustomFonts(family, nextUi);
    }
  };

  const handleScanLocalFonts = async () => {
    setScanError(null);
    const localFontApi = (
      window as unknown as {
        queryLocalFonts?: () => Promise<LocalFontEntry[]>;
      }
    ).queryLocalFonts;

    if (typeof localFontApi !== "function") {
      setScanError(
        "Local font scanning requires the desktop Electron app or Chromium browser. You can still type any installed font name above."
      );
      return;
    }

    setScanLoading(true);
    try {
      const entries = await localFontApi();
      const uniqueFamilies = Array.from(
        new Set(
          entries
            .map((entry) => entry.family?.trim())
            .filter((family): family is string => Boolean(family))
        )
      ).sort((a, b) => a.localeCompare(b));
      setScannedFonts(uniqueFamilies);
      setHasScannedFonts(true);
      if (uniqueFamilies.length === 0) {
        setScanError("No local fonts were returned. Check font permissions.");
      }
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : "Permission to read local fonts was denied.";
      setScanError(message);
    } finally {
      setScanLoading(false);
    }
  };

  const pageMeta: Record<
    Exclude<AppearancePage, "overview">,
    { title: string; subtitle: string }
  > = {
    presets: {
      title: "Theme Presets",
      subtitle: `${presetList.length} curated light & dark palettes`,
    },
    colors: {
      title: "Custom Colors",
      subtitle: "Fine-tune surfaces, ink & accent live",
    },
    typography: {
      title: "UI & Typography",
      subtitle: "Built-in stacks & fonts installed on your Mac",
    },
  };

  const previewAccentFg = computeContrastForeground(colors.accent);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/25 dark:bg-black/50 backdrop-blur-[2px]"
      onClick={() => setCustomizerOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label="Appearance and Theme Customizer"
    >
      <div
        className="w-full max-w-[440px] h-full bg-card border-l border-hairline shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="shrink-0 px-5 py-4 border-b border-hairline bg-sidebar/60">
          {activePage === "overview" ? (
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-8 w-8 rounded-xl bg-accent/15 border border-accent/25 flex items-center justify-center shrink-0">
                  <Palette className="h-4 w-4 text-accent" />
                </div>
                <div className="min-w-0">
                  <h2 className="font-editorial text-base font-semibold text-ink leading-tight">
                    Appearance
                  </h2>
                  <p className="text-[11px] text-ink-muted truncate">
                    Live theme, palette &amp; typography controls
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCustomizerOpen(false)}
                title="Close appearance panel"
                aria-label="Close appearance panel"
                className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-elevated transition-colors shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setActivePage("overview")}
                  className="inline-flex items-center gap-1.5 -ml-1.5 px-2 py-1 rounded-lg text-xs font-medium text-ink-muted hover:text-ink hover:bg-elevated transition-colors"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Appearance
                </button>
                <button
                  type="button"
                  onClick={() => setCustomizerOpen(false)}
                  title="Close appearance panel"
                  aria-label="Close appearance panel"
                  className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-elevated transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div>
                <h2 className="font-editorial text-base font-semibold text-ink leading-tight">
                  {pageMeta[activePage].title}
                </h2>
                <p className="text-[11px] text-ink-muted">
                  {pageMeta[activePage].subtitle}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5">
          {/* ================= OVERVIEW PAGE ================= */}
          {activePage === "overview" && (
            <div className="space-y-5">
              {/* Light / Dark Segmented Control */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                    Appearance Mode
                  </h3>
                  <span className="text-[11px] text-ink-faint capitalize">
                    {mode} active
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-elevated border border-hairline">
                  <button
                    type="button"
                    onClick={() => setMode("light")}
                    className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-medium transition-all ${
                      mode === "light"
                        ? "bg-card text-ink shadow-sm border border-hairline"
                        : "text-ink-muted hover:text-ink border border-transparent"
                    }`}
                  >
                    <Sun className="h-3.5 w-3.5 text-amber-500" />
                    Light Mode
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode("dark")}
                    className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-medium transition-all ${
                      mode === "dark"
                        ? "bg-card text-ink shadow-sm border border-hairline"
                        : "text-ink-muted hover:text-ink border border-transparent"
                    }`}
                  >
                    <Moon className="h-3.5 w-3.5 text-accent" />
                    Dark Mode
                  </button>
                </div>
              </section>

              {/* 3 Drill-Down Navigation Cards */}
              <section className="space-y-2.5">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  Customize Workspace
                </h3>

                <div className="space-y-2.5">
                  {/* Card 1: Theme Presets */}
                  <button
                    type="button"
                    onClick={() => setActivePage("presets")}
                    className="group w-full text-left flex items-center gap-3.5 p-3.5 rounded-xl bg-canvas border border-hairline hover:bg-elevated/60 hover:border-ink-faint/60 transition-all"
                  >
                    <div className="h-10 w-10 rounded-xl bg-accent/15 border border-accent/25 flex items-center justify-center shrink-0">
                      <Sparkles className="h-4 w-4 text-accent" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-ink">
                          Theme Presets
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-elevated text-ink-muted border border-hairline">
                          {presetList.length} themes
                        </span>
                      </div>
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="flex items-center gap-1 shrink-0">
                          {(
                            ["canvas", "sidebar", "surface", "accent"] as const
                          ).map((swatchKey) => (
                            <span
                              key={swatchKey}
                              className="h-2.5 w-2.5 rounded-full border border-ink/20"
                              style={{ backgroundColor: colors[swatchKey] }}
                            />
                          ))}
                        </span>
                        <span className="text-xs text-ink-muted truncate">
                          {activePreset ? activePreset.name : "Custom Palette"}
                        </span>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 text-ink-faint group-hover:text-ink group-hover:translate-x-0.5 transition-all shrink-0" />
                  </button>

                  {/* Card 2: Custom Colors */}
                  <button
                    type="button"
                    onClick={() => setActivePage("colors")}
                    className="group w-full text-left flex items-center gap-3.5 p-3.5 rounded-xl bg-canvas border border-hairline hover:bg-elevated/60 hover:border-ink-faint/60 transition-all"
                  >
                    <div className="h-10 w-10 rounded-xl bg-elevated border border-hairline flex items-center justify-center shrink-0">
                      <Pipette className="h-4 w-4 text-ink-muted group-hover:text-accent transition-colors" />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-ink">
                          Custom Colors
                        </span>
                        {presetId === "custom" && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-accent/15 text-accent border border-accent/25">
                            Custom
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {COLOR_CONTROLS.map(({ key, label }) => (
                          <span
                            key={key}
                            title={`${label}: ${colors[key]}`}
                            className="h-3.5 w-3.5 rounded-full border border-ink/20 shadow-sm"
                            style={{ backgroundColor: colors[key] }}
                          />
                        ))}
                        <span className="ml-1 text-[11px] text-ink-faint truncate">
                          6 tokens
                        </span>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 text-ink-faint group-hover:text-ink group-hover:translate-x-0.5 transition-all shrink-0" />
                  </button>

                  {/* Card 3: UI & Typography */}
                  <button
                    type="button"
                    onClick={() => setActivePage("typography")}
                    className="group w-full text-left flex items-center gap-3.5 p-3.5 rounded-xl bg-canvas border border-hairline hover:bg-elevated/60 hover:border-ink-faint/60 transition-all"
                  >
                    <div className="h-10 w-10 rounded-xl bg-elevated border border-hairline flex items-center justify-center shrink-0">
                      <span
                        className="text-base font-semibold text-ink leading-none"
                        style={{ fontFamily: activeHeadingFontStack }}
                      >
                        Aa
                      </span>
                    </div>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-ink">
                          UI &amp; Typography
                        </span>
                        {isCustomFontActive && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-accent/15 text-accent border border-accent/25">
                            Local Font
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-ink-muted truncate">
                        {activeFontSummary}
                      </p>
                    </div>
                    <ChevronRight className="h-4 w-4 text-ink-faint group-hover:text-ink group-hover:translate-x-0.5 transition-all shrink-0" />
                  </button>
                </div>
              </section>

              {/* Monaco Code Editor Protection Callout */}
              <div className="flex items-start gap-2.5 px-3.5 py-3 rounded-xl bg-sidebar border border-hairline">
                <Code2 className="h-4 w-4 text-accent shrink-0 mt-0.5" />
                <p className="text-[11px] text-ink-muted leading-relaxed">
                  <strong className="font-medium text-ink">
                    Monaco Code Editor
                  </strong>{" "}
                  always preserves its dedicated monospace font and dark syntax
                  theme across every appearance preset.
                </p>
              </div>
            </div>
          )}

          {/* ================= SUB-PAGE 1: THEME PRESETS ================= */}
          {activePage === "presets" && (
            <div className="space-y-4">
              {/* Filter Bar: Segmented Pills + Search */}
              <div className="space-y-2.5">
                <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-elevated border border-hairline">
                  {(
                    [
                      { id: "all", label: `All (${presetList.length})` },
                      { id: "light", label: `Light (${lightPresetCount})` },
                      { id: "dark", label: `Dark (${darkPresetCount})` },
                    ] as const
                  ).map((tab) => {
                    const selected = presetModeFilter === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setPresetModeFilter(tab.id)}
                        className={`py-1.5 px-2 rounded-lg text-xs font-medium transition-all ${
                          selected
                            ? "bg-card text-ink shadow-sm border border-hairline"
                            : "text-ink-muted hover:text-ink border border-transparent"
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>

                <div className="relative">
                  <Search className="pointer-events-none h-3.5 w-3.5 text-ink-faint absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={presetQuery}
                    onChange={(e) => setPresetQuery(e.target.value)}
                    placeholder="Filter Catppuccin, GitHub, Cursor..."
                    aria-label="Filter theme presets"
                    className="w-full pl-8 pr-8 py-2 rounded-xl bg-canvas border border-hairline text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent transition-colors"
                  />
                  {presetQuery && (
                    <button
                      type="button"
                      onClick={() => setPresetQuery("")}
                      aria-label="Clear preset search"
                      className="p-1 rounded-md text-ink-faint hover:text-ink absolute right-2 top-1/2 -translate-y-1/2"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>

              {/* 2-Column Visual Preset Grid */}
              {filteredPresets.length === 0 ? (
                <div className="py-10 px-4 text-center rounded-xl border border-dashed border-hairline bg-canvas space-y-2">
                  <p className="text-xs text-ink-muted">
                    No themes match &ldquo;{presetQuery}&rdquo;.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setPresetQuery("");
                      setPresetModeFilter("all");
                    }}
                    className="text-xs font-medium text-accent hover:underline"
                  >
                    Show all {presetList.length} themes
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5">
                  {filteredPresets.map((preset) => {
                    const active = presetId === preset.id;
                    const category = getPresetCategory(preset);
                    const tagline = getPresetTagline(preset);
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyPreset(preset.id)}
                        className={`group text-left rounded-xl p-2.5 border transition-all flex flex-col ${
                          active
                            ? "border-accent bg-accent/[0.06] ring-1 ring-accent/30"
                            : "border-hairline bg-canvas hover:bg-elevated/60"
                        }`}
                      >
                        {/* Mini Window Preview Strip */}
                        <div
                          className="h-12 w-full rounded-lg border overflow-hidden flex mb-2.5 shadow-inner"
                          style={{
                            backgroundColor: preset.colors.canvas,
                            borderColor: preset.colors.border,
                          }}
                        >
                          <div
                            className="w-7 h-full border-r flex flex-col gap-1 p-1.5 shrink-0"
                            style={{
                              backgroundColor: preset.colors.sidebar,
                              borderColor: preset.colors.border,
                            }}
                          >
                            <span
                              className="h-1.5 w-full rounded-full"
                              style={{ backgroundColor: preset.colors.accent }}
                            />
                            <span
                              className="h-1 w-3/4 rounded-full opacity-40"
                              style={{ backgroundColor: preset.colors.ink }}
                            />
                            <span
                              className="h-1 w-1/2 rounded-full opacity-25"
                              style={{ backgroundColor: preset.colors.ink }}
                            />
                          </div>
                          <div className="flex-1 p-1.5 flex flex-col justify-between min-w-0">
                            <div className="flex items-center justify-between gap-1">
                              <span
                                className="h-1.5 w-10 rounded-full opacity-75"
                                style={{ backgroundColor: preset.colors.ink }}
                              />
                              <span
                                className="h-2 w-2 rounded-full shrink-0"
                                style={{
                                  backgroundColor: preset.colors.accent,
                                }}
                              />
                            </div>
                            <div
                              className="h-4 w-full rounded border px-1.5 flex items-center gap-1"
                              style={{
                                backgroundColor: preset.colors.surface,
                                borderColor: preset.colors.border,
                              }}
                            >
                              <span
                                className="h-1 w-8 rounded-full opacity-45"
                                style={{ backgroundColor: preset.colors.ink }}
                              />
                            </div>
                          </div>
                        </div>

                        {/* Preset Name & Active Check */}
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-xs font-semibold text-ink truncate">
                            {preset.name}
                          </span>
                          {active && (
                            <span className="h-4 w-4 rounded-full bg-accent text-accent-fg flex items-center justify-center shrink-0">
                              <Check className="h-2.5 w-2.5" />
                            </span>
                          )}
                        </div>

                        {/* Tagline */}
                        <p className="mt-0.5 text-[10px] text-ink-muted line-clamp-1">
                          {tagline}
                        </p>

                        {/* Mode & Category Badges */}
                        <div className="mt-2 flex items-center gap-1 flex-wrap">
                          <span className="px-1.5 py-0.5 rounded-md text-[9px] font-medium uppercase tracking-wide bg-elevated text-ink-muted border border-hairline">
                            {preset.mode === "light" ? "Light" : "Dark"}
                          </span>
                          <span className="px-1.5 py-0.5 rounded-md text-[9px] font-medium bg-sidebar text-ink-faint border border-hairline">
                            {formatCategoryLabel(category)}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ================= SUB-PAGE 2: CUSTOM COLORS ================= */}
          {activePage === "colors" && (
            <div className="space-y-4">
              {/* Live Preview Banner Card */}
              <div
                className="rounded-xl border overflow-hidden shadow-sm transition-colors"
                style={{
                  backgroundColor: colors.canvas,
                  borderColor: colors.border,
                }}
              >
                <div className="flex">
                  {/* Mini Sidebar Strip */}
                  <div
                    className="w-10 border-r p-2 flex flex-col items-center gap-1.5 shrink-0"
                    style={{
                      backgroundColor: colors.sidebar,
                      borderColor: colors.border,
                    }}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: colors.accent }}
                    />
                    <span
                      className="h-1.5 w-4 rounded-full opacity-35"
                      style={{ backgroundColor: colors.ink }}
                    />
                    <span
                      className="h-1.5 w-3 rounded-full opacity-25"
                      style={{ backgroundColor: colors.ink }}
                    />
                  </div>

                  {/* Mini Card Canvas Preview */}
                  <div className="flex-1 p-3">
                    <div
                      className="rounded-lg border p-3 space-y-2"
                      style={{
                        backgroundColor: colors.surface,
                        borderColor: colors.border,
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className="font-editorial text-sm font-semibold leading-tight"
                          style={{ color: colors.ink }}
                        >
                          Live Palette Preview
                        </span>
                        <span
                          className="text-[10px] font-mono uppercase opacity-65"
                          style={{ color: colors.ink }}
                        >
                          {presetId === "custom" ? "Custom" : activePreset?.name}
                        </span>
                      </div>
                      <p
                        className="text-[11px] leading-relaxed opacity-75"
                        style={{ color: colors.ink }}
                      >
                        Drag any swatch or enter a hex code below to watch your
                        surfaces, hairline borders, and accent adapt live.
                      </p>
                      <div
                        className="pt-2 border-t flex items-center justify-between gap-2"
                        style={{ borderColor: colors.border }}
                      >
                        <span
                          className="text-[10px] opacity-60"
                          style={{ color: colors.ink }}
                        >
                          Hairline divider &amp; action
                        </span>
                        <span
                          className="px-2.5 py-1 rounded-md text-[11px] font-medium shadow-xs"
                          style={{
                            backgroundColor: colors.accent,
                            color: previewAccentFg,
                          }}
                        >
                          Accent Button
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* 6 Color Picker + Editable Hex Rows */}
              <div className="space-y-2">
                {COLOR_CONTROLS.map(({ key, label, hint }) => {
                  const hexValue = colors[key];
                  const draft = hexDrafts[key];
                  const isDraftValid = normalizeValidHex(draft) !== null;

                  return (
                    <div
                      key={key}
                      className="flex items-center gap-3 px-3 py-2.5 rounded-xl bg-canvas border border-hairline"
                    >
                      <label
                        title={`Pick ${label}`}
                        className="relative h-8 w-8 rounded-lg border border-hairline shadow-sm overflow-hidden shrink-0 cursor-pointer"
                      >
                        <span
                          className="absolute inset-0"
                          style={{ backgroundColor: hexValue }}
                        />
                        <input
                          type="color"
                          value={hexValue}
                          onChange={(e) => setColor(key, e.target.value)}
                          aria-label={`${label} color picker`}
                          className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
                        />
                      </label>

                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-ink truncate">
                          {label}
                        </p>
                        <p className="text-[10px] text-ink-faint truncate">
                          {hint}
                        </p>
                      </div>

                      <input
                        type="text"
                        value={draft}
                        onChange={(e) =>
                          handleHexInputChange(key, e.target.value)
                        }
                        onBlur={() => handleHexInputBlur(key)}
                        spellCheck={false}
                        maxLength={7}
                        aria-label={`${label} hex code`}
                        className={`w-[86px] px-2 py-1.5 rounded-lg bg-card border font-mono text-[11px] uppercase text-ink text-center focus:outline-none transition-colors ${
                          isDraftValid
                            ? "border-hairline focus:border-accent"
                            : "border-red-500/70 focus:border-red-500"
                        }`}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ================= SUB-PAGE 3: UI & TYPOGRAPHY ================= */}
          {activePage === "typography" && (
            <div className="space-y-5">
              {/* Built-In Font Presets (4 Cards) */}
              <section className="space-y-2.5">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  Built-In Font Presets
                </h3>
                <div className="grid grid-cols-1 gap-2">
                  {fontPresetList.map((font) => {
                    const active = fontPreset === font.id;
                    return (
                      <button
                        key={font.id}
                        type="button"
                        onClick={() => setFontPreset(font.id)}
                        className={`w-full text-left px-3.5 py-3 rounded-xl border transition-all ${
                          active
                            ? "border-accent bg-accent/[0.06] ring-1 ring-accent/25"
                            : "border-hairline bg-canvas hover:bg-elevated/60"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="text-sm font-semibold text-ink"
                            style={{ fontFamily: font.headingFont }}
                          >
                            {font.name}
                          </span>
                          {active && (
                            <span className="h-4 w-4 rounded-full bg-accent text-accent-fg flex items-center justify-center shrink-0">
                              <Check className="h-2.5 w-2.5" />
                            </span>
                          )}
                        </div>
                        <p
                          className="mt-1 text-xs text-ink-muted"
                          style={{ fontFamily: font.uiFont }}
                        >
                          {getFontPreviewText(font)}
                        </p>
                        <p className="mt-0.5 text-[10px] text-ink-faint">
                          {font.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Custom Computer Font Panel */}
              <section className="rounded-xl border border-hairline bg-canvas overflow-hidden">
                <button
                  type="button"
                  onClick={() => setCustomFontPanelOpen((open) => !open)}
                  className="w-full flex items-center justify-between gap-2 px-3.5 py-3 hover:bg-elevated/50 transition-colors text-left"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Laptop className="h-4 w-4 text-accent shrink-0" />
                    <span className="text-xs font-semibold text-ink truncate">
                      Use Any Font on Your Computer
                    </span>
                    {isCustomFontActive && (
                      <span className="px-1.5 py-0.5 rounded-full text-[9px] font-medium bg-accent/15 text-accent border border-accent/25 shrink-0">
                        Active
                      </span>
                    )}
                  </div>
                  <ChevronDown
                    className={`h-4 w-4 text-ink-faint transition-transform shrink-0 ${
                      customFontPanelOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {customFontPanelOpen && (
                  <div className="px-3.5 pb-4 pt-3 border-t border-hairline space-y-3.5">
                    {/* Heading & UI Body Font Inputs */}
                    <div className="space-y-2.5">
                      <div className="space-y-1">
                        <label
                          htmlFor="custom-heading-font"
                          className="block text-[11px] font-medium text-ink-muted"
                        >
                          Heading Font
                        </label>
                        <input
                          id="custom-heading-font"
                          type="text"
                          value={headingFontInput}
                          onChange={(e) => {
                            const val = e.target.value;
                            setHeadingFontInput(val);
                            if (sameFontForBoth) {
                              setUiFontInput(val);
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              applyCustomFontSelection(
                                headingFontInput,
                                uiFontInput
                              );
                            }
                          }}
                          placeholder="e.g. Baskerville, Futura, Avenir Next, Optima"
                          className="w-full px-3 py-2 rounded-lg bg-card border border-hairline text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent transition-colors"
                        />
                      </div>

                      <label className="flex items-center gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={sameFontForBoth}
                          onChange={(e) =>
                            handleToggleSameFont(e.target.checked)
                          }
                          className="h-3.5 w-3.5 rounded border-hairline accent-[rgb(var(--lh-accent))]"
                        />
                        <span className="text-[11px] text-ink-muted">
                          Use same font for both headings &amp; UI
                        </span>
                      </label>

                      {!sameFontForBoth && (
                        <div className="space-y-1">
                          <label
                            htmlFor="custom-ui-font"
                            className="block text-[11px] font-medium text-ink-muted"
                          >
                            UI Body Font
                          </label>
                          <input
                            id="custom-ui-font"
                            type="text"
                            value={uiFontInput}
                            onChange={(e) => setUiFontInput(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                applyCustomFontSelection(
                                  headingFontInput,
                                  uiFontInput
                                );
                              }
                            }}
                            placeholder="e.g. Avenir Next, Helvetica Neue, SF Pro Text"
                            className="w-full px-3 py-2 rounded-lg bg-card border border-hairline text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent transition-colors"
                          />
                        </div>
                      )}

                      <button
                        type="button"
                        disabled={
                          !headingFontInput.trim() && !uiFontInput.trim()
                        }
                        onClick={() =>
                          applyCustomFontSelection(
                            headingFontInput,
                            uiFontInput
                          )
                        }
                        className="w-full py-2 px-3 rounded-lg text-xs font-medium bg-accent hover:bg-accent/90 disabled:opacity-45 disabled:cursor-not-allowed text-accent-fg shadow-sm transition-colors"
                      >
                        Apply Custom Font
                      </button>
                    </div>

                    {/* Popular macOS System Fonts Chips */}
                    <div className="space-y-1.5">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
                        Popular macOS System Fonts
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {POPULAR_MAC_FONTS.map((family) => {
                          const isSelected =
                            isCustomFontActive &&
                            customHeadingFont.toLowerCase() ===
                              family.toLowerCase();
                          return (
                            <button
                              key={family}
                              type="button"
                              onClick={() => handleQuickFontPick(family)}
                              style={{ fontFamily: `"${family}", sans-serif` }}
                              className={`px-2.5 py-1 rounded-lg text-[11px] border transition-colors ${
                                isSelected
                                  ? "border-accent bg-accent/15 text-accent font-medium"
                                  : "border-hairline bg-card text-ink-muted hover:text-ink hover:bg-elevated"
                              }`}
                            >
                              {family}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Scan Installed Mac Fonts */}
                    <div className="pt-2.5 border-t border-hairline space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={handleScanLocalFonts}
                          disabled={scanLoading}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-elevated hover:bg-card text-ink border border-hairline transition-colors disabled:opacity-60"
                        >
                          {scanLoading ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                          ) : (
                            <Search className="h-3.5 w-3.5 text-accent" />
                          )}
                          {scanLoading
                            ? "Scanning Fonts…"
                            : hasScannedFonts
                            ? "Rescan Installed Mac Fonts"
                            : "Scan Installed Mac Fonts"}
                        </button>
                        {hasScannedFonts && scannedFonts.length > 0 && (
                          <span className="text-[10px] text-ink-faint">
                            {scannedFonts.length} installed
                          </span>
                        )}
                      </div>

                      {scanError && (
                        <p className="text-[11px] text-amber-600 dark:text-amber-400 leading-relaxed">
                          {scanError}
                        </p>
                      )}

                      {hasScannedFonts && scannedFonts.length > 0 && (
                        <div className="space-y-2">
                          <div className="relative">
                            <Search className="pointer-events-none h-3.5 w-3.5 text-ink-faint absolute left-2.5 top-1/2 -translate-y-1/2" />
                            <input
                              type="text"
                              value={installedFontQuery}
                              onChange={(e) =>
                                setInstalledFontQuery(e.target.value)
                              }
                              placeholder={`Search ${scannedFonts.length} installed fonts...`}
                              aria-label="Search installed Mac fonts"
                              className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-card border border-hairline text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent transition-colors"
                            />
                            {installedFontQuery && (
                              <button
                                type="button"
                                onClick={() => setInstalledFontQuery("")}
                                aria-label="Clear font search"
                                className="p-0.5 text-ink-faint hover:text-ink absolute right-2 top-1/2 -translate-y-1/2"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            )}
                          </div>

                          <div className="max-h-44 overflow-y-auto rounded-lg border border-hairline bg-card divide-y divide-hairline">
                            {filteredScannedFonts.length === 0 ? (
                              <p className="py-4 px-3 text-center text-[11px] text-ink-faint">
                                No installed fonts match &ldquo;
                                {installedFontQuery}&rdquo;.
                              </p>
                            ) : (
                              filteredScannedFonts.map((family) => {
                                const active =
                                  isCustomFontActive &&
                                  customHeadingFont.toLowerCase() ===
                                    family.toLowerCase();
                                return (
                                  <button
                                    key={family}
                                    type="button"
                                    onClick={() => handleQuickFontPick(family)}
                                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors ${
                                      active
                                        ? "bg-accent/10 text-accent font-medium"
                                        : "text-ink hover:bg-elevated/70"
                                    }`}
                                  >
                                    <span
                                      className="truncate"
                                      style={{
                                        fontFamily: `"${family}", sans-serif`,
                                      }}
                                    >
                                      {family}
                                    </span>
                                    {active && (
                                      <Check className="h-3.5 w-3.5 text-accent shrink-0" />
                                    )}
                                  </button>
                                );
                              })
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </section>

              {/* Live Typography Preview Card */}
              <section className="rounded-xl border border-hairline bg-canvas p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
                    Live Typography Preview
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-elevated text-ink-muted border border-hairline truncate max-w-[200px]">
                    {activeFontSummary}
                  </span>
                </div>
                <h4
                  className="text-lg font-semibold text-ink leading-snug"
                  style={{ fontFamily: activeHeadingFontStack }}
                >
                  Mental Models &amp; Deep Recall
                </h4>
                <p
                  className="text-xs text-ink-muted leading-relaxed"
                  style={{ fontFamily: activeUiFontStack }}
                >
                  Calm typography lowers cognitive friction during study
                  roadmaps, Socratic sessions, and hands-on coding labs.
                </p>
                <div className="pt-1 flex items-center justify-between gap-2">
                  <span
                    className="text-[11px] text-ink-faint"
                    style={{ fontFamily: activeUiFontStack }}
                  >
                    Body &amp; controls sample
                  </span>
                  <span
                    className="inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-medium bg-accent text-accent-fg shadow-sm"
                    style={{ fontFamily: activeUiFontStack }}
                  >
                    Continue Study
                  </span>
                </div>
              </section>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-5 py-3.5 border-t border-hairline bg-sidebar/60">
          <button
            type="button"
            onClick={resetTheme}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-ink-muted hover:text-ink hover:bg-elevated border border-hairline transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset to Default
          </button>

          <button
            type="button"
            onClick={() => setCustomizerOpen(false)}
            className="px-4 py-2 rounded-lg text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
