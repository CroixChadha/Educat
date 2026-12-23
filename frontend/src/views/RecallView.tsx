import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Flame,
  Layers,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api } from "../api/client";
import { MessageContent } from "../components/MessageContent";
import { useAppStore } from "../stores/useAppStore";
import type {
  Concept,
  RecallAnswerResponse,
  RecallCard,
  RecallCardKind,
  RecallDueSession,
  RecallRating,
  RecallSummaryStats,
} from "../types/api";
import {
  FRESHNESS_META,
  MASTERY_META,
  formatDateTime,
  formatRelativeTime,
} from "../utils/format";

type RecallSubTab = "session" | "deck";

const SESSION_SECONDS = 300;

const CARD_KIND_META: Record<
  RecallCardKind,
  { label: string; badgeClass: string; placeholder: string }
> = {
  explain: {
    label: "Explain",
    badgeClass:
      "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-600/25 dark:border-sky-400/30",
    placeholder: "Explain the concept clearly in your own words, without looking at notes…",
  },
  predict: {
    label: "Predict",
    badgeClass:
      "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-600/25 dark:border-violet-400/35",
    placeholder: "Predict the exact outcome, behavior, or output and briefly say why…",
  },
  contrast: {
    label: "Contrast",
    badgeClass:
      "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/30",
    placeholder: "Compare both mechanisms—when does each shine and where do they diverge?",
  },
  blank_page: {
    label: "Blank-Page Recall",
    badgeClass: "bg-accent/10 text-accent border-accent/35",
    placeholder:
      "Brain dump from a blank page: core mental model, key invariants, edge cases, and a quick example…",
  },
  misconception_trap: {
    label: "Misconception Trap",
    badgeClass:
      "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-600/30 dark:border-amber-400/35",
    placeholder:
      "Compare both mechanisms—when does each shine and where do they diverge?",
  },
};

const CONFIDENCE_OPTIONS: { label: string; value: number }[] = [
  { label: "Unsure", value: 0.25 },
  { label: "Somewhat", value: 0.6 },
  { label: "Confident", value: 0.9 },
];

const RATING_OPTIONS: {
  id: RecallRating;
  label: string;
  hint: string;
  activeClass: string;
}[] = [
  {
    id: "again",
    label: "Again",
    hint: "Forgot / missed core point",
    activeClass:
      "bg-rose-500/15 text-rose-800 dark:text-rose-200 border-rose-600/40 dark:border-rose-400/45",
  },
  {
    id: "hard",
    label: "Hard",
    hint: "Recalled with effort or gaps",
    activeClass:
      "bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-600/40 dark:border-amber-400/45",
  },
  {
    id: "good",
    label: "Good",
    hint: "Solid recall from memory",
    activeClass:
      "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 border-emerald-600/40 dark:border-emerald-400/45",
  },
  {
    id: "easy",
    label: "Easy",
    hint: "Instant, effortless mastery",
    activeClass:
      "bg-sky-500/15 text-sky-800 dark:text-sky-200 border-sky-600/40 dark:border-sky-400/45",
  },
];

const MANUAL_CARD_KINDS: Exclude<RecallCardKind, "misconception_trap">[] = [
  "explain",
  "predict",
  "contrast",
  "blank_page",
];

