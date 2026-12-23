import React, { useEffect, useState } from "react";
import { api } from "../api/client";
import { useAppStore } from "../stores/useAppStore";
import type { BlindSpot } from "../types/api";

/** Phase 3 Stage B (2.3): concepts the learner feels sure about but the evidence doesn't back. */
export const BlindSpotsCard: React.FC = () => {
  const { activeTopic, openCheck } = useAppStore();
  const [spots, setSpots] = useState<BlindSpot[] | null>(null);

  // activeTopic is replaced whenever mastery changes, so this stays current.
  useEffect(() => {
    if (!activeTopic) {
      setSpots(null);
      return;
    }
    let cancelled = false;
    api
      .listBlindSpots(activeTopic.id)
      .then((res) => !cancelled && setSpots(res))
      .catch(() => !cancelled && setSpots(null));
    return () => {
      cancelled = true;
    };
  }, [activeTopic]);

  if (!activeTopic || !spots) return null;

  return (
    <section className="space-y-4">
      <div>
        <h3 className="font-editorial text-xl font-semibold text-ink tracking-tight">
          Blind Spots
        </h3>
        <p className="text-xs text-ink-muted mt-0.5">
          {spots.length > 0
            ? `Concepts in ${activeTopic.title} you feel sure about, where the evidence is weaker.`
            : `None in ${activeTopic.title}. Concepts you rate 75% confident or higher appear here if labs and checks don't back that up.`}
        </p>
      </div>
      {spots.length > 0 && (
        <ul className="rounded-2xl bg-card border border-hairline shadow-sm divide-y divide-hairline">
          {spots.map((spot) => (
            <li key={spot.concept_id} className="flex items-start justify-between gap-4 p-4">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink">
                  {spot.title}{" "}
                  <span className="font-mono text-[11px] font-normal text-ink-muted">
                    {Math.round(spot.confidence_score * 100)}% confident
                  </span>
                </p>
                <ul className="mt-1 space-y-0.5 text-xs text-ink-muted">
                  {spot.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </div>
              <button
                type="button"
                onClick={() => openCheck(spot.concept_id)}
                className="shrink-0 px-3 py-1.5 rounded-xl text-xs font-medium bg-elevated hover:bg-sidebar text-ink border border-hairline transition-colors"
              >
                Test me
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
