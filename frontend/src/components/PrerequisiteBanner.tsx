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
    <div className="shrink-0 px-5 py-2.5 border-b border-hairline bg-amber-500/10 flex items-center justify-between gap-4 flex-wrap">
      <div className="flex items-center gap-2 flex-wrap text-xs text-ink">
        <span>This builds on concepts that still look shaky. Check one first?</span>
        {weak.map((p) => (
          <button
            key={p.concept_id}
            type="button"
            title={p.reason ?? undefined}
            onClick={() => openCheck(p.concept_id, "prereq")}
            className="px-2.5 py-1 rounded-lg bg-card hover:bg-elevated border border-hairline font-medium text-accent transition-colors"
          >
            {p.title}
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={() => setDismissed((prev) => [...prev, status.concept_id])}
        className="text-xs text-ink-muted hover:text-ink transition-colors"
      >
        Continue anyway
      </button>
    </div>
  );
};
