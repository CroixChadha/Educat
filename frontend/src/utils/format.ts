import type {
  ExerciseStatus,
  Freshness,
  LabLanguage,
  MasteryLevel,
  ProviderInfo,
  ResourceStatus,
  TutorMode,
} from "../types/api";

// CRITICAL: JS/cron weekday indexing (0 = Sun, 1 = Mon, ..., 6 = Sat)
export const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const DEFAULT_WEEKLY_DAYS: number[] = [1, 3, 5]; // Mon, Wed, Fri

export const MASTERY_META: Record<
  MasteryLevel,
  {
    label: string;
    badgeClass: string;
    dotClass: string;
    ringClass: string;
    barClass: string;
    hex: string;
  }
> = {
  unseen: {
    label: "Unseen",
    badgeClass: "bg-elevated text-ink-muted border-hairline",
    dotClass: "bg-ink-faint",
    ringClass: "border-hairline",
    barClass: "bg-ink-faint",
    hex: "#9A958A",
  },
  exposed: {
    label: "Exposed",
    badgeClass:
      "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-600/25 dark:border-sky-400/30",
    dotClass: "bg-sky-600 dark:bg-sky-400",
    ringClass: "border-sky-600/35 dark:border-sky-400/40",
    barClass: "bg-sky-600 dark:bg-sky-400",
    hex: "#0284c7",
  },
  practicing: {
    label: "Practicing",
    badgeClass:
      "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-600/25 dark:border-amber-400/30",
    dotClass: "bg-amber-500 dark:bg-amber-400",
    ringClass: "border-amber-600/35 dark:border-amber-400/40",
    barClass: "bg-amber-500 dark:bg-amber-400",
    hex: "#d97706",
  },
  mastered: {
    label: "Mastered",
    badgeClass:
      "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/30",
    dotClass: "bg-emerald-600 dark:bg-emerald-400",
    ringClass: "border-emerald-600/40 dark:border-emerald-400/45",
    barClass: "bg-emerald-600 dark:bg-emerald-400",
    hex: "#059669",
  },
};

export const TUTOR_MODE_META: Record<
  TutorMode,
  { label: string; shortDesc: string; accentClass: string }
> = {
  explain: {
    label: "Explain",
    shortDesc: "Crisp mental models, minimal example & comprehension check",
    accentClass: "text-accent bg-accent/10 border-accent/35",
  },
  socratic: {
    label: "Socratic",
    shortDesc: "Guided questions that probe edge cases without spoiling answers",
    accentClass:
      "text-violet-700 dark:text-violet-300 bg-violet-500/10 border-violet-600/25 dark:border-violet-400/35",
  },
  feynman: {
    label: "Feynman",
    shortDesc: "Teach it back in plain words; coach spots jargon & gaps",
    accentClass:
      "text-amber-800 dark:text-amber-300 bg-amber-500/15 border-amber-600/25 dark:border-amber-400/35",
  },
  lab_coach: {
    label: "Lab Coach",
    shortDesc: "Read-only pair mentor inspecting your code & test failures",
    accentClass:
      "text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border-emerald-600/25 dark:border-emerald-400/35",
  },
};

export const EXERCISE_STATUS_META: Record<
  ExerciseStatus,
  { label: string; badgeClass: string }
> = {
  not_started: {
    label: "Not Started",
    badgeClass: "bg-elevated text-ink-muted border-hairline",
  },
  in_progress: {
    label: "In Progress",
    badgeClass:
      "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-600/25 dark:border-amber-400/30",
  },
  passed: {
    label: "Passed",
    badgeClass:
      "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/30",
  },
};

export const RESOURCE_STATUS_META: Record<
  ResourceStatus,
  { label: string; badgeClass: string; next: ResourceStatus }
