import React, { useState } from "react";
import {
  Bell,
  BookOpen,
  Brain,
  Code2,
  FolderKanban,
  GitBranch,
  GraduationCap,
  LayoutDashboard,
  Palette,
  Plus,
  Settings,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useAppStore } from "../stores/useAppStore";
import { useThemeStore } from "../stores/useThemeStore";
import type { NavView } from "../types/api";
import { isMacElectron } from "../utils/format";
import appLogo from "../assets/logo.png";

const NAV_ITEMS: {
  id: NavView;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "topics", label: "Topics", icon: FolderKanban },
  { id: "roadmap", label: "Roadmap", icon: GitBranch },
  { id: "study", label: "Study Studio", icon: Code2 },
  { id: "review", label: "Code Review Arena", icon: ShieldCheck },
  { id: "recall", label: "Daily Recall", icon: Brain },
  { id: "notes", label: "Notes & Ledger", icon: BookOpen },
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "reminders", label: "Reminders", icon: Bell },
];

export const Sidebar: React.FC = () => {
  const {
    topics,
    activeTopicId,
    activeView,
    reminders,
    misconceptions,
    reviewProfile,
    recallStats,
    tutorialOpen,
    setActiveView,
    setNewTopicModalOpen,
    toggleTutorial,
    selectTopic,
    deleteTopic,
  } = useAppStore();

  const { customizerOpen, setCustomizerOpen } = useThemeStore();

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const macDesktop = isMacElectron();

  const enabledRemindersCount = reminders.filter((r) => r.enabled).length;
  const openMisconceptionsCount = misconceptions.filter((m) => !m.resolved).length;

  return (
    <aside className="w-64 shrink-0 flex flex-col h-full bg-sidebar border-r border-hairline select-none">
      {/* Brand header + macOS traffic-light clearance */}
      <div
        className={`px-4 pb-4 border-b border-hairline app-drag-region ${
          macDesktop ? "pt-9" : "pt-4"
        }`}
      >
        <div className="flex items-center gap-2.5">
          <img
            src={appLogo}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="h-8 w-8 shrink-0"
          />
          <h1 className="font-editorial text-[16px] font-semibold tracking-tight text-ink truncate">
            Learning Harness
          </h1>
        </div>

        <button
          type="button"
          data-tour="new-topic-btn"
          onClick={() => setNewTopicModalOpen(true)}
          className="app-no-drag mt-4 w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors"
        >
          <Plus className="h-3.5 w-3.5" />
          New Topic
        </button>
      </div>

      {/* Primary Navigation */}
      <div className="px-3 py-3.5 border-b border-hairline">
        <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
          Workspace
        </div>
        <nav className="space-y-1" data-tour="sidebar-nav">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            let badge: string | number | null = null;
            const isRecallDueBadge =
              item.id === "recall" && Boolean(recallStats && recallStats.due_count > 0);
            if (item.id === "topics") {
              badge = topics.length;
            } else if (item.id === "reminders" && enabledRemindersCount > 0) {
              badge = enabledRemindersCount;
            } else if (item.id === "notes" && openMisconceptionsCount > 0) {
              badge = openMisconceptionsCount;
            } else if (item.id === "review" && reviewProfile) {
              badge = Math.round(reviewProfile.overall_rating);
            } else if (isRecallDueBadge && recallStats) {
              badge = recallStats.due_count;
            }

            return (
              <button
                key={item.id}
                type="button"
                data-tour={`nav-${item.id}`}
                onClick={() => setActiveView(item.id)}
                className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-medium transition-all ${
                  active
                    ? "bg-card text-ink border border-hairline shadow-sm"
                    : "text-ink-muted hover:text-ink hover:bg-elevated/70 border border-transparent"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 ${
                      active ? "text-accent" : "text-ink-faint"
                    }`}
                  />
                  {item.label}
                </span>
                {badge !== null && (
                  <span
                    className={`px-1.5 py-0.5 text-[10px] rounded-full font-semibold ${
                      isRecallDueBadge
                        ? active
                          ? "bg-accent text-accent-fg"
                          : "bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-600/30 dark:border-amber-400/35"
                        : active
                        ? "bg-accent/15 text-accent"
                        : "bg-elevated text-ink-muted"
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Topics List */}
      <div className="flex-1 overflow-y-auto px-3 py-3.5">
        <div className="flex items-center justify-between px-2 pb-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-faint">
            Topics ({topics.length})
          </span>
        </div>

        {topics.length === 0 ? (
          <div className="mx-1 rounded-xl border border-dashed border-hairline bg-canvas/70 p-4 text-center">
            <p className="text-xs text-ink-muted">No topics yet.</p>
            <button
              type="button"
              onClick={() => setNewTopicModalOpen(true)}
              className="mt-2 text-xs font-medium text-accent hover:underline"
            >
              Create your first roadmap →
            </button>
          </div>
        ) : (
          <div className="space-y-1.5">
            {topics.map((topic) => {
              const isSelected = topic.id === activeTopicId;
              const pct = Math.min(
                100,
                Math.max(0, Math.round(topic.mastery_percent))
              );
              const isConfirming = confirmDeleteId === topic.id;

              return (
                <div
                  key={topic.id}
                  onClick={() => {
                    setConfirmDeleteId(null);
                    void selectTopic(topic.id, { keepView: true });
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      void selectTopic(topic.id, { keepView: true });
                    }
                  }}
                  className={`group relative rounded-xl px-3 py-2.5 cursor-pointer transition-all border ${
                    isSelected
                      ? "bg-card border-hairline shadow-sm"
                      : "bg-transparent border-transparent hover:bg-elevated/65"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p
                        className={`text-xs font-medium truncate ${
                          isSelected
                            ? "text-ink"
                            : "text-ink-muted group-hover:text-ink"
                        }`}
                      >
                        {topic.title}
                      </p>
                      <div className="mt-1 flex items-center gap-2 text-[10px] text-ink-faint">
                        <span>
                          {topic.mastered_count}/{topic.concept_count} mastered
                        </span>
                        <span>•</span>
                        <span className="font-mono text-ink-muted">{pct}%</span>
                      </div>
                    </div>

                    {isConfirming ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteId(null);
                          void deleteTopic(topic.id);
                        }}
                        className="px-1.5 py-0.5 rounded-md bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35 text-[10px] font-medium hover:bg-rose-500/25"
                      >
                        Delete?
                      </button>
                    ) : (
                      <button
                        type="button"
                        title="Delete topic"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteId(topic.id);
                        }}
                        className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-ink-faint hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-opacity"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Mastery progress bar */}
                  <div className="mt-2 h-1 w-full rounded-full bg-elevated overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        pct >= 80
                          ? "bg-emerald-500"
                          : pct >= 35
                          ? "bg-amber-500"
                          : "bg-accent"
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer: Settings, Appearance & Interactive Tutorial */}
      <div className="shrink-0 p-3 border-t border-hairline space-y-1.5">
        <button
          type="button"
          data-tour="nav-settings"
          onClick={() => setActiveView("settings")}
          title="Configure local models, SSH tunnels, theme, voice & workspace data"
          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs font-medium transition-all border ${
            activeView === "settings"
              ? "bg-card text-ink border-hairline shadow-sm"
              : "bg-card/60 text-ink-muted hover:text-ink hover:bg-elevated border-hairline/70"
          }`}
        >
          <span className="flex items-center gap-2">
            <Settings
              className={`h-3.5 w-3.5 ${
                activeView === "settings" ? "text-accent" : "text-ink-faint"
              }`}
            />
            <span>Settings</span>
          </span>
          <span className="text-[10px] text-ink-faint">Models &amp; SSH</span>
        </button>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCustomizerOpen(true)}
            title="Customize theme, colors, and UI typography"
            className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-medium transition-colors border ${
              customizerOpen
                ? "bg-accent/15 text-accent border-accent/30"
                : "bg-card text-ink-muted hover:text-ink hover:bg-elevated border-hairline"
            }`}
          >
            <Palette className="h-3.5 w-3.5 text-accent" />
            <span>Appearance</span>
          </button>

          <button
            type="button"
            onClick={toggleTutorial}
            title="Toggle interactive step-by-step tutorial"
            className={`flex-1 flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-medium transition-colors border ${
              tutorialOpen
                ? "bg-accent/15 text-accent border-accent/30"
                : "bg-card text-ink-muted hover:text-ink hover:bg-elevated border-hairline"
            }`}
          >
            <GraduationCap className="h-3.5 w-3.5 text-accent shrink-0" />
            <span className="truncate">Tutorial</span>
          </button>
        </div>
      </div>
    </aside>
  );
};
