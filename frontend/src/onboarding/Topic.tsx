import React, { useEffect, useState } from "react";
import { ArrowRight } from "../components/icons";
import type { Concept, TopicDetail } from "../types/api";
import { orderConcepts } from "../utils/concepts";
import { TOPIC_PRESETS } from "../utils/topicPresets";
import { Segments } from "../components/Segments";
import { Labeled, Step, Waiting } from "./parts";
import { useOnboarding, type Level } from "./store";

/** Where up to seven concepts sit on the little map, in percent. */
const SPOTS = [
  [50, 8],
  [25, 27],
  [75, 27],
  [25, 50],
  [75, 50],
  [50, 71],
  [50, 92],
];
const SAMPLE_LINES = [[0, 1], [0, 2], [1, 3], [2, 4], [3, 5], [4, 5], [5, 6]];

/** Empty while there is no topic; the first concepts and how they build on each other after. */
const LittleMap: React.FC<{ topic?: TopicDetail; name?: string; drawing?: boolean }> = ({
  topic,
  name,
  drawing,
}) => {
  const concepts: (Concept | null)[] = topic
    ? orderConcepts(topic).slice(0, SPOTS.length)
    : SPOTS.map(() => null);
  const place = new Map(concepts.map((c, i) => [c?.id, i]));
  const lines = topic
    ? topic.edges
        .map((e) => [place.get(e.from_concept_id), place.get(e.to_concept_id)])
        .filter((pair): pair is [number, number] => pair[0] !== undefined && pair[1] !== undefined)
    : SAMPLE_LINES;
  const step = drawing ? "setup-drawing" : "";

  return (
    <div className="relative w-[86%] max-w-[380px] h-[82%] max-h-[540px]">
      <svg aria-hidden="true" className="absolute inset-0 h-full w-full overflow-visible">
        {lines.map(([a, b]) => (
          <line
            key={`${a}-${b}`}
            x1={`${SPOTS[a][0]}%`}
            y1={`${SPOTS[a][1]}%`}
            x2={`${SPOTS[b][0]}%`}
            y2={`${SPOTS[b][1]}%`}
            stroke="rgb(var(--lh-ink) / 0.7)"
            strokeWidth="2"
            strokeDasharray={topic ? undefined : "5 6"}
            className={step}
            style={{ animationDelay: `${b * 500}ms` }}
          />
        ))}
      </svg>
      {concepts.map((concept, i) => (
        <span
          key={concept?.id ?? i}
          className={`absolute w-[142px] h-[56px] -translate-x-1/2 -translate-y-1/2 grid place-items-center px-2 rounded-lg border-[1.5px] border-ink/70 text-center text-[13.5px] font-semibold leading-tight ${
            concept ? (i === 0 ? "bg-pick" : "bg-canvas") : "border-dashed bg-sidebar"
          } ${step}`}
          style={{ left: `${SPOTS[i][0]}%`, top: `${SPOTS[i][1]}%`, animationDelay: `${i * 500}ms` }}
        >
          <span className="line-clamp-2">{concept?.title}</span>
        </span>
      ))}
      {name && (
        <span className="absolute inset-x-0 top-[38.5%] -translate-y-1/2 grid place-items-center">
          <span className="max-w-full px-3.5 py-1 bg-sidebar text-[21px] font-[650] text-center line-clamp-2">
            {name}
          </span>
        </span>
      )}
    </div>
  );
};

const LEVELS: { id: Level; name: string }[] = [
  { id: "new", name: "New to it" },
  { id: "some", name: "Know a little" },
  { id: "user", name: "Use it already" },
];

