import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BlindSpot,
  Brain,
  Bug,
  Check,
  ChevronDown,
  ClipboardCheck,
  FlaskConical,
  Lightbulb,
  Loader2,
  Swords,
} from "../icons";
import { api } from "../../api/client";
import { useAppStore } from "../../stores/useAppStore";
import type {
  BlindSpot as BlindSpotInfo,
  Concept,
  MasteryEvent,
  MasteryLevel,
  TopicDetail,
} from "../../types/api";
import { orderConcepts } from "../../utils/concepts";
import { LEVELS, formatDay } from "../../utils/format";
import { PLACES, type Place } from "../../utils/topicMap";
import { usePopover } from "../../utils/usePopover";
import { Square } from "./ConceptMark";

const LEVEL_ORDER: MasteryLevel[] = ["unseen", "exposed", "practicing", "mastered"];
/** Setting a level by hand also says at least this much about how sure you feel. */
const SURE_AT: Record<MasteryLevel, number> = { unseen: 0, exposed: 0.3, practicing: 0.65, mastered: 0.95 };
const EVENTS_SHOWN = 4;

/** Everything about the picked concept, and the ways to work on it. */
export const ConceptPanel: React.FC<{
  topic: TopicDetail;
  concept: Concept;
  place: Place;
  places: Map<string, Place>;
  blindSpot?: BlindSpotInfo;
  onPick: (conceptId: string) => void;
}> = ({ topic, concept, place, places, blindSpot, onPick }) => {
  const { openCheck, openLabStarter, studyConcept } = useAppStore();
  const ordered = orderConcepts(topic);
  const index = ordered.findIndex((c) => c.id === concept.id);
  const neighbor = (step: 1 | -1) => ordered[index + step];

  const linked = (ids: string[]) => ordered.filter((c) => ids.includes(c.id));
  const buildsOn = linked(
    topic.edges.filter((e) => e.to_concept_id === concept.id).map((e) => e.from_concept_id)
  );
  const unlocks = linked(
    topic.edges.filter((e) => e.from_concept_id === concept.id).map((e) => e.to_concept_id)
  );

  return (
    <aside
      aria-label="Picked concept"
      className="w-[340px] max-[1180px]:w-[300px] shrink-0 overflow-y-auto px-[22px] max-[1180px]:px-[18px] pt-3 pb-[18px] flex flex-col gap-[13px] border-l border-hairline bg-canvas"
    >
      <div className="flex flex-col gap-1.5">
        <div className="-mr-2.5 flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-[15px] text-ink-muted">
            {topic.modules.find((m) => m.id === concept.module_id)?.title}
          </span>
          <span className="shrink-0 flex items-center">
            <Step label="Previous concept" to={neighbor(-1)} icon={ArrowLeft} onPick={onPick} />
            <span className="min-w-[30px] text-center font-mono text-[14px]">
              {index + 1}/{ordered.length}
            </span>
            <Step label="Next concept" to={neighbor(1)} icon={ArrowRight} onPick={onPick} />
          </span>
        </div>
        <h2 className="font-editorial text-[24px] font-[650] leading-[1.14] tracking-[-0.02em]">
          {concept.title}
        </h2>
        {concept.summary && <p className="text-[15.5px] leading-[1.48]">{concept.summary}</p>}
      </div>

      {blindSpot && (
        <p className="px-3.5 py-2.5 flex items-start gap-2.5 rounded-lg bg-sidebar text-[15px] leading-[1.45]">
          <BlindSpot className="h-[21px] w-[21px] shrink-0" />
          <span>
            Blind spot. You’re {Math.round(blindSpot.confidence_score * 100)}% sure.{" "}
            {blindSpot.reasons[0]}
          </span>
        </p>
      )}

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => void studyConcept(concept.id)}
          className="btn-main btn-lg col-span-2 justify-between"
        >
          {place === "learned" ? "Go over it" : place === "later" ? "Study it anyway" : "Study"}
          <ArrowRight className="h-[18px] w-[18px]" />
        </button>
        <button
          type="button"
          onClick={() => openCheck(concept.id)}
          className="btn-second btn-lg justify-center !px-2 max-[1180px]:!text-[15px] max-[1180px]:!gap-[7px]"
        >
          <ClipboardCheck className="h-5 w-5" />
          Test me
        </button>
        <button
          type="button"
          onClick={() => void openLabStarter(concept.id, "concept")}
          className="btn-second btn-lg justify-center !px-2 max-[1180px]:!text-[15px] max-[1180px]:!gap-[7px]"
        >
          <FlaskConical className="h-5 w-5" />
          Start a lab
        </button>
      </div>

      {/* Keyed, so a slider or menu in use never carries over to another concept */}
      <Standing key={concept.id} concept={concept} />

      <dl className="text-[15.5px]">
        <Links label="Builds on" none="Nothing, start here" {...{ concepts: buildsOn, places, onPick }} />
        <Links label="Unlocks" none="Nothing after this" {...{ concepts: unlocks, places, onPick }} />
      </dl>

      <Evidence key={`evidence-${concept.id}`} concept={concept} />
    </aside>
  );
};

