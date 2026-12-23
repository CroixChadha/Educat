import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Cpu,
  FolderKanban,
  GitBranch,
  Loader2,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useAppStore } from "../stores/useAppStore";
import type { TopicSummary } from "../types/api";
import { formatRelativeTime, providerName } from "../utils/format";

export const TopicsView: React.FC = () => {
  const {
    topics,
    providers,
    activeTopicId,
    selectTopic,
    setActiveView,
    setNewTopicModalOpen,
    deleteTopic,
    pushToast,
  } = useAppStore();

  const [query, setQuery] = useState("");
  const [pendingDeleteTopic, setPendingDeleteTopic] =
    useState<TopicSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!pendingDeleteTopic) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !deleting) {
        setPendingDeleteTopic(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [pendingDeleteTopic, deleting]);

  const filteredTopics = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return topics;
    return topics.filter(
      (topic) =>
        topic.title.toLowerCase().includes(trimmed) ||
        topic.goal.toLowerCase().includes(trimmed) ||
        topic.provider.toLowerCase().includes(trimmed)
    );
  }, [topics, query]);

  const handleOpenView = (topicId: string, view: "roadmap" | "study") => {
    void selectTopic(topicId, { keepView: true }).then(() => {
      setActiveView(view);
    });
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteTopic || deleting) return;
    setDeleting(true);
    try {
      await deleteTopic(pendingDeleteTopic.id);
      setPendingDeleteTopic(null);
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Failed to delete topic",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      data-tour="topics-hub"
      className="h-full overflow-y-auto bg-canvas p-6 lg:p-8"
    >
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Header */}
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="font-editorial text-2xl sm:text-3xl font-semibold text-ink tracking-tight">
              Topics &amp; Projects
            </h1>
            <p className="mt-1 text-xs sm:text-sm text-ink-muted max-w-2xl leading-relaxed">
              Manage all your learning roadmaps, jump back into any subject, or
              start a new track.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {topics.length > 0 && (
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-ink-faint" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter topics..."
                  aria-label="Filter topics"
                  className="w-full rounded-xl bg-card border border-hairline pl-9 pr-8 py-2 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/15 shadow-sm transition-shadow"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label="Clear filter"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded-md text-ink-faint hover:text-ink transition-colors"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setNewTopicModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              New Topic
            </button>
          </div>
        </header>

        {/* Empty State vs. Topic Cards Grid */}
        {topics.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-hairline bg-card p-12 text-center shadow-sm">
            <div className="h-12 w-12 rounded-2xl bg-accent/10 border border-accent/25 flex items-center justify-center mx-auto mb-4">
              <FolderKanban className="h-6 w-6 text-accent" />
            </div>
            <h2 className="font-editorial text-xl font-semibold text-ink tracking-tight">
              No learning topics yet
            </h2>
            <p className="mt-1.5 text-xs text-ink-muted max-w-md mx-auto leading-relaxed">
              Create your first subject to synthesize a structured prerequisite
              DAG, AI tutoring sessions, personal notes, and hands-on coding
              labs.
            </p>
            <button
              type="button"
              onClick={() => setNewTopicModalOpen(true)}
              className="mt-5 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              Create Your First Topic
            </button>
          </div>
        ) : filteredTopics.length === 0 ? (
          <div className="rounded-2xl border border-hairline bg-card p-10 text-center shadow-sm">
            <p className="font-editorial text-base font-semibold text-ink">
              No topics match &ldquo;{query.trim()}&rdquo;
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              Try a different keyword or clear your search filter.
            </p>
            <button
              type="button"
              onClick={() => setQuery("")}
              className="mt-4 px-3.5 py-1.5 rounded-xl text-xs font-medium bg-elevated hover:bg-sidebar text-ink border border-hairline transition-colors"
            >
              Clear Filter
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredTopics.map((topic) => {
              const isActive = topic.id === activeTopicId;
              const pct = Math.min(
                100,
                Math.max(0, Math.round(topic.mastery_percent))
              );

              return (
                <article
                  key={topic.id}
                  className={`rounded-2xl bg-card border shadow-sm p-5 flex flex-col justify-between gap-4 transition-all ${
                    isActive
                      ? "border-accent/50 ring-1 ring-accent/20"
                      : "border-hairline hover:border-accent/35"
                  }`}
                >
                  <div>
                    {/* Card Top Row */}
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h2 className="font-editorial text-base font-semibold text-ink leading-snug">
                            {topic.title}
                          </h2>
                          {isActive && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-accent/15 text-accent border border-accent/25 shrink-0">
                              <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                              Active
                            </span>
                          )}
                        </div>
                      </div>

                      <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-600/25 dark:border-emerald-400/30 shrink-0">
                        {pct}%
                      </span>
                    </div>

                    {/* Goal */}
                    <p className="mt-2 text-xs text-ink-muted line-clamp-2 leading-relaxed">
                      {topic.goal}
                    </p>

                    {/* Mastery Progress Bar */}
                    <div className="mt-4 h-1.5 w-full rounded-full bg-elevated overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          pct >= 80
                            ? "bg-emerald-600 dark:bg-emerald-400"
                            : pct >= 35
                            ? "bg-amber-500 dark:bg-amber-400"
                            : "bg-accent"
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>

                    {/* Metadata Row */}
                    <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-ink-faint">
                      <span>
                        {topic.mastered_count}/{topic.concept_count} mastered
                      </span>
                      <span className="truncate">
                        Studied {formatRelativeTime(topic.last_studied_at)}
                      </span>
                    </div>

                    {/* Provider Pill */}
                    <div className="mt-2.5 flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-medium bg-elevated text-ink-muted border border-hairline">
                        <Cpu className="h-3 w-3 text-accent" />
                        {providerName(providers, topic.provider)}
                      </span>
                    </div>
                  </div>

                  {/* Card Action Footer */}
                  <div className="flex items-center gap-2 pt-3 border-t border-hairline">
                    <button
                      type="button"
                      onClick={() => handleOpenView(topic.id, "roadmap")}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-elevated hover:bg-sidebar text-ink border border-hairline transition-colors"
                    >
                      <GitBranch className="h-3.5 w-3.5 text-ink-muted" />
                      Open Roadmap
                    </button>

                    <button
                      type="button"
                      onClick={() => handleOpenView(topic.id, "study")}
                      className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors"
                    >
                      Study
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setPendingDeleteTopic(topic)}
                      title={`Delete ${topic.title}`}
                      aria-label={`Delete ${topic.title}`}
                      className="p-1.5 rounded-xl text-ink-faint hover:text-rose-700 dark:hover:text-rose-300 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/25 transition-colors shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Delete Topic Confirmation Modal */}
      {pendingDeleteTopic && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 dark:bg-black/70 backdrop-blur-sm p-4"
          onClick={() => {
            if (!deleting) setPendingDeleteTopic(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-topic-modal-title"
            className="w-full max-w-md rounded-2xl bg-card border border-hairline shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-hairline bg-sidebar/50">
              <div className="flex items-center gap-2.5">
                <div className="h-8 w-8 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
                  <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                </div>
                <div>
                  <h3
                    id="delete-topic-modal-title"
                    className="font-editorial text-base font-semibold text-ink"
                  >
                    Delete Topic Permanently
                  </h3>
                  <p className="text-[11px] text-ink-muted">
                    This action cannot be undone
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setPendingDeleteTopic(null)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-elevated disabled:opacity-50 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <p className="text-xs text-ink leading-relaxed">
                Are you sure you want to permanently delete{" "}
                <span className="font-semibold text-ink">
                  &ldquo;{pendingDeleteTopic.title}&rdquo;
                </span>
                ?
              </p>

              <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3.5 text-xs text-rose-800 dark:text-rose-200 space-y-1.5">
                <p className="font-medium">
                  Deleting removes everything tied to this topic:
                </p>
                <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-rose-700 dark:text-rose-300">
                  <li>Roadmap modules, concepts, and mastery progress</li>
                  <li>Tutor chat sessions and message history</li>
                  <li>Personal notes, misconceptions, and saved resources</li>
                  <li>Topic reminders and local lab workspace files on disk</li>
                </ul>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setPendingDeleteTopic(null)}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium text-ink-muted hover:text-ink hover:bg-elevated disabled:opacity-50 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleConfirmDelete()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-rose-600 hover:bg-rose-700 dark:bg-rose-600 dark:hover:bg-rose-500 text-white shadow-sm disabled:opacity-50 transition-colors"
                >
                  {deleting ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Deleting…
                    </>
                  ) : (
                    <>
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete Permanently
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
