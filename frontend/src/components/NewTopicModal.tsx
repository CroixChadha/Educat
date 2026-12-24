import React, { useEffect, useState } from "react";
import { Loader2, Sparkles, X } from "lucide-react";
import { useAppStore } from "../stores/useAppStore";

const PRESETS = [
  {
    title: "Python Fundamentals (Beginner)",
    goal: "Build solid intuition for variables, control flow, functions, data structures, and clean debugging through bite-sized labs.",
  },
  {
    title: "Async Python & Event Loops",
    goal: "Master asyncio internals, coroutines, task cancellation, backpressure, and structured concurrency.",
  },
  {
    title: "SQL Query Planning & Indexing",
    goal: "Read EXPLAIN plans, design composite B-Tree indexes, and eliminate N+1 and lock contention bottlenecks.",
  },
  {
    title: "TypeScript Type-Level Programming",
    goal: "Build sound discriminated unions, generics, conditional/mapped types, and infer-based parsers.",
  },
];

export const NewTopicModal: React.FC = () => {
  const {
    newTopicModalOpen,
    setNewTopicModalOpen,
    tutorialOpen,
    providers,
    providerOverride,
    taskProviders,
    createTopic,
  } = useAppStore();

  const [title, setTitle] = useState("");
  const [goal, setGoal] = useState("");
  const [provider, setProvider] = useState(providerOverride ?? "");
  const [generateRoadmap, setGenerateRoadmap] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (newTopicModalOpen) {
      setProvider(providerOverride ?? "");
      setError(null);
    }
  }, [newTopicModalOpen, providerOverride]);

  useEffect(() => {
    if (!newTopicModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) {
        setNewTopicModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [newTopicModalOpen, submitting, setNewTopicModalOpen]);

  if (!newTopicModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !goal.trim()) {
      setError("Please provide both a topic title and a learning goal.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await createTopic({
        title: title.trim(),
        goal: goal.trim(),
        provider: provider || undefined,
        generate_roadmap: generateRoadmap,
      });
      setTitle("");
      setGoal("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create topic");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className={`fixed inset-0 z-[60] flex items-center justify-center p-4 transition-colors ${
        tutorialOpen
          ? "bg-black/15 dark:bg-black/30"
          : "bg-black/45 dark:bg-black/70 backdrop-blur-sm"
      }`}
    >
      <div
        data-tour="new-topic-modal"
        className="w-full max-w-lg rounded-2xl bg-card border border-hairline shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-hairline bg-sidebar/50">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-xl bg-accent/15 border border-accent/25 flex items-center justify-center">
              <Sparkles className="h-4 w-4 text-accent" />
            </div>
            <div>
              <h3 className="font-editorial text-base font-semibold text-ink">
                Create Learning Topic
              </h3>
              <p className="text-[11px] text-ink-muted">
                Synthesize a structured prerequisite DAG and interactive lab track
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={() => setNewTopicModalOpen(false)}
            className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-elevated transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 space-y-4">
          {/* Quick Presets */}
          <div data-tour="modal-topic-presets">
            <span className="text-[11px] font-medium text-ink-muted">
              Quick presets:
            </span>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {PRESETS.map((preset) => (
                <button
                  key={preset.title}
                  type="button"
                  onClick={() => {
                    setTitle(preset.title);
                    setGoal(preset.goal);
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] bg-elevated/80 hover:bg-elevated text-ink-muted hover:text-ink border border-hairline transition-colors"
                >
                  {preset.title}
                </button>
              ))}
            </div>
          </div>

          <div data-tour="modal-topic-title">
            <label className="block text-xs font-medium text-ink mb-1.5">
              Topic Title
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Distributed Systems & Raft Consensus"
              className="w-full rounded-xl bg-canvas border border-hairline px-3.5 py-2 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/15 transition-shadow"
              autoFocus
            />
          </div>

          <div data-tour="modal-topic-goal">
            <label className="block text-xs font-medium text-ink mb-1.5">
              Learning Goal
            </label>
            <textarea
              rows={3}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="What mental models or hands-on skills do you want to master?"
              className="w-full rounded-xl bg-canvas border border-hairline px-3.5 py-2 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/15 resize-none transition-shadow"
            />
          </div>

          <div data-tour="modal-topic-provider" className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-ink mb-1.5">
                Roadmap provider
              </label>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
                className="w-full rounded-xl bg-canvas border border-hairline px-3 py-2 text-xs text-ink focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
              >
                <option value="">
                  Use task setting ({providers.find((p) => p.id === taskProviders.roadmap)?.name ?? "unavailable"})
                </option>
                {provider && !providers.some((p) => p.id === provider) && (
                  <option value={provider}>Unavailable override</option>
                )}
                {providers.length > 0 ? (
                  providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} {p.available ? "(Ready)" : "(Unavailable)"}
                    </option>
                  ))
                ) : (
                  <option value="mock">Mock Provider (Offline)</option>
                )}
              </select>
            </div>

            <div className="flex flex-col justify-end">
              <label className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-canvas border border-hairline cursor-pointer">
                <input
                  type="checkbox"
                  checked={generateRoadmap}
                  onChange={(e) => setGenerateRoadmap(e.target.checked)}
                  className="rounded border-hairline accent-accent"
                />
                <span className="text-xs text-ink-muted">
                  Generate DAG roadmap
                </span>
              </label>
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setNewTopicModalOpen(false)}
              className="px-3.5 py-2 rounded-xl text-xs font-medium text-ink-muted hover:text-ink hover:bg-elevated transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-tour="modal-topic-submit"
              disabled={submitting}
              className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-medium bg-accent hover:bg-accent/90 text-accent-fg shadow-sm disabled:opacity-50 transition-colors"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Synthesizing Roadmap…
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  Create Topic
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
