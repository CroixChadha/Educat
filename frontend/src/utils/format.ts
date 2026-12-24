import type {
  ExerciseStatus,
  Freshness,
  LabLanguage,
  MasteryLevel,
  ProviderInfo,
  ResourceStatus,
  TutorMode,
} from "../types/api";

import { LOGO_COLORS } from "../stores/useThemeStore";

// CRITICAL: JS/cron weekday indexing (0 = Sun, 1 = Mon, ..., 6 = Sat)
export const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const DEFAULT_WEEKLY_DAYS: number[] = [1, 3, 5]; // Mon, Wed, Fri

/** How well a concept is known, in the words and colors of the redesigned screens. */
export const LEVELS: Record<MasteryLevel, { label: string; cell: string; action: string }> = {
  mastered: { label: "Learned", cell: "bg-learn", action: "Go over it" },
  practicing: { label: "Practicing", cell: "bg-go", action: "Continue" },
  exposed: { label: "Seen", cell: "bg-check", action: "Study" },
  unseen: { label: "Not started", cell: "border-dashed text-ink", action: "Start" },
};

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
    badgeClass: "bg-check-soft text-check-ink border-ink/25",
    dotClass: "bg-check",
    ringClass: "border-ink/35",
    barClass: "bg-check",
    hex: LOGO_COLORS.check,
  },
  practicing: {
    label: "Practicing",
    badgeClass: "bg-go-soft text-go-ink border-ink/25",
    dotClass: "bg-go",
    ringClass: "border-ink/35",
    barClass: "bg-go",
    hex: LOGO_COLORS.go,
  },
  mastered: {
    label: "Mastered",
    badgeClass: "bg-learn-soft text-learn-ink border-ink/25",
    dotClass: "bg-learn",
    ringClass: "border-ink/35",
    barClass: "bg-learn",
    hex: LOGO_COLORS.learn,
  },
};

export const TUTOR_MODE_META: Record<
  TutorMode,
  { label: string; shortDesc: string; accentClass: string }
> = {
  explain: {
    label: "Explain",
    shortDesc: "Crisp mental models, minimal example & comprehension check",
    accentClass: "text-accent bg-pick border-accent/35",
  },
  socratic: {
    label: "Socratic",
    shortDesc: "Guided questions that probe edge cases without spoiling answers",
    accentClass: "text-accent bg-pick border-accent/35",
  },
  feynman: {
    label: "Feynman",
    shortDesc: "Teach it back in plain words; coach spots jargon & gaps",
    accentClass: "text-accent bg-pick border-accent/35",
  },
  lab_coach: {
    label: "Lab Coach",
    shortDesc: "Read-only pair mentor inspecting your code & test failures",
    accentClass: "text-accent bg-pick border-accent/35",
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
      "bg-check-soft text-check-ink border-ink/25",
  },
  passed: {
    label: "Passed",
    badgeClass:
      "bg-go-soft text-go-ink border-ink/25",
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
      "bg-check-soft text-check-ink border-ink/25",
    next: "done",
  },
  done: {
    label: "Done",
    badgeClass:
      "bg-go-soft text-go-ink border-ink/25",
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
    badgeClass: MASTERY_META.practicing.badgeClass,
  },
  fading: {
    label: "Fading",
    title: "Starting to fade: review it soon",
    badgeClass: MASTERY_META.exposed.badgeClass,
  },
  due: {
    label: "Due",
    title: "Time to review this",
    badgeClass: "bg-alert-soft text-alert-ink border-ink/25",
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

/** "Dec 20" */
export function formatDay(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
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
