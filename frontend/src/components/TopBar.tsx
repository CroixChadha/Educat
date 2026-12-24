import React, { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Cpu,
  Download,
  FolderKanban,
  GraduationCap,
  Loader2,
  Monitor,
  Moon,
  MoreHorizontal,
  Palette,
  Plus,
  Settings,
  Sun,
  Wifi,
  WifiOff,
} from "lucide-react";
import { api } from "../api/client";
import { useAppStore } from "../stores/useAppStore";
import { useThemeStore } from "../stores/useThemeStore";

export const TopBar: React.FC = () => {
  const {
    topics,
    activeTopicId,
    activeTopic,
    activeView,
    providers,
    selectedProvider: tutorProvider,
    providerOverride,
    taskProviders,
    backendConnected,
    tutorialOpen,
    selectTopic,
    setActiveView,
    setNewTopicModalOpen,
    setSelectedProvider,
    toggleTutorial,
    pushToast,
    refreshProviders,
  } = useAppStore();

  // SSH-tunnelled endpoints (e.g. DGX Spark models) only become available once their
  // tunnel finishes connecting, which can be after the app's first provider fetch.
  // Re-check every 10s while any endpoint provider still reports unavailable.
  const hasUnavailableEndpoint = providers.some(
    (p) => p.id.startsWith("endpoint:") && !p.available
  );
  useEffect(() => {
    if (!hasUnavailableEndpoint) return;
    const timer = window.setInterval(() => void refreshProviders(), 10_000);
    return () => window.clearInterval(timer);
  }, [hasUnavailableEndpoint, refreshProviders]);

  const { mode, toggleMode, setCustomizerOpen } = useThemeStore();

  const [topicMenuOpen, setTopicMenuOpen] = useState(false);
  const [providerMenuOpen, setProviderMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const topicDropdownRef = useRef<HTMLDivElement>(null);
  const providerDropdownRef = useRef<HTMLDivElement>(null);
  const moreDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        topicDropdownRef.current &&
        !topicDropdownRef.current.contains(target)
      ) {
        setTopicMenuOpen(false);
      }
      if (
        providerDropdownRef.current &&
        !providerDropdownRef.current.contains(target)
      ) {
        setProviderMenuOpen(false);
      }
      if (
        moreDropdownRef.current &&
        !moreDropdownRef.current.contains(target)
      ) {
        setMoreMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setTopicMenuOpen(false);
        setProviderMenuOpen(false);
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const selectedProvider = providerOverride ?? (activeView === "review" ? taskProviders.review : tutorProvider);
  const currentProviderInfo =
    providers.find((p) => p.id === selectedProvider) ?? {
      id: selectedProvider,
      name: selectedProvider,
      binary: selectedProvider,
      available: false,
    };

  const handleExport = async () => {
    if (!activeTopic || exporting) return;
    setExporting(true);
    setMoreMenuOpen(false);
    try {
      const result = await api.exportTopic(activeTopic.id);
      const desktop = window.learningDesktop;
      pushToast(
        {
          kind: "success",
          title: "Exported to Obsidian Markdown",
          description: `${result.files.length} files written to ${result.export_dir}`,
          action: desktop
            ? {
                label: "Open Folder",
                onClick: () => {
                  void desktop.openPath(result.export_dir);
                },
              }
            : undefined,
        },
        7000
      );
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Export failed",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setExporting(false);
    }
  };

  const viewTitles: Record<string, string> = {
    topics: "Topics & Projects",
    roadmap: "Prerequisite Roadmap",
    study: "Study Studio",
    review: "Code Review Arena",
    recall: "Daily Recall",
    notes: "Notes, Misconceptions & Resources",
    dashboard: "Learning Dashboard",
    reminders: "Study Reminders",
    settings: "Settings",
  };

  const isElectron = Boolean(window.learningDesktop?.isElectron);
  const isTopicScopedView =
    activeView !== "topics" &&
    activeView !== "dashboard" &&
    activeView !== "reminders" &&
    activeView !== "review" &&
    activeView !== "recall" &&
    activeView !== "settings";

  const renderTopicDropdownMenu = () => (
    <div className="absolute left-0 mt-1.5 w-80 rounded-2xl bg-card border border-hairline shadow-xl py-1.5 z-50">
      <div className="px-3.5 py-2 border-b border-hairline flex items-center justify-between">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
          Switch Topic
        </p>
        <span className="text-[10px] font-mono text-ink-faint">
          {topics.length} {topics.length === 1 ? "track" : "tracks"}
        </span>
      </div>

      <div className="max-h-72 overflow-y-auto py-1">
        {topics.map((topic) => {
          const isSelected = topic.id === activeTopicId;
          const pct = Math.min(
            100,
            Math.max(0, Math.round(topic.mastery_percent))
          );

          return (
            <button
              key={topic.id}
              type="button"
              onClick={() => {
                setTopicMenuOpen(false);
                if (topic.id !== activeTopicId) {
                  void selectTopic(topic.id, { keepView: true });
                }
              }}
              className={`w-full text-left px-3.5 py-2 flex items-center justify-between gap-2.5 transition-colors ${
                isSelected ? "bg-accent/10" : "hover:bg-elevated/70"
              }`}
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <span className="w-4 flex items-center justify-center shrink-0">
                  {isSelected && <Check className="h-3.5 w-3.5 text-accent" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-ink truncate">
                    {topic.title}
                  </p>
                  <p className="text-[10px] text-ink-faint truncate">
                    {topic.mastered_count}/{topic.concept_count} mastered •{" "}
                    <span className="font-mono">{topic.provider}</span>
                  </p>
                </div>
              </div>
              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 shrink-0">
                {pct}%
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-1 pt-1 border-t border-hairline">
        <button
          type="button"
          onClick={() => {
            setTopicMenuOpen(false);
            setNewTopicModalOpen(true);
          }}
          className="w-full text-left px-3.5 py-2 flex items-center gap-2 text-xs font-medium text-accent hover:bg-elevated/70 transition-colors"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>New Topic</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setTopicMenuOpen(false);
            setActiveView("topics");
          }}
          className="w-full text-left px-3.5 py-2 flex items-center gap-2 text-xs font-medium text-ink-muted hover:text-ink hover:bg-elevated/70 transition-colors"
        >
          <FolderKanban className="h-3.5 w-3.5" />
          <span>Manage All Topics</span>
        </button>
      </div>
    </div>
  );

  return (
    <header className="relative z-40 h-14 shrink-0 flex items-center justify-between px-6 border-b border-hairline bg-canvas/90 backdrop-blur-md app-drag-region">
      {/* Left: Quick Topic Switcher & View Context */}
      <div className="flex items-center gap-3 min-w-0 app-no-drag">
        {isTopicScopedView && activeTopic ? (
          <>
            <div
              className="relative min-w-0"
              ref={topicDropdownRef}
              data-tour="topic-switcher"
            >
              <button
                type="button"
                onClick={() => {
                  setProviderMenuOpen(false);
                  setMoreMenuOpen(false);
                  setTopicMenuOpen((v) => !v);
                }}
                aria-expanded={topicMenuOpen}
                aria-haspopup="listbox"
                title="Switch active topic"
                className="flex items-center gap-2 -ml-2 px-2 py-1 rounded-xl hover:bg-elevated/70 transition-colors max-w-full"
              >
                <h2 className="font-editorial text-[17px] font-semibold text-ink tracking-tight truncate max-w-[240px] lg:max-w-[380px]">
                  {activeTopic.title}
                </h2>
                <ChevronDown
                  className={`h-4 w-4 text-ink-faint shrink-0 transition-transform ${
                    topicMenuOpen ? "rotate-180 text-ink" : ""
                  }`}
                />
              </button>
              {topicMenuOpen && renderTopicDropdownMenu()}
            </div>

            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 shrink-0">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              {Math.round(activeTopic.mastery_percent)}% Mastery
            </span>
            <span className="hidden xl:inline-block text-xs text-ink-faint truncate max-w-[240px]">
              {viewTitles[activeView]}
            </span>
          </>
        ) : isTopicScopedView && topics.length > 0 ? (
          <>
            <div
              className="relative"
              ref={topicDropdownRef}
              data-tour="topic-switcher"
            >
              <button
                type="button"
                onClick={() => {
                  setProviderMenuOpen(false);
                  setMoreMenuOpen(false);
                  setTopicMenuOpen((v) => !v);
                }}
                aria-expanded={topicMenuOpen}
                aria-haspopup="listbox"
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium bg-card hover:bg-elevated border border-hairline text-ink shadow-sm transition-colors"
              >
                <FolderKanban className="h-3.5 w-3.5 text-accent" />
                <span>Select Topic</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 text-ink-faint transition-transform ${
                    topicMenuOpen ? "rotate-180 text-ink" : ""
                  }`}
                />
              </button>
              {topicMenuOpen && renderTopicDropdownMenu()}
            </div>
            <span className="hidden sm:inline-block text-xs text-ink-faint truncate">
              {viewTitles[activeView]}
            </span>
          </>
        ) : (
          <>
            <h2 className="font-editorial text-[17px] font-semibold text-ink tracking-tight shrink-0">
              {viewTitles[activeView] || "Educat"}
            </h2>
            {activeView !== "topics" && topics.length > 0 && (
              <div
                className="relative hidden md:block"
                ref={topicDropdownRef}
                data-tour="topic-switcher"
              >
                <button
                  type="button"
                  onClick={() => {
                    setProviderMenuOpen(false);
                    setMoreMenuOpen(false);
                    setTopicMenuOpen((v) => !v);
                  }}
                  aria-expanded={topicMenuOpen}
                  aria-haspopup="listbox"
                  title="Quick-switch active topic"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium bg-card hover:bg-elevated border border-hairline text-ink-muted hover:text-ink shadow-sm transition-colors max-w-[240px]"
                >
                  <span className="truncate">
                    {activeTopic ? activeTopic.title : "Select Topic"}
                  </span>
                  {activeTopic && (
                    <span className="text-[10px] font-mono font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
                      {Math.round(activeTopic.mastery_percent)}%
                    </span>
                  )}
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-ink-faint shrink-0 transition-transform ${
                      topicMenuOpen ? "rotate-180 text-ink" : ""
                    }`}
                  />
                </button>
                {topicMenuOpen && renderTopicDropdownMenu()}
              </div>
            )}
          </>
        )}
      </div>

      {/* Right: Calm, decluttered primary controls */}
      <div className="flex items-center gap-2 app-no-drag">
        {/* Provider Selector */}
        <div
          className="relative"
          ref={providerDropdownRef}
          data-tour="provider-selector"
        >
          <button
            type="button"
            onClick={() => {
              setTopicMenuOpen(false);
              setMoreMenuOpen(false);
              if (!providerMenuOpen) void refreshProviders();
              setProviderMenuOpen((v) => !v);
            }}
            className="flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium bg-card hover:bg-elevated border border-hairline text-ink shadow-sm transition-colors"
            title="Switch AI provider (mid-session switches automatically hand off context)"
          >
            <Cpu className="h-3.5 w-3.5 text-accent" />
            <span
              className={`h-2 w-2 rounded-full ${
                currentProviderInfo.available ? "bg-emerald-500" : "bg-amber-500"
              }`}
            />
            <span className="capitalize">{currentProviderInfo.name}</span>
            <ChevronDown className="h-3.5 w-3.5 text-ink-faint" />
          </button>

          {providerMenuOpen && (
            <div className="absolute right-0 mt-1.5 w-72 rounded-2xl bg-card border border-hairline shadow-xl py-1.5 z-50">
              <div className="px-3.5 py-2 border-b border-hairline">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  AI Provider
                </p>
                <p className="text-[11px] text-ink-faint mt-0.5">
                  Choose an override for this session or use your task settings.
                </p>
              </div>
              <div className="py-1">
                <button
                  className="w-full text-left px-3.5 py-2 text-xs hover:bg-elevated"
                  type="button"
                  onClick={() => { setSelectedProvider(""); setProviderMenuOpen(false); }}
                >
                  Use task settings {providerOverride === null && "✓"}
                </button>
                {providers.map((provider) => {
                  const selected = provider.id === providerOverride;
                  return (
                    <button
                      key={provider.id}
                      type="button"
                      onClick={() => {
                        setSelectedProvider(provider.id);
                        setProviderMenuOpen(false);
                        pushToast({
                          kind: "info",
                          title: `Active provider: ${provider.name}`,
                          description:
                            "Your next turn will seamlessly hand off state if switching mid-session.",
                        });
                      }}
                      className={`w-full text-left px-3.5 py-2 flex items-start justify-between gap-2 transition-colors ${
                        selected ? "bg-accent/10" : "hover:bg-elevated/70"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`h-2 w-2 rounded-full shrink-0 ${
                              provider.available
                                ? "bg-emerald-500"
                                : "bg-ink-faint/50"
                            }`}
                          />
                          <span className="text-xs font-medium text-ink">
                            {provider.name}
                          </span>
                          {!provider.id.startsWith("endpoint:") && (
                            <span className="text-[10px] font-mono text-ink-faint">
                              {provider.id}
                            </span>
                          )}
                        </div>
                        {provider.notes && (
                          <p className="text-[10px] text-ink-faint mt-0.5 pl-4 truncate">
                            {provider.notes}
                          </p>
                        )}
                      </div>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded-md font-medium shrink-0 ${
                          provider.available
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-elevated text-ink-faint"
                        }`}
                      >
                        {provider.available ? "Ready" : "Missing"}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="mt-1 pt-1 border-t border-hairline">
                <button
                  type="button"
                  onClick={() => {
                    setProviderMenuOpen(false);
                    setActiveView("settings");
                  }}
                  className="w-full text-left px-3.5 py-2 flex items-center gap-2 text-xs font-medium text-accent hover:bg-elevated/70 transition-colors"
                >
                  <Settings className="h-3.5 w-3.5" />
                  <span>Manage Local Models &amp; SSH…</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Compact Light / Dark Mode Toggle */}
        <button
          type="button"
          onClick={toggleMode}
          className="p-2 rounded-xl bg-card hover:bg-elevated border border-hairline text-ink-muted hover:text-ink shadow-sm transition-colors"
          title={
            mode === "light" ? "Switch to Dark Mode" : "Switch to Light Mode"
          }
          aria-label={
            mode === "light" ? "Switch to Dark Mode" : "Switch to Light Mode"
          }
        >
          {mode === "light" ? (
            <Moon className="h-3.5 w-3.5" />
          ) : (
            <Sun className="h-3.5 w-3.5 text-amber-400" />
          )}
        </button>

        {/* Interactive Tutorial Toggle */}
        <button
          type="button"
          data-tour="tutorial-toggle-btn"
          onClick={toggleTutorial}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border shadow-sm transition-colors ${
            tutorialOpen
              ? "bg-accent/15 text-accent border-accent/35"
              : "bg-card hover:bg-elevated border-hairline text-ink"
          }`}
          title="Toggle the interactive step-by-step tutorial guide"
        >
          <GraduationCap className="h-3.5 w-3.5 text-accent" />
          <span className="hidden sm:inline">Tutorial</span>
        </button>

        {/* More Overflow Menu (Export, Customize Theme, Connection Status) */}
        <div className="relative" ref={moreDropdownRef}>
          <button
            type="button"
            onClick={() => {
              setTopicMenuOpen(false);
              setProviderMenuOpen(false);
              setMoreMenuOpen((v) => !v);
            }}
            className="relative p-2 rounded-xl bg-card hover:bg-elevated border border-hairline text-ink-muted hover:text-ink shadow-sm transition-colors"
            title="More workspace actions & connection status"
            aria-label="More workspace actions"
          >
            {exporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
            ) : (
              <MoreHorizontal className="h-3.5 w-3.5" />
            )}
            {!backendConnected && (
              <span
                className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-canvas"
                aria-label="Backend offline"
              />
            )}
          </button>

          {moreMenuOpen && (
            <div className="absolute right-0 mt-1.5 w-60 rounded-2xl bg-card border border-hairline shadow-xl py-1.5 z-50">
              {activeTopic && (
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleExport()}
                  className="w-full text-left px-3.5 py-2 flex items-center gap-2.5 text-xs font-medium text-ink hover:bg-elevated/70 disabled:opacity-50 transition-colors"
                >
                  {exporting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                  ) : (
                    <Download className="h-3.5 w-3.5 text-ink-muted" />
                  )}
                  <span>Export to Obsidian</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  setActiveView("settings");
                }}
                className="w-full text-left px-3.5 py-2 flex items-center gap-2.5 text-xs font-medium text-ink hover:bg-elevated/70 transition-colors"
              >
                <Settings className="h-3.5 w-3.5 text-accent" />
                <span>Settings &amp; Local Models</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  setCustomizerOpen(true);
                }}
                className="w-full text-left px-3.5 py-2 flex items-center gap-2.5 text-xs font-medium text-ink hover:bg-elevated/70 transition-colors"
              >
                <Palette className="h-3.5 w-3.5 text-accent" />
                <span>Customize Theme</span>
              </button>

              <div className="my-1.5 border-t border-hairline" />

              <div className="px-3.5 py-2 space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="flex items-center gap-1.5 font-medium text-ink-muted">
                    {backendConnected ? (
                      <Wifi className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <WifiOff className="h-3.5 w-3.5 text-rose-500" />
                    )}
                    Educat Backend
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-medium ${
                      backendConnected
                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                    }`}
                  >
                    {backendConnected ? "Connected" : "Offline"}
                  </span>
                </div>

                {isElectron && (
                  <div className="flex items-center gap-1.5 text-[10px] text-ink-faint">
                    <Monitor className="h-3 w-3 text-accent" />
                    <span>Desktop Shell Active</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
