import React from "react";
import type { Concept } from "../types/api";
import { FRESHNESS_META, LEVELS } from "../utils/format";

/** What sits behind a concept's level: how fresh it is, and whether it was set by hand. */
export const MasteryHint: React.FC<{ concept: Concept }> = ({ concept }) => {
  const byHand = concept.mastery_source === "self";
  const fresh =
    concept.freshness && concept.freshness !== "fresh" ? FRESHNESS_META[concept.freshness] : null;
  if (!byHand && !fresh) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 text-[14.5px]">
      {fresh && (
        <span
          title={fresh.title}
          className={concept.freshness === "due" ? "px-[7px] rounded bg-alert-soft" : "text-ink-muted"}
        >
          {fresh.label}
        </span>
      )}
      {byHand && (
        <span
          className="text-ink-muted"
          title={`You set this to “${LEVELS[concept.mastery_level].label}”. The evidence so far says “${LEVELS[concept.evidence_level ?? "unseen"].label}”.`}
        >
          Level set by you
        </span>
      )}
    </span>
  );
};
