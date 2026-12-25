import React, { useEffect, useState } from "react";
import { api } from "../api/client";
import { useAppStore } from "../stores/useAppStore";
import type { PrerequisiteStatus } from "../types/api";

/** Phase 3 Stage B (2.4): warns about weak prerequisites. Suggests, never blocks. */
export const PrerequisiteBanner: React.FC = () => {
  const { activeTopic, activeConceptId, openCheck } = useAppStore();
  const [status, setStatus] = useState<PrerequisiteStatus | null>(null);
  const [dismissed, setDismissed] = useState<string[]>([]);

  useEffect(() => {
    if (!activeConceptId) {
      setStatus(null);
      return;
    }
    let cancelled = false;
    api
      .getPrerequisiteStatus(activeConceptId)
      .then((res) => !cancelled && setStatus(res))
      .catch(() => !cancelled && setStatus(null));
    return () => {
      cancelled = true;
    };
  }, [activeTopic, activeConceptId]);

  if (!status || status.concept_id !== activeConceptId || status.weak_count === 0) return null;
  if (dismissed.includes(status.concept_id)) return null;
  const weak = status.prerequisites.filter((p) => p.weak);

  return (
    <div className="shrink-0 py-2 pl-3.5 pr-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-check-soft text-[15px] leading-snug">
      <p className="flex-[1_1_200px]">
        {weak.length === 1 ? (
          <>
            This builds on <strong className="font-[650]">{weak[0].title}</strong>, which still looks shaky.
          </>
        ) : (
          "This builds on concepts that still look shaky. Check one first?"
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {weak.map((p) => (
          <button
            key={p.concept_id}
            type="button"
            title={p.reason ?? undefined}
            onClick={() => openCheck(p.concept_id, "prereq")}
            className="btn-tool min-h-[38px] bg-canvas text-left"
          >
            {weak.length === 1 ? "Check it first" : p.title}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setDismissed((prev) => [...prev, status.concept_id])}
          className="btn-icon min-h-[38px] px-2 text-[15px] font-semibold"
        >
          Go on anyway
        </button>
      </div>
    </div>
  );
};
