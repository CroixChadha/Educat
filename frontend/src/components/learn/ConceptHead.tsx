import React from "react";
import {
  Brain,
  ChevronDown,
  ClipboardCheck,
  Layers,
  MessageSquarePlus,
  MoreHorizontal,
} from "../icons";
import { MasteryHint } from "../MasteryHint";
import { Segments } from "../Segments";
import { Square } from "../topics/ConceptMark";
import { useAppStore } from "../../stores/useAppStore";
import type { Concept, TopicDetail, TutorMode } from "../../types/api";
import { orderConcepts } from "../../utils/concepts";
import { LEVELS, TUTOR_MODE_META } from "../../utils/format";
import { usePopover } from "../../utils/usePopover";

const MODES: TutorMode[] = ["explain", "socratic", "feynman", "lab_coach"];

/** Above the chat: which concept this is, how the tutor teaches, and a few tools. */
export const ConceptHead: React.FC<{
  topic: TopicDetail;
  concept: Concept | null;
  highContext: boolean;
  highContextBusy: boolean;
  onSelectConcept: (conceptId: string) => void;
  onToggleHighContext: () => void;
  onSuggestCards: () => void;
  onNewChat: () => void;
}> = ({
  topic,
  concept,
  highContext,
  highContextBusy,
  onSelectConcept,
  onToggleHighContext,
  onSuggestCards,
  onNewChat,
}) => {
  const { tutorMode, openCheck, setTutorMode } = useAppStore();
  const concepts = usePopover();
  const more = usePopover();

  const tools = [
    {
      label: "High context",
      title: highContext
        ? "On: the tutor gets the whole chat, your notes for this topic and the lab files"
        : "Send the whole chat, your notes for this topic and the lab files with each message",
      icon: Layers,
      onClick: onToggleHighContext,
      pressed: highContext,
      disabled: highContextBusy,
    },
    {
      label: "Suggest cards",
      title: "Draft recall cards from what you just studied",
      icon: Brain,
      onClick: onSuggestCards,
      disabled: !concept,
    },
    {
      label: "New chat",
      title: "Start over with an empty chat on this concept",
      icon: MessageSquarePlus,
      onClick: onNewChat,
    },
  ];

  return (
    <div className="relative z-20 shrink-0 px-6 max-[1180px]:px-4 py-3 flex flex-col gap-2.5 border-b border-hairline">
      <div className="flex items-center gap-1.5">
        <div ref={concepts.ref} className="relative min-w-0 -ml-2.5 mr-auto">
          <button
            type="button"
            title="Switch concept"
            aria-expanded={concepts.open}
            onClick={() => concepts.setOpen(!concepts.open)}
            className="btn-icon max-w-full min-h-[46px] px-2.5 flex items-center gap-2.5 text-left"
          >
            <span className="min-w-0 font-editorial text-[25px] max-[1180px]:text-[21px] font-[650] leading-[1.1] tracking-[-0.022em] line-clamp-2">
              {concept?.title ?? topic.title}
            </span>
            <ChevronDown className="h-5 w-5 shrink-0" />
          </button>
          {concepts.open && (
            <div className="drop-menu left-0 w-[330px] max-h-[60vh] overflow-y-auto">
              {orderConcepts(topic).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  aria-current={c.id === concept?.id ? "true" : undefined}
                  onClick={() => {
                    concepts.setOpen(false);
                    if (c.id !== concept?.id) onSelectConcept(c.id);
                  }}
                  className={`drop-item ${c.id === concept?.id ? "bg-pick hover:!bg-pick" : ""}`}
                >
                  <Square className={LEVELS[c.mastery_level].cell} />
                  <span className="min-w-0">
                    {c.title}
                    <span className="sr-only">, {LEVELS[c.mastery_level].label}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        {concept && (
          <button
            type="button"
            onClick={() => openCheck(concept.id)}
            title="Answer three short questions on this concept. The result counts as evidence."
            className="btn-second btn-lg shrink-0 !min-h-[42px] !px-3 !pt-[7px] !pb-2.5"
          >
            <ClipboardCheck className="h-[19px] w-[19px]" />
            Test me
          </button>
        )}
        {/* In a low window the row of tools folds into this menu */}
        <div ref={more.ref} className="relative hidden [@media(max-height:760px)]:block">
          <button
            type="button"
            aria-label="More"
            title="More"
            aria-expanded={more.open}
            onClick={() => more.setOpen(!more.open)}
            className="btn-icon grid place-items-center h-10 w-10"
          >
            <MoreHorizontal className="h-[22px] w-[22px]" />
          </button>
          {more.open && (
            <div className="drop-menu right-0 w-[230px]">
              {tools.map(({ label, title, icon: Icon, onClick, pressed, disabled }) => (
                <button
                  key={label}
                  type="button"
                  title={title}
                  aria-pressed={pressed}
                  disabled={disabled}
                  onClick={() => {
                    more.setOpen(false);
                    onClick();
                  }}
                  className={`drop-item disabled:opacity-50 ${pressed ? "bg-pick hover:!bg-pick" : ""}`}
                >
                  <Icon className="h-5 w-5 shrink-0" />
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div data-tour="tutor-modes" title={TUTOR_MODE_META[tutorMode].shortDesc}>
          <Segments
            label="How your tutor teaches"
            options={MODES.map((id) => ({ id, name: TUTOR_MODE_META[id].label }))}
            value={tutorMode}
            onChange={setTutorMode}
          />
        </div>
        {concept && <MasteryHint concept={concept} />}
      </div>

      <div className="flex flex-wrap gap-2 [@media(max-height:760px)]:hidden">
        {tools.map(({ label, title, icon: Icon, onClick, pressed, disabled }) => (
          <button
            key={label}
            type="button"
            title={title}
            aria-pressed={pressed}
            disabled={disabled}
            onClick={onClick}
            className="btn-tool disabled:opacity-50"
          >
            <Icon className="h-[18px] w-[18px]" />
            {label}
          </button>
        ))}
      </div>
    </div>
  );
};