function formatCountdown(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function normalizeScorePct(score: number): number {
  const pct = score <= 1 ? score * 100 : score;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

function formatStability(days: number | null): string {
  if (days === null || !Number.isFinite(days)) return "New";
  if (days < 1) return `${Math.max(1, Math.round(days * 24))}h`;
  if (days < 30) return `${days.toFixed(1)}d`;
  return `${(days / 30).toFixed(1)}mo`;
}

function formatRetrievability(r: number | null): string {
  if (r === null || !Number.isFinite(r)) return "—";
  const pct = r <= 1 ? r * 100 : r;
  return `${Math.max(0, Math.min(100, Math.round(pct)))}%`;
}

function cardKindLabel(card: RecallCard): string {
  if (card.kind === "misconception_trap") {
    const stage = card.trap_stage ?? 1;
    return `Misconception Trap • Stage ${stage}/3`;
  }
  return CARD_KIND_META[card.kind]?.label ?? card.kind;
}

interface CompletedReviewSummary {
  cardId: string;
  scorePct: number;
  rating: RecallRating;
  reopened: boolean;
}

export const RecallView: React.FC = () => {
  const {
    topics,
    activeTopic,
    activeTopicId,
    providers,
    selectedProvider,
    recallStats,
    refreshRecallStats,
    refreshActiveTopic,
    setActiveView,
    pushToast,
  } = useAppStore();

  const [subTab, setSubTab] = useState<RecallSubTab>("session");

  // Session state
  const [sessionTopicId, setSessionTopicId] = useState<string>("");
  const [dueSession, setDueSession] = useState<RecallDueSession | null>(null);
  const [loadingSession, setLoadingSession] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [cardIndex, setCardIndex] = useState(0);
  const [answerText, setAnswerText] = useState("");
  const [confidence, setConfidence] = useState<number | null>(null);
  const [gradingProvider, setGradingProvider] = useState(selectedProvider);
  const [submittingAnswer, setSubmittingAnswer] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [gradedResult, setGradedResult] = useState<RecallAnswerResponse | null>(null);
  const [overridingRating, setOverridingRating] = useState(false);
  const [sessionCompleted, setSessionCompleted] = useState<CompletedReviewSummary[]>([]);
  const [sessionFinished, setSessionFinished] = useState(false);

  // 5-Minute Countdown Timer
  const [timerRemainingSec, setTimerRemainingSec] = useState(SESSION_SECONDS);
  const [timerRunning, setTimerRunning] = useState(false);

  // Card Deck state
  const [deckCards, setDeckCards] = useState<RecallCard[]>([]);
  const [loadingDeck, setLoadingDeck] = useState(false);
  const [deckTopicFilter, setDeckTopicFilter] = useState<string>("");
  const [deckKindFilter, setDeckKindFilter] = useState<string>("");
  const [expandedDeckKeys, setExpandedDeckKeys] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingCardId, setDeletingCardId] = useState<string | null>(null);

  // Manual Card Form state
  const [manualFormOpen, setManualFormOpen] = useState(false);
  const [manualTopicId, setManualTopicId] = useState<string>(
    activeTopicId ?? topics[0]?.id ?? ""
  );
  const [manualConcepts, setManualConcepts] = useState<Concept[]>(
    activeTopic?.concepts ?? []
  );
  const [loadingConcepts, setLoadingConcepts] = useState(false);
  const [manualConceptId, setManualConceptId] = useState<string>(
    activeTopic?.concepts[0]?.id ?? ""
  );
  const [manualKind, setManualKind] =
    useState<Exclude<RecallCardKind, "misconception_trap">>("explain");
  const [manualPrompt, setManualPrompt] = useState("");
  const [manualAnswerKey, setManualAnswerKey] = useState("");
  const [creatingManual, setCreatingManual] = useState(false);

  useEffect(() => {
    setGradingProvider(selectedProvider);
  }, [selectedProvider]);

  // Countdown tick
  useEffect(() => {
    if (!timerRunning || timerRemainingSec <= 0) return;
    const handle = window.setInterval(() => {
      setTimerRemainingSec((prev) => {
        if (prev <= 1) {
          setTimerRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(handle);
  }, [timerRunning, timerRemainingSec]);

  const loadDueSession = useCallback(
    async (topicId: string) => {
      setLoadingSession(true);
      setSessionError(null);
      setCardIndex(0);
      setAnswerText("");
      setConfidence(null);
      setSubmitError(null);
      setGradedResult(null);
      setSessionCompleted([]);
      setSessionFinished(false);

      try {
        const res = await api.getRecallDue({
          limit: 10,
          topicId: topicId || null,
        });
        setDueSession(res);
        setTimerRemainingSec(SESSION_SECONDS);
        setTimerRunning(false);
      } catch (err) {
        setDueSession(null);
        setSessionError(
          err instanceof Error ? err.message : "Could not load due recall cards."
        );
      } finally {
        setLoadingSession(false);
      }
    },
    []
  );

  const loadDeckCards = useCallback(async (topicId: string) => {
    setLoadingDeck(true);
    try {
      const cards = await api.listRecallCards({ topicId: topicId || null });
      setDeckCards(cards);
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not load recall deck",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setLoadingDeck(false);
    }
  }, [pushToast]);

  // Initial load
  useEffect(() => {
    void refreshRecallStats();
    void loadDueSession(sessionTopicId);
  }, [refreshRecallStats, loadDueSession, sessionTopicId]);

  useEffect(() => {
    if (subTab === "deck") {
      void loadDeckCards(deckTopicFilter);
    }
  }, [subTab, deckTopicFilter, loadDeckCards]);

  // Load concepts for manual card creation when topic changes
  useEffect(() => {
    if (!manualFormOpen) return;
    const effectiveTopicId = manualTopicId || activeTopicId || topics[0]?.id || "";
    if (!effectiveTopicId) {
      setManualConcepts([]);
      setManualConceptId("");
      return;
    }
    if (effectiveTopicId !== manualTopicId) {
      setManualTopicId(effectiveTopicId);
    }
    if (activeTopic && activeTopic.id === effectiveTopicId) {
      setManualConcepts(activeTopic.concepts);
      setManualConceptId((prev) =>
        activeTopic.concepts.some((c) => c.id === prev)
          ? prev
          : activeTopic.concepts[0]?.id ?? ""
      );
      return;
    }
    let cancelled = false;
    setLoadingConcepts(true);
    api
      .getTopic(effectiveTopicId)
      .then((detail) => {
        if (cancelled) return;
        setManualConcepts(detail.concepts);
        setManualConceptId((prev) =>
          detail.concepts.some((c) => c.id === prev)
            ? prev
            : detail.concepts[0]?.id ?? ""
        );
      })
      .catch(() => {
        if (!cancelled) {
          setManualConcepts([]);
          setManualConceptId("");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingConcepts(false);
      });
    return () => {
      cancelled = true;
    };
  }, [manualFormOpen, manualTopicId, activeTopic, activeTopicId, topics]);

  const sessionCards = dueSession?.cards ?? [];
  const activeCard: RecallCard | null =
    !sessionFinished && cardIndex < sessionCards.length ? sessionCards[cardIndex] : null;
  // The queue disguises misconception traps; the graded card says what it really was.
  const shownCard = gradedResult?.card ?? activeCard;

  const handleSubmitAnswer = async () => {
    if (!activeCard || !answerText.trim() || submittingAnswer || gradedResult) return;
    setSubmittingAnswer(true);
    setSubmitError(null);
    try {
      const res = await api.answerRecallCard(activeCard.id, {
        answer: answerText.trim(),
        confidence,
        provider: gradingProvider,
      });
      setGradedResult(res);
      setSessionCompleted((prev) => [
        ...prev.filter((item) => item.cardId !== activeCard.id),
        {
          cardId: activeCard.id,
          scorePct: normalizeScorePct(res.score),
          rating: res.applied_rating,
          reopened: res.misconception_reopened,
        },
      ]);
      void refreshRecallStats();
      if (activeTopicId === activeCard.topic_id) {
        void refreshActiveTopic();
      }
    } catch (err) {
      // Preserve the learner's typed answer and show inline error cleanly
      setSubmitError(
        err instanceof Error
          ? err.message
          : "Grading failed. Your answer was kept—try again or pick another model."
      );
    } finally {
      setSubmittingAnswer(false);
    }
  };

  const handleOverrideRating = async (rating: RecallRating) => {
    if (!gradedResult || overridingRating || gradedResult.applied_rating === rating) return;
    setOverridingRating(true);
    try {
      const updated = await api.overrideRecallReview(gradedResult.review_id, rating);
      setGradedResult(updated);
      setSessionCompleted((prev) =>
        prev.map((item) =>
          item.cardId === updated.card.id
            ? {
                ...item,
                rating: updated.applied_rating,
                reopened: updated.misconception_reopened,
              }
            : item
        )
      );
      void refreshRecallStats();
      if (activeTopicId === updated.card.topic_id) {
        void refreshActiveTopic();
      }
      pushToast({
        kind: "info",
        title: `Rating set to ${rating.charAt(0).toUpperCase() + rating.slice(1)}`,
        description: `Next review scheduled ${formatRelativeTime(updated.next_due_at)}.`,
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not override rating",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setOverridingRating(false);
    }
  };

  const handleNextCard = () => {
    const nextIdx = cardIndex + 1;
    setGradedResult(null);
    setAnswerText("");
    setConfidence(null);
    setSubmitError(null);
    if (nextIdx >= sessionCards.length) {
      setSessionFinished(true);
      setTimerRunning(false);
      void refreshRecallStats();
    } else {
      setCardIndex(nextIdx);
    }
  };

  const handleCreateManualCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualConceptId || !manualPrompt.trim() || !manualAnswerKey.trim() || creatingManual) {
      return;
    }
    setCreatingManual(true);
    try {
      const created = await api.createRecallCard(manualConceptId, {
        kind: manualKind,
        prompt: manualPrompt.trim(),
        answer_key: manualAnswerKey.trim(),
        source: "manual",
      });
      setDeckCards((prev) => [created, ...prev]);
      setManualPrompt("");
      setManualAnswerKey("");
      setManualFormOpen(false);
      void refreshRecallStats();
      pushToast({
        kind: "success",
        title: "Recall card added",
        description: `Added to "${created.concept_title}" in your FSRS deck.`,
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not create card",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setCreatingManual(false);
    }
  };

  const handleDeleteCard = async (cardId: string) => {
    if (deletingCardId) return;
    setDeletingCardId(cardId);
    try {
      await api.deleteRecallCard(cardId);
      setDeckCards((prev) => prev.filter((c) => c.id !== cardId));
      setConfirmDeleteId(null);
      void refreshRecallStats();
      pushToast({ kind: "info", title: "Recall card deleted" });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not delete card",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setDeletingCardId(null);
    }
  };

  const filteredDeckCards = useMemo(() => {
    return deckCards.filter((card) => {
      if (deckKindFilter && card.kind !== deckKindFilter) return false;
      return true;
    });
  }, [deckCards, deckKindFilter]);

  const stats: RecallSummaryStats = recallStats ?? {
    due_count: dueSession?.due_total ?? 0,
    total_cards: 0,
    reviewed_today: 0,
    fresh_concepts: 0,
    fading_concepts: 0,
    due_concepts: 0,
    active_traps: 0,
    next_due_at: null,
  };

  const sessionAvgScore =
    sessionCompleted.length > 0
      ? Math.round(
          sessionCompleted.reduce((acc, item) => acc + item.scorePct, 0) /
            sessionCompleted.length
        )
      : 0;
  const sessionReopenedCount = sessionCompleted.filter((item) => item.reopened).length;

  const progressCurrent = Math.min(
    sessionCards.length,
    cardIndex + (gradedResult ? 1 : 0)
  );
  const progressPct =
    sessionCards.length > 0 ? Math.round((progressCurrent / sessionCards.length) * 100) : 0;

  return (
    <div className="h-full overflow-y-auto bg-canvas">
      <div className="max-w-5xl mx-auto px-6 py-6 lg:px-8 space-y-6">
        {/* Header & Sub-Tab Switcher */}
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-xl bg-accent/10 border border-accent/25 flex items-center justify-center shrink-0">
                <Brain className="h-5 w-5 text-accent" />
              </div>
              <div>
                <h2 className="font-editorial text-2xl font-semibold text-ink tracking-tight">
                  Daily Recall
                </h2>
                <p className="text-xs text-ink-muted">
                  5-minute active recall powered by FSRS memory stability &amp; misconception traps.
                </p>
              </div>
            </div>
          </div>

          <div className="inline-flex items-center p-1 rounded-xl bg-sidebar border border-hairline">
            <button
              type="button"
              onClick={() => setSubTab("session")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                subTab === "session"
                  ? "bg-card text-ink shadow-sm border border-hairline"
                  : "text-ink-muted hover:text-ink border border-transparent"
              }`}
            >
              5-Min Recall Session
              {stats.due_count > 0 && (
                <span className="ml-1.5 px-1.5 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-amber-500/20 text-amber-800 dark:text-amber-200">
                  {stats.due_count}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSubTab("deck")}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                subTab === "deck"
                  ? "bg-card text-ink shadow-sm border border-hairline"
                  : "text-ink-muted hover:text-ink border border-transparent"
              }`}
            >
              Card Deck
              <span className="ml-1.5 font-mono text-[10px] text-ink-faint">
                ({stats.total_cards})
              </span>
            </button>
          </div>
        </div>

        {/* Header Metrics Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="rounded-2xl bg-card border border-hairline shadow-sm px-4 py-3.5">
            <p className="text-[11px] font-medium text-ink-muted">Due Now</p>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="font-editorial text-2xl font-semibold text-ink">
                {stats.due_count}
              </span>
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                  stats.due_count > 0
                    ? "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-600/25 dark:border-amber-400/35"
                    : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/30"
                }`}
              >
                {stats.due_count > 0 ? "Ready" : "Clear"}
              </span>
            </div>
          </div>

          <div className="rounded-2xl bg-card border border-hairline shadow-sm px-4 py-3.5">
            <p className="text-[11px] font-medium text-ink-muted">Reviewed Today</p>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="font-editorial text-2xl font-semibold text-ink">
                {stats.reviewed_today}
              </span>
              <Flame className="h-4 w-4 text-accent" />
            </div>
          </div>

          <div className="rounded-2xl bg-card border border-hairline shadow-sm px-4 py-3.5">
            <p className="text-[11px] font-medium text-ink-muted">Total Cards</p>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="font-editorial text-2xl font-semibold text-ink">
                {stats.total_cards}
              </span>
              <Layers className="h-4 w-4 text-ink-faint" />
            </div>
          </div>

          <div className="rounded-2xl bg-card border border-hairline shadow-sm px-4 py-3.5">
            <p className="text-[11px] font-medium text-ink-muted">Active Traps</p>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="font-editorial text-2xl font-semibold text-ink">
                {stats.active_traps}
              </span>
              <ShieldAlert
                className={`h-4 w-4 ${
                  stats.active_traps > 0
                    ? "text-amber-600 dark:text-amber-400"
                    : "text-ink-faint"
                }`}
              />
            </div>
          </div>

          <div className="col-span-2 lg:col-span-1 rounded-2xl bg-card border border-hairline shadow-sm px-4 py-3.5">
            <p className="text-[11px] font-medium text-ink-muted">FSRS Freshness</p>
            <div className="mt-2 flex items-center gap-1.5 flex-wrap text-[10px] font-semibold">
              <span
                title="Fresh concepts"
                className="px-1.5 py-0.5 rounded-md bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-600/25 dark:border-emerald-400/30"
              >
                {stats.fresh_concepts} Fresh
              </span>
              <span
                title="Fading concepts"
                className="px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-600/25 dark:border-amber-400/30"
              >
                {stats.fading_concepts} Fading
              </span>
              <span
                title="Due concepts"
                className="px-1.5 py-0.5 rounded-md bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-600/25 dark:border-rose-400/30"
              >
                {stats.due_concepts} Due
              </span>
            </div>
          </div>
        </div>

        {/* ================================================================
         * TAB 1: 5-MIN RECALL SESSION
         * ================================================================ */}
        {subTab === "session" && (
          <div className="space-y-5">
            {/* Session Controls Bar */}
            <div className="rounded-2xl bg-card border border-hairline shadow-sm px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5 flex-wrap">
                <label className="inline-flex items-center gap-2 text-xs text-ink-muted">
                  <span>Topic</span>
                  <select
                    value={sessionTopicId}
                    disabled={submittingAnswer}
                    onChange={(e) => setSessionTopicId(e.target.value)}
                    className="rounded-xl bg-canvas border border-hairline px-3 py-1.5 text-xs text-ink focus:outline-none focus:border-accent max-w-[220px]"
                  >
                    <option value="">All Topics</option>
                    {topics.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  disabled={loadingSession || submittingAnswer}
                  onClick={() => void loadDueSession(sessionTopicId)}
                  title="Reload due cards"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium bg-canvas hover:bg-elevated text-ink-muted hover:text-ink border border-hairline disabled:opacity-40 transition-colors"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingSession ? "animate-spin" : ""}`} />
                  Refresh
                </button>
              </div>

              {/* 5:00 Countdown Timer */}
              <div className="flex items-center gap-2">
                <div
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border font-mono text-xs font-semibold ${
                    timerRemainingSec === 0
                      ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/30"
                      : timerRunning
                      ? "bg-accent/10 text-accent border-accent/35"
                      : "bg-canvas text-ink border-hairline"
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" />
                  <span>{formatCountdown(timerRemainingSec)}</span>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (timerRemainingSec === 0) {
                      setTimerRemainingSec(SESSION_SECONDS);
                      setTimerRunning(true);
                    } else {
                      setTimerRunning((r) => !r);
                    }
                  }}
                  title={timerRunning ? "Pause 5-minute timer" : "Start 5-minute timer"}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium bg-canvas hover:bg-elevated text-ink border border-hairline transition-colors"
                >
                  {timerRunning ? (
                    <>
                      <Pause className="h-3.5 w-3.5 text-accent" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5 text-accent" />
                      <span>Start</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setTimerRunning(false);
                    setTimerRemainingSec(SESSION_SECONDS);
                  }}
                  title="Reset timer"
                  aria-label="Reset 5-minute timer"
                  className="p-1.5 rounded-xl bg-canvas hover:bg-elevated text-ink-muted hover:text-ink border border-hairline transition-colors"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {timerRemainingSec === 0 && !sessionFinished && sessionCards.length > 0 && (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-600/25 dark:border-emerald-400/30 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-emerald-800 dark:text-emerald-200">
                <span>
                  5 minutes up! Great daily habit—finish this card or wrap up whenever you're ready.
                </span>
                <button
                  type="button"
                  disabled={submittingAnswer}
                  onClick={() => setSessionFinished(true)}
                  className="shrink-0 px-2.5 py-1 rounded-lg bg-card text-ink border border-hairline text-[11px] font-medium hover:bg-elevated"
                >
                  Wrap up
                </button>
              </div>
            )}

            {/* Loading / Error / Active Card / Empty or Completed */}
            {loadingSession ? (
              <div className="rounded-2xl bg-card border border-hairline shadow-sm p-14 flex flex-col items-center justify-center gap-3 text-center">
                <Loader2 className="h-6 w-6 animate-spin text-accent" />
                <p className="text-xs text-ink-muted">Loading your due recall queue…</p>
              </div>
            ) : sessionError ? (
              <div className="rounded-2xl bg-card border border-rose-600/30 p-8 text-center space-y-3">
                <p className="text-xs text-rose-700 dark:text-rose-300">{sessionError}</p>
                <button
                  type="button"
                  onClick={() => void loadDueSession(sessionTopicId)}
                  className="px-4 py-2 rounded-xl text-xs font-medium bg-accent text-accent-fg"
                >
                  Retry
                </button>
              </div>
            ) : sessionFinished ? (
              /* Completed Session Summary */
              <div className="rounded-2xl bg-card border border-hairline shadow-sm p-8 lg:p-10 text-center space-y-6">
                <div className="h-14 w-14 rounded-2xl bg-emerald-500/10 border border-emerald-600/30 dark:border-emerald-400/35 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="h-7 w-7 text-emerald-600 dark:text-emerald-400" />
                </div>

                <div className="space-y-1.5 max-w-md mx-auto">
                  <h3 className="font-editorial text-2xl font-semibold text-ink">
                    Recall Session Complete
                  </h3>
                  <p className="text-xs text-ink-muted leading-relaxed">
                    Every retrieval strengthens memory stability. Your FSRS intervals and concept
                    freshness have been updated.
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-3 max-w-lg mx-auto">
                  <div className="rounded-xl bg-canvas border border-hairline p-3.5">
                    <p className="text-[11px] text-ink-muted">Reviewed</p>
                    <p className="mt-1 font-editorial text-2xl font-semibold text-ink">
                      {sessionCompleted.length}
                    </p>
                  </div>
                  <div className="rounded-xl bg-canvas border border-hairline p-3.5">
                    <p className="text-[11px] text-ink-muted">Avg Score</p>
                    <p className="mt-1 font-editorial text-2xl font-semibold text-emerald-700 dark:text-emerald-300">
                      {sessionAvgScore}%
                    </p>
                  </div>
                  <div className="rounded-xl bg-canvas border border-hairline p-3.5">
                    <p className="text-[11px] text-ink-muted">Traps Reopened</p>
                    <p className="mt-1 font-editorial text-2xl font-semibold text-amber-700 dark:text-amber-300">
                      {sessionReopenedCount}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-center gap-3 flex-wrap pt-1">
                  {stats.due_count > 0 && (
                    <button
                      type="button"
                      onClick={() => void loadDueSession(sessionTopicId)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Review Next Batch ({stats.due_count} due)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSubTab("deck")}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-elevated hover:bg-sidebar text-ink border border-hairline transition-colors"
                  >
                    <Layers className="h-3.5 w-3.5 text-accent" />
                    Browse Card Deck
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveView("study")}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-card hover:bg-elevated text-ink border border-hairline transition-colors"
                  >
                    <Code2 className="h-3.5 w-3.5 text-ink-muted" />
                    Back to Study Studio
                  </button>
                </div>
              </div>
            ) : !activeCard || !shownCard ? (
              /* Empty State: Nothing Due */
              <div className="rounded-2xl bg-card border border-dashed border-hairline shadow-sm p-10 lg:p-12 text-center space-y-5">
                <div className="h-14 w-14 rounded-2xl bg-accent/10 border border-accent/25 flex items-center justify-center mx-auto">
                  <Sparkles className="h-7 w-7 text-accent" />
                </div>
                <div className="space-y-1.5 max-w-md mx-auto">
                  <h3 className="font-editorial text-xl font-semibold text-ink">
                    {stats.total_cards === 0
                      ? "Start building your memory deck"
                      : "You're all caught up!"}
                  </h3>
                  <p className="text-xs text-ink-muted leading-relaxed">
                    {stats.total_cards === 0
                      ? "Generate self-writing recall cards from Study Studio or Code Review Arena, or add a card manually in the Card Deck tab."
                      : `No recall cards are due right now${
                          sessionTopicId ? " for this topic" : ""
                        }. You have ${stats.total_cards} scheduled ${
                          stats.total_cards === 1 ? "card" : "cards"
                        } keeping your concepts fresh.${
                          !sessionTopicId && stats.next_due_at
                            ? ` The next one is due ${formatRelativeTime(stats.next_due_at)}.`
                            : ""
                        }`}
                  </p>
                </div>
                <div className="flex items-center justify-center gap-3 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      setSubTab("deck");
                      if (stats.total_cards === 0) setManualFormOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {stats.total_cards === 0 ? "Add First Card" : "Open Card Deck"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveView("study")}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium bg-elevated hover:bg-sidebar text-ink border border-hairline transition-colors"
                  >
                    <Code2 className="h-3.5 w-3.5 text-accent" />
                    Generate Cards in Study Studio
                  </button>
                </div>
              </div>
            ) : (
              /* Active Card Flow */
              <div className="space-y-4">
                {/* Session Progress Bar */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-ink-muted">
                      Card <strong className="text-ink">{cardIndex + 1}</strong> of{" "}
                      {sessionCards.length}
                    </span>
                    <span className="font-mono text-[11px] text-ink-faint">
                      {progressPct}% complete
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-elevated overflow-hidden">
                    <div
                      className="h-full rounded-full bg-accent transition-all duration-300"
                      style={{ width: `${Math.max(4, progressPct)}%` }}
                    />
                  </div>
                </div>

                {/* Card Surface */}
                <div
                  className={`rounded-2xl bg-card border shadow-sm overflow-hidden ${
                    shownCard.kind === "misconception_trap"
                      ? "border-amber-600/35 dark:border-amber-400/40"
                      : "border-hairline"
                  }`}
                >
                  {/* Card Metadata Strip */}
                  <div className="px-6 py-3.5 border-b border-hairline bg-sidebar/60 flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-elevated text-ink-muted border border-hairline">
                        {activeCard.topic_title}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-card text-ink border border-hairline">
                        {activeCard.concept_title}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                          CARD_KIND_META[shownCard.kind]?.badgeClass ??
                          "bg-elevated text-ink-muted border-hairline"
                        }`}
                      >
                        {shownCard.kind === "misconception_trap" && (
                          <AlertTriangle className="h-3 w-3" />
                        )}
                        {cardKindLabel(shownCard)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-[11px] text-ink-faint font-mono">
                      <span>Reps: {activeCard.reps}</span>
                      {activeCard.retrievability !== null && (
                        <>
                          <span>•</span>
                          <span>R: {formatRetrievability(activeCard.retrievability)}</span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Prompt & Answer Area */}
                  <div className="p-6 space-y-5">
                    <div className="font-editorial text-[17px] leading-[1.65] text-ink">
                      <MessageContent content={activeCard.prompt} />
                    </div>

                    {/* Confidence Calibration Check (optional) */}
                    {!gradedResult && (
                      <div className="flex items-center justify-between gap-3 flex-wrap">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[11px] font-medium text-ink-muted">
                            Confidence (optional):
                          </span>
                          <div className="inline-flex items-center gap-1.5">
                            {CONFIDENCE_OPTIONS.map((opt) => {
                              const selected = confidence === opt.value;
                              return (
                                <button
                                  key={opt.label}
                                  type="button"
                                  disabled={submittingAnswer}
                                  onClick={() =>
                                    setConfidence((prev) =>
                                      prev === opt.value ? null : opt.value
                                    )
                                  }
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                                    selected
                                      ? "bg-accent/15 text-accent border-accent/40 font-semibold"
                                      : "bg-canvas text-ink-muted border-hairline hover:text-ink hover:bg-elevated"
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <label className="inline-flex items-center gap-1.5 text-[11px] text-ink-muted">
                          <span>Grader</span>
                          <select
                            value={gradingProvider}
                            disabled={submittingAnswer}
                            onChange={(e) => setGradingProvider(e.target.value)}
                            className="rounded-lg bg-canvas border border-hairline px-2 py-1 text-[11px] text-ink focus:outline-none focus:border-accent max-w-[180px]"
                          >
                            {providers
                              .filter((p) => p.available || p.id === gradingProvider)
                              .map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                  {p.available ? "" : " (unavailable)"}
                                </option>
                              ))}
                          </select>
                        </label>
                      </div>
                    )}

                    {/* Answer Textarea */}
                    <div className="space-y-2">
                      <label
                        htmlFor="recall-answer-input"
                        className="block text-xs font-medium text-ink-muted"
                      >
                        {gradedResult ? "Your Answer" : "Recall from memory"}
                      </label>
                      <textarea
                        id="recall-answer-input"
                        rows={activeCard.kind === "blank_page" ? 8 : 4}
                        readOnly={Boolean(gradedResult) || submittingAnswer}
                        value={answerText}
                        onChange={(e) => {
                          setAnswerText(e.target.value);
                          if (!timerRunning && timerRemainingSec === SESSION_SECONDS) {
                            setTimerRunning(true);
                          }
                        }}
                        onKeyDown={(e) => {
                          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                            e.preventDefault();
                            void handleSubmitAnswer();
                          }
                        }}
                        placeholder={
                          CARD_KIND_META[activeCard.kind]?.placeholder ??
                          "Write your answer from memory…"
                        }
                        className="w-full rounded-xl bg-canvas border border-hairline px-4 py-3 text-[13.5px] leading-relaxed text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent read-only:opacity-80 resize-y"
                      />
                    </div>

                    {/* Inline Submit Error (preserves typed answer) */}
                    {submitError && (
                      <div
                        role="alert"
                        className="rounded-xl border border-rose-600/30 dark:border-rose-400/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-800 dark:text-rose-200 leading-relaxed"
                      >
                        {submitError}
                      </div>
                    )}

                    {/* Submit Action */}
                    {!gradedResult && (
                      <div className="flex items-center justify-between gap-3 pt-1">
                        <span className="text-[11px] text-ink-faint">
                          Press{" "}
                          <kbd className="px-1.5 py-0.5 rounded bg-elevated border border-hairline font-mono text-[10px] text-ink-muted">
                            ⌘/Ctrl + Enter
                          </kbd>{" "}
                          to grade
                        </span>
                        <button
                          type="button"
                          disabled={submittingAnswer || !answerText.trim()}
                          onClick={() => void handleSubmitAnswer()}
                          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold bg-accent hover:bg-accent/90 text-accent-fg shadow-sm disabled:opacity-45 transition-colors"
                        >
                          {submittingAnswer ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Send className="h-3.5 w-3.5" />
                          )}
                          {submittingAnswer ? "Grading…" : "Submit & Grade"}
                        </button>
                      </div>
                    )}
                  </div>

                  {/* ========================================================
                   * GRADED RESULT PANEL
                   * ======================================================== */}
                  {gradedResult && (
                    <div className="border-t border-hairline bg-sidebar/40 p-6 space-y-5">
                      {/* Misconception Reopened Banner */}
                      {gradedResult.misconception_reopened && (
                        <div
                          role="alert"
                          className="rounded-xl border border-rose-600/35 dark:border-rose-400/40 bg-rose-500/10 p-4 flex items-start gap-3"
                        >
                          <AlertTriangle className="h-5 w-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                          <div className="space-y-1">
                            <p className="text-xs font-semibold text-rose-900 dark:text-rose-200">
                              Misconception Reopened
                            </p>
                            <p className="text-xs text-rose-800/90 dark:text-rose-200/90 leading-relaxed">
                              This misconception trap caught a slip. The misconception has been
                              reopened in your Notes &amp; Ledger and its verification schedule was
                              reset so you can lock it down next time.
                            </p>
                          </div>
                        </div>
                      )}

                      {/* Score, Feedback & Next Due Header */}
                      <div className="flex items-start justify-between gap-4 flex-wrap">
                        <div className="flex items-center gap-3.5">
                          <div
                            className={`h-14 w-14 rounded-2xl border flex flex-col items-center justify-center shrink-0 ${
                              normalizeScorePct(gradedResult.score) >= 75
                                ? "bg-emerald-500/10 border-emerald-600/30 dark:border-emerald-400/35 text-emerald-700 dark:text-emerald-300"
                                : normalizeScorePct(gradedResult.score) >= 50
                                ? "bg-amber-500/15 border-amber-600/30 dark:border-amber-400/35 text-amber-800 dark:text-amber-300"
                                : "bg-rose-500/10 border-rose-600/30 dark:border-rose-400/35 text-rose-700 dark:text-rose-300"
                            }`}
                          >
                            <span className="font-mono text-lg font-bold leading-none">
                              {normalizeScorePct(gradedResult.score)}%
                            </span>
                            <span className="text-[9px] uppercase tracking-wider opacity-80 mt-0.5">
                              Score
                            </span>
                          </div>

                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-semibold text-ink">
                                Grader Feedback
                              </span>
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-mono bg-elevated text-ink-muted border border-hairline capitalize">
                                {gradedResult.grader} grader
                              </span>
                              {gradedResult.freshness && (
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                    FRESHNESS_META[gradedResult.freshness].badgeClass
                                  }`}
                                >
                                  {FRESHNESS_META[gradedResult.freshness].label}
                                </span>
                              )}
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                  MASTERY_META[gradedResult.mastery_level].badgeClass
                                }`}
                              >
                                {MASTERY_META[gradedResult.mastery_level].label}
                              </span>
                            </div>
                            <p className="text-xs text-ink-muted">
                              Next FSRS review:{" "}
                              <strong className="text-ink">
                                {formatRelativeTime(gradedResult.next_due_at)}
                              </strong>{" "}
                              <span className="text-ink-faint">
                                ({formatDateTime(gradedResult.next_due_at)})
                              </span>
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Feedback Body */}
                      <div className="rounded-xl bg-card border border-hairline px-4 py-3.5 font-editorial text-[14px] leading-relaxed text-ink">
                        <MessageContent content={gradedResult.feedback} />
                      </div>

                      {/* Gaps to Review (extra prominent for blank_page) */}
                      {gradedResult.gaps.length > 0 && (
                        <div
                          className={`rounded-xl border p-4 space-y-2 ${
                            activeCard.kind === "blank_page"
                              ? "bg-amber-500/10 border-amber-600/30 dark:border-amber-400/35"
                              : "bg-card border-hairline"
                          }`}
                        >
                          <p className="text-xs font-semibold text-ink flex items-center gap-1.5">
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                            Gaps to Review ({gradedResult.gaps.length})
                          </p>
                          <ul className="space-y-1.5 text-xs text-ink-muted">
                            {gradedResult.gaps.map((gap, idx) => (
                              <li key={idx} className="flex items-start gap-2">
                                <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-amber-600 dark:bg-amber-400 shrink-0" />
                                <span className="leading-relaxed">{gap}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {/* Revealed Reference Answer Key */}
                      {gradedResult.card.answer_key && (
                        <div className="rounded-xl bg-card border border-hairline p-4 space-y-1.5">
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-accent">
                            Reference Answer Key
                          </p>
                          <div className="font-editorial text-[13.5px] leading-relaxed text-ink-muted">
                            <MessageContent content={gradedResult.card.answer_key} />
                          </div>
                        </div>
                      )}

                      {/* Override Rating Controls + Next Card CTA */}
                      <div className="pt-2 border-t border-hairline flex items-center justify-between gap-4 flex-wrap">
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-2 text-[11px] text-ink-muted">
                            <span title="Mastery still follows the graded score">
                              Rating (changes when you see this again, not your mastery):
                            </span>
                            {gradedResult.applied_rating !== gradedResult.suggested_rating && (
                              <span className="text-ink-faint">
                                suggested:{" "}
                                <span className="capitalize">
                                  {gradedResult.suggested_rating}
                                </span>
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {RATING_OPTIONS.map((opt) => {
                              const isApplied = gradedResult.applied_rating === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  disabled={overridingRating}
                                  title={opt.hint}
                                  onClick={() => void handleOverrideRating(opt.id)}
                                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors disabled:opacity-50 ${
                                    isApplied
                                      ? opt.activeClass
                                      : "bg-card text-ink-muted border-hairline hover:text-ink hover:bg-elevated"
                                  }`}
                                >
                                  {opt.label}
                                  {isApplied && " ✓"}
                                </button>
                              );
                            })}
                            {overridingRating && (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent ml-1" />
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={handleNextCard}
                          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors"
                        >
                          <span>
                            {cardIndex + 1 >= sessionCards.length
                              ? "Finish Session"
                              : "Next Card"}
                          </span>
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================================================================
         * TAB 2: CARD DECK MANAGEMENT
         * ================================================================ */}
        {subTab === "deck" && (
          <div className="space-y-5">
            {/* Filters & Add Manual Card Toggle */}
            <div className="rounded-2xl bg-card border border-hairline shadow-sm px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2.5 flex-wrap">
                <select
                  aria-label="Filter deck by topic"
                  value={deckTopicFilter}
                  onChange={(e) => setDeckTopicFilter(e.target.value)}
                  className="rounded-xl bg-canvas border border-hairline px-3 py-1.5 text-xs text-ink focus:outline-none focus:border-accent max-w-[210px]"
                >
                  <option value="">All Topics</option>
                  {topics.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter deck by card kind"
                  value={deckKindFilter}
                  onChange={(e) => setDeckKindFilter(e.target.value)}
                  className="rounded-xl bg-canvas border border-hairline px-3 py-1.5 text-xs text-ink focus:outline-none focus:border-accent"
                >
                  <option value="">All Card Kinds</option>
                  <option value="explain">Explain</option>
                  <option value="predict">Predict</option>
                  <option value="contrast">Contrast</option>
                  <option value="blank_page">Blank-Page Recall</option>
                  <option value="misconception_trap">Misconception Trap</option>
                </select>

                <span className="text-xs text-ink-faint">
                  {filteredDeckCards.length}{" "}
                  {filteredDeckCards.length === 1 ? "card" : "cards"}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setManualFormOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-accent hover:bg-accent/90 text-accent-fg shadow-sm transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
                {manualFormOpen ? "Close Form" : "Add Manual Card"}
              </button>
            </div>

            {/* Collapsible + Add Manual Card Form */}
            {manualFormOpen && (
              <form
                onSubmit={(e) => void handleCreateManualCard(e)}
                className="rounded-2xl bg-card border border-accent/30 shadow-sm p-5 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-editorial text-base font-semibold text-ink">
                    New Manual Recall Card
                  </h3>
                  <span className="text-[11px] text-ink-faint">
                    Enters your FSRS schedule immediately
                  </span>
                </div>

                {topics.length === 0 ? (
                  <p className="text-xs text-ink-muted">
                    Create a topic first so this recall card can be linked to a concept.
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-ink-muted mb-1">
                          Topic
                        </label>
                        <select
                          value={manualTopicId}
                          onChange={(e) => setManualTopicId(e.target.value)}
                          className="w-full rounded-xl bg-canvas border border-hairline px-3 py-2 text-xs text-ink focus:outline-none focus:border-accent"
                        >
                          {topics.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.title}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-ink-muted mb-1">
                          Concept
                        </label>
                        <select
                          value={manualConceptId}
                          disabled={loadingConcepts || manualConcepts.length === 0}
                          onChange={(e) => setManualConceptId(e.target.value)}
                          className="w-full rounded-xl bg-canvas border border-hairline px-3 py-2 text-xs text-ink focus:outline-none focus:border-accent disabled:opacity-50"
                        >
                          {loadingConcepts ? (
                            <option value="">Loading concepts…</option>
                          ) : manualConcepts.length === 0 ? (
                            <option value="">No concepts</option>
                          ) : (
                            manualConcepts.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.title}
                              </option>
                            ))
                          )}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-ink-muted mb-1">
                          Card Kind
                        </label>
                        <select
                          value={manualKind}
                          onChange={(e) =>
                            setManualKind(
                              e.target.value as Exclude<
                                RecallCardKind,
                                "misconception_trap"
                              >
                            )
                          }
                          className="w-full rounded-xl bg-canvas border border-hairline px-3 py-2 text-xs text-ink focus:outline-none focus:border-accent"
                        >
                          {MANUAL_CARD_KINDS.map((k) => (
                            <option key={k} value={k}>
                              {CARD_KIND_META[k].label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-ink-muted mb-1">
                        Prompt
                      </label>
                      <textarea
                        rows={3}
                        value={manualPrompt}
                        onChange={(e) => setManualPrompt(e.target.value)}
                        placeholder="Ask a concrete question that forces retrieval rather than recognition…"
                        className="w-full rounded-xl bg-canvas border border-hairline px-3.5 py-2.5 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent resize-y"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-ink-muted mb-1">
                        Reference Answer Key
                      </label>
                      <textarea
                        rows={3}
                        value={manualAnswerKey}
                        onChange={(e) => setManualAnswerKey(e.target.value)}
                        placeholder="Key facts, reasoning, or edge cases a strong answer should cover…"
                        className="w-full rounded-xl bg-canvas border border-hairline px-3.5 py-2.5 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent resize-y"
                      />
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setManualFormOpen(false)}
                        className="px-3.5 py-2 rounded-xl text-xs font-medium bg-elevated hover:bg-sidebar text-ink border border-hairline transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={
                          creatingManual ||
                          !manualConceptId ||
                          !manualPrompt.trim() ||
                          !manualAnswerKey.trim()
                        }
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-accent hover:bg-accent/90 text-accent-fg shadow-sm disabled:opacity-45 transition-colors"
                      >
                        {creatingManual ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Plus className="h-3.5 w-3.5" />
                        )}
                        Save Card
                      </button>
                    </div>
                  </>
                )}
              </form>
            )}

            {/* Deck List */}
            {loadingDeck ? (
              <div className="rounded-2xl bg-card border border-hairline p-12 flex items-center justify-center gap-2 text-xs text-ink-muted">
                <Loader2 className="h-4 w-4 animate-spin text-accent" />
                Loading card deck…
              </div>
            ) : filteredDeckCards.length === 0 ? (
              <div className="rounded-2xl bg-card border border-dashed border-hairline p-10 text-center space-y-2">
                <Brain className="h-7 w-7 text-ink-faint mx-auto" />
                <p className="font-editorial text-base font-semibold text-ink">
                  No recall cards match this filter
                </p>
                <p className="text-xs text-ink-muted">
                  Add a manual card above or draft cards straight from Study Studio or Code Review
                  Arena.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredDeckCards.map((card) => {
                  const isDue = new Date(card.due_at).getTime() <= Date.now();
                  const isExpanded = Boolean(expandedDeckKeys[card.id]);
                  const isConfirming = confirmDeleteId === card.id;

                  return (
                    <div
                      key={card.id}
                      className="rounded-2xl bg-card border border-hairline shadow-sm p-5 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-elevated text-ink-muted border border-hairline">
                            {card.topic_title}
                          </span>
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-canvas text-ink border border-hairline">
                            {card.concept_title}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                              CARD_KIND_META[card.kind]?.badgeClass ??
                              "bg-elevated text-ink-muted border-hairline"
                            }`}
                          >
                            {cardKindLabel(card)}
                          </span>
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-mono text-ink-faint bg-sidebar border border-hairline">
                            {card.source}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                              isDue
                                ? "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-600/30 dark:border-amber-400/35"
                                : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/30"
                            }`}
                          >
                            {isDue ? "Due now" : `Due ${formatRelativeTime(card.due_at)}`}
                          </span>

                          {isConfirming ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={deletingCardId === card.id}
                                onClick={() => void handleDeleteCard(card.id)}
                                className="px-2 py-0.5 rounded-lg bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35 text-[10px] font-semibold hover:bg-rose-500/25"
                              >
                                {deletingCardId === card.id ? "Deleting…" : "Confirm"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-1.5 py-0.5 rounded-lg text-[10px] text-ink-muted hover:text-ink"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(card.id)}
                              title="Delete card"
                              className="p-1.5 rounded-lg text-ink-faint hover:text-rose-700 dark:hover:text-rose-300 hover:bg-rose-500/10 transition-colors"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="font-editorial text-[14.5px] leading-relaxed text-ink">
                        <MessageContent content={card.prompt} />
                      </div>

                      {card.answer_key && (
                        <div>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedDeckKeys((prev) => ({
                                ...prev,
                                [card.id]: !prev[card.id],
                              }))
                            }
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-ink transition-colors"
                          >
                            {isExpanded ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                            {isExpanded ? "Hide answer key" : "Show answer key"}
                          </button>
                          {isExpanded && (
                            <div className="mt-2 rounded-xl bg-canvas border border-hairline px-3.5 py-2.5 text-xs text-ink-muted leading-relaxed">
                              <MessageContent content={card.answer_key} />
                            </div>
                          )}
                        </div>
                      )}

                      {/* FSRS Metrics Footer */}
                      <div className="pt-2.5 border-t border-hairline flex items-center gap-4 flex-wrap text-[11px] text-ink-faint font-mono">
                        <span>
                          Stability:{" "}
                          <strong className="text-ink-muted">
                            {formatStability(card.stability)}
                          </strong>
                        </span>
                        <span>
                          Difficulty:{" "}
                          <strong className="text-ink-muted">
                            {card.difficulty !== null ? card.difficulty.toFixed(1) : "—"}
                          </strong>
                        </span>
                        <span>
                          Retrievability:{" "}
                          <strong className="text-ink-muted">
                            {formatRetrievability(card.retrievability)}
                          </strong>
                        </span>
                        <span>
                          Due:{" "}
                          <strong className="text-ink-muted">
                            {formatDateTime(card.due_at)}
                          </strong>
                        </span>
                        <span>
                          Reps: <strong className="text-ink-muted">{card.reps}</strong>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
