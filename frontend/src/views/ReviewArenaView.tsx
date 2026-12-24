import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Award,
  Brain,
  Bug,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Crosshair,
  FileCode2,
  GitPullRequest,
  History,
  Layers,
  Loader2,
  Lock,
  MessageSquare,
  PlusCircle,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  Trophy,
  Wrench,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { api } from "../api/client";
import { CardSuggestModal } from "../components/CardSuggestModal";
import { InteractiveCodeEditor } from "../components/InteractiveCodeEditor";
import { SKILL_RADAR_AXES, SkillRadarChart } from "../components/SkillRadarChart";
import { useAppStore } from "../stores/useAppStore";
import type {
  Concept,
  EditorComment,
  EditorCommentCategory,
  EditorHighlight,
  ReviewAnswerValue,
  ReviewAxis,
  ReviewAxisScores,
  ReviewChallengeDetail,
  ReviewDifficulty,
  ReviewLanguage,
  ReviewMode,
  ReviewQuestion,
  ReviewRecommendation,
  ReviewerSkillProfile,
} from "../types/api";
import { formatRelativeTime } from "../utils/format";

const LANGUAGES: { id: ReviewLanguage; label: string; ext: string; monaco: string }[] = [
  { id: "python", label: "Python", ext: "py", monaco: "python" },
  { id: "typescript", label: "TypeScript", ext: "ts", monaco: "typescript" },
  { id: "javascript", label: "JavaScript", ext: "js", monaco: "javascript" },
  { id: "rust", label: "Rust", ext: "rs", monaco: "rust" },
  { id: "go", label: "Go", ext: "go", monaco: "go" },
  { id: "sql", label: "SQL", ext: "sql", monaco: "sql" },
];

const DIFFICULTIES: { id: ReviewDifficulty; label: string; badgeClass: string }[] = [
  {
    id: "beginner",
    label: "Beginner",
    badgeClass:
      "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/30",
  },
  {
    id: "intermediate",
    label: "Intermediate",
    badgeClass:
      "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-600/25 dark:border-amber-400/30",
  },
  {
    id: "advanced",
    label: "Advanced",
    badgeClass:
      "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-600/25 dark:border-rose-400/30",
  },
];

const AXIS_LABELS: Record<string, string> = {
  tracing: "Tracing",
  bug_spotting: "Bug Spotting",
  edge_cases: "Edge Cases",
  performance_design: "Perf & Design",
  clarity_security: "Clarity & Security",
};

const CATEGORY_STYLE: Record<
  string,
  { label: string; badgeClass: string; icon: React.ComponentType<{ className?: string }> }
> = {
  bug: {
    label: "Bug",
    badgeClass:
      "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-600/25 dark:border-rose-400/35",
    icon: Bug,
  },
  edge_case: {
    label: "Edge Case",
    badgeClass:
      "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-600/25 dark:border-amber-400/35",
    icon: AlertTriangle,
  },
  performance: {
    label: "Performance",
    badgeClass:
      "bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-600/25 dark:border-orange-400/35",
    icon: Zap,
  },
  security: {
    label: "Security",
    badgeClass:
      "bg-red-500/10 text-red-700 dark:text-red-300 border-red-600/25 dark:border-red-400/35",
    icon: ShieldAlert,
  },
  style: {
    label: "Style",
    badgeClass:
      "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-600/25 dark:border-sky-400/35",
    icon: Wrench,
  },
  question: {
    label: "Question",
    badgeClass: "bg-accent/10 text-accent border-accent/35",
    icon: MessageSquare,
  },
  feedback: {
    label: "Feedback",
    badgeClass:
      "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/35",
    icon: CheckCircle2,
  },
};

const QUICK_PRESETS: {
  title: string;
  subtitle: string;
  language: ReviewLanguage;
  difficulty: ReviewDifficulty;
  mode: ReviewMode;
}[] = [
  {
    title: "Python Bug Hunt",
    subtitle: "Guided 5Q quiz with live click-the-line spotting",
    language: "python",
    difficulty: "intermediate",
    mode: "quiz",
  },
  {
    title: "TypeScript PR Audit",
    subtitle: "Freeform inline PR comments on defects & edge cases",
    language: "typescript",
    difficulty: "intermediate",
    mode: "pr_review",
  },
  {
    title: "SQL Security & Perf",
    subtitle: "Spot injection risks, index misses & boundary traps",
    language: "sql",
    difficulty: "advanced",
    mode: "quiz",
  },
];

function getTierBadgeStyle(tier: string): { badgeClass: string; iconColor: string } {
  const lower = tier.toLowerCase();
  if (lower.includes("principal") || lower.includes("grandmaster") || lower.includes("architect")) {
    return {
      badgeClass:
        "bg-amber-500/15 text-amber-800 dark:text-amber-200 border-amber-600/30 dark:border-amber-400/40",
      iconColor: "text-amber-600 dark:text-amber-300",
    };
  }
  if (lower.includes("staff") || lower.includes("master") || lower.includes("expert")) {
    return {
      badgeClass:
        "bg-violet-500/15 text-violet-800 dark:text-violet-200 border-violet-600/30 dark:border-violet-400/40",
      iconColor: "text-violet-600 dark:text-violet-300",
    };
  }
  if (lower.includes("senior") || lower.includes("lead")) {
    return {
      badgeClass:
        "bg-emerald-500/10 text-emerald-700 dark:text-emerald-200 border-emerald-600/25 dark:border-emerald-400/35",
      iconColor: "text-emerald-600 dark:text-emerald-300",
    };
  }
  if (lower.includes("mid") || lower.includes("journeyman") || lower.includes("reviewer")) {
    return {
      badgeClass:
        "bg-sky-500/10 text-sky-700 dark:text-sky-200 border-sky-600/25 dark:border-sky-400/35",
      iconColor: "text-sky-600 dark:text-sky-300",
    };
  }
  return {
    badgeClass: "bg-accent/10 text-accent border-accent/30",
    iconColor: "text-accent",
  };
}

function getReviewFileMeta(lang: string): { fileName: string; monacoLang: string } {
  const found = LANGUAGES.find((l) => l.id === lang.toLowerCase());
  if (found) {
    return { fileName: `review_snippet.${found.ext}`, monacoLang: found.monaco };
  }
  return { fileName: "review_snippet.txt", monacoLang: "plaintext" };
}

function formatLineRange(start: number, end: number): string {
  return start === end ? `Ln ${start}` : `Ln ${start}–${end}`;
}

function parseLineAnswerToRange(value: ReviewAnswerValue | undefined): [number, number] | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 1) {
    const ln = Math.floor(value);
    return [ln, ln];
  }
  if (Array.isArray(value) && value.length > 0) {
    const nums = value.filter((n) => typeof n === "number" && Number.isFinite(n) && n >= 1);
    if (nums.length === 0) return null;
    const min = Math.floor(Math.min(...nums));
    const max = Math.floor(Math.max(...nums));
    return [min, max];
  }
  if (typeof value === "string" && value.trim()) {
    const matches = value.match(/\d+/g);
    if (!matches || matches.length === 0) return null;
    const nums = matches.map((m) => parseInt(m, 10)).filter((n) => !Number.isNaN(n) && n >= 1);
    if (nums.length === 0) return null;
    return [Math.min(...nums), Math.max(...nums)];
  }
  return null;
}

function formatLineRangeInput(range: [number, number] | null): string {
  if (!range) return "";
  return range[0] === range[1] ? `${range[0]}` : `${range[0]}-${range[1]}`;
}

function profileToAxisScores(profile: ReviewerSkillProfile | null): ReviewAxisScores {
  if (!profile) {
    return {
      tracing: 50,
      bug_spotting: 50,
      edge_cases: 50,
      performance_design: 50,
      clarity_security: 50,
    };
  }
  return {
    tracing: profile.tracing_score,
    bug_spotting: profile.bug_spotting_score,
    edge_cases: profile.edge_cases_score,
    performance_design: profile.performance_design_score,
    clarity_security: profile.clarity_security_score,
  };
}

