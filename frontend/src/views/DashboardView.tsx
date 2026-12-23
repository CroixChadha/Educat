import React, { useEffect } from "react";
import {
  AlertCircle,
  ArrowRight,
  Bell,
  Brain,
  CheckCircle2,
  Cpu,
  Flame,
  GitBranch,
  Layers,
  Plus,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { BlindSpotsCard } from "../components/BlindSpotsCard";
import { useAppStore } from "../stores/useAppStore";
import { formatRelativeTime } from "../utils/format";

export const DashboardView: React.FC = () => {
  const {
    topics,
    misconceptions,
    reminders,
    providers,
    selectedProvider,
    recallStats,
    setSelectedProvider,
    setActiveView,
    setNewTopicModalOpen,
    selectTopic,
    refreshRecallStats,
    pushToast,
  } = useAppStore();

  useEffect(() => {
    void refreshRecallStats();
  }, [refreshRecallStats]);

  const totalConcepts = topics.reduce((sum, t) => sum + t.concept_count, 0);
  const totalMastered = topics.reduce((sum, t) => sum + t.mastered_count, 0);
  const overallMastery =
    topics.length > 0
      ? Math.round(topics.reduce((sum, t) => sum + t.mastery_percent, 0) / topics.length)
      : 0;
  const openMisconceptions = misconceptions.filter((m) => !m.resolved).length;
  const activeReminders = reminders.filter((r) => r.enabled).length;

  const stats = [
    {
      label: "Overall Mastery",
      value: `${overallMastery}%`,
      sub: `${totalMastered} of ${totalConcepts} concepts mastered`,
      icon: Sparkles,
      accent:
        "text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border-emerald-600/25 dark:border-emerald-400/30",
    },
    {
      label: "Active Topics",
      value: String(topics.length),
      sub: "Structured prerequisite DAGs",
      icon: Layers,
      accent: "text-accent bg-accent/10 border-accent/25",
    },
    {
      label: "Open Misconceptions",
      value: String(openMisconceptions),
      sub: "In current topic ledger",
      icon: AlertCircle,
      accent:
        "text-amber-800 dark:text-amber-300 bg-amber-500/15 border-amber-600/25 dark:border-amber-400/30",
    },
    {
      label: "Active Reminders",
      value: String(activeReminders),
      sub: "Native OS study nudges",
      icon: Bell,
      accent:
        "text-sky-700 dark:text-sky-300 bg-sky-500/10 border-sky-600/25 dark:border-sky-400/30",
    },
  ];

  return (
    <div className="h-full overflow-y-auto bg-canvas p-6 lg:p-8">
      <div className="max-w-6xl mx-auto space-y-8">
        {/* Top Metrics */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {stats.map((card) => {
            const Icon = card.icon;
            return (
              <div
                key={card.label}
                className="rounded-2xl bg-card border border-hairline shadow-sm p-5 flex items-start justify-between gap-3"
              >
                <div>
                  <p className="text-xs font-medium text-ink-muted">{card.label}</p>
                  <p className="mt-1.5 font-editorial text-3xl font-semibold tracking-tight text-ink">
                    {card.value}
                  </p>
                  <p className="mt-1.5 text-[11px] text-ink-faint">{card.sub}</p>
                </div>
                <div className={`p-2.5 rounded-xl border ${card.accent}`}>
                  <Icon className="h-4 w-4" />
                </div>
              </div>
            );
          })}
        </div>

        {/* Phase 3 Stage D: Daily Recall Summary Card */}
        <section className="rounded-2xl bg-card border border-hairline shadow-sm p-5 lg:p-6 flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="flex items-start gap-4 min-w-0">
            <div className="h-11 w-11 rounded-2xl bg-accent/10 border border-accent/25 flex items-center justify-center shrink-0">
              <Brain className="h-5 w-5 text-accent" />
            </div>
            <div className="min-w-0 space-y-2">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h3 className="font-editorial text-lg font-semibold text-ink tracking-tight">
                  Daily Recall
                </h3>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                    (recallStats?.due_count ?? 0) > 0
                      ? "bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-600/30 dark:border-amber-400/35"
                      : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/30"
                  }`}
                >
                  {(recallStats?.due_count ?? 0) > 0
                    ? `${recallStats?.due_count} due now`
                    : "All caught up"}
                </span>
                {(recallStats?.reviewed_today ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-elevated text-ink-muted border border-hairline">
                    <Flame className="h-3 w-3 text-accent" />
                    {recallStats?.reviewed_today} reviewed today
                  </span>
                )}
                {(recallStats?.active_traps ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/10 text-amber-800 dark:text-amber-300 border border-amber-600/25 dark:border-amber-400/30">
                    <ShieldAlert className="h-3 w-3" />
                    {recallStats?.active_traps} active{" "}
                    {recallStats?.active_traps === 1 ? "trap" : "traps"}
                  </span>
                )}
              </div>

              <p className="text-xs text-ink-muted leading-relaxed">
                Keep mastered ideas sharp with spaced-repetition retrieval and misconception checks.
              </p>

              <div className="flex items-center gap-2 flex-wrap text-[11px]">
                <span className="text-ink-faint">FSRS freshness:</span>
                <span className="px-2 py-0.5 rounded-md font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-600/25 dark:border-emerald-400/30">
                  {recallStats?.fresh_concepts ?? 0} Fresh
                </span>
                <span className="px-2 py-0.5 rounded-md font-semibold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-600/25 dark:border-amber-400/30">
                  {recallStats?.fading_concepts ?? 0} Fading
                </span>
                <span className="px-2 py-0.5 rounded-md font-semibold bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-600/25 dark:border-rose-400/30">
                  {recallStats?.due_concepts ?? 0} Due
                </span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setActiveView("recall")}
            className="shrink-0 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors"
          >
            <span>Start 5-Min Recall</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </section>

        {/* Topics Mastery Grid */}
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="font-editorial text-xl font-semibold text-ink tracking-tight">
                Your Learning Tracks
              </h3>
              <p className="text-xs text-ink-muted mt-0.5">
                Pick up right where you left off across roadmaps, tutors, and coding labs.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setNewTopicModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              New Topic
            </button>
          </div>

          {topics.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-hairline bg-card p-12 text-center shadow-sm">
              <div className="h-12 w-12 rounded-2xl bg-accent/10 border border-accent/25 flex items-center justify-center mx-auto mb-4">
                <GitBranch className="h-6 w-6 text-accent" />
              </div>
              <p className="font-editorial text-lg font-semibold text-ink">
                Start your first technical mastery track
              </p>
              <p className="mt-1.5 text-xs text-ink-muted max-w-md mx-auto leading-relaxed">
                Learning Harness wraps your local models and CLI agents in prerequisite DAGs,
                Socratic coaching, and hands-on Monaco coding labs.
              </p>
              <button
                type="button"
                onClick={() => setNewTopicModalOpen(true)}
                className="mt-5 px-4 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors"
              >
                Create Topic
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {topics.map((topic) => {
                const pct = Math.min(100, Math.max(0, Math.round(topic.mastery_percent)));
                return (
                  <div
                    key={topic.id}
                    className="rounded-2xl bg-card border border-hairline hover:border-accent/40 shadow-sm p-5 flex flex-col justify-between gap-4 transition-colors"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h4 className="font-editorial text-base font-semibold text-ink leading-snug">
                          {topic.title}
                        </h4>
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-600/25 dark:border-emerald-400/30 shrink-0">
                          {pct}%
                        </span>
                      </div>
                      <p className="mt-2 text-xs text-ink-muted line-clamp-2 leading-relaxed">
                        {topic.goal}
                      </p>

                      <div className="mt-3.5 h-1.5 w-full rounded-full bg-elevated overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            pct >= 80
                              ? "bg-emerald-600 dark:bg-emerald-400"
                              : pct >= 35
                              ? "bg-amber-500 dark:bg-amber-400"
                              : "bg-accent"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>

                      <div className="mt-2.5 flex items-center justify-between text-[11px] text-ink-faint">
                        <span>
                          {topic.mastered_count}/{topic.concept_count} mastered
                        </span>
                        <span>Studied {formatRelativeTime(topic.last_studied_at)}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-3 border-t border-hairline">
                      <button
                        type="button"
                        onClick={() => {
                          void selectTopic(topic.id, { keepView: true }).then(() =>
                            setActiveView("roadmap")
                          );
                        }}
                        className="flex-1 px-3 py-1.5 rounded-xl text-xs font-medium bg-elevated hover:bg-sidebar text-ink border border-hairline transition-colors"
                      >
                        Roadmap
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void selectTopic(topic.id, { keepView: true }).then(() =>
                            setActiveView("study")
                          );
                        }}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors"
                      >
                        Study
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <BlindSpotsCard />

        {/* Provider Readiness Panel */}
        <section className="space-y-4">
          <div>
            <h3 className="font-editorial text-xl font-semibold text-ink tracking-tight">
              Provider Readiness
            </h3>
            <p className="text-xs text-ink-muted mt-0.5">
              Switch providers anytime without losing mastery state, misconceptions, or lab
              context.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {providers.map((provider) => {
              const isSelected = provider.id === selectedProvider;
              return (
                <div
                  key={provider.id}
                  className={`rounded-2xl p-5 border shadow-sm transition-colors ${
                    isSelected
                      ? "bg-accent/10 border-accent/40"
                      : "bg-card border-hairline"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Cpu className="h-4 w-4 text-accent shrink-0" />
                      <span className="text-xs font-semibold text-ink truncate">
                        {provider.name}
                      </span>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 border ${
                        provider.available
                          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/30"
                          : "bg-elevated text-ink-faint border-hairline"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          provider.available ? "bg-emerald-600 dark:bg-emerald-400" : "bg-ink-faint"
                        }`}
                      />
                      {provider.available ? "Ready" : "Not Found"}
                    </span>
                  </div>

                  <p className="mt-2.5 font-mono text-[10px] text-ink-faint truncate">
                    {provider.path || `binary: ${provider.binary}`}
                  </p>
                  {provider.notes && (
                    <p className="mt-1.5 text-[11px] text-ink-muted leading-relaxed line-clamp-2">
                      {provider.notes}
                    </p>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedProvider(provider.id);
                      pushToast({
                        kind: "info",
                        title: `Selected ${provider.name}`,
                      });
                    }}
                    className={`mt-3.5 w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                      isSelected
                        ? "bg-accent text-accent-fg border-accent shadow-sm"
                        : "bg-elevated hover:bg-sidebar text-ink border-hairline"
                    }`}
                  >
                    {isSelected && <CheckCircle2 className="h-3.5 w-3.5" />}
                    {isSelected ? "Active Provider" : "Use Provider"}
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