> = {
  todo: {
    label: "To Do",
    badgeClass: "bg-elevated text-ink-muted border-hairline",
    next: "in_progress",
  },
  in_progress: {
    label: "In Progress",
    badgeClass:
      "bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-600/25 dark:border-amber-400/30",
    next: "done",
  },
  done: {
    label: "Done",
    badgeClass:
      "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-600/25 dark:border-emerald-400/30",
    next: "todo",
  },
};

export const LAB_LANGUAGES: { id: LabLanguage; label: string }[] = [
  { id: "python", label: "Python" },
  { id: "javascript", label: "JavaScript" },
  { id: "typescript", label: "TypeScript" },
  { id: "gdscript", label: "GDScript (Godot)" },
];

/** A sensible first choice of lab language from what the topic is about. */
export function guessLabLanguage(topicText: string): LabLanguage {
  if (/\b(godot|gdscript)\b/i.test(topicText)) return "gdscript";
  if (/\btypescript\b/i.test(topicText)) return "typescript";
  if (/\b(javascript|node\.?js|react)\b/i.test(topicText)) return "javascript";
  return "python";
}

/** Phase 3 Stage D: from the concept's recall cards, or days since its last success without any. */
export const FRESHNESS_META: Record<
  Freshness,
  { label: string; title: string; badgeClass: string }
> = {
  fresh: {
    label: "Fresh",
    title: "You probably still remember this well",
    badgeClass: MASTERY_META.mastered.badgeClass,
  },
  fading: {
    label: "Fading",
    title: "Starting to fade: review it soon",
    badgeClass: MASTERY_META.practicing.badgeClass,
  },
  due: {
    label: "Due",
    title: "Time to review this",
    badgeClass: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-600/25 dark:border-rose-400/30",
  },
};

/** A provider's display name. Saved endpoints have ids like "endpoint:<uuid>", which mean
 *  nothing to a reader, including after the endpoint itself has been deleted. */
export function providerName(providers: ProviderInfo[], id?: string | null): string {
  if (!id) return "Unknown model";
  const match = providers.find((p) => p.id === id);
  if (match) return match.name;
  return id.startsWith("endpoint:") ? "Removed model" : id;
}

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "Never";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const diffMs = date.getTime() - Date.now();
  const absSec = Math.round(Math.abs(diffMs) / 1000);

  if (absSec < 45) return diffMs >= 0 ? "in moments" : "just now";
  const absMin = Math.round(absSec / 60);
  if (absMin < 60) return diffMs >= 0 ? `in ${absMin}m` : `${absMin}m ago`;
  const absHr = Math.round(absMin / 60);
  if (absHr < 24) return diffMs >= 0 ? `in ${absHr}h` : `${absHr}h ago`;
  const absDay = Math.round(absHr / 24);
  if (absDay < 14) return diffMs >= 0 ? `in ${absDay}d` : `${absDay}d ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatWeekdays(days: number[]): string {
  if (!days || days.length === 0) return "No days";
  const sorted = [...new Set(days)].filter((d) => d >= 0 && d <= 6).sort((a, b) => a - b);
  return sorted.map((d) => WEEKDAY_LABELS[d]).join(", ");
}

export function detectMonacoLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".py")) return "python";
  if (lower.endsWith(".gd")) return "python";
  if (lower.endsWith(".godot") || lower.endsWith(".tscn") || lower.endsWith(".tres")) return "ini";
  if (lower.endsWith(".ts") || lower.endsWith(".tsx")) return "typescript";
  if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs") || lower.endsWith(".jsx")) {
    return "javascript";
  }
  if (lower.endsWith(".md")) return "markdown";
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".sql")) return "sql";
  if (lower.endsWith(".rs")) return "rust";
  if (lower.endsWith(".go")) return "go";
  if (lower.endsWith(".sh")) return "shell";
  return "plaintext";
}

export function isMacElectron(): boolean {
  if (typeof window === "undefined") return false;
  if (!window.learningDesktop?.isElectron) return false;
  return /mac/i.test(navigator.platform) || /mac os x/i.test(navigator.userAgent);
}