const Step: React.FC<{
  label: string;
  to?: Concept;
  icon: React.ComponentType<{ className?: string }>;
  onPick: (conceptId: string) => void;
}> = ({ label, to, icon: Icon, onPick }) => (
  <button
    type="button"
    aria-label={label}
    title={to?.title ?? label}
    disabled={!to}
    onClick={() => to && onPick(to.id)}
    className="btn-icon grid place-items-center h-9 w-9 disabled:opacity-35"
  >
    <Icon className="h-[19px] w-[19px]" />
  </button>
);

/** What the evidence says, next to what the learner says. */
const Standing: React.FC<{ concept: Concept }> = ({ concept }) => {
  const updateConceptMastery = useAppStore((state) => state.updateConceptMastery);
  const { open, setOpen, ref } = usePopover();
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<number | null>(null);

  const shown = concept.evidence_level ?? "unseen";
  const shownSteps = LEVEL_ORDER.indexOf(shown);
  const sure = draft ?? Math.round(Math.min(1, Math.max(0, concept.confidence_score)) * 100);

  // Never disabled while saving: that would drop the keyboard out of the slider
  const saveSure = async () => {
    if (draft === null) return;
    await updateConceptMastery(concept.id, { confidence_score: draft / 100 });
    setDraft((latest) => (latest === draft ? null : latest));
  };

  const saveLevel = async (level: MasteryLevel) => {
    setOpen(false);
    if (level === concept.mastery_level) return;
    setSaving(true);
    await updateConceptMastery(concept.id, {
      mastery_level: level,
      confidence_score: Math.max(concept.confidence_score, SURE_AT[level]),
    });
    setSaving(false);
  };

  return (
    <div className="pt-3 flex flex-col gap-2.5 border-t border-hairline text-[15.5px]">
      <div className="flex flex-col gap-[7px]">
        <div className="flex items-center justify-between gap-3">
          <span>What you’ve shown</span>
          <strong className="font-semibold">{shownSteps > 0 ? LEVELS[shown].label : "Nothing yet"}</strong>
        </div>
        <div aria-hidden="true" className="flex gap-[3px]">
          {[1, 2, 3].map((step) => (
            <span
              key={step}
              className={`flex-1 h-[9px] rounded-[3px] ${step <= shownSteps ? LEVELS[shown].cell : "bg-ink/20"}`}
            />
          ))}
        </div>
      </div>

      <label className="flex flex-col gap-[3px]">
        <span className="flex items-center justify-between gap-3">
          How sure you feel
          <span className="font-mono text-[14.5px]">{sure}%</span>
        </span>
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={sure}
          onChange={(event) => setDraft(Number(event.target.value))}
          onPointerUp={() => void saveSure()}
          onKeyUp={() => void saveSure()}
          onBlur={() => void saveSure()}
          className="level-slider"
          style={{ "--at": `${sure}%` } as React.CSSProperties}
        />
      </label>

      <div ref={ref} className="relative flex items-center justify-between gap-2.5">
        <button
          type="button"
          aria-label={`Your level: ${LEVELS[concept.mastery_level].label}. Change it`}
          aria-expanded={open}
          disabled={saving}
          onClick={() => setOpen(!open)}
          className="btn-tool order-2 min-h-[38px]"
        >
          {saving ? (
            <Loader2 className="h-[15px] w-[15px]" />
          ) : (
            <Square className={LEVELS[concept.mastery_level].cell} />
          )}
          {LEVELS[concept.mastery_level].label}
          <ChevronDown className="h-4 w-4" />
        </button>
        <span className="order-1">Your level</span>
        {open && (
          <div className="drop-menu right-0 w-[230px]">
            {LEVEL_ORDER.map((level) => (
              <button
                key={level}
                type="button"
                aria-pressed={level === concept.mastery_level}
                onClick={() => void saveLevel(level)}
                className={`drop-item ${level === concept.mastery_level ? "bg-pick hover:!bg-pick" : ""}`}
              >
                <Square className={LEVELS[level].cell} />
                {LEVELS[level].label}
              </button>
            ))}
          </div>
        )}
      </div>
      {concept.mastery_source === "self" && (
        <p className="text-[14.5px] leading-[1.45] text-ink-muted">
          You set this level yourself. It doesn’t count as evidence.
        </p>
      )}
    </div>
  );
};