/** Lightweight inline markdown renderer for coach feedback without external deps. */
function renderInlineTokens(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded bg-elevated border border-hairline font-mono text-[11px] text-accent"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-ink">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

const FeedbackMarkdown: React.FC<{ markdown: string }> = ({ markdown }) => {
  const lines = markdown.split(/\r?\n/);
  return (
    <div className="space-y-1.5 font-editorial text-[13.5px] text-ink-muted leading-relaxed">
      {lines.map((raw, idx) => {
        const line = raw.trim();
        if (!line) return null;
        if (line.startsWith("### ")) {
          return (
            <h5
              key={idx}
              className="font-sans text-[11px] font-semibold uppercase tracking-wider text-accent pt-1"
            >
              {renderInlineTokens(line.slice(4))}
            </h5>
          );
        }
        if (line.startsWith("## ")) {
          return (
            <h4 key={idx} className="font-editorial text-sm font-semibold text-ink pt-1">
              {renderInlineTokens(line.slice(3))}
            </h4>
          );
        }
        if (line.startsWith("- ") || line.startsWith("* ")) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-2 h-1.5 w-1.5 rounded-full bg-accent shrink-0" />
              <span>{renderInlineTokens(line.slice(2))}</span>
            </div>
          );
        }
        return <p key={idx}>{renderInlineTokens(line)}</p>;
      })}
    </div>
  );
};

interface AppliedRecommendationState {
  action: "new_topic" | "add_to_topic";
  topicId: string;
  topicTitle: string;
}

