import React, { useEffect, useMemo, useRef } from "react";
import { ArrowLeft, ArrowRight, Check, Maximize2 } from "lucide-react";

export interface RoadmapModuleNavItem {
  id: string;
  title: string;
  orderIndex: number;
  conceptCount: number;
  masteredCount: number;
  firstConceptId: string | null;
}

export interface RoadmapNavigatorProps {
  modules: RoadmapModuleNavItem[];
  activeModuleId: string | null;
  currentConceptIndex: number; // 0-based index, or -1 if none
  totalConcepts: number;
  currentConceptTitle: string | null;
  onJumpToModule: (moduleId: string) => void;
  onPrevConcept: () => void;
  onNextConcept: () => void;
  onFitAll: () => void;
}

function formatStageTitle(title: string, stageNumber: number): string {
  const trimmed = title.trim();
  if (!trimmed) {
    return `${stageNumber}. Stage ${stageNumber}`;
  }
  if (/^\d+[.)]\s+/.test(trimmed)) {
    return trimmed;
  }
  return `${stageNumber}. ${trimmed}`;
}

export const RoadmapNavigator: React.FC<RoadmapNavigatorProps> = ({
  modules,
  activeModuleId,
  currentConceptIndex,
  totalConcepts,
  currentConceptTitle,
  onJumpToModule,
  onPrevConcept,
  onNextConcept,
  onFitAll,
}) => {
  const pillRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const sortedModules = useMemo(
    () => [...modules].sort((a, b) => a.orderIndex - b.orderIndex),
    [modules],
  );

  useEffect(() => {
    if (!activeModuleId) return;
    const activePill = pillRefs.current[activeModuleId];
    if (activePill && typeof activePill.scrollIntoView === "function") {
      activePill.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
        inline: "nearest",
      });
    }
  }, [activeModuleId]);

  const hasConcepts = totalConcepts > 0;
  const prevDisabled = !hasConcepts || currentConceptIndex <= 0;
  const nextDisabled = !hasConcepts || currentConceptIndex >= totalConcepts - 1;

  const counterLabel = !hasConcepts
    ? "0 / 0"
    : currentConceptIndex >= 0
      ? `${Math.min(currentConceptIndex + 1, totalConcepts)} / ${totalConcepts}`
      : `— / ${totalConcepts}`;

  return (
    <nav
      aria-label="Roadmap navigation"
      data-tour="roadmap-navigator"
      className="pointer-events-auto inline-flex flex-wrap sm:flex-nowrap items-center gap-2 max-w-full px-2.5 py-2 bg-card/95 backdrop-blur-md border border-hairline rounded-2xl shadow-md"
    >
      {/* Stage / Module Jump Pills */}
      {sortedModules.length > 0 && (
        <>
          <div
            role="group"
            aria-label="Roadmap stages"
            className="flex items-center gap-1.5 overflow-x-auto max-w-[min(52vw,540px)] py-0.5 pr-0.5"
          >
            {sortedModules.map((mod, idx) => {
              const isActive = activeModuleId === mod.id;
              const isComplete =
                mod.conceptCount > 0 && mod.masteredCount >= mod.conceptCount;
              const stageLabel = formatStageTitle(mod.title, idx + 1);

              return (
                <button
                  key={mod.id}
                  ref={(el) => {
                    pillRefs.current[mod.id] = el;
                  }}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => onJumpToModule(mod.id)}
                  title={`Jump to ${stageLabel} (${mod.masteredCount} of ${mod.conceptCount} mastered)`}
                  className={`group shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${
                    isActive
                      ? "bg-accent text-accent-fg shadow-sm"
                      : "bg-sidebar/80 hover:bg-elevated text-ink-muted hover:text-ink border border-hairline/80"
                  }`}
                >
                  {isComplete && (
                    <span
                      aria-label="Stage mastered"
                      className={`inline-flex items-center justify-center h-3.5 w-3.5 rounded-full shrink-0 ${
                        isActive
                          ? "bg-emerald-300/25 text-emerald-100 ring-1 ring-emerald-200/60"
                          : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/35"
                      }`}
                    >
                      <Check className="h-2.5 w-2.5 stroke-[3]" />
                    </span>
                  )}

                  <span className="max-w-[152px] truncate">{stageLabel}</span>

                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono tabular-nums leading-none ${
                      isActive
                        ? "bg-accent-fg/15 text-accent-fg"
                        : isComplete
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : "bg-card/90 text-ink-faint group-hover:text-ink-muted border border-hairline/70"
                    }`}
                  >
                    {mod.masteredCount}/{mod.conceptCount}
                  </span>
                </button>
              );
            })}
          </div>

          <div
            className="hidden sm:block h-6 w-px bg-hairline shrink-0"
            aria-hidden="true"
          />
        </>
      )}

      {/* Concept Prev / Next Stepper + Current Focus Indicator */}
      <div
        role="group"
        aria-label="Concept stepper"
        className="flex items-center gap-1 px-1 py-0.5 rounded-xl bg-sidebar/80 border border-hairline/80 shrink-0"
      >
        <button
          type="button"
          onClick={onPrevConcept}
          disabled={prevDisabled}
          aria-label="Previous concept"
          title="Focus previous concept"
          className="inline-flex items-center justify-center h-7 w-7 rounded-lg text-ink-muted hover:text-ink hover:bg-elevated disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-ink-muted disabled:cursor-not-allowed transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
        </button>

        <div
          title={
            currentConceptTitle
              ? `${counterLabel} — ${currentConceptTitle}`
              : `Concept ${counterLabel}`
          }
          className="flex items-center gap-2 px-1.5 min-w-0 max-w-[190px]"
        >
          <span className="text-[11px] font-mono tabular-nums font-medium text-ink shrink-0">
            {counterLabel}
          </span>
          {currentConceptTitle && (
            <>
              <span
                className="h-3 w-px bg-hairline shrink-0"
                aria-hidden="true"
              />
              <span className="font-editorial text-xs text-ink-muted truncate">
                {currentConceptTitle}
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={onNextConcept}
          disabled={nextDisabled}
          aria-label="Next concept"
          title="Focus next concept"
          className="inline-flex items-center justify-center h-7 w-7 rounded-lg text-ink-muted hover:text-ink hover:bg-elevated disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-ink-muted disabled:cursor-not-allowed transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
        >
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      <div
        className="hidden sm:block h-6 w-px bg-hairline shrink-0"
        aria-hidden="true"
      />

      {/* Full Map / Fit All Button */}
      <button
        type="button"
        onClick={onFitAll}
        title="Zoom out to fit the full roadmap"
        className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium bg-sidebar/80 hover:bg-elevated border border-hairline/80 text-ink-muted hover:text-ink transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
      >
        <Maximize2 className="h-3.5 w-3.5 text-accent shrink-0" />
        <span>Full Map</span>
      </button>
    </nav>
  );
};

export default RoadmapNavigator;
