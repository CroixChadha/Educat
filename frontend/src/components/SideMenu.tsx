import React, { useState } from "react";
import {
  Bell,
  BookOpen,
  Brain,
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
import { useOnboarding } from "../onboarding/store";
import { useAppStore } from "../stores/useAppStore";
import { useThemeStore } from "../stores/useThemeStore";
import type { NavView } from "../types/api";
import { isMacElectron } from "../utils/format";
import { usePopover } from "../utils/usePopover";

/** `also`: a screen without a menu item of its own that belongs under this one. */
const MENU: {
  view: NavView;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  also?: NavView;
}[] = [
  { view: "study", label: "Learn", icon: BookOpen },
  { view: "topics", label: "Topics", icon: FolderKanban, also: "roadmap" },
  { view: "review", label: "Practice", icon: Code2 },
  { view: "recall", label: "Recall", icon: Brain },
  { view: "notes", label: "Notes", icon: NotePage },
];

export const SideMenu: React.FC = () => {
  const { activeView, recallStats, openCurrentLesson, setActiveView } = useAppStore();
  const due = recallStats?.due_count ?? 0;

  return (
    <div
      className={`relative z-40 w-[92px] shrink-0 flex flex-col items-center px-2.5 pb-3 bg-sidebar text-ink border-r border-hairline select-none app-drag-region ${
        isMacElectron() ? "pt-[46px]" : "pt-4"
      }`}
    >
      <button
        type="button"
        onClick={() => setActiveView("home")}
        aria-current={activeView === "home" ? "page" : undefined}
        aria-label="Educat, home"
        title="Home"
        className={`app-no-drag w-[72px] shrink-0 pt-2 pb-[9px] flex flex-col items-center gap-1 rounded-lg font-editorial text-[14.5px] font-bold transition-colors ${
          activeView === "home" ? "bg-pick" : "hover:bg-ink/10"
        }`}
      >
        <img src={cat} alt="" draggable={false} className="w-9 h-auto" />
        Educat
      </button>

      <nav aria-label="Main" className="mt-3 flex flex-col gap-1.5">
        {MENU.map(({ view, label, icon: Icon, also }) => {
          const current = activeView === view || activeView === also;
          return (
            <button
              key={view}
              type="button"
              data-tour={`nav-${view}`}
              aria-current={current ? "page" : undefined}
              onClick={() => (view === "study" ? void openCurrentLesson() : setActiveView(view))}
              className={`app-no-drag relative w-[72px] h-[62px] flex flex-col items-center justify-center gap-[5px] rounded-lg text-xs font-[550] transition-colors ${
                current ? "bg-pick" : "hover:bg-ink/10"
              }`}
            >
              <Icon className="h-6 w-6 shrink-0" />
              {label}
              {view === "recall" && due > 0 && (
                <span
                  title={`${due} ${due === 1 ? "card" : "cards"} due`}
                  className="absolute top-1 right-1.5 min-w-[20px] px-1 rounded-md bg-alert text-[#46241a] font-mono text-2xs font-bold text-center"
                >
                  {due > 99 ? "99+" : due}
                  <span className="sr-only"> due</span>
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="mt-auto pt-3 flex flex-col items-center gap-1">
        <button
          type="button"
          aria-label="Reminders"
          title="Reminders"
          aria-current={activeView === "reminders" ? "page" : undefined}
          onClick={() => setActiveView("reminders")}
          className={`btn-icon app-no-drag grid place-items-center h-[46px] w-[46px] ${
            activeView === "reminders" ? "bg-pick" : ""
          }`}
        >
          <Bell className="h-[23px] w-[23px]" />
        </button>
        <SettingsMenu />
      </div>
    </div>
  );
};

/** Behind the settings button: how the app looks, the tour, export, and all settings. */
const SettingsMenu: React.FC = () => {
  const { activeTopic, activeView, backendConnected, pushToast, setActiveView } = useAppStore();
  const startTour = useOnboarding((state) => state.startTour);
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
    { label: "Tour", icon: GraduationCap, onClick: startTour },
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
        className={`btn-icon grid place-items-center h-[46px] w-[46px] ${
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
        <div className="drop-menu top-auto bottom-0 left-[calc(100%+12px)] w-[270px]">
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
