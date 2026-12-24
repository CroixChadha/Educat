import React, { useEffect, useState } from "react";
import {
  Bell,
  BookOpen,
  Brain,
  Check,
  ChevronDown,
  Code2,
  Download,
  FolderKanban,
  GraduationCap,
  Loader2,
  Moon,
  NotePage,
  Palette,
  Settings,
  Sun,
  Wifi,
  WifiOff,
} from "./icons";
import { api } from "../api/client";
import cat from "../assets/cat.png";
import { useAppStore } from "../stores/useAppStore";
import { useThemeStore } from "../stores/useThemeStore";
import type { NavView } from "../types/api";
import { isMacElectron, providerName } from "../utils/format";
import { usePopover } from "../utils/usePopover";

/** `also`: screens without a menu item of their own that belong under this one. */
const MENU: {
  view: NavView;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  also?: NavView;
}[] = [
  { view: "home", label: "Learn", icon: BookOpen, also: "study" },
  { view: "topics", label: "Topics", icon: FolderKanban, also: "roadmap" },
  { view: "review", label: "Practice", icon: Code2 },
  { view: "recall", label: "Recall", icon: Brain },
  { view: "notes", label: "Notes", icon: NotePage },
];

export const TopMenu: React.FC = () => {
  const { activeView, recallStats, setActiveView } = useAppStore();
  const due = recallStats?.due_count ?? 0;

  return (
    <header
      className={`relative z-40 h-[61px] shrink-0 flex items-stretch justify-between gap-4 pr-4 border-b border-hairline bg-canvas text-ink select-none app-drag-region ${
        isMacElectron() ? "pl-[88px]" : "pl-7"
      }`}
    >
      <div className="flex items-stretch gap-3.5 min-[1180px]:gap-[22px]">
        <button
          type="button"
          onClick={() => setActiveView("home")}
          title="Go to the home page"
          className="app-no-drag flex items-center gap-[9px] font-editorial text-[20px] font-bold min-[1180px]:mr-2"
        >
          <img src={cat} alt="" draggable={false} className="w-7 h-auto" />
          <span className="max-[1120px]:sr-only">Educat</span>
        </button>

        <nav aria-label="Main" data-tour="top-menu" className="flex items-stretch gap-3.5 min-[1180px]:gap-[22px]">
          {MENU.map(({ view, label, icon: Icon, also }) => {
            const current = activeView === view || activeView === also;
            return (
              <button
                key={view}
                type="button"
                data-tour={`nav-${view}`}
                aria-current={current ? "page" : undefined}
                onClick={() => setActiveView(view)}
                className={`app-no-drag flex items-center gap-[7px] min-[1180px]:gap-[9px] px-1 text-[16.5px] border-y-4 border-t-transparent transition-colors ${
                  current
                    ? "font-[650] border-b-pick dark:border-b-accent"
                    : "font-medium border-b-transparent hover:border-b-hairline"
                }`}
              >
                <Icon className="h-[21px] w-[21px] shrink-0" />
                {label}
                {view === "recall" && due > 0 && (
                  <span
                    title={`${due} ${due === 1 ? "card" : "cards"} due`}
                    className="min-w-[21px] px-1.5 py-0.5 rounded-md bg-alert-soft font-mono text-1xs font-semibold text-center"
                  >
                    {due}
                    <span className="sr-only"> due</span>
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="flex items-center gap-1">
        <ModelPicker />
        <button
          type="button"
          data-tour="nav-reminders"
          aria-label="Reminders"
          title="Reminders"
          aria-current={activeView === "reminders" ? "page" : undefined}
          onClick={() => setActiveView("reminders")}
          className={`btn-icon app-no-drag grid place-items-center h-[46px] w-[46px] ${
            activeView === "reminders" ? "bg-pick" : ""
          }`}
        >
          <Bell className="h-[22px] w-[22px]" />
        </button>
        <SettingsMenu />
      </div>
    </header>
  );
};

/** Which model answers, and a way to change it for this session. */
const ModelPicker: React.FC = () => {
  const {
    activeView,
    providers,
    selectedProvider: tutorProvider,
    providerOverride,
    taskProviders,
    refreshProviders,
    setActiveView,
    setSelectedProvider,
  } = useAppStore();
  const { open, setOpen, ref } = usePopover();

  // Models reached over SSH only become available once their tunnel is up, which can be
  // after the first check. Keep checking while any of them is still missing.
  const waiting = providers.some((p) => p.id.startsWith("endpoint:") && !p.available);
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => void refreshProviders(), 10_000);
    return () => window.clearInterval(timer);
  }, [waiting, refreshProviders]);

  const currentId =
    providerOverride ?? (activeView === "review" ? taskProviders.review : tutorProvider);
  const name = providerName(providers, currentId);
  const available = providers.find((p) => p.id === currentId)?.available ?? false;

  const choose = (id: string) => {
    setSelectedProvider(id);
    setOpen(false);
  };

  return (
    <div ref={ref} className="relative app-no-drag mr-1.5" data-tour="provider-selector">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Model: ${name}, ${available ? "available" : "not available"}`}
        title={`${name} (${available ? "available" : "not available"}). Click to change the model.`}
        onClick={() => {
          if (!open) void refreshProviders();
          setOpen(!open);
        }}
        className="btn-tool"
      >
        <StatusDot on={available} />
        <span className="truncate max-w-[104px] min-[1180px]:max-w-[190px]">{name}</span>
        <ChevronDown className="h-4 w-4 shrink-0" />
      </button>

      {open && (
        <div className="drop-menu right-0 w-[330px]">
          <p className="px-2.5 pt-1.5 pb-2 text-[14.5px] leading-snug text-ink-muted">
            The model you pick is used for everything until you close the app.
          </p>
          <div className="max-h-[50vh] overflow-y-auto">
            <button
              type="button"
              aria-pressed={providerOverride === null}
              onClick={() => choose("")}
              className="drop-item"
            >
              <span className="flex-1">Use my task settings</span>
              {providerOverride === null && <Check className="h-[18px] w-[18px] shrink-0" />}
            </button>
            {providers.map((provider) => (
              <button
                key={provider.id}
                type="button"
                aria-pressed={provider.id === providerOverride}
                title={provider.notes || undefined}
                onClick={() => choose(provider.id)}
                className="drop-item"
              >
                <StatusDot on={provider.available} />
                <span className="flex-1 min-w-0">
                  <span className="block truncate">{provider.name}</span>
                  {!provider.available && (
                    <span className="block text-xs font-normal text-ink-muted">Not available</span>
                  )}
                </span>
                {provider.id === providerOverride && (
                  <Check className="h-[18px] w-[18px] shrink-0" />
                )}
              </button>
            ))}
          </div>
          <div className="mt-1.5 pt-1.5 border-t border-hairline">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setActiveView("settings");
              }}
              className="drop-item"
            >
              <Settings className="h-5 w-5 shrink-0" />
              Set up models
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

const StatusDot: React.FC<{ on: boolean }> = ({ on }) => (
  <span
    aria-hidden="true"
    className={`h-[11px] w-[11px] shrink-0 rounded-full border border-ink/60 ${on ? "bg-go" : "bg-transparent"}`}
  />
);

/** Behind the settings button: how the app looks, the tutorial, export, and all settings. */
const SettingsMenu: React.FC = () => {
  const { activeTopic, activeView, backendConnected, pushToast, setActiveView, toggleTutorial } =
    useAppStore();
  const { mode, toggleMode, setCustomizerOpen } = useThemeStore();
  const { open, setOpen, ref } = usePopover();
  const [exporting, setExporting] = useState(false);

  const exportTopic = async () => {
    if (!activeTopic || exporting) return;
    setExporting(true);
    try {
      const result = await api.exportTopic(activeTopic.id);
      const desktop = window.learningDesktop;
      pushToast(
        {
          kind: "success",
          title: `Exported ${activeTopic.title}`,
          description: `${result.files.length} files written to ${result.export_dir}`,
          action: desktop
            ? { label: "Open folder", onClick: () => void desktop.openPath(result.export_dir) }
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

  const items: {
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    onClick: () => void;
    note?: string;
    hidden?: boolean;
  }[] = [
    {
      label: mode === "light" ? "Dark mode" : "Light mode",
      icon: mode === "light" ? Moon : Sun,
      onClick: toggleMode,
    },
    { label: "Theme and fonts", icon: Palette, onClick: () => setCustomizerOpen(true) },
    { label: "Tutorial", icon: GraduationCap, onClick: toggleTutorial },
    {
      label: "Export to Obsidian",
      note: activeTopic?.title,
      icon: Download,
      onClick: () => void exportTopic(),
      hidden: !activeTopic,
    },
    { label: "All settings", icon: Settings, onClick: () => setActiveView("settings") },
  ];

  return (
    <div ref={ref} className="relative app-no-drag" data-tour="settings-menu">
      <button
        type="button"
        aria-label="Settings and more"
        title="Settings and more"
        aria-expanded={open}
        aria-current={activeView === "settings" ? "page" : undefined}
        onClick={() => setOpen(!open)}
        className={`btn-icon relative grid place-items-center h-[46px] w-[46px] ${
          activeView === "settings" ? "bg-pick" : ""
        }`}
      >
        {exporting ? (
          <Loader2 className="h-[22px] w-[22px]" />
        ) : (
          <Settings className="h-[22px] w-[22px]" />
        )}
      </button>

      {open && (
        <div className="drop-menu right-0 w-[270px]">
          {items
            .filter((item) => !item.hidden)
            .map(({ label, icon: Icon, onClick, note }) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  setOpen(false);
                  onClick();
                }}
                className="drop-item"
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span className="min-w-0">
                  <span className="block">{label}</span>
                  {note && (
                    <span className="block truncate text-xs font-normal text-ink-muted">{note}</span>
                  )}
                </span>
              </button>
            ))}
          <p className="mt-1.5 pt-2.5 pb-1.5 px-2.5 border-t border-hairline flex items-center gap-3 text-[14.5px] text-ink-muted">
            {backendConnected ? (
              <Wifi className="h-[18px] w-[18px] shrink-0" />
            ) : (
              <WifiOff className="h-[18px] w-[18px] shrink-0 text-alert-ink" />
            )}
            {backendConnected ? "Backend connected" : "Backend not connected"}
          </p>
        </div>
      )}
    </div>
  );
};
