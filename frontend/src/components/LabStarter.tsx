import React, { useEffect, useState } from "react";
import { ArrowRight, Bug, ChevronDown, FlaskConical, Loader2, Lock, Swords } from "./icons";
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
      text: "Build a small piece of it yourself, guided by tests.",
    },
    {
      kind: "debug",
      icon: Bug,
      title: "Break my code",
      text: "A working project with a bug or two hidden in it. You see what goes wrong; find the cause.",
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
          <div role="status" aria-live="polite" className="flex flex-col gap-4">
            <h2 className={TITLE}>
              {labJob.status === "checking"
                ? "Checking that the lab is fair"
                : `${labJob.provider_name} is ${retrying ? "fixing" : "writing"} your lab`}
            </h2>
            <Loader2 className="h-9 w-9" />
            <p className={TEXT}>
              {retrying
                ? `Version ${labJob.attempt - 1} had a problem, so it wasn’t shown to you. This is version ${labJob.attempt} of up to ${labJob.max_attempts}.`
                : "Before you see it, its hidden solution has to pass every test and the starter code has to fail. This can take a few minutes on a local model. You can keep studying; it won’t be lost."}
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <button type="button" onClick={() => void cancelLab()} className="btn-second btn-lg">
                Cancel
              </button>
              {onBack && (
                <button type="button" onClick={onBack} className={PLAIN}>
                  Back to my lab
                </button>
              )}
            </div>
          </div>
        ) : (
          <div role="alert" className="flex flex-col gap-4">
            <h2 className={TITLE}>No lab this time</h2>
            <p className={TEXT}>{labJob.error}</p>
            {labJob.problem && (
              <details className="text-[15px]">
                <summary className="cursor-pointer font-semibold">What was wrong with the last version</summary>
                <pre className="mt-2 max-h-48 overflow-auto rounded-lg border border-hairline bg-canvas p-3 text-[14px] font-mono whitespace-pre-wrap break-words">
                  {labJob.problem}
                </pre>
              </details>
            )}
            <button type="button" onClick={dismissLabJob} className="btn-main btn-lg self-start">
              Choose again
            </button>
          </div>
        )}
      </Panel>
    );
  }

  return (
    <Panel>
      <div className="flex flex-col gap-1.5">
        <h2 className={TITLE}>Start a lab</h2>
        <p className={TEXT}>
          Your model writes it for {concept ? concept.title : "this concept"}. The app checks that it’s fair
          before you see it.
        </p>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Kind of lab</legend>
        {options.map(({ kind: id, icon: Icon, title, text, locked }) => (
          <label
            key={id}
            className={`lab-choice ${locked ? "cursor-not-allowed border-dashed" : "cursor-pointer"} ${
              selected === id ? "bg-pick !border-ink/60" : locked ? "" : "bg-canvas hover:border-ink/60"
            }`}
          >
            <input
              type="radio"
              name="lab-kind"
              className="sr-only"
              checked={selected === id}
              disabled={locked}
              onChange={() => setKind(id)}
            />
            <Icon className="h-[26px] w-[26px] shrink-0" />
            <span className="flex flex-col gap-0.5">
              <span className="text-[16.5px] font-[650] leading-snug">{title}</span>
              <span className="text-[15px] leading-snug">{text}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <div className="grid grid-cols-2 gap-3">
        <Pick label="Language" value={language} onChange={(value) => onLanguageChange(value as LabLanguage)}>
          {LAB_LANGUAGES.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </Pick>
        <Pick label="Written by" value={writer} onChange={setWriter}>
          <option value="">Automatic</option>
          {providers
            .filter((p) => p.available)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </Pick>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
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
          className="btn-main btn-lg disabled:opacity-50"
        >
          {selected === "boss" ? "Start the boss fight" : "Write my lab"}
          <ArrowRight className="h-[18px] w-[18px]" />
        </button>
        {onBack && (
          <button type="button" onClick={onBack} className="btn-second btn-lg">
            Back to my lab
          </button>
        )}
        <button
          type="button"
          disabled={!concept || warmUpBusy}
          onClick={onWarmUp}
          title="A general exercise on tidying a list of text. Ready at once, but it doesn’t count toward Learned."
          className={PLAIN}
        >
          Quick warm-up
        </button>
      </div>
    </Panel>
  );
};

const TITLE = "font-editorial text-[27px] font-[650] leading-[1.12] tracking-[-0.022em]";
const TEXT = "text-[16px] leading-normal";
const PLAIN = "btn-icon min-h-[46px] px-3 text-[16px] font-semibold disabled:opacity-50";

const Pick: React.FC<{
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}> = ({ label, value, onChange, children }) => (
  <label className="min-w-0 flex flex-col gap-1.5 text-[15px] font-semibold">
    {label}
    <span className="relative flex items-center">
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="field appearance-none pr-9 font-normal truncate"
      >
        {children}
      </select>
      <ChevronDown className="absolute right-3 h-[17px] w-[17px] pointer-events-none" />
    </span>
  </label>
);

const Panel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div data-tour="lab-head" className="flex-1 min-h-0 overflow-y-auto flex bg-sidebar">
    <div className="m-auto w-full max-w-[560px] px-7 max-[1180px]:px-5 py-6 flex flex-col gap-[17px]">
      {children}
    </div>
  </div>
);
