import React from "react";
import { BlindSpot } from "../icons";
import type { Concept } from "../../types/api";
import { LEVELS } from "../../utils/format";
import { PLACES, type Place } from "../../utils/topicMap";

export const Square: React.FC<{ className: string }> = ({ className }) => (
  <span
    aria-hidden="true"
    className={`h-[13px] w-[13px] shrink-0 rounded-[3px] border border-ink/70 ${className}`}
  />
);

export const PlaceLabel: React.FC<{ place: Place }> = ({ place }) => (
  <span className="inline-flex items-center gap-2 whitespace-nowrap">
    <Square className={PLACES[place].square} />
    {PLACES[place].label}
  </span>
);

/** The one other thing worth knowing at a glance: a blind spot, what is due, or how far along. */
export const ConceptNote: React.FC<{ concept: Concept; blindSpot: boolean }> = ({
  concept,
  blindSpot,
}) => {
  if (blindSpot) {
    return (
      <span title="Blind spot" className="flex">
        <BlindSpot className="h-[19px] w-[19px]" />
        <span className="sr-only">Blind spot</span>
      </span>
    );
  }
  if (concept.freshness === "due") {
    return (
      <span title="Time to go over it again" className="px-[7px] rounded bg-alert-soft">
        Due
      </span>
    );
  }
  if (concept.freshness === "fading") return <span className="text-ink-muted">Fading</span>;
  if (concept.mastery_level === "practicing" || concept.mastery_level === "exposed") {
    return <span className="text-ink-muted">{LEVELS[concept.mastery_level].label}</span>;
  }
  return null;
};