/** Step 5: what to learn. */
export const FirstTopic: React.FC = () => {
  const { choice, draft, drawMap, goTo, update } = useOnboarding();
  const set = (patch: Partial<typeof draft>) => update({ draft: { ...draft, ...patch } });

  return (
    <Step
      title="What do you want to learn?"
      onBack={() => goTo(choice === null || choice === "demo" ? 2 : 3)}
      onSubmit={() => draft.title.trim() && void drawMap()}
      actions={
        <button type="submit" disabled={!draft.title.trim()} className="btn-main btn-lg disabled:opacity-50">
          Draw my map
          <ArrowRight className="h-5 w-5" />
        </button>
      }
      picture={<LittleMap name={draft.title.trim() || "Your map"} />}
    >
      <Labeled label="Topic">
        <input
          value={draft.title}
          maxLength={120}
          onChange={(e) => set({ title: e.target.value })}
          placeholder="Anything technical"
          className="field font-normal"
        />
      </Labeled>
      <div className="-mt-1.5 flex flex-wrap gap-[7px]">
        {TOPIC_PRESETS.map((preset) => (
          <button
            key={preset.title}
            type="button"
            aria-pressed={draft.title === preset.title}
            onClick={() => set(preset)}
            className="btn-tool min-h-[38px] px-[11px] py-1.5 text-[14.5px]"
          >
            {preset.title}
          </button>
        ))}
      </div>
      <Labeled label="What do you want to be able to do?">
        <textarea
          rows={2}
          value={draft.goal}
          onChange={(e) => set({ goal: e.target.value })}
          placeholder="You can leave this empty"
          className="field font-normal resize-none leading-snug"
        />
      </Labeled>
      <div className="flex flex-col gap-[7px]">
        <span className="text-[15px] font-semibold">How well do you know it?</span>
        <Segments
          label="How well do you know it?"
          options={LEVELS}
          value={draft.level}
          onChange={(level) => set({ level })}
        />
      </div>
    </Step>
  );
};

/** Step 6: the model draws the map. */
export const DrawMap: React.FC = () => {
  const { drawMap, finish, goTo, map, startTour } = useOnboarding();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (map.status !== "drawing") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [map.status]);

  if (map.status === "done") {
    const count = map.topic.concepts.length;
    return (
      <Step
        title="Your map is ready"
        text={
          <>
            {count} concepts, starting with{" "}
            <strong className="font-[650]">{orderConcepts(map.topic)[0]?.title}</strong>. Each one builds
            on the ones before it.
          </>
        }
        picture={<LittleMap topic={map.topic} />}
        pictureClass="bg-go-soft"
        onSubmit={startTour}
        actions={
          <>
            <button type="button" onClick={finish} className="btn-second btn-lg">
              Skip the tour
            </button>
            <button type="submit" className="btn-main btn-lg">
              Show me around
              <ArrowRight className="h-5 w-5" />
            </button>
          </>
        }
      >
        <p className="text-[17px]">Want a quick tour? It has four stops.</p>
      </Step>
    );
  }

  if (map.status === "failed") {
    return (
      <Step
        title="The map didn’t work out"
        text="Nothing was lost. What you typed is still there."
        picture={<LittleMap />}
        pictureClass="bg-alert-soft"
        onBack={() => goTo(5)}
        onSubmit={() => void drawMap()}
        actions={
          <button type="submit" className="btn-main btn-lg">
            Try again
          </button>
        }
      >
        <p role="alert" className="px-3.5 py-2.5 rounded-lg bg-alert-soft text-[15px] leading-snug break-words">
          {map.error}
        </p>
        <button type="button" onClick={() => goTo(2)} className="btn-tool self-start">
          Choose another model
        </button>
      </Step>
    );
  }

  const seconds = map.status === "drawing" ? Math.max(0, Math.round((now - map.startedAt) / 1000)) : 0;
  return (
    <Step
      title="Drawing your map"
      text="Your model is working out what builds on what. This usually takes under a minute, or longer on your own computer."
      picture={<LittleMap drawing />}
      pictureClass="bg-go-soft"
      actions={
        <button type="submit" disabled className="btn-main btn-lg opacity-50">
          Show me around
        </button>
      }
    >
      <Waiting>
        {seconds} second{seconds === 1 ? "" : "s"}
      </Waiting>
    </Step>
  );
};
