import React from "react";
import { AlertTriangle, ArrowRight, Bug, Check, FlaskConical, NotePage, Swords } from "../icons";
import { useAppStore } from "../../stores/useAppStore";
import type { BossFight, Exercise, ExerciseStatus } from "../../types/api";
import { formatDay } from "../../utils/format";

type IconType = React.ComponentType<{ className?: string }>;

const LAB_STATUS: Record<ExerciseStatus, string> = {
  not_started: "Not started",
  in_progress: "Started",
  passed: "Passed",
};
const LAB_ICONS: Record<string, IconType> = { boss: Swords, debug: Bug };

/** Along the bottom: the labs, notes and mistakes of the whole topic. */
export const TopicShelf: React.FC<{
  labs: Exercise[] | null;
  fights: BossFight[];
  onFight: (fight: BossFight) => void;
}> = ({ labs, fights, onFight }) => {
  const { misconceptions, notes, openLab, setActiveConceptId, setActiveView } = useAppStore();
  const openNotes = (conceptId?: string) => {
    if (conceptId) setActiveConceptId(conceptId);
    setActiveView("notes");
  };
  const ready = fights.filter((f) => f.unlocked && !f.won);
  // Still open first, each half newest first
  const mistakes = [...misconceptions].sort(
    (a, b) => Number(a.resolved) - Number(b.resolved) || b.created_at.localeCompare(a.created_at)
  );

  return (
    <div className="shrink-0 flex border-t border-hairline bg-canvas divide-x divide-hairline">
      <Shelf title="Labs" none={labs && ready.length === 0 && labs.length === 0 && "No labs yet. Pick a concept and start one."}>
        {ready.map((fight) => (
          <Row
            key={fight.module_id}
            icon={Swords}
            text={`Boss fight: ${fight.title}`}
            end="Ready"
            onClick={() => onFight(fight)}
          />
        ))}
        {labs?.map((lab) => (
          <Row
            key={lab.id}
            icon={LAB_ICONS[lab.kind ?? ""] ?? FlaskConical}
            text={lab.title}
            end={LAB_STATUS[lab.status]}
            onClick={() => void openLab(lab)}
          />
        ))}
      </Shelf>
      <Shelf title="Notes" onOpen={() => openNotes()} none={notes.length === 0 && "Nothing written yet."}>
        {[...notes]
          .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
          .map((note) => (
            <Row
              key={note.id}
              icon={NotePage}
              text={note.title}
              end={formatDay(note.updated_at)}
              onClick={() => openNotes(note.concept_id)}
            />
          ))}
      </Shelf>
      <Shelf title="Mistakes to watch" none={mistakes.length === 0 && "None noted yet."}>
        {mistakes.map((mistake) => (
          <Row
            key={mistake.id}
            icon={mistake.resolved ? Check : AlertTriangle}
            text={mistake.description}
            end={mistake.resolved ? "Fixed" : "Open"}
            onClick={() => openNotes(mistake.concept_id)}
          />
        ))}
      </Shelf>
    </div>
  );
};

/** Three rows show, two in a low window. The rest scroll. */
const Shelf: React.FC<{
  title: string;
  onOpen?: () => void;
  none: string | false | null;
  children: React.ReactNode;
}> = ({ title, onOpen, none, children }) => (
  <section className="flex-1 min-w-0 px-[22px] first:pl-7 max-[1180px]:!px-3.5 pt-3.5 pb-2.5 flex flex-col gap-2">
    <h2 className="text-[17.5px] font-[650] leading-tight">
      {onOpen ? (
        <button type="button" onClick={onOpen} className="group flex items-center gap-[7px]">
          {title}
          <ArrowRight className="h-[17px] w-[17px] transition-transform duration-200 group-hover:translate-x-[4px]" />
        </button>
      ) : (
        title
      )}
    </h2>
    <div className="h-[121px] [@media(max-height:760px)]:h-[81px] overflow-y-auto border-t border-hairline divide-y divide-hairline">
      {none ? <p className="pt-2.5 text-[15px] leading-snug text-ink-muted">{none}</p> : children}
    </div>
  </section>
);

const Row: React.FC<{ icon: IconType; text: string; end: string; onClick: () => void }> = ({
  icon: Icon,
  text,
  end,
  onClick,
}) => (
  <button
    type="button"
    title={`${text} (${end})`}
    onClick={onClick}
    className="w-full h-10 pr-1.5 flex items-center gap-[11px] text-left text-[15.5px] hover:bg-sidebar transition-colors"
  >
    <Icon className="h-5 w-5 shrink-0" />
    <span className="flex-1 min-w-0 truncate">{text}</span>
    <span className="shrink-0 text-[14.5px] text-ink-muted max-[1180px]:sr-only">{end}</span>
  </button>
);