const Links: React.FC<{
  label: string;
  none: string;
  concepts: Concept[];
  places: Map<string, Place>;
  onPick: (conceptId: string) => void;
}> = ({ label, none, concepts, places, onPick }) => (
  <div className="py-1 flex gap-3 border-t border-hairline">
    <dt className="w-[74px] shrink-0 min-h-[34px] flex items-center text-ink-muted">{label}</dt>
    <dd className="min-w-0 flex-1 flex flex-col">
      {concepts.map((c) => {
        const { label: standing, square } = PLACES[places.get(c.id) ?? "later"];
        return (
          <button
            key={c.id}
            type="button"
            title={standing}
            onClick={() => onPick(c.id)}
            className="btn-icon min-h-[34px] px-2 py-1 flex items-center gap-2 text-left font-[550] leading-tight"
          >
            <Square className={square} />
            <span className="min-w-0">
              {c.title}
              <span className="sr-only">, {standing}</span>
            </span>
          </button>
        );
      })}
      {concepts.length === 0 && (
        <span className="min-h-[34px] px-2 flex items-center text-ink-muted">{none}</span>
      )}
    </dd>
  </div>
);

/** The labs, checks and cards behind a level, newest first. */
const Evidence: React.FC<{ concept: Concept }> = ({ concept }) => {
  const [events, setEvents] = useState<MasteryEvent[] | "failed" | null>(null);
  const [all, setAll] = useState(false);

  // The concept is replaced whenever its evidence changes, so this stays current
  useEffect(() => {
    let cancelled = false;
    api
      .listEvidence(concept.id)
      // A level set by hand is not evidence; the note under "Your level" covers it
      .then((list) => !cancelled && setEvents(list.filter((e) => e.source !== "self_assessed")))
      .catch(() => !cancelled && setEvents("failed"));
    return () => {
      cancelled = true;
    };
  }, [concept]);

  const list = Array.isArray(events) ? events : [];
  return (
    <section className="pt-[11px] flex flex-col gap-[5px] border-t border-hairline">
      <h3 className="text-[16px] font-[650]">Evidence</h3>
      {events === "failed" && (
        <p className="text-[15px] leading-[1.45] text-ink-muted">Couldn’t load the evidence.</p>
      )}
      {Array.isArray(events) && list.length === 0 && (
        <p className="text-[15px] leading-[1.45] text-ink-muted">
          Nothing yet. Passing a lab or a check adds it here.
        </p>
      )}
      <ul>
        {(all ? list : list.slice(0, EVENTS_SHOWN)).map((event) => {
          const { icon: Icon, text } = describe(event);
          return (
            <li key={event.id} className="min-h-8 py-0.5 flex items-center gap-2.5 text-[15px] leading-tight">
              <Icon className="h-[19px] w-[19px] shrink-0" />
              <span className="flex-1 min-w-0">{text}</span>
              <span className="shrink-0 text-[14.5px] text-ink-muted">{formatDay(event.created_at)}</span>
            </li>
          );
        })}
      </ul>
      {list.length > EVENTS_SHOWN && (
        <button type="button" onClick={() => setAll(!all)} className="btn-tool self-start mt-1 min-h-[38px]">
          {all ? "Show fewer" : `Show all ${list.length}`}
        </button>
      )}
    </section>
  );
};

function describe({ source, outcome, score, detail }: MasteryEvent): {
  icon: React.ComponentType<{ className?: string }>;
  text: string;
} {
  const percent = score === null ? "" : `, ${Math.round(score * 100)}%`;
  const hints = detail.hints_used ?? 0;
  switch (source) {
    case "lab_pass": {
      const help = hints === 0 ? "no hints" : hints === 1 ? "1 hint" : `${hints} hints`;
      if (detail.kind === "boss") return { icon: Swords, text: `Boss fight won, ${help}` };
      if (detail.kind === "debug") return { icon: Bug, text: `Broken code fixed, ${help}` };
      if (detail.kind === "template") return { icon: FlaskConical, text: `Warm-up lab passed, ${help}` };
      return { icon: FlaskConical, text: `Lab passed, ${help}` };
    }
    case "lab_fail":
      return { icon: FlaskConical, text: "Lab tests failed" };
    case "hint_used":
      return { icon: Lightbulb, text: detail.level ? `Used hint ${detail.level}` : "Used a hint" };
    case "check":
      return {
        icon: ClipboardCheck,
        text: `${outcome === "positive" ? "Check passed" : "Check not passed"}${percent}`,
      };
    case "recall": {
      const result =
        outcome === "positive" ? "Card recalled" : outcome === "negative" ? "Card missed" : "Card partly recalled";
      return { icon: Brain, text: `${result}${percent}` };
    }
    case "misconception_logged":
      return { icon: AlertTriangle, text: detail.reopened_by_trap ? "A mistake came back" : "Mistake noted" };
    case "misconception_resolved":
      return { icon: Check, text: "Mistake cleared up" };
    default:
      return { icon: Check, text: "Level set by hand" };
  }
}
