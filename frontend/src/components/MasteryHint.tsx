import React from "react";
import type { Concept } from "../types/api";
import { FRESHNESS_META, MASTERY_META } from "../utils/format";

/**
 * Phase 3 Stage B: what sits behind a concept's mastery level. Shows "Self-assessed" while a
 * hand-set level differs from the evidence, and how recently the concept was practiced.
 */
export const MasteryHint: React.FC<{ concept: Concept; compact?: boolean }> = ({
  concept,
  compact = false,
}) => {
  const selfAssessed = concept.mastery_source === "self";
  const fresh = concept.freshness ? FRESHNESS_META[concept.freshness] : null;
  if (!selfAssessed && !fresh) return null;
  const evidence = MASTERY_META[concept.evidence_level ?? "unseen"].label;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-[10px]">
      {selfAssessed && (
        <span
          className="px-1.5 py-0.5 rounded-md border border-dashed border-ink-faint text-ink-muted"
          title={`You set this level by hand. The evidence so far says "${evidence}".`}
        >
          Self-assessed{compact ? "" : ` · evidence says ${evidence}`}
        </span>
      )}
      {fresh && (
        <span className={`px-1.5 py-0.5 rounded-md border ${fresh.badgeClass}`} title={fresh.title}>
          {fresh.label}
        </span>
      )}
    </span>
  );
};
