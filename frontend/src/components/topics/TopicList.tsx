import React from "react";
import type { TopicDetail } from "../../types/api";
import { groupByModule, type Place } from "../../utils/topicMap";
import { ConceptNote, PlaceLabel } from "./ConceptMark";

/** Every concept in the topic, module by module. */
export const TopicList: React.FC<{
  topic: TopicDetail;
  places: Map<string, Place>;
  blindSpots: Set<string>;
  filter: Place | null;
  pickedId: string | null;
  onPick: (conceptId: string) => void;
}> = ({ topic, places, blindSpots, filter, pickedId, onPick }) => (
  <div className="flex-1 min-h-0 overflow-y-auto px-7 max-[1180px]:px-5 pt-1 pb-4 flex flex-col gap-3">
    {groupByModule(topic).map(({ module, concepts }) => (
      <section key={module.id} className="flex flex-col">
        <div className="min-h-10 flex items-center justify-between gap-4">
          <h2 className="text-[16.5px] font-[650] leading-tight">{module.title}</h2>
          <span className="shrink-0 text-[14.5px] text-ink-muted">
            {concepts.filter((c) => c.mastery_level === "mastered").length} of {concepts.length}
          </span>
        </div>
        {concepts.map((concept) => {
          const place = places.get(concept.id) ?? "later";
          return (
            <button
              key={concept.id}
              type="button"
              aria-pressed={concept.id === pickedId}
              onClick={() => onPick(concept.id)}
              className={`list-row ${filter && filter !== place ? "opacity-30" : ""}`}
            >
              <span className="flex-1 min-w-0 font-semibold">{concept.title}</span>
              <span className="w-[84px] shrink-0 flex justify-end text-[14px]">
                <ConceptNote concept={concept} blindSpot={blindSpots.has(concept.id)} />
              </span>
              <span className="w-[88px] shrink-0">
                <PlaceLabel place={place} />
              </span>
            </button>
          );
        })}
      </section>
    ))}
  </div>
);
