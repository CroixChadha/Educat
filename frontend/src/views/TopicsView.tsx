import React, { useEffect, useMemo, useState } from "react";
import { GitBranch, List, Loader2, Plus } from "../components/icons";
import { api } from "../api/client";
import { Segments } from "../components/Segments";
import { Square } from "../components/topics/ConceptMark";
import { ConceptPanel } from "../components/topics/ConceptPanel";
import { TopicList } from "../components/topics/TopicList";
import { TopicMap } from "../components/topics/TopicMap";
import { TopicShelf } from "../components/topics/TopicShelf";
import { useAppStore } from "../stores/useAppStore";
import type { BlindSpot, BossFight, Exercise, TopicDetail } from "../types/api";
import { PLACES, placeConcepts, type Place } from "../utils/topicMap";

const PLACE_ORDER: Place[] = ["learned", "next", "ready", "later"];

/** One topic at a time: its map or list, the picked concept, and what's been made along the way.
 *  Switching, making, exporting and deleting topics is in the bar above (ScreenBar). */
export const TopicsView: React.FC = () => {
  const {
    activeTopic,
    backendConnected,
    bootstrapped,
    loadingTopic,
    topics,
    regenerateActiveRoadmap,
    setNewTopicModalOpen,
  } = useAppStore();

  if (activeTopic && activeTopic.concepts.length > 0) {
    return <OpenTopic key={activeTopic.id} topic={activeTopic} />;
  }
  if (!bootstrapped || loadingTopic) {
    return (
      <div role="status" className="h-full grid place-content-center justify-items-center gap-4 bg-sidebar">
        <Loader2 className="h-9 w-9" />
        <span className={activeTopic ? "text-[16px]" : "sr-only"}>
          {activeTopic ? "Drawing your map. This can take a few minutes." : "Loading"}
        </span>
      </div>
    );
  }
  if (activeTopic) {
    return (
      <Empty
        title="This topic has no map yet"
        text="Your model can draw one from the topic’s name and goal."
        action="Draw the map"
        icon={GitBranch}
        onClick={() => void regenerateActiveRoadmap()}
      />
    );
  }
  // The banner above says what is wrong; don't also claim there are no topics
  if (!backendConnected || topics.length > 0) return null;
  return (
    <Empty
      title="What do you want to learn?"
      text="Name a topic and what you want to be able to do. Educat turns it into a map of concepts, then teaches, quizzes and gives you labs on each one."
      action="New topic"
      icon={Plus}
      onClick={() => setNewTopicModalOpen(true)}
    />
  );
};

const Empty: React.FC<{
  title: string;
  text: string;
  action: string;
  icon: React.ComponentType<{ className?: string }>;
  onClick: () => void;
}> = ({ title, text, action, icon: Icon, onClick }) => (
  <div className="h-full p-8 flex flex-col items-center justify-center gap-3 bg-sidebar text-center">
    <h1 className="font-editorial text-[30px] font-[650] leading-tight tracking-[-0.024em]">{title}</h1>
    <p className="max-w-[56ch] text-[16.5px] leading-normal">{text}</p>
    <button type="button" onClick={onClick} className="btn-main btn-lg mt-3">
      <Icon className="h-5 w-5" />
      {action}
    </button>
  </div>
);

const OpenTopic: React.FC<{ topic: TopicDetail }> = ({ topic }) => {
  const { activeConceptId, exercises, sessions, openLabStarter } = useAppStore();
  const [view, setView] = useState<"map" | "list">("map");
  const [filter, setFilter] = useState<Place | null>(null);
  // Looking around the map doesn't change the lesson "Continue" and Learn open
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [blindSpots, setBlindSpots] = useState<BlindSpot[]>([]);
  const [fights, setFights] = useState<BossFight[]>([]);
  const [labs, setLabs] = useState<Exercise[] | null>(null);

  // The topic is replaced whenever mastery changes, so all of this stays current
  useEffect(() => {
    let cancelled = false;
    api
      .listBlindSpots(topic.id)
      .then((list) => !cancelled && setBlindSpots(list))
      .catch(() => undefined);
    api
      .listBossFights(topic.id)
      .then((list) => !cancelled && setFights(list))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [topic]);

  // `exercises` changes when a lab finishes being written while this screen is open
  useEffect(() => {
    let cancelled = false;
    api
      .listTopicExercises(topic.id)
      .then((list) => !cancelled && setLabs(list))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [topic, exercises]);

  const places = useMemo(
    () => placeConcepts(topic, activeConceptId, sessions),
    [topic, activeConceptId, sessions]
  );
  const spots = useMemo(() => new Set(blindSpots.map((b) => b.concept_id)), [blindSpots]);

  const find = (id: string | null) => topic.concepts.find((c) => c.id === id);
  const picked =
    find(pickedId) ??
    find(activeConceptId) ??
    topic.concepts.find((c) => places.get(c.id) === "next") ??
    topic.concepts[0];

  // A boss fight is started from any concept in its module
  const startFight = (fight: BossFight) => {
    const concept = topic.concepts.find((c) => fight.concept_ids.includes(c.id));
    if (concept) void openLabStarter(concept.id, "boss");
  };

  const shared = { topic, places, blindSpots: spots, filter, pickedId: picked.id, onPick: setPickedId };

  return (
    <div className="h-full flex text-ink">
      <div className="flex-1 min-w-0 flex flex-col">
        <div className="flex-1 min-h-0 pt-3.5 flex flex-col gap-3 bg-sidebar">
          <div className="shrink-0 px-7 max-[1180px]:px-5 flex flex-wrap items-center justify-between gap-2">
            <div role="group" aria-label="Show only" className="flex flex-wrap gap-[7px]">
              {PLACE_ORDER.map((place) => (
                <button
                  key={place}
                  type="button"
                  aria-pressed={filter === place}
                  onClick={() => setFilter(filter === place ? null : place)}
                  className="btn-tool bg-canvas max-[1180px]:!px-[9px] max-[1180px]:!text-[14.5px] max-[1180px]:!gap-[7px]"
                >
                  <Square className={PLACES[place].square} />
                  {PLACES[place].label}
                  <span className="font-mono text-[13.5px]">
                    {[...places.values()].filter((p) => p === place).length}
                  </span>
                </button>
              ))}
            </div>
            <Segments
              label="Show as"
              options={[
                { id: "map", name: "Map", icon: GitBranch },
                { id: "list", name: "List", icon: List },
              ]}
              value={view}
              onChange={setView}
            />
          </div>
          {view === "map" ? (
            <TopicMap {...shared} fights={fights} onFight={startFight} />
          ) : (
            <TopicList {...shared} />
          )}
        </div>
        <TopicShelf labs={labs} fights={fights} onFight={startFight} />
      </div>
      <ConceptPanel
        topic={topic}
        concept={picked}
        place={places.get(picked.id) ?? "later"}
        places={places}
        blindSpot={blindSpots.find((b) => b.concept_id === picked.id)}
        onPick={setPickedId}
      />
    </div>
  );
};
