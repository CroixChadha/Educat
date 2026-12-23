import React, { useCallback, useEffect, useState } from "react";
import {
  Brain,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { useAppStore } from "../stores/useAppStore";
import type {
  Concept,
  RecallCardSource,
  RecallSuggestResponse,
  RecallSuggestion,
} from "../types/api";
import { MessageContent } from "./MessageContent";

export interface CardSuggestModalProps {
  open: boolean;
  conceptId: string;
  conceptTitle?: string;
  source: RecallCardSource;
  /** Lets the learner pick which concept the cards belong to. */
  conceptOptions?: Concept[];
  /** For source "review": the finished challenge the cards are about. */
  challengeId?: string;
  onClose: () => void;
}

const SUGGESTION_KIND_META: Record<
  RecallSuggestion["kind"],
  { label: string; badgeClass: string }
> = {
  explain: {
    label: "Explain",
    badgeClass:
      "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-600/25 dark:border-sky-400/30",
  },
  predict: {
    label: "Predict",
    badgeClass:
      "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-600/25 dark:border-violet-400/35",
  },
  contrast: {
    label: "Contrast",
    badgeClass:
      "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/30",
  },
  blank_page: {
    label: "Blank-Page Recall",
    badgeClass: "bg-accent/10 text-accent border-accent/35",
  },
};

export const CardSuggestModal: React.FC<CardSuggestModalProps> = ({
  open,
  conceptId,
  conceptTitle,
  source,
  conceptOptions,
  challengeId,
  onClose,
}) => {
  if (!open) return null;
  return (
    <CardSuggestDialog
      key={`${conceptId}:${source}`}
      conceptId={conceptId}
      conceptTitle={conceptTitle}
      source={source}
      conceptOptions={conceptOptions}
      challengeId={challengeId}
      onClose={onClose}
    />
  );
};

const CardSuggestDialog: React.FC<Omit<CardSuggestModalProps, "open">> = ({
  conceptId: initialConceptId,
  conceptTitle,
  source,
  conceptOptions = [],
  challengeId,
  onClose,
}) => {
  const [conceptId, setConceptId] = useState(initialConceptId);
  const { providers, selectedProvider, refreshRecallStats, pushToast } = useAppStore();

  const [provider, setProvider] = useState(selectedProvider);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<RecallSuggestResponse | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<Record<number, boolean>>({});
  const [acceptedIndices, setAcceptedIndices] = useState<Record<number, boolean>>({});
  const [savingIndices, setSavingIndices] = useState<Record<number, boolean>>({});
  const [acceptingAll, setAcceptingAll] = useState(false);

  const activeProviderName =
    providers.find((p) => p.id === provider)?.name ?? provider;

  const fetchSuggestions = useCallback(
    async (providerId: string) => {
      setLoading(true);
      setError(null);
      setAcceptedIndices({});
      setExpandedKeys({});
      try {
        const res = await api.suggestConceptCards(conceptId, {
          source,
          provider: providerId,
          count: 3,
          challenge_id: challengeId,
        });
        setResponse(res);
      } catch (err) {
        setResponse(null);
        setError(
          err instanceof Error
            ? err.message
            : "Could not draft recall cards right now."
        );
      } finally {
        setLoading(false);
      }
    },
    [conceptId, source, challengeId]
  );

  useEffect(() => {
    void fetchSuggestions(provider);
  }, [fetchSuggestions, provider]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !acceptingAll) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [acceptingAll, onClose]);

  const handleAcceptOne = async (idx: number, suggestion: RecallSuggestion) => {
    if (acceptedIndices[idx] || savingIndices[idx]) return;
    setSavingIndices((prev) => ({ ...prev, [idx]: true }));
    try {
      await api.createRecallCard(conceptId, {
        kind: suggestion.kind,
        prompt: suggestion.prompt,
        answer_key: suggestion.answer_key,
        source: suggestion.source || source,
      });
      setAcceptedIndices((prev) => ({ ...prev, [idx]: true }));
      await refreshRecallStats();
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not add recall card",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setSavingIndices((prev) => ({ ...prev, [idx]: false }));
    }
  };

  const handleAcceptAll = async () => {
    if (!response || acceptingAll) return;
    const pending = response.suggestions
      .map((suggestion, idx) => ({ suggestion, idx }))
      .filter(({ idx }) => !acceptedIndices[idx]);
    if (pending.length === 0) return;

    setAcceptingAll(true);
    let addedCount = 0;
    try {
      for (const { suggestion, idx } of pending) {
        setSavingIndices((prev) => ({ ...prev, [idx]: true }));
        try {
          await api.createRecallCard(conceptId, {
            kind: suggestion.kind,
            prompt: suggestion.prompt,
            answer_key: suggestion.answer_key,
            source: suggestion.source || source,
          });
          setAcceptedIndices((prev) => ({ ...prev, [idx]: true }));
          addedCount += 1;
        } finally {
          setSavingIndices((prev) => ({ ...prev, [idx]: false }));
        }
      }
      if (addedCount > 0) {
        pushToast({
          kind: "success",
          title: `Added ${addedCount} recall ${addedCount === 1 ? "card" : "cards"}`,
          description: "Scheduled in your Daily Recall FSRS deck.",
        });
      }
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Failed while adding cards",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      if (addedCount > 0) void refreshRecallStats();
      setAcceptingAll(false);
    }
  };

  const suggestions = response?.suggestions ?? [];
  const remainingCount = suggestions.filter((_, idx) => !acceptedIndices[idx]).length;
  const acceptedCount = suggestions.length - remainingCount;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/45 dark:bg-black/70 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !acceptingAll) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="suggest-cards-title"
        className="w-full max-w-2xl max-h-[86vh] flex flex-col rounded-2xl bg-card border border-hairline shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-5 py-4 border-b border-hairline bg-sidebar/60">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-xl bg-accent/10 border border-accent/25 flex items-center justify-center shrink-0">
              <Brain className="h-4 w-4 text-accent" />
            </div>
            <div className="min-w-0">
              <h3
                id="suggest-cards-title"
                className="font-editorial text-base font-semibold text-ink truncate"
              >
                Self-Writing Recall Cards
              </h3>
              <p className="text-[11px] text-ink-muted truncate">
                {conceptTitle && conceptOptions.length < 2 ? `For "${conceptTitle}" · ` : ""}
                Accept the prompts worth remembering in your 5-minute deck
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={acceptingAll}
            aria-label="Close card suggestions"
            className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-elevated disabled:opacity-40 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {loading ? (
            <div className="py-10 flex flex-col items-center justify-center gap-3 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-accent" />
              <div>
                <p className="text-xs font-medium text-ink">
                  {activeProviderName} is drafting targeted recall cards…
                </p>
                <p className="text-[11px] text-ink-faint mt-0.5">
                  Using your notes, your misconceptions, and what you just worked on.
                </p>
              </div>
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-600/30 dark:border-rose-400/35 bg-rose-500/10 p-4 space-y-3">
              <p role="alert" className="text-xs text-rose-800 dark:text-rose-200 leading-relaxed">
                {error}
              </p>
              <button
                type="button"
                onClick={() => void fetchSuggestions(provider)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-card hover:bg-elevated text-ink border border-hairline transition-colors"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Try again
              </button>
            </div>
          ) : suggestions.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <Sparkles className="h-6 w-6 text-ink-faint mx-auto" />
              <p className="text-xs text-ink-muted">
                Nothing new to suggest: these cards are already in your deck. Try another model
                below, or come back after more study.
              </p>
            </div>
          ) : (
            <>
              {response?.generator === "offline" && (
                <div className="rounded-xl border border-hairline bg-sidebar/70 px-3.5 py-2 text-[11px] text-ink-muted">
                  Drafted offline using the deterministic template generator.
                </div>
              )}

              <div className="space-y-3">
                {suggestions.map((item, idx) => {
                  const meta = SUGGESTION_KIND_META[item.kind] ?? SUGGESTION_KIND_META.explain;
                  const isAccepted = Boolean(acceptedIndices[idx]);
                  const isSaving = Boolean(savingIndices[idx]);
                  const keyExpanded = Boolean(expandedKeys[idx]);

                  return (
                    <div
                      key={`${item.kind}-${idx}`}
                      className={`rounded-2xl border p-4 space-y-3 transition-colors ${
                        isAccepted
                          ? "bg-emerald-500/5 border-emerald-600/30 dark:border-emerald-400/35"
                          : "bg-canvas border-hairline"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${meta.badgeClass}`}
                        >
                          {meta.label}
                        </span>

                        {isAccepted ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-600/30 dark:border-emerald-400/35">
                            <Check className="h-3 w-3" />
                            Added ✓
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={isSaving || acceptingAll}
                            onClick={() => void handleAcceptOne(idx, item)}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-xl text-[11px] font-semibold bg-accent hover:bg-accent/90 text-accent-fg shadow-sm disabled:opacity-50 transition-colors"
                          >
                            {isSaving ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Plus className="h-3 w-3" />
                            )}
                            Accept
                          </button>
                        )}
                      </div>

                      <div className="font-editorial text-[14.5px] leading-relaxed text-ink">
                        <MessageContent content={item.prompt} />
                      </div>

                      <div className="pt-1 border-t border-hairline/70">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedKeys((prev) => ({ ...prev, [idx]: !prev[idx] }))
                          }
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-ink transition-colors"
                        >
                          {keyExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                          {keyExpanded ? "Hide reference answer key" : "Show reference answer key"}
                        </button>

                        {keyExpanded && (
                          <div className="mt-2 rounded-xl bg-card border border-hairline px-3.5 py-2.5 text-xs text-ink-muted leading-relaxed">
                            <MessageContent content={item.answer_key} />
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-t border-hairline bg-sidebar/60">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {conceptOptions.length > 1 && (
              <label className="inline-flex items-center gap-1.5 text-[11px] text-ink-muted min-w-0">
                <span className="shrink-0">Concept</span>
                <select
                  value={conceptId}
                  disabled={loading || acceptingAll}
                  onChange={(e) => setConceptId(e.target.value)}
                  className="min-w-0 max-w-[190px] rounded-lg bg-canvas border border-hairline px-2 py-1 text-[11px] text-ink focus:outline-none focus:border-accent"
                >
                  {conceptOptions.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="inline-flex items-center gap-1.5 text-[11px] text-ink-muted min-w-0">
              <span className="shrink-0">Model</span>
              <select
                value={provider}
                disabled={loading || acceptingAll}
                onChange={(e) => setProvider(e.target.value)}
                className="min-w-0 max-w-[190px] rounded-lg bg-canvas border border-hairline px-2 py-1 text-[11px] text-ink focus:outline-none focus:border-accent"
              >
                {providers
                  .filter((p) => p.available || p.id === provider)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.available ? "" : " (unavailable)"}
                    </option>
                  ))}
              </select>
            </label>

            <button
              type="button"
              disabled={loading || acceptingAll}
              onClick={() => void fetchSuggestions(provider)}
              title="Draft a fresh set of cards"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-card hover:bg-elevated text-ink-muted hover:text-ink border border-hairline disabled:opacity-40 transition-colors"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
              Redraft
            </button>
          </div>

          <div className="flex items-center gap-2">
            {suggestions.length > 0 && remainingCount > 0 && (
              <button
                type="button"
                disabled={loading || acceptingAll}
                onClick={() => void handleAcceptAll()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-accent hover:bg-accent/90 text-accent-fg shadow-sm disabled:opacity-50 transition-colors"
              >
                {acceptingAll ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCheck className="h-3.5 w-3.5" />
                )}
                Accept All ({remainingCount})
              </button>
            )}

            <button
              type="button"
              disabled={acceptingAll}
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-xl text-xs font-medium bg-card hover:bg-elevated text-ink border border-hairline transition-colors"
            >
              {acceptedCount > 0 && remainingCount === 0 ? "Done" : "Close"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
