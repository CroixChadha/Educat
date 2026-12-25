import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minus, Plus, Swords } from "../icons";
import type { BossFight, Module, TopicDetail } from "../../types/api";
import { BOX, layOutMap, type Place } from "../../utils/topicMap";
import { ConceptNote, PlaceLabel } from "./ConceptMark";

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 1.4;
const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

/** The topic as columns, one per module, with a line for everything that builds on something. */
export const TopicMap: React.FC<{
  topic: TopicDetail;
  places: Map<string, Place>;
  blindSpots: Set<string>;
  fights: BossFight[];
  filter: Place | null;
  pickedId: string | null;
  onPick: (conceptId: string) => void;
  onFight: (fight: BossFight) => void;
}> = ({ topic, places, blindSpots, fights, filter, pickedId, onPick, onFight }) => {
  const layout = useMemo(() => layOutMap(topic), [topic]);
  const [zoom, setZoom] = useState(1);
  const scroller = useRef<HTMLDivElement>(null);
  const shownTopic = useRef<string | null>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  // Keep the picked concept in view: in the middle on opening, then only as far as needed
  useEffect(() => {
    const box = pickedId && document.getElementById(`map-${pickedId}`);
    if (!box) return;
    const opening = shownTopic.current !== topic.id;
    shownTopic.current = topic.id;
    const still = opening || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.scrollIntoView({
      block: "nearest",
      inline: opening ? "center" : "nearest",
      behavior: still ? "auto" : "smooth",
    });
  }, [pickedId, topic.id]);

  // Pinching on a trackpad arrives as a wheel event with Ctrl held
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      setZoom((z) => clampZoom(z * Math.exp(-event.deltaY / 200)));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  const showAll = useCallback(() => {
    const element = scroller.current;
    if (!element) return;
    setZoom(
      clampZoom(
        Math.min(
          1,
          (element.clientWidth - 56) / layout.width,
          (element.clientHeight - 28) / layout.height
        )
      )
    );
  }, [layout]);

  return (
    <div className="relative flex-1 min-h-0">
      <div
        ref={scroller}
        className="h-full overflow-auto flex px-7 max-[1180px]:px-5 pt-1 pb-6 no-scrollbar"
        onPointerDown={(event) => {
          if (event.button !== 0 || (event.target as Element).closest("button")) return;
          const { scrollLeft: left, scrollTop: top } = event.currentTarget;
          drag.current = { x: event.clientX, y: event.clientY, left, top };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (!drag.current) return;
          event.currentTarget.scrollLeft = drag.current.left - (event.clientX - drag.current.x);
          event.currentTarget.scrollTop = drag.current.top - (event.clientY - drag.current.y);
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      >
        <div
          className="relative shrink-0 m-auto select-none"
          style={{ width: layout.width, height: layout.height, zoom }}
        >
          <svg
            aria-hidden="true"
            width={layout.width}
            height={layout.height}
            className="absolute inset-0 overflow-visible"
          >
            {layout.lines.map(({ from, to, path }) => {
              const picked = from === pickedId || to === pickedId;
              return (
                <path
                  key={`${from} ${to}`}
                  d={path}
                  fill="none"
                  stroke="rgb(var(--lh-ink))"
                  strokeOpacity={0.75}
                  strokeLinecap="round"
                  strokeWidth={picked ? 3.4 : 1.6}
                  strokeDasharray={places.get(to) === "later" ? "1.5 6" : undefined}
                />
              );
            })}
          </svg>

          {layout.columns.map(({ module, concepts, x }) => (
            <section key={module.id} aria-label={module.title}>
              <ModuleHead
                module={module}
                x={x}
                learned={concepts.filter((c) => c.mastery_level === "mastered").length}
                total={concepts.length}
                fight={fights.find((f) => f.module_id === module.id)}
                onFight={onFight}
              />
              {concepts.map((concept) => {
                const place = places.get(concept.id) ?? "later";
                const spot = layout.boxes.get(concept.id)!;
                return (
                  <button
                    key={concept.id}
                    id={`map-${concept.id}`}
                    type="button"
                    title={concept.title}
                    aria-pressed={concept.id === pickedId}
                    onClick={() => onPick(concept.id)}
                    className={`map-box ${place === "later" ? "border-ink/30" : "border-ink/70"} ${
                      filter && filter !== place ? "opacity-30" : ""
                    }`}
                    style={{ left: spot.x, top: spot.y, width: BOX.width, height: BOX.height }}
                  >
                    <span className="text-[15px] font-semibold leading-[1.27] line-clamp-2">
                      {concept.title}
                    </span>
                    <span className="flex items-center justify-between gap-2 text-[14px]">
                      <PlaceLabel place={place} />
                      <ConceptNote concept={concept} blindSpot={blindSpots.has(concept.id)} />
                    </span>
                  </button>
                );
              })}
            </section>
          ))}
        </div>
      </div>

      <div className="absolute right-4 bottom-3.5 flex rounded-lg border border-hairline bg-canvas">
        {[
          { label: "Zoom out", icon: Minus, onClick: () => setZoom((z) => clampZoom(z - 0.1)) },
          { label: "Zoom in", icon: Plus, onClick: () => setZoom((z) => clampZoom(z + 0.1)) },
          { label: "Show the whole map", icon: Maximize2, onClick: showAll },
        ].map(({ label, icon: Icon, onClick }) => (
          <button
            key={label}
            type="button"
            aria-label={label}
            title={label}
            onClick={onClick}
            className="btn-icon grid place-items-center h-9 w-9"
          >
            <Icon className="h-[17px] w-[17px]" />
          </button>
        ))}
      </div>
    </div>
  );
};

const ModuleHead: React.FC<{
  module: Module;
  x: number;
  learned: number;
  total: number;
  fight?: BossFight;
  onFight: (fight: BossFight) => void;
}> = ({ module, x, learned, total, fight, onFight }) => (
  <div className="absolute top-0 flex flex-col gap-[9px]" style={{ left: x, width: BOX.width }}>
    <div className="h-10 flex items-center justify-between gap-1.5">
      <h2 title={module.title} className="min-w-0 text-[16.5px] font-[650] leading-[1.15] line-clamp-2">
        {module.title}
      </h2>
      {fight?.unlocked && !fight.won ? (
        <button
          type="button"
          title={`One program that needs everything in ${module.title}`}
          onClick={() => onFight(fight)}
          className="shrink-0 h-[30px] pl-[5px] pr-[7px] inline-flex items-center gap-1 rounded-md border border-ink/60 bg-check-soft hover:bg-check hover:text-[#46241a] text-[13.5px] font-semibold transition-colors"
        >
          <Swords className="h-5 w-5" />
          Boss fight
        </button>
      ) : (
        <span className="shrink-0 inline-flex items-center gap-1.5 text-[14px] text-ink-muted">
          {fight?.won && <Swords className="h-[18px] w-[18px] text-ink" />}
          {fight?.won ? "Won" : `${learned} of ${total}`}
        </span>
      )}
    </div>
    <div aria-hidden="true" className="flex gap-[3px]">
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={`flex-1 h-[7px] rounded-[2px] ${i < learned ? "bg-ink" : "bg-ink/20"}`} />
      ))}
    </div>
  </div>
);