export const ReviewArenaView: React.FC = () => {
  const {
    topics,
    activeTopic,
    activeTopicId,
    activeConceptId,
    providerOverride,
    taskProviders,
    reviewProfile,
    setReviewProfile,
    refreshReviewProfile,
    refreshTopics,
    selectTopic,
    setActiveView,
    pushToast,
  } = useAppStore();

  // Challenges & active selection
  const [challenges, setChallenges] = useState<ReviewChallengeDetail[]>([]);
  const [activeChallengeId, setActiveChallengeId] = useState<string | null>(null);
  const [activeChallenge, setActiveChallenge] = useState<ReviewChallengeDetail | null>(null);
  const [loadingInit, setLoadingInit] = useState(true);
  const [loadingChallenge, setLoadingChallenge] = useState(false);

  // Generator controls
  const [genLanguage, setGenLanguage] = useState<ReviewLanguage>("python");
  const [genDifficulty, setGenDifficulty] = useState<ReviewDifficulty>("intermediate");
  const [genMode, setGenMode] = useState<ReviewMode>("quiz");
  const [genTopicId, setGenTopicId] = useState<string>("");
  const [generating, setGenerating] = useState(false);
  const [profileExpanded, setProfileExpanded] = useState(true);

  // Quiz answers & live line-select capture
  const [answers, setAnswers] = useState<Record<string, ReviewAnswerValue>>({});
  const [manualLineDrafts, setManualLineDrafts] = useState<Record<string, string>>({});
  const [activeLineSelectQuestionId, setActiveLineSelectQuestionId] = useState<string | null>(null);
  const lineCaptureReadyAtRef = useRef<number>(0);

  // Live inline PR comments synced from InteractiveCodeEditor
  const [editorComments, setEditorComments] = useState<EditorComment[]>([]);
  const [focusedCommentId, setFocusedCommentId] = useState<string | null>(null);
  const [revealRequest, setRevealRequest] = useState<{ line: number; nonce: number } | null>(null);

  // Submission & Recommendations
  const [submitting, setSubmitting] = useState(false);
  const [recTargetTopics, setRecTargetTopics] = useState<Record<string, string>>({});
  const [applyingRecKey, setApplyingRecKey] = useState<string | null>(null);
  const [appliedRecs, setAppliedRecs] = useState<Record<string, AppliedRecommendationState>>({});
  // Phase 3 Stage D: Self-writing recall card suggestions for linked topic/concept
  const [linkedConcepts, setLinkedConcepts] = useState<Concept[]>([]);
  const [suggestModalOpen, setSuggestModalOpen] = useState(false);

  const triggerRevealLine = useCallback((line: number) => {
    setRevealRequest((prev) => ({
      line: Math.max(1, line),
      nonce: (prev?.nonce ?? 0) + 1,
    }));
  }, []);

  // Load initial profile & challenge history
  const loadArenaData = useCallback(async () => {
    setLoadingInit(true);
    try {
      const [profileRes, listRes] = await Promise.all([
        api.getReviewProfile().catch(() => null),
        api.listReviewChallenges().catch(() => [] as ReviewChallengeDetail[]),
      ]);
      if (profileRes) {
        setReviewProfile(profileRes);
      }
      setChallenges(listRes);
      if (listRes.length > 0) {
        setActiveChallengeId((prev) => {
          if (prev && listRes.some((c) => c.id === prev)) return prev;
          return listRes[0].id;
        });
      }
    } finally {
      setLoadingInit(false);
    }
  }, [setReviewProfile]);

  useEffect(() => {
    void loadArenaData();
  }, [loadArenaData]);

  // Load full detail whenever activeChallengeId changes
  useEffect(() => {
    if (!activeChallengeId) {
      setActiveChallenge(null);
      return;
    }

    let cancelled = false;
    const cached = challenges.find((c) => c.id === activeChallengeId) ?? null;
    if (cached) {
      setActiveChallenge(cached);
    }
    setLoadingChallenge(true);

    api
      .getReviewChallenge(activeChallengeId)
      .then((detail) => {
        if (cancelled) return;
        setActiveChallenge(detail);
        setChallenges((prev) => {
          const exists = prev.some((c) => c.id === detail.id);
          return exists ? prev.map((c) => (c.id === detail.id ? detail : c)) : [detail, ...prev];
        });
      })
      .catch(() => {
        // Keep cached version if available
      })
      .finally(() => {
        if (!cancelled) setLoadingChallenge(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeChallengeId]);

  // Reset per-challenge interactive state when switching challenges
  useEffect(() => {
    if (!activeChallenge) {
      setAnswers({});
      setManualLineDrafts({});
      setActiveLineSelectQuestionId(null);
      setEditorComments([]);
      setFocusedCommentId(null);
      setAppliedRecs({});
      return;
    }

    // Ignore Monaco's initial mount selection event for 300ms
    lineCaptureReadyAtRef.current = Date.now() + 300;
    setAnswers({});
    setManualLineDrafts({});
    setFocusedCommentId(null);
    setAppliedRecs({});

    const firstLineQ = activeChallenge.questions.find((q) => q.question_type === "line_select");
    setActiveLineSelectQuestionId(firstLineQ ? firstLineQ.id : null);
  }, [activeChallenge?.id]);

  // Generate new challenge
  const handleGenerateChallenge = async (overrides?: {
    language?: ReviewLanguage;
    difficulty?: ReviewDifficulty;
    mode?: ReviewMode;
  }) => {
    if (generating) return;
    const lang = overrides?.language ?? genLanguage;
    const diff = overrides?.difficulty ?? genDifficulty;
    const mode = overrides?.mode ?? genMode;

    if (overrides?.language) setGenLanguage(overrides.language);
    if (overrides?.difficulty) setGenDifficulty(overrides.difficulty);
    if (overrides?.mode) setGenMode(overrides.mode);

    setGenerating(true);
    try {
      const created = await api.generateReviewChallenge({
        language: lang,
        difficulty: diff,
        mode,
        topic_id: genTopicId || undefined,
        provider: providerOverride ?? undefined,
      });
      setChallenges((prev) => [created, ...prev.filter((c) => c.id !== created.id)]);
      setActiveChallenge(created);
      setActiveChallengeId(created.id);
      pushToast({
        kind: "success",
        title: `Generated ${mode === "quiz" ? "Guided Review Quiz" : "PR Review"}`,
        description: `${created.title} (${lang} · ${diff})`,
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Failed to generate challenge",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setGenerating(false);
    }
  };

  // Live Monaco line selection capture for line_select quiz questions
  const handleEditorLineSelect = useCallback(
    (startLine: number, endLine: number) => {
      if (Date.now() < lineCaptureReadyAtRef.current) return;
      if (!activeChallenge || activeChallenge.status !== "in_progress") return;
      if (activeChallenge.mode !== "quiz") return;
      if (!activeLineSelectQuestionId) return;

      const s = Math.max(1, Math.min(startLine, endLine));
      const e = Math.max(s, endLine);
      const val: ReviewAnswerValue = s === e ? s : [s, e];

      setAnswers((prev) => ({
        ...prev,
        [activeLineSelectQuestionId]: val,
      }));
      setManualLineDrafts((prev) => ({
        ...prev,
        [activeLineSelectQuestionId]: formatLineRangeInput([s, e]),
      }));
    },
    [activeChallenge, activeLineSelectQuestionId]
  );

  // Manual fallback input for line_select questions
  const handleManualLineChange = (questionId: string, raw: string) => {
    setManualLineDrafts((prev) => ({ ...prev, [questionId]: raw }));
    const parsed = parseLineAnswerToRange(raw);
    if (!parsed) {
      setAnswers((prev) => {
        const next = { ...prev };
        delete next[questionId];
        return next;
      });
      return;
    }
    const [s, e] = parsed;
    setAnswers((prev) => ({
      ...prev,
      [questionId]: s === e ? s : [s, e],
    }));
  };

  // Submit review (Quiz or PR Review)
  const handleSubmitReview = async () => {
    if (!activeChallenge || submitting) return;
    setSubmitting(true);
    try {
      const userCommentIds = editorComments
        .filter((c) => c.author === "user")
        .map((c) => c.id);

      const attempt = await api.submitReviewChallenge(activeChallenge.id, {
        answers: activeChallenge.mode === "quiz" ? answers : {},
        inline_comment_ids: userCommentIds,
        provider: providerOverride ?? undefined,
      });

      const updatedChallenge: ReviewChallengeDetail = {
        ...activeChallenge,
        status: "completed",
        latest_attempt: attempt,
      };

      setActiveChallenge(updatedChallenge);
      setChallenges((prev) =>
        prev.map((c) => (c.id === updatedChallenge.id ? updatedChallenge : c))
      );

      await refreshReviewProfile();

      const deltaStr =
        attempt.rating_delta > 0
          ? `+${Math.round(attempt.rating_delta)}`
          : `${Math.round(attempt.rating_delta)}`;

      pushToast({
        kind: attempt.overall_score >= 70 ? "success" : "info",
        title: `Review Graded · ${Math.round(attempt.overall_score)}%`,
        description: `ELO ${Math.round(attempt.rating_before)} → ${Math.round(attempt.rating_after)} (${deltaStr}) · ${attempt.tier_after}`,
      });
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Submission failed",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setSubmitting(false);
    }
  };

  // Apply 1-click learning path recommendation
  const handleApplyRecommendation = async (
    rec: ReviewRecommendation,
    action: "new_topic" | "add_to_topic"
  ) => {
    if (!activeChallenge || applyingRecKey) return;
    const targetTopicId =
      action === "add_to_topic"
        ? recTargetTopics[rec.id] || activeChallenge.topic_id || activeTopicId || topics[0]?.id
        : undefined;

    if (action === "add_to_topic" && !targetTopicId) {
      pushToast({
        kind: "warning",
        title: "No existing topic available",
        description: "Use 'Create New Learning Path' to spin up a fresh topic instead.",
      });
      return;
    }

    const opKey = `${rec.id}:${action}`;
    setApplyingRecKey(opKey);
    try {
      const res = await api.applyReviewRecommendation(activeChallenge.id, {
        recommendation_id: rec.id,
        action,
        target_topic_id: targetTopicId,
        provider: providerOverride ?? undefined,
      });

      await refreshTopics();

      setAppliedRecs((prev) => ({
        ...prev,
        [rec.id]: {
          action: res.action,
          topicId: res.topic.id,
          topicTitle: res.topic.title,
        },
      }));

      pushToast(
        {
          kind: "success",
          title:
            res.action === "new_topic"
              ? `Created learning path "${res.topic.title}"`
              : `Added concept to "${res.topic.title}"`,
          description:
            res.action === "new_topic"
              ? `${res.topic.concepts.length} concepts ready on your roadmap.`
              : `Logged "${rec.concept_title}" and tracked misconception in your topic.`,
          action: {
            label: "Open Roadmap",
            onClick: () => {
              void selectTopic(res.topic.id, {
                keepView: true,
                conceptId: res.added_concept_id ?? undefined,
              }).then(() => {
                setActiveView("roadmap");
              });
            },
          },
        },
        8000
      );
    } catch (err) {
      pushToast({
        kind: "error",
        title: "Could not apply recommendation",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    } finally {
      setApplyingRecKey(null);
    }
  };

  // Derived editor metadata & external highlights
  const fileMeta = useMemo(
    () => getReviewFileMeta(activeChallenge?.language ?? "python"),
    [activeChallenge?.language]
  );

  const latestAttempt = activeChallenge?.latest_attempt ?? null;
  const isCompleted = activeChallenge?.status === "completed" && latestAttempt !== null;

  // Resolve concepts for a linked challenge topic when different from activeTopic
  useEffect(() => {
    const linkedTopicId = activeChallenge?.topic_id;
    if (!isCompleted || !linkedTopicId || linkedTopicId === activeTopic?.id) {
      setLinkedConcepts([]);
      return;
    }
    let cancelled = false;
    api
      .getTopic(linkedTopicId)
      .then((detail) => {
        if (!cancelled) setLinkedConcepts(detail.concepts);
      })
      .catch(() => {
        if (!cancelled) setLinkedConcepts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isCompleted, activeChallenge?.topic_id, activeTopic?.id]);

  // Cards need a concept. Offer the challenge's own topic, or the open topic if it has none.
  const suggestConcepts =
    activeChallenge?.topic_id && activeChallenge.topic_id !== activeTopic?.id
      ? linkedConcepts
      : activeTopic?.concepts ?? [];
  const suggestTargetConcept =
    suggestConcepts.find((c) => c.id === activeConceptId) ?? suggestConcepts[0] ?? null;

  const userPrComments = useMemo(
    () => editorComments.filter((c) => c.author === "user"),
    [editorComments]
  );

  const groupedPrComments = useMemo(() => {
    const groups = new Map<EditorCommentCategory, EditorComment[]>();
    for (const comment of userPrComments) {
      const list = groups.get(comment.category);
      if (list) list.push(comment);
      else groups.set(comment.category, [comment]);
    }
    return Array.from(groups.entries());
  }, [userPrComments]);

  const externalHighlights = useMemo<EditorHighlight[]>(() => {
    if (!activeChallenge) return [];

    // Post-grade: light up caught (success) vs missed (warning/error) rubric defects
    if (isCompleted && latestAttempt) {
      return latestAttempt.rubric_results.map((rr) => {
        const item = rr.rubric_item;
        const severity = rr.caught
          ? "success"
          : item.severity === "error"
          ? "error"
          : "warning";
        return {
          start_line: item.start_line,
          end_line: item.end_line,
          severity,
          label: rr.caught
            ? `Caught: ${item.title}`
            : `Missed (${CATEGORY_STYLE[item.category]?.label ?? item.category}): ${item.title}`,
          file_path: fileMeta.fileName,
        };
      });
    }

    // In-progress: highlight captured line_select answers + focused PR comment
    const activeHighlights: EditorHighlight[] = [];
    if (activeChallenge.mode === "quiz") {
      activeChallenge.questions.forEach((q, idx) => {
        if (q.question_type !== "line_select") return;
        const range = parseLineAnswerToRange(answers[q.id]);
        if (range) {
          activeHighlights.push({
            start_line: range[0],
            end_line: range[1],
            severity: "info",
            label: `Selected for Q${idx + 1}`,
            file_path: fileMeta.fileName,
          });
        }
      });
    }

    if (focusedCommentId) {
      const target = editorComments.find((c) => c.id === focusedCommentId);
      if (target) {
        activeHighlights.push({
          start_line: target.start_line,
          end_line: target.end_line,
          severity: "info",
          label: `PR Comment (${CATEGORY_STYLE[target.category]?.label ?? target.category})`,
          file_path: fileMeta.fileName,
        });
      }
    }

    return activeHighlights;
  }, [activeChallenge, isCompleted, latestAttempt, answers, focusedCommentId, editorComments, fileMeta.fileName]);

  const answeredCount = useMemo(() => {
    if (!activeChallenge) return 0;
    return activeChallenge.questions.filter((q) => {
      const val = answers[q.id];
      if (val === undefined || val === null) return false;
      if (typeof val === "string") return val.trim().length > 0;
      if (Array.isArray(val)) return val.length > 0;
      return true;
    }).length;
  }, [activeChallenge, answers]);

  const profileScores = useMemo(() => profileToAxisScores(reviewProfile), [reviewProfile]);
  const tierMeta = getTierBadgeStyle(reviewProfile?.tier ?? "Apprentice");
  const ratingHistory = reviewProfile?.rating_history ?? [];

  const questionById = useMemo(() => {
    const map = new Map<string, ReviewQuestion>();
    for (const q of activeChallenge?.questions ?? []) {
      map.set(q.id, q);
    }
    return map;
  }, [activeChallenge?.questions]);

  return (
    <div className="h-full w-full flex flex-col overflow-hidden bg-canvas">
      {/* ====================================================================
       * 1. Header & Reviewer Skill Profile Bar (ELO, Tier, 5-Axis Radar)
       * ==================================================================== */}
      <section className="shrink-0 border-b border-hairline bg-sidebar/80">
        <div className="px-6 py-3 flex items-center justify-between gap-4 flex-wrap">
          {/* Left: Rank Badge, ELO, Challenges Completed & Recent ELO History Pills */}
          <div className="flex items-center gap-3 flex-wrap min-w-0">
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-xl bg-accent/10 border border-accent/25 flex items-center justify-center shrink-0">
                <ShieldCheck className="h-5 w-5 text-accent" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${tierMeta.badgeClass}`}
                  >
                    <Award className={`h-3 w-3 ${tierMeta.iconColor}`} />
                    {reviewProfile?.tier ?? "Apprentice"}
                  </span>
                  <span className="inline-flex items-baseline gap-1 font-mono text-sm font-bold text-ink">
                    {Math.round(reviewProfile?.overall_rating ?? 1000)}
                    <span className="text-[10px] font-sans font-medium uppercase tracking-wider text-ink-faint">
                      ELO
                    </span>
                  </span>
                  <span className="text-[11px] text-ink-muted">
                    • {reviewProfile?.challenges_completed ?? 0}{" "}
                    {(reviewProfile?.challenges_completed ?? 0) === 1 ? "review" : "reviews"}
                  </span>
                </div>

                {/* Recent ELO Delta History Pills */}
                <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                  <span className="text-[10px] uppercase tracking-wider text-ink-faint font-semibold">
                    Recent:
                  </span>
                  {ratingHistory.length === 0 ? (
                    <span className="text-[11px] text-ink-faint">
                      Complete a review to calibrate your 5-axis skill radar
                    </span>
                  ) : (
                    ratingHistory.slice(-6).reverse().map((entry) => {
                      const delta = Math.round(entry.rating_after - entry.rating_before);
                      const positive = delta > 0;
                      const negative = delta < 0;
                      return (
                        <button
                          key={`${entry.challenge_id}-${entry.completed_at}`}
                          type="button"
                          onClick={() => setActiveChallengeId(entry.challenge_id)}
                          title={`${entry.title} — ${Math.round(entry.overall_score)}% (${Math.round(
                            entry.rating_before
                          )} → ${Math.round(entry.rating_after)})`}
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md font-mono text-[10px] font-semibold border transition-colors ${
                            positive
                              ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/30 hover:bg-emerald-500/20"
                              : negative
                              ? "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-600/25 dark:border-rose-400/30 hover:bg-rose-500/20"
                              : "bg-card text-ink-muted border-hairline hover:bg-elevated"
                          }`}
                        >
                          {positive ? (
                            <TrendingUp className="h-2.5 w-2.5" />
                          ) : negative ? (
                            <TrendingDown className="h-2.5 w-2.5" />
                          ) : null}
                          {positive ? `+${delta}` : delta}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Right: Compact toggle for Radar Panel */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadArenaData()}
              className="p-1.5 rounded-xl text-ink-muted hover:text-ink bg-card hover:bg-elevated border border-hairline transition-colors"
              title="Refresh profile & challenges"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingInit ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={() => setProfileExpanded((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-medium bg-card hover:bg-elevated text-ink border border-hairline transition-colors"
            >
              <span>Skill Radar</span>
              {profileExpanded ? (
                <ChevronUp className="h-3.5 w-3.5 text-ink-muted" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-ink-muted" />
              )}
            </button>
          </div>
        </div>

        {/* Expanded 5-Axis Radar + Breakdown Strip */}
        {profileExpanded && (
          <div className="px-6 pb-4 pt-2 border-t border-hairline bg-canvas/70 flex items-center justify-between gap-6 flex-wrap lg:flex-nowrap">
            <div className="shrink-0">
              <SkillRadarChart
                scores={profileScores}
                comparisonScores={isCompleted ? latestAttempt?.axis_scores : null}
                size={156}
              />
            </div>

            <div className="flex-1 min-w-[260px] grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              {SKILL_RADAR_AXES.map((axis) => {
                const score = Math.round(profileScores[axis.key] ?? 0);
                const attemptScore =
                  isCompleted && latestAttempt
                    ? Math.round(latestAttempt.axis_scores[axis.key] ?? 0)
                    : null;
                return (
                  <div
                    key={axis.key}
                    className="rounded-xl bg-card border border-hairline shadow-sm px-3 py-2.5 flex flex-col justify-between"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] font-medium text-ink-muted truncate">
                        {axis.label}
                      </span>
                      <span className="font-mono text-xs font-semibold text-ink">
                        {score}
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full rounded-full bg-elevated overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          score >= 80
                            ? "bg-emerald-600 dark:bg-emerald-400"
                            : score >= 55
                            ? "bg-accent"
                            : "bg-amber-500 dark:bg-amber-400"
                        }`}
                        style={{ width: `${Math.max(4, Math.min(100, score))}%` }}
                      />
                    </div>
                    {attemptScore !== null && (
                      <div className="mt-1.5 flex items-center justify-between text-[10px]">
                        <span className="text-ink-faint">This review</span>
                        <span className="font-mono text-emerald-700 dark:text-emerald-300 font-medium">
                          {attemptScore}%
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* ====================================================================
       * 2. Challenge Generator & History Selector Toolbar
       * ==================================================================== */}
      <section
        data-tour="review-generator"
        className="shrink-0 px-6 py-3 border-b border-hairline bg-card/85 flex items-center justify-between gap-3 flex-wrap"
      >
        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Mode Segmented Toggle */}
          <div className="inline-flex items-center rounded-xl bg-sidebar p-1 border border-hairline">
            <button
              type="button"
              onClick={() => setGenMode("quiz")}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-[11px] font-medium transition-colors ${
                genMode === "quiz"
                  ? "bg-card text-ink border border-hairline shadow-sm"
                  : "text-ink-muted hover:text-ink border border-transparent"
              }`}
            >
              <Target className={`h-3 w-3 ${genMode === "quiz" ? "text-accent" : ""}`} />
              Guided Quiz
            </button>
            <button
              type="button"
              onClick={() => setGenMode("pr_review")}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-[11px] font-medium transition-colors ${
                genMode === "pr_review"
                  ? "bg-card text-ink border border-hairline shadow-sm"
                  : "text-ink-muted hover:text-ink border border-transparent"
              }`}
            >
              <GitPullRequest
                className={`h-3 w-3 ${
                  genMode === "pr_review" ? "text-emerald-600 dark:text-emerald-400" : ""
                }`}
              />
              Freeform PR Review
            </button>
          </div>

          {/* Language Selector */}
          <select
            aria-label="Challenge Language"
            value={genLanguage}
            onChange={(e) => setGenLanguage(e.target.value as ReviewLanguage)}
            className="rounded-xl bg-canvas border border-hairline px-3 py-1.5 text-xs text-ink focus:outline-none focus:border-accent"
          >
            {LANGUAGES.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>

          {/* Difficulty Selector */}
          <select
            aria-label="Challenge Difficulty"
            value={genDifficulty}
            onChange={(e) => setGenDifficulty(e.target.value as ReviewDifficulty)}
            className="rounded-xl bg-canvas border border-hairline px-3 py-1.5 text-xs text-ink focus:outline-none focus:border-accent"
          >
            {DIFFICULTIES.map((d) => (
              <option key={d.id} value={d.id}>
                {d.label}
              </option>
            ))}
          </select>

          {/* Optional Linked Topic */}
          <select
            aria-label="Linked Topic"
            value={genTopicId}
            onChange={(e) => setGenTopicId(e.target.value)}
            className="rounded-xl bg-canvas border border-hairline px-3 py-1.5 text-xs text-ink max-w-[190px] truncate focus:outline-none focus:border-accent"
            title="Optionally ground this review challenge in one of your learning topics"
          >
            <option value="">Standalone Arena</option>
            {topics.map((t) => (
              <option key={t.id} value={t.id}>
                Topic: {t.title}
              </option>
            ))}
          </select>

          {/* Generate CTA */}
          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenerateChallenge()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-accent hover:bg-accent/90 text-accent-fg shadow-sm disabled:opacity-50 transition-colors"
          >
            {generating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            {generating ? "Generating…" : "Generate Challenge"}
          </button>
        </div>

        {/* History Dropdown */}
        {challenges.length > 0 && (
          <div className="flex items-center gap-2 min-w-0">
            <History className="h-3.5 w-3.5 text-ink-faint shrink-0" />
            <select
              aria-label="Recent Challenges"
              value={activeChallengeId ?? ""}
              onChange={(e) => setActiveChallengeId(e.target.value || null)}
              className="rounded-xl bg-canvas border border-hairline px-3 py-1.5 text-xs text-ink max-w-[280px] truncate focus:outline-none focus:border-accent"
            >
              {challenges.map((ch) => {
                const statusTag =
                  ch.status === "completed" && ch.latest_attempt
                    ? `✓ ${Math.round(ch.latest_attempt.overall_score)}%`
                    : "● Open";
                const modeTag = ch.mode === "quiz" ? "Quiz" : "PR";
                return (
                  <option key={ch.id} value={ch.id}>
                    [{statusTag}] {ch.title} ({ch.language} · {modeTag})
                  </option>
                );
              })}
            </select>
          </div>
        )}
      </section>

      {/* ====================================================================
       * 3. Main Split Workspace (Monaco Review Snippet + Interactive Panel)
       * ==================================================================== */}
      {!activeChallenge ? (
        <div className="flex-1 overflow-y-auto p-8 flex items-center justify-center bg-canvas">
          <div className="max-w-2xl w-full rounded-2xl border border-hairline bg-card p-8 shadow-sm">
            <div className="flex items-center gap-3.5">
              <div className="h-12 w-12 rounded-2xl bg-accent/10 border border-accent/25 flex items-center justify-center shrink-0">
                <Code2 className="h-6 w-6 text-accent" />
              </div>
              <div>
                <h2 className="font-editorial text-xl font-semibold text-ink">
                  Welcome to the Code Review Arena
                </h2>
                <p className="text-xs text-ink-muted mt-0.5 leading-relaxed">
                  Sharpen bug-spotting, execution tracing, edge-case detection, and PR review
                  judgment.
                </p>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              {QUICK_PRESETS.map((preset) => (
                <button
                  key={preset.title}
                  type="button"
                  disabled={generating}
                  onClick={() =>
                    void handleGenerateChallenge({
                      language: preset.language,
                      difficulty: preset.difficulty,
                      mode: preset.mode,
                    })
                  }
                  className="text-left rounded-2xl p-4 bg-canvas hover:bg-elevated border border-hairline hover:border-accent/40 transition-all group disabled:opacity-50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-editorial text-sm font-semibold text-ink group-hover:text-accent transition-colors">
                      {preset.title}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-ink-faint group-hover:text-accent transition-transform group-hover:translate-x-0.5 shrink-0" />
                  </div>
                  <p className="mt-1.5 text-[11px] text-ink-muted leading-relaxed">
                    {preset.subtitle}
                  </p>
                  <div className="mt-3 flex items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded-md bg-card text-[10px] font-mono text-ink-muted border border-hairline">
                      {preset.language}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-card text-[10px] text-ink-muted border border-hairline">
                      {preset.mode === "quiz" ? "Guided Quiz" : "PR Review"}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Challenge Info Banner */}
          <div className="shrink-0 px-6 py-2.5 border-b border-hairline bg-sidebar/60 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5 min-w-0">
              <FileCode2 className="h-4 w-4 text-accent shrink-0" />
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="font-editorial text-sm font-semibold text-ink truncate">
                    {activeChallenge.title}
                  </h3>
                  <span className="px-2 py-0.5 rounded-md bg-card border border-hairline font-mono text-[10px] text-ink-muted">
                    {activeChallenge.language}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-medium border capitalize ${
                      DIFFICULTIES.find((d) => d.id === activeChallenge.difficulty)?.badgeClass ??
                      "bg-elevated text-ink-muted border-hairline"
                    }`}
                  >
                    {activeChallenge.difficulty}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-medium border ${
                      activeChallenge.mode === "quiz"
                        ? "bg-accent/10 text-accent border-accent/30"
                        : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/30"
                    }`}
                  >
                    {activeChallenge.mode === "quiz" ? "Guided Quiz" : "Freeform PR Review"}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] font-medium border ${
                      isCompleted
                        ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/30"
                        : "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-600/25 dark:border-amber-400/30"
                    }`}
                  >
                    {isCompleted ? "Graded" : "In Progress"}
                  </span>
                  {loadingChallenge && (
                    <Loader2 className="h-3 w-3 animate-spin text-accent" />
                  )}
                </div>
                {activeChallenge.summary && (
                  <p className="text-[11px] text-ink-muted mt-0.5 line-clamp-1">
                    {activeChallenge.summary}
                  </p>
                )}
              </div>
            </div>

            {activeChallenge.mode === "quiz" &&
              !isCompleted &&
              activeLineSelectQuestionId && (
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-accent/10 border border-accent/30 text-[11px] text-accent shrink-0">
                  <Crosshair className="h-3.5 w-3.5 animate-pulse" />
                  <span>Click any line in Monaco to capture for active bug-hunt question</span>
                </div>
              )}
          </div>

          {/* Split Body: Left Interactive Monaco Editor | Right Review & Grading Flow */}
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
            {/* LEFT PANE: Shared InteractiveCodeEditor */}
            <div className="lg:w-[56%] xl:w-[58%] h-[45%] lg:h-full min-h-0 border-b lg:border-b-0 lg:border-r border-hairline flex flex-col overflow-hidden">
              <InteractiveCodeEditor
                contextType="review"
                contextId={activeChallenge.id}
                filePath={fileMeta.fileName}
                language={fileMeta.monacoLang}
                value={activeChallenge.code}
                readOnly={true}
                provider={providerOverride ?? taskProviders.review}
                defaultCommentCategory="bug"
                allowAskAgent={isCompleted}
                onLineSelect={(startLine, endLine) => handleEditorLineSelect(startLine, endLine)}
                onCommentsChange={setEditorComments}
                externalHighlights={externalHighlights}
                revealLineRequest={revealRequest}
                injectedComments={
                  isCompleted ? latestAttempt?.missed_line_comments : undefined
                }
              />
            </div>

            {/* RIGHT PANE: Interactive Review Flow (In-Progress vs Completed) */}
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-canvas">
              {!isCompleted ? (
                /* ==========================================================
                 * IN-PROGRESS STATE
                 * ========================================================== */
                <>
                  <div className="flex-1 overflow-y-auto p-5 space-y-4">
                    {activeChallenge.mode === "quiz" ? (
                      <>
                        {/* Quiz Progress Header */}
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <h4 className="font-editorial text-base font-semibold text-ink">
                              Guided Code Review ({activeChallenge.questions.length} Questions)
                            </h4>
                            <p className="text-[11px] text-ink-muted">
                              Analyze the snippet on the left. Click lines directly in Monaco for
                              line-hunt prompts.
                            </p>
                          </div>
                          <span className="px-2.5 py-1 rounded-full text-[11px] font-mono font-medium bg-card border border-hairline text-ink-muted shrink-0">
                            {answeredCount}/{activeChallenge.questions.length} answered
                          </span>
                        </div>

                        {/* Questions List */}
                        {activeChallenge.questions.map((q, idx) => {
                          const axisLabel = AXIS_LABELS[q.axis] ?? q.axis;
                          const isLineSelect = q.question_type === "line_select";
                          const isArmed = isLineSelect && activeLineSelectQuestionId === q.id;
                          const capturedRange = isLineSelect
                            ? parseLineAnswerToRange(answers[q.id])
                            : null;

                          return (
                            <div
                              key={q.id}
                              onClick={() => {
                                if (isLineSelect) setActiveLineSelectQuestionId(q.id);
                              }}
                              className={`rounded-2xl border p-4 space-y-3 shadow-sm transition-colors ${
                                isArmed
                                  ? "bg-accent/5 border-accent/45"
                                  : "bg-card border-hairline hover:border-ink-faint/60"
                              }`}
                            >
                              {/* Question Header */}
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div className="flex items-center gap-1.5">
                                  <span className="px-2 py-0.5 rounded-md bg-accent/10 border border-accent/25 font-mono text-[10px] font-semibold text-accent">
                                    Q{idx + 1}
                                  </span>
                                  <span className="px-2 py-0.5 rounded-md bg-elevated border border-hairline text-[10px] font-medium text-ink-muted">
                                    {axisLabel}
                                  </span>
                                  <span className="text-[10px] text-ink-faint">
                                    {q.question_type === "multiple_choice"
                                      ? "Multiple Choice"
                                      : q.question_type === "line_select"
                                      ? "Click-the-Line Bug Hunt"
                                      : "Short Analysis"}
                                  </span>
                                </div>

                                {isLineSelect && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setActiveLineSelectQuestionId(q.id);
                                    }}
                                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold border transition-colors ${
                                      isArmed
                                        ? "bg-accent/15 text-accent border-accent/40"
                                        : "bg-elevated text-ink-muted border-hairline hover:text-ink"
                                    }`}
                                  >
                                    <Crosshair
                                      className={`h-2.5 w-2.5 ${isArmed ? "animate-pulse" : ""}`}
                                    />
                                    {isArmed ? "Listening in Editor" : "Arm Line Capture"}
                                  </button>
                                )}
                              </div>

                              {/* Question Prompt */}
                              <p className="font-editorial text-[14px] text-ink leading-relaxed font-medium">
                                {q.prompt}
                              </p>

                              {/* Multiple Choice Radio Cards */}
                              {q.question_type === "multiple_choice" && q.options && (
                                <div className="space-y-1.5 pt-0.5">
                                  {q.options.map((opt, optIdx) => {
                                    const selected = answers[q.id] === opt;
                                    const letter = String.fromCharCode(65 + optIdx);
                                    return (
                                      <button
                                        key={`${q.id}-${optIdx}`}
                                        type="button"
                                        onClick={() =>
                                          setAnswers((prev) => ({ ...prev, [q.id]: opt }))
                                        }
                                        className={`w-full text-left flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border text-xs transition-colors ${
                                          selected
                                            ? "bg-accent/10 border-accent/45 text-ink font-medium"
                                            : "bg-canvas border-hairline text-ink-muted hover:text-ink hover:bg-elevated"
                                        }`}
                                      >
                                        <span
                                          className={`mt-0.5 h-4 w-4 rounded-full flex items-center justify-center text-[10px] font-mono font-bold shrink-0 border ${
                                            selected
                                              ? "bg-accent text-accent-fg border-accent"
                                              : "bg-card text-ink-muted border-hairline"
                                          }`}
                                        >
                                          {letter}
                                        </span>
                                        <span className="leading-snug">{opt}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}

                              {/* Line Select Live Monaco Capture + Manual Fallback */}
                              {isLineSelect && (
                                <div className="space-y-2 pt-0.5">
                                  <div
                                    className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap ${
                                      capturedRange
                                        ? "bg-emerald-500/10 border-emerald-600/25 dark:border-emerald-400/35"
                                        : isArmed
                                        ? "bg-accent/10 border-accent/35 border-dashed"
                                        : "bg-canvas border-hairline border-dashed"
                                    }`}
                                  >
                                    {capturedRange ? (
                                      <div className="flex items-center gap-2">
                                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                        <span className="text-xs font-medium text-emerald-800 dark:text-emerald-200">
                                          Selected{" "}
                                          <span className="font-mono font-bold">
                                            {formatLineRange(capturedRange[0], capturedRange[1])}
                                          </span>{" "}
                                          in editor
                                        </span>
                                      </div>
                                    ) : (
                                      <div className="flex items-center gap-2 text-xs text-ink-muted">
                                        <Crosshair className="h-3.5 w-3.5 text-accent shrink-0" />
                                        <span>
                                          Click or drag lines in the code editor on the left to
                                          capture
                                        </span>
                                      </div>
                                    )}

                                    {capturedRange && (
                                      <div className="flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            triggerRevealLine(capturedRange[0]);
                                          }}
                                          className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-card hover:bg-elevated text-ink border border-hairline"
                                        >
                                          Jump
                                        </button>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setAnswers((prev) => {
                                              const next = { ...prev };
                                              delete next[q.id];
                                              return next;
                                            });
                                            setManualLineDrafts((prev) => ({
                                              ...prev,
                                              [q.id]: "",
                                            }));
                                          }}
                                          className="p-0.5 rounded text-ink-muted hover:text-rose-700 dark:hover:text-rose-300 hover:bg-rose-500/10"
                                          title="Clear selected line"
                                        >
                                          <X className="h-3 w-3" />
                                        </button>
                                      </div>
                                    )}
                                  </div>

                                  {/* Manual fallback input */}
                                  <div className="flex items-center gap-2">
                                    <label
                                      htmlFor={`manual-line-${q.id}`}
                                      className="text-[10px] text-ink-faint shrink-0"
                                    >
                                      Or enter line / range:
                                    </label>
                                    <input
                                      id={`manual-line-${q.id}`}
                                      type="text"
                                      value={
                                        manualLineDrafts[q.id] ??
                                        formatLineRangeInput(capturedRange)
                                      }
                                      onChange={(e) =>
                                        handleManualLineChange(q.id, e.target.value)
                                      }
                                      placeholder="e.g. 12 or 12-15"
                                      className="w-32 rounded-lg bg-canvas border border-hairline focus:border-accent px-2.5 py-1 font-mono text-[11px] text-ink placeholder:text-ink-faint focus:outline-none"
                                    />
                                  </div>
                                </div>
                              )}

                              {/* Short Answer Textarea */}
                              {q.question_type === "short_answer" && (
                                <textarea
                                  rows={3}
                                  value={
                                    typeof answers[q.id] === "string"
                                      ? (answers[q.id] as string)
                                      : ""
                                  }
                                  onChange={(e) =>
                                    setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                                  }
                                  placeholder="Explain the root cause, edge case, or concrete fix…"
                                  className="w-full rounded-xl bg-canvas border border-hairline focus:border-accent px-3.5 py-2.5 text-xs text-ink placeholder:text-ink-faint focus:outline-none resize-y min-h-[72px]"
                                />
                              )}
                            </div>
                          );
                        })}
                      </>
                    ) : (
                      /* FREEFORM PR REVIEW MODE */
                      <>
                        <div className="rounded-2xl border border-emerald-600/25 dark:border-emerald-400/30 bg-emerald-500/10 p-4 space-y-2">
                          <div className="flex items-center gap-2">
                            <GitPullRequest className="h-4 w-4 text-emerald-700 dark:text-emerald-300" />
                            <h4 className="font-editorial text-sm font-semibold text-ink">
                              Freeform PR Review Mode
                            </h4>
                          </div>
                          <p className="text-xs text-ink-muted leading-relaxed">
                            Inspect the code snippet like a real pull request. Hover any line gutter
                            and click <span className="font-mono font-bold text-accent">+</span>{" "}
                            (or click{" "}
                            <span className="font-mono text-accent">+ Comment Ln X</span> in the
                            editor bar) to anchor inline comments tagged as{" "}
                            <span className="text-rose-700 dark:text-rose-300 font-medium">
                              Bug
                            </span>
                            ,{" "}
                            <span className="text-amber-800 dark:text-amber-300 font-medium">
                              Edge Case
                            </span>
                            ,{" "}
                            <span className="text-orange-700 dark:text-orange-300 font-medium">
                              Performance
                            </span>
                            ,{" "}
                            <span className="text-red-700 dark:text-red-300 font-medium">
                              Security
                            </span>
                            , or{" "}
                            <span className="text-sky-700 dark:text-sky-300 font-medium">
                              Style
                            </span>
                            .
                          </p>
                          <div className="flex items-center gap-2 pt-1 text-[11px] text-ink-muted">
                            <Lock className="h-3 w-3 text-ink-faint" />
                            <span>
                              The hidden defect rubric ({activeChallenge.rubric.length || "multiple"}{" "}
                              items) unlocks once you submit your PR review.
                            </span>
                          </div>
                        </div>

                        {/* Live Inline PR Comments List Grouped by Tag */}
                        <div className="space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint">
                              Your Inline PR Comments ({userPrComments.length})
                            </span>
                            {userPrComments.length > 0 && (
                              <span className="text-[10px] text-ink-faint">
                                Click any note to jump in editor
                              </span>
                            )}
                          </div>

                          {userPrComments.length === 0 ? (
                            <div className="rounded-2xl border border-dashed border-hairline bg-card p-6 text-center space-y-1.5">
                              <MessageSquare className="h-6 w-6 text-ink-faint mx-auto" />
                              <p className="text-xs font-medium text-ink">
                                No inline review comments dropped yet
                              </p>
                              <p className="text-[11px] text-ink-muted max-w-xs mx-auto">
                                Click a line number&apos;s <span className="font-mono">+</span>{" "}
                                gutter icon on the left to flag bugs, edge cases, or security flaws.
                              </p>
                            </div>
                          ) : (
                            groupedPrComments.map(([category, items]) => {
                              const meta = CATEGORY_STYLE[category] ?? CATEGORY_STYLE.question;
                              const CatIcon = meta.icon;
                              return (
                                <div key={category} className="space-y-1.5">
                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${meta.badgeClass}`}
                                    >
                                      <CatIcon className="h-2.5 w-2.5" />
                                      {meta.label}
                                    </span>
                                    <span className="text-[10px] font-mono text-ink-faint">
                                      ({items.length})
                                    </span>
                                  </div>

                                  <div className="space-y-1.5">
                                    {items.map((comment) => {
                                      const focused = focusedCommentId === comment.id;
                                      return (
                                        <button
                                          key={comment.id}
                                          type="button"
                                          onClick={() => {
                                            setFocusedCommentId(comment.id);
                                            triggerRevealLine(comment.start_line);
                                          }}
                                          className={`w-full text-left rounded-xl border px-3.5 py-2.5 transition-colors ${
                                            focused
                                              ? "bg-accent/10 border-accent/45"
                                              : "bg-card border-hairline hover:bg-elevated"
                                          }`}
                                        >
                                          <div className="flex items-center justify-between gap-2 text-[10px]">
                                            <span className="font-mono font-semibold text-accent">
                                              {formatLineRange(
                                                comment.start_line,
                                                comment.end_line
                                              )}
                                            </span>
                                            <span className="text-ink-faint">
                                              {formatRelativeTime(comment.created_at)}
                                            </span>
                                          </div>
                                          <p className="mt-1 text-xs text-ink leading-relaxed whitespace-pre-wrap break-words">
                                            {comment.body}
                                          </p>
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </>
                    )}
                  </div>

                  {/* Sticky Submit Footer */}
                  <div className="shrink-0 px-5 py-3.5 border-t border-hairline bg-sidebar/80 flex items-center justify-between gap-3">
                    <div className="text-[11px] text-ink-muted">
                      {activeChallenge.mode === "quiz" ? (
                        <span>
                          <strong className="text-ink">{answeredCount}</strong> of{" "}
                          {activeChallenge.questions.length} questions answered
                        </span>
                      ) : (
                        <span>
                          <strong className="text-ink">{userPrComments.length}</strong> inline PR{" "}
                          {userPrComments.length === 1 ? "comment" : "comments"} attached
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleSubmitReview()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm disabled:opacity-50 transition-colors"
                    >
                      {submitting ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      {submitting
                        ? "Grading Review…"
                        : activeChallenge.mode === "quiz"
                        ? "Submit Review"
                        : "Submit PR Review"}
                    </button>
                  </div>
                </>
              ) : (
                /* ==========================================================
                 * COMPLETED / GRADED STATE
                 * ========================================================== */
                <div className="flex-1 overflow-y-auto p-5 space-y-5">
                  {/* Score & ELO Summary Banner */}
                  {latestAttempt && (
                    <div className="rounded-2xl border border-hairline bg-card p-5 space-y-4 shadow-sm">
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div className="flex items-center gap-3.5">
                          <div
                            className={`h-14 w-14 rounded-2xl border flex flex-col items-center justify-center shrink-0 ${
                              latestAttempt.overall_score >= 80
                                ? "bg-emerald-500/10 border-emerald-600/30 dark:border-emerald-400/35 text-emerald-700 dark:text-emerald-200"
                                : latestAttempt.overall_score >= 55
                                ? "bg-amber-500/15 border-amber-600/30 dark:border-amber-400/35 text-amber-800 dark:text-amber-200"
                                : "bg-rose-500/10 border-rose-600/30 dark:border-rose-400/35 text-rose-700 dark:text-rose-200"
                            }`}
                          >
                            <span className="font-mono text-lg font-bold leading-none">
                              {Math.round(latestAttempt.overall_score)}%
                            </span>
                            <span className="text-[9px] uppercase tracking-wider opacity-80 mt-0.5">
                              Score
                            </span>
                          </div>

                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-editorial text-base font-semibold text-ink">
                                Review Complete
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                  getTierBadgeStyle(latestAttempt.tier_after).badgeClass
                                }`}
                              >
                                <Trophy className="h-2.5 w-2.5" />
                                {latestAttempt.tier_after}
                              </span>
                            </div>

                            <div className="mt-1 flex items-center gap-2 flex-wrap text-xs">
                              <span className="font-mono text-ink-muted">
                                ELO {Math.round(latestAttempt.rating_before)} →{" "}
                                <strong className="text-ink">
                                  {Math.round(latestAttempt.rating_after)}
                                </strong>
                              </span>
                              <span
                                className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md font-mono text-[11px] font-bold border ${
                                  latestAttempt.rating_delta > 0
                                    ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/35"
                                    : latestAttempt.rating_delta < 0
                                    ? "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-600/25 dark:border-rose-400/35"
                                    : "bg-elevated text-ink-muted border-hairline"
                                }`}
                              >
                                {latestAttempt.rating_delta > 0 ? (
                                  <TrendingUp className="h-3 w-3" />
                                ) : latestAttempt.rating_delta < 0 ? (
                                  <TrendingDown className="h-3 w-3" />
                                ) : null}
                                {latestAttempt.rating_delta > 0
                                  ? `+${Math.round(latestAttempt.rating_delta)}`
                                  : Math.round(latestAttempt.rating_delta)}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 flex-wrap">
                          {suggestTargetConcept && (
                            <button
                              type="button"
                              onClick={() => setSuggestModalOpen(true)}
                              title="Draft recall cards from this review"
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-medium bg-elevated hover:bg-sidebar text-ink border border-hairline transition-colors"
                            >
                              <Brain className="h-3 w-3 text-accent" />
                              Suggest Cards
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={generating}
                            onClick={() => void handleGenerateChallenge()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold bg-accent hover:bg-accent/90 text-accent-fg shadow-sm disabled:opacity-50 transition-colors"
                          >
                            <Sparkles className="h-3 w-3" />
                            Next Challenge
                          </button>
                        </div>
                      </div>

                      {/* Attempt 5-Axis Mini Bars */}
                      <div className="grid grid-cols-5 gap-2 pt-1">
                        {SKILL_RADAR_AXES.map((axis) => {
                          const val = Math.round(
                            latestAttempt.axis_scores[axis.key as ReviewAxis] ?? 0
                          );
                          return (
                            <div
                              key={axis.key}
                              className="rounded-xl bg-canvas border border-hairline px-2.5 py-2"
                            >
                              <div className="text-[9px] text-ink-muted truncate">
                                {axis.shortLabel}
                              </div>
                              <div className="mt-0.5 font-mono text-xs font-bold text-ink">
                                {val}%
                              </div>
                              <div className="mt-1 h-1 rounded-full bg-elevated overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${
                                    val >= 80
                                      ? "bg-emerald-600 dark:bg-emerald-400"
                                      : val >= 50
                                      ? "bg-accent"
                                      : "bg-rose-600 dark:bg-rose-400"
                                  }`}
                                  style={{ width: `${Math.max(4, Math.min(100, val))}%` }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Coach Synthesis Feedback */}
                      {latestAttempt.feedback_md && (
                        <div className="pt-3 border-t border-hairline">
                          <FeedbackMarkdown markdown={latestAttempt.feedback_md} />
                        </div>
                      )}
                    </div>
                  )}

                  {/* Per-Question Grading Breakdown (Quiz Mode) */}
                  {latestAttempt && latestAttempt.question_results.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint">
                          Question Breakdown (
                          {latestAttempt.question_results.filter((q) => q.correct).length}/
                          {latestAttempt.question_results.length} Correct)
                        </h4>
                      </div>

                      <div className="space-y-2.5">
                        {latestAttempt.question_results.map((qr, idx) => {
                          const origQ = questionById.get(qr.question_id);
                          const scorePct = Math.round(qr.score);
                          return (
                            <div
                              key={qr.question_id}
                              className={`rounded-2xl border p-4 space-y-2 bg-card shadow-sm ${
                                qr.correct
                                  ? "border-emerald-600/25 dark:border-emerald-400/30"
                                  : scorePct >= 50
                                  ? "border-amber-600/25 dark:border-amber-400/30"
                                  : "border-rose-600/25 dark:border-rose-400/30"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div className="flex items-center gap-1.5">
                                  {qr.correct ? (
                                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                  ) : (
                                    <XCircle className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                                  )}
                                  <span className="font-mono text-[10px] font-semibold text-ink">
                                    Q{idx + 1}
                                  </span>
                                  <span className="px-2 py-0.5 rounded-md bg-elevated border border-hairline text-[10px] text-ink-muted">
                                    {AXIS_LABELS[qr.axis] ?? qr.axis}
                                  </span>
                                </div>
                                <span
                                  className={`font-mono text-[11px] font-semibold ${
                                    qr.correct
                                      ? "text-emerald-700 dark:text-emerald-300"
                                      : scorePct >= 50
                                      ? "text-amber-800 dark:text-amber-300"
                                      : "text-rose-700 dark:text-rose-300"
                                  }`}
                                >
                                  {scorePct}%
                                </span>
                              </div>

                              {origQ && (
                                <p className="font-editorial text-[13.5px] font-medium text-ink">
                                  {origQ.prompt}
                                </p>
                              )}
                              <p className="text-xs text-ink-muted leading-relaxed">
                                {qr.feedback}
                              </p>
                              {qr.expected_summary && (
                                <div className="rounded-xl bg-sidebar border border-hairline px-3 py-2 text-[11px] text-ink-muted">
                                  <span className="font-semibold text-accent">Expected: </span>
                                  {qr.expected_summary}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Full Defect Rubric Checklist */}
                  {latestAttempt && latestAttempt.rubric_results.length > 0 && (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint">
                          Defect Rubric Checklist (
                          {latestAttempt.rubric_results.filter((r) => r.caught).length}/
                          {latestAttempt.rubric_results.length} Caught)
                        </h4>
                        <span className="text-[10px] text-ink-faint">
                          Click line badges to highlight in editor
                        </span>
                      </div>

                      <div className="space-y-2.5">
                        {latestAttempt.rubric_results.map((rr) => {
                          const item = rr.rubric_item;
                          const catMeta = CATEGORY_STYLE[item.category] ?? CATEGORY_STYLE.bug;
                          const CatIcon = catMeta.icon;
                          return (
                            <div
                              key={item.id}
                              className={`rounded-2xl border p-4 space-y-2.5 bg-card shadow-sm ${
                                rr.caught
                                  ? "border-emerald-600/25 dark:border-emerald-400/30"
                                  : "border-amber-600/25 dark:border-amber-400/30"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                      rr.caught
                                        ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/35"
                                        : "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-600/25 dark:border-rose-400/35"
                                    }`}
                                  >
                                    {rr.caught ? (
                                      <CheckCircle2 className="h-2.5 w-2.5" />
                                    ) : (
                                      <XCircle className="h-2.5 w-2.5" />
                                    )}
                                    {rr.caught ? "Caught" : "Missed"}
                                  </span>

                                  <span
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium border ${catMeta.badgeClass}`}
                                  >
                                    <CatIcon className="h-2.5 w-2.5" />
                                    {catMeta.label}
                                  </span>

                                  <span className="px-2 py-0.5 rounded-md bg-elevated border border-hairline text-[10px] text-ink-muted">
                                    {AXIS_LABELS[item.axis] ?? item.axis}
                                  </span>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => triggerRevealLine(item.start_line)}
                                  className="px-2 py-0.5 rounded-lg bg-elevated hover:bg-accent/10 border border-hairline hover:border-accent/40 font-mono text-[10px] font-semibold text-accent transition-colors"
                                  title="Reveal lines in Monaco editor"
                                >
                                  {formatLineRange(item.start_line, item.end_line)}
                                </button>
                              </div>

                              <div>
                                <h5 className="font-editorial text-sm font-semibold text-ink">
                                  {item.title}
                                </h5>
                                <p className="mt-1 text-xs text-ink-muted leading-relaxed">
                                  {item.explanation}
                                </p>
                              </div>

                              {item.suggested_fix && (
                                <div className="rounded-xl bg-sidebar border border-hairline px-3 py-2.5">
                                  <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 mb-1">
                                    Suggested Fix
                                  </div>
                                  <pre className="font-mono text-[11px] text-ink whitespace-pre-wrap break-words leading-relaxed">
                                    {item.suggested_fix}
                                  </pre>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* 1-Click Learning Path Recommendations */}
                  {latestAttempt && latestAttempt.recommendations.length > 0 && (
                    <div className="space-y-2.5 pb-4">
                      <div className="flex items-center gap-2">
                        <Layers className="h-3.5 w-3.5 text-accent" />
                        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-accent">
                          1-Click Learning Path Recommendations
                        </h4>
                      </div>

                      <div className="space-y-3">
                        {latestAttempt.recommendations.map((rec) => {
                          const applied = appliedRecs[rec.id];
                          const defaultTopicId =
                            recTargetTopics[rec.id] ||
                            activeChallenge.topic_id ||
                            activeTopicId ||
                            topics[0]?.id ||
                            "";
                          const busyNew = applyingRecKey === `${rec.id}:new_topic`;
                          const busyAdd = applyingRecKey === `${rec.id}:add_to_topic`;

                          return (
                            <div
                              key={rec.id}
                              className="rounded-2xl border border-accent/25 bg-card shadow-sm p-4 space-y-3"
                            >
                              <div className="flex items-start justify-between gap-2 flex-wrap">
                                <div>
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="px-2 py-0.5 rounded-md bg-accent/10 border border-accent/25 text-[10px] font-semibold text-accent">
                                      {AXIS_LABELS[rec.axis] ?? rec.axis}
                                    </span>
                                    <h5 className="font-editorial text-sm font-semibold text-ink">
                                      {rec.title}
                                    </h5>
                                  </div>
                                  <p className="mt-1 text-xs text-ink-muted leading-relaxed">
                                    {rec.reason}
                                  </p>
                                </div>
                              </div>

                              <div className="rounded-xl bg-sidebar border border-hairline p-3 space-y-1.5 text-[11px]">
                                <div>
                                  <span className="font-semibold text-ink">Concept: </span>
                                  <span className="text-accent font-medium">
                                    {rec.concept_title}
                                  </span>
                                  {rec.concept_summary && (
                                    <span className="text-ink-muted">
                                      {" "}
                                      — {rec.concept_summary}
                                    </span>
                                  )}
                                </div>
                                {rec.misconception_description && (
                                  <div>
                                    <span className="font-semibold text-amber-800 dark:text-amber-300">
                                      Targeted Gap:{" "}
                                    </span>
                                    <span className="text-ink-muted">
                                      {rec.misconception_description}
                                    </span>
                                  </div>
                                )}
                              </div>

                              {applied ? (
                                <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
                                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                                    <CheckCircle2 className="h-3.5 w-3.5" />
                                    {applied.action === "new_topic"
                                      ? `Created "${applied.topicTitle}"`
                                      : `Added to "${applied.topicTitle}"`}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void selectTopic(applied.topicId, { keepView: true }).then(
                                        () => setActiveView("roadmap")
                                      );
                                    }}
                                    className="inline-flex items-center gap-1 px-3 py-1 rounded-xl text-[11px] font-semibold bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-600/25 dark:border-emerald-400/35 transition-colors"
                                  >
                                    Jump to Roadmap
                                    <ArrowRight className="h-3 w-3" />
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center gap-2 flex-wrap pt-0.5">
                                  <button
                                    type="button"
                                    disabled={applyingRecKey !== null}
                                    onClick={() => void handleApplyRecommendation(rec, "new_topic")}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold bg-accent hover:bg-accent/90 text-accent-fg shadow-sm disabled:opacity-50 transition-colors"
                                  >
                                    {busyNew ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : (
                                      <PlusCircle className="h-3 w-3" />
                                    )}
                                    Create New Learning Path
                                  </button>

                                  {topics.length > 0 && (
                                    <div className="inline-flex items-center gap-1.5 flex-wrap">
                                      {topics.length > 1 && (
                                        <select
                                          aria-label={`Target topic for ${rec.title}`}
                                          value={defaultTopicId}
                                          onChange={(e) =>
                                            setRecTargetTopics((prev) => ({
                                              ...prev,
                                              [rec.id]: e.target.value,
                                            }))
                                          }
                                          className="rounded-xl bg-canvas border border-hairline px-2.5 py-1.5 text-[11px] text-ink max-w-[175px] truncate focus:outline-none focus:border-accent"
                                        >
                                          {topics.map((t) => (
                                            <option key={t.id} value={t.id}>
                                              {t.title}
                                            </option>
                                          ))}
                                        </select>
                                      )}

                                      <button
                                        type="button"
                                        disabled={applyingRecKey !== null}
                                        onClick={() =>
                                          void handleApplyRecommendation(rec, "add_to_topic")
                                        }
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-medium bg-elevated hover:bg-sidebar text-ink border border-hairline disabled:opacity-50 transition-colors"
                                      >
                                        {busyAdd ? (
                                          <Loader2 className="h-3 w-3 animate-spin" />
                                        ) : (
                                          <Layers className="h-3 w-3 text-accent" />
                                        )}
                                        {topics.length === 1
                                          ? `Add to "${topics[0].title}"`
                                          : "Add to Topic"}
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {suggestTargetConcept && (
        <CardSuggestModal
          open={suggestModalOpen}
          conceptId={suggestTargetConcept.id}
          conceptTitle={suggestTargetConcept.title}
          source="review"
          conceptOptions={suggestConcepts}
          challengeId={activeChallenge?.id}
          onClose={() => setSuggestModalOpen(false)}
        />
      )}
    </div>
  );
};
