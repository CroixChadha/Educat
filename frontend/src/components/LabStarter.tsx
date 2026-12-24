import React, { useEffect, useState } from "react";
import { Bug, FlaskConical, Loader2, Lock, Swords } from "./icons";
import { api } from "../api/client";
import { useAppStore } from "../stores/useAppStore";
import type { BossFight, LabKind, LabLanguage } from "../types/api";
import { LAB_LANGUAGES } from "../utils/format";

/** Phase 3 Stage C: pick a lab to have written, then watch it being written and checked. */
export const LabStarter: React.FC<{
  language: LabLanguage;
  onLanguageChange: (language: LabLanguage) => void;
  onWarmUp: () => void;
  warmUpBusy: boolean;
  /** Shown when there is already a lab to go back to. */
  onBack?: () => void;
}> = ({ language, onLanguageChange, onWarmUp, warmUpBusy, onBack }) => {
  const { activeTopic, activeConceptId, providers, labJob, startLab, cancelLab, dismissLabJob } =
    useAppStore();
  const labStarterKind = useAppStore((state) => state.labStarterKind);
  const [kind, setKind] = useState<LabKind>(labStarterKind);
  useEffect(() => setKind(labStarterKind), [labStarterKind]);
  const [writer, setWriter] = useState("");
  const [fights, setFights] = useState<BossFight[]>([]);

  const concept = activeTopic?.concepts.find((c) => c.id === activeConceptId);

  useEffect(() => {
    if (!activeTopic) return;
    let cancelled = false;
    api
      .listBossFights(activeTopic.id)
      .then((res) => !cancelled && setFights(res))
      .catch(() => !cancelled && setFights([]));
    return () => {
      cancelled = true;
    };
  }, [activeTopic]);

  const fight = fights.find((f) => concept && f.concept_ids.includes(concept.id));
  const selected: LabKind = kind === "boss" && !fight?.unlocked ? "concept" : kind;

  const options: {
    kind: LabKind;
    icon: React.ElementType;
    title: string;
    text: string;
    locked?: boolean;
  }[] = [
    {
      kind: "concept",
      icon: FlaskConical,
      title: "Lab for this concept",
      text: `Build a small piece of ${concept?.title ?? "this concept"} yourself, guided by tests.`,
    },
    {
      kind: "debug",
      icon: Bug,
      title: "Break my code",
      text: "A working project with one or two bugs planted in it. You get the symptom; find the cause.",
    },
  ];
  if (fight) {
    options.push({
      kind: "boss",
      icon: fight.unlocked ? Swords : Lock,
      title: `Boss fight: ${fight.title}${fight.won ? " (won)" : ""}`,
      text: fight.unlocked
        ? `One program that needs all ${fight.concept_ids.length} concepts in this module.`
        : `Pass a lab or a check on these first: ${fight.remaining.join(", ")}.`,
      locked: !fight.unlocked,
    });
  }

  const running = labJob && (labJob.status === "writing" || labJob.status === "checking");
  if (labJob && (running || labJob.status === "failed")) {
    const retrying = labJob.attempt > 1;
    return (
      <Panel>
        {running ? (
          <div role="status" aria-live="polite" className="space-y-3">
            <p className="flex items-center gap-2.5 text-sm font-semibold text-ink">
              <Loader2 className="h-4 w-4 animate-spin text-accent shrink-0" />
              {labJob.status === "checking"
                ? "Checking that the lab is fair…"
                : `${labJob.provider_name} is ${retrying ? "fixing" : "writing"} your lab…`}
            </p>
            <p className="text-xs text-ink-muted leading-relaxed">
              {retrying
                ? `Version ${labJob.attempt - 1} had a problem, so it wasn't shown to you. This is version ${labJob.attempt} of up to ${labJob.max_attempts}.`
                : "Before you see it, its hidden solution has to pass every test and the starter code has to fail. This can take a few minutes on a local model. You can keep studying; it won't be lost."}
            </p>
            <div className="flex items-center gap-2 pt-1">
              <button type="button" onClick={() => void cancelLab()} className={SECONDARY}>
                Cancel
              </button>
              {onBack && (
                <button type="button" onClick={onBack} className={SECONDARY}>
                  Back to my lab
                </button>
              )}
            </div>
          </div>
        ) : (
          <div role="alert" className="space-y-3">
            <p className="text-sm font-semibold text-ink">No lab this time</p>
            <p className="text-xs text-ink-muted leading-relaxed">{labJob.error}</p>
            {labJob.problem && (
              <details className="text-xs text-ink-muted">
                <summary className="cursor-pointer">What was wrong with the last version</summary>
                <pre className="mt-2 max-h-48 overflow-auto rounded-xl border border-hairline bg-canvas p-3 text-1xs font-mono whitespace-pre-wrap break-words">
                  {labJob.problem}
                </pre>
              </details>
            )}
            <button type="button" onClick={dismissLabJob} className={PRIMARY}>
              Choose again
            </button>
          </div>
        )}
      </Panel>
    );
  }

  return (
    <Panel>
      <h4 className="font-editorial text-lg font-semibold text-ink">
        Start a lab{concept ? ` on ${concept.title}` : ""}
      </h4>

      <fieldset className="mt-4 rounded-2xl border border-hairline bg-card divide-y divide-hairline overflow-hidden">
        <legend className="sr-only">Kind of lab</legend>
        {options.map((option) => {
          const Icon = option.icon;
          const isSelected = selected === option.kind;
          return (
            <label
              key={option.kind}
              className={`flex items-start gap-3 px-4 py-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-accent ${
                option.locked
                  ? "cursor-not-allowed"
                  : isSelected
                    ? "bg-pick-soft cursor-pointer"
                    : "hover:bg-elevated cursor-pointer"
              }`}
            >
              <input
                type="radio"
                name="lab-kind"
                className="sr-only"
                checked={isSelected}
                disabled={option.locked}
                onChange={() => setKind(option.kind)}
              />
              <Icon
                className={`h-4 w-4 mt-0.5 shrink-0 ${isSelected ? "text-accent" : "text-ink-muted"}`}
              />
              <span>
                <span
                  className={`block text-xs font-semibold ${option.locked ? "text-ink-muted" : "text-ink"}`}
                >
                  {option.title}
                </span>
                <span className="block mt-0.5 text-xs text-ink-muted leading-relaxed">
                  {option.text}
                </span>
              </span>
            </label>
          );
        })}
      </fieldset>

      <div className="mt-4 grid grid-cols-2 gap-3">
        <label className="text-xs text-ink-muted space-y-1">
          <span className="block">Language</span>
          <select
            value={language}
            onChange={(e) => onLanguageChange(e.target.value as LabLanguage)}
            className={SELECT}
          >
            {LAB_LANGUAGES.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-ink-muted space-y-1 min-w-0">
          <span className="block">Written by</span>
          <select value={writer} onChange={(e) => setWriter(e.target.value)} className={SELECT}>
            <option value="">Automatic (from Settings)</option>
            {providers
              .filter((p) => p.available)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </select>
        </label>
      </div>

      <div className="mt-5 flex items-center gap-3 flex-wrap">
        <button
          type="button"
          disabled={!concept}
          onClick={() =>
            concept &&
            void startLab({
              kind: selected,
              conceptId: concept.id,
              moduleId: fight?.module_id,
              language,
              provider: writer || undefined,
            })
          }
          className={PRIMARY}
        >
          {selected === "boss" ? "Start the boss fight" : "Write my lab"}
        </button>
        {onBack && (
          <button type="button" onClick={onBack} className={SECONDARY}>
            Back to my lab
          </button>
        )}
        <button
          type="button"
          disabled={!concept || warmUpBusy}
          onClick={onWarmUp}
          title="A general exercise on tidying a list of text. Ready at once, but it doesn't count toward mastery."
          className="text-xs text-ink-muted hover:text-ink underline underline-offset-2 disabled:opacity-50"
        >
          Just a quick warm-up
        </button>
      </div>
    </Panel>
  );
};

const PRIMARY =
  "btn-main px-4 py-2 text-xs font-semibold disabled:opacity-50";
const SECONDARY =
  "px-3.5 py-2 rounded-xl text-xs font-medium bg-card hover:bg-elevated text-ink border border-hairline transition-colors";
const SELECT =
  "w-full rounded-xl bg-card border border-hairline px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:border-accent";

const Panel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex-1 overflow-y-auto bg-canvas">
    <div className="min-h-full flex items-center justify-center p-6 lg:p-8">
      <div className="w-full max-w-lg">{children}</div>
    </div>
  </div>
);
