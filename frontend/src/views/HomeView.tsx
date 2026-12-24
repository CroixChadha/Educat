import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BlindSpot,
  Brain,
  Bug,
  ChevronDown,
  ClipboardCheck,
  FlaskConical,
  FolderKanban,
  GitBranch,
  Loader2,
  Plus,
  ShieldCheck,
  Swords,
} from "../components/icons";
import { api } from "../api/client";
import { useAppStore } from "../stores/useAppStore";
import type {
  BlindSpot as BlindSpotInfo,
  BossFight,
  Concept,
  RecallSummaryStats,
  TopicDetail,
  TopicSummary,
} from "../types/api";
import { currentConcept, orderConcepts } from "../utils/concepts";
import { usePopover } from "../utils/usePopover";

const TOPICS_SHOWN = 5;
const MISTAKES_SHOWN = 3;

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const NUMBERS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** "third of seven", or "14 of 30" once the words get long. */
function placeInOrder(index: number, total: number): string {
  return total <= NUMBERS.length
    ? `${ORDINALS[index]} of ${NUMBERS[total - 1]}`
    : `${index + 1} of ${total}`;
}

const cards = (n: number) => `${n} ${n === 1 ? "card" : "cards"}`;

export const HomeView: React.FC = () => {
  const {
    activeTopic,
    activeConceptId,
    backendConnected,
    bootstrapped,
    loadingTopic,
    sessions,
    topics,
    refreshRecallStats,
    refreshTopics,
  } = useAppStore();
  const [extras, setExtras] = useState<{
    topicId: string;
    blindSpots: BlindSpotInfo[];
    fights: BossFight[];
  } | null>(null);

  useEffect(() => {
    void refreshRecallStats();
    void refreshTopics();
  }, [refreshRecallStats, refreshTopics]);

  // activeTopic is replaced whenever mastery changes, so these stay current
  useEffect(() => {
    if (!activeTopic) return;
    let cancelled = false;
    void Promise.all([
      api.listBlindSpots(activeTopic.id).catch(() => []),
      api.listBossFights(activeTopic.id).catch(() => []),
    ]).then(([blindSpots, fights]) => {
      if (!cancelled) setExtras({ topicId: activeTopic.id, blindSpots, fights });
    });
    return () => {
      cancelled = true;
    };
  }, [activeTopic]);

  if (!bootstrapped || (loadingTopic && !activeTopic)) {
    return (
      <div role="status" className="h-full grid place-items-center">
        <Loader2 className="h-9 w-9" />
        <span className="sr-only">Loading</span>
      </div>
    );
  }

  // The banner above says what is wrong; don't also claim there are no topics
  if (!backendConnected && topics.length === 0) return null;

  const open = activeTopic?.concepts.find((c) => c.id === activeConceptId);
  const concept =
    open && open.mastery_level !== "mastered"
      ? open
      : activeTopic && currentConcept(activeTopic, sessions);
  const { blindSpots = [], fights = [] } =
    extras && extras.topicId === activeTopic?.id ? extras : {};

  return (
    <div className="h-full overflow-y-auto bg-canvas text-ink">
      <div className="min-h-full flex items-stretch">
        <div className="flex-[3_1_680px] min-w-0 flex flex-col">
          {activeTopic ? (
            <Hero topic={activeTopic} concept={concept ?? null} />
          ) : (
            topics.length === 0 && <FirstTopic />
          )}
          <div className="flex-1 flex">
            <Practice concept={concept ?? activeTopic?.concepts[0] ?? null} fights={fights} />
            <Topics topics={topics} />
          </div>
        </div>
        <YourDay blindSpots={blindSpots} />
      </div>
    </div>
  );
};

/** The next thing to learn, and one button to get going. */
const Hero: React.FC<{ topic: TopicDetail; concept: Concept | null }> = ({ topic, concept }) => {
  const { sessions, openCheck, openLabStarter, setActiveConceptId, setActiveView, studyConcept } =
    useAppStore();
  const { open, setOpen, ref } = usePopover();

  if (!concept) {
    const empty = topic.concepts.length === 0;
    return (
      <HeroBand title={topic.title}>
        <p className="text-[16.5px] leading-normal max-w-[62ch]">
          {empty
            ? "This topic has no roadmap yet."
            : `You’ve learned everything here, all ${topic.concepts.length} concepts.`}
        </p>
        <button type="button" onClick={() => setActiveView("roadmap")} className="btn-main btn-lg mt-1">
          Open the map
          <ArrowRight className="h-5 w-5" />
        </button>
      </HeroBand>
    );
  }

  const ordered = orderConcepts(topic);
  const place = placeInOrder(ordered.findIndex((c) => c.id === concept.id), ordered.length);
  const started =
    concept.mastery_level !== "unseen" || sessions.some((s) => s.concept_id === concept.id);
  const ways = [
    { label: "Test me on this", icon: ClipboardCheck, onClick: () => openCheck(concept.id) },
    { label: "Start a lab", icon: FlaskConical, onClick: () => void openLabStarter(concept.id, "concept") },
    { label: "Break my code", icon: Bug, onClick: () => void openLabStarter(concept.id, "debug") },
    {
      label: "See it on the map",
      icon: GitBranch,
      onClick: () => {
        setActiveConceptId(concept.id);
        setActiveView("roadmap");
      },
    },
  ];

  return (
    <HeroBand title={concept.title}>
      <p className="text-[16.5px] leading-normal font-medium">
        {topic.title}, {place}
      </p>
      {concept.summary && (
        <p className="text-[16.5px] leading-normal max-w-[62ch]">{concept.summary}</p>
      )}
      <div ref={ref} className="relative flex mt-1">
        <button
          type="button"
          onClick={() => void studyConcept(concept.id)}
          className="btn-main btn-lg rounded-r-none px-5"
        >
          {started ? "Continue" : "Start"}
        </button>
        <button
          type="button"
          aria-label="Other ways to start"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="btn-main btn-lg rounded-l-none px-3 -ml-px"
          style={{ borderLeftColor: "rgb(var(--lh-frost))" }}
        >
          <ChevronDown className="h-5 w-5" />
        </button>
        {open && (
          <div className="drop-menu left-0 w-[260px]">
            {ways.map(({ label, icon: Icon, onClick }) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  setOpen(false);
                  onClick();
                }}
                className="drop-item"
              >
                <Icon className="h-5 w-5 shrink-0" />
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
    </HeroBand>
  );
};

const HeroBand: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="bg-pick px-7 py-8 min-h-[300px] flex flex-col items-start justify-center gap-[13px]">
    <h1 className="font-editorial text-[38px] font-[650] leading-[1.05] tracking-[-0.028em] text-balance">
      {title}
    </h1>
    {children}
  </section>
);

const FirstTopic: React.FC = () => {
  const setNewTopicModalOpen = useAppStore((state) => state.setNewTopicModalOpen);
  return (
    <HeroBand title="What do you want to learn?">
      <p className="text-[16.5px] leading-normal max-w-[62ch]">
        Name a topic and what you want to be able to do. Educat turns it into a map of concepts,
        then teaches, quizzes and gives you labs on each one.
      </p>
      <button
        type="button"
        data-tour="new-topic-btn"
        onClick={() => setNewTopicModalOpen(true)}
        className="btn-main btn-lg mt-1"
      >
        <Plus className="h-5 w-5" />
        New topic
      </button>
    </HeroBand>
  );
};

const Practice: React.FC<{ concept: Concept | null; fights: BossFight[] }> = ({ concept, fights }) => {
  const { activeTopic, reviewProfile, openLabStarter, setActiveView } = useAppStore();
  const ready = fights.find((f) => f.unlocked && !f.won);
  const locked = fights.find((f) => !f.unlocked);
  // A boss fight is started from any concept in its module
  const fightConcept = activeTopic?.concepts.find((c) => ready?.concept_ids.includes(c.id));

  return (
    <section className="flex-[1.15] min-w-0 px-7 pt-[17px] pb-4 border-r border-hairline">
      <h2 className="mb-[9px] text-[19px] font-[650] leading-tight">Practice</h2>
      {concept && (
        <>
          <PracticeRow
            icon={FlaskConical}
            label="Lab for a concept"
            note="Write code"
            onClick={() => void openLabStarter(concept.id, "concept")}
          />
          <PracticeRow
            icon={Bug}
            label="Break my code"
            note="Find the bug"
            onClick={() => void openLabStarter(concept.id, "debug")}
          />
        </>
      )}
      {ready && fightConcept ? (
        <PracticeRow
          icon={Swords}
          label="Boss fight"
          note={`${ready.title} is ready`}
          onClick={() => void openLabStarter(fightConcept.id, "boss")}
        />
      ) : (
        locked && (
          <PracticeRow
            icon={Swords}
            label="Boss fight"
            note={`${locked.remaining.length} to pass first`}
            title={`Pass a lab or a check on these first: ${locked.remaining.join(", ")}`}
          />
        )
      )}
      <PracticeRow
        icon={ShieldCheck}
        label="Code review"
        note={
          reviewProfile && reviewProfile.challenges_completed > 0
            ? `Rating ${Math.round(reviewProfile.overall_rating)}`
            : "Judge someone’s code"
        }
        onClick={() => setActiveView("review")}
      />
    </section>
  );
};

/** Without `onClick` the row only says why it isn't open yet. */
const PracticeRow: React.FC<{
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  note: string;
  title?: string;
  onClick?: () => void;
}> = ({ icon: Icon, label, note, title, onClick }) => {
  const content = (
    <>
      <Icon className="h-[21px] w-[21px] shrink-0" />
      <span className="shrink-0 font-semibold">{label}</span>
      <span className="flex-1 min-w-0 truncate text-right text-[14.5px] text-ink-muted">{note}</span>
    </>
  );
  return onClick ? (
    <button type="button" title={title} onClick={onClick} className="list-row">
      {content}
    </button>
  ) : (
    <div title={title} className="list-row">
      {content}
    </div>
  );
};

const Topics: React.FC<{ topics: TopicSummary[] }> = ({ topics }) => {
  const { selectTopic, setActiveView, setNewTopicModalOpen } = useAppStore();

  return (
    <section className="flex-1 min-w-0 px-7 pt-[17px] pb-4">
      <h2 className="mb-[9px] text-[19px] font-[650] leading-tight">Topics</h2>
      {topics.slice(0, TOPICS_SHOWN).map((topic) => (
        <button
          key={topic.id}
          type="button"
          onClick={() =>
            void selectTopic(topic.id, { keepView: true }).then(() => setActiveView("roadmap"))
          }
          className="list-row"
        >
          <span className="flex-1 min-w-0 truncate font-semibold">{topic.title}</span>
          <Progress learned={topic.mastered_count} total={topic.concept_count} />
          <span className="font-mono text-xs text-ink-muted">
            {topic.mastered_count}/{topic.concept_count}
          </span>
        </button>
      ))}
      {topics.length > TOPICS_SHOWN && (
        <button type="button" onClick={() => setActiveView("topics")} className="list-row font-semibold">
          <FolderKanban className="h-[19px] w-[19px] shrink-0" />
          All {topics.length} topics
        </button>
      )}
      {topics.length > 0 ? (
        <button
          type="button"
          data-tour="new-topic-btn"
          onClick={() => setNewTopicModalOpen(true)}
          className="list-row font-semibold"
        >
          <Plus className="h-[19px] w-[19px] shrink-0" />
          New topic
        </button>
      ) : (
        <p className="list-row text-ink-muted">Your topics will be listed here.</p>
      )}
    </section>
  );
};

/** One block per concept, or a plain bar when there are too many to tell apart. */
const Progress: React.FC<{ learned: number; total: number }> = ({ learned, total }) => (
  <span
    role="img"
    aria-label={`${learned} of ${total} learned`}
    className="hidden min-[1180px]:flex shrink-0 w-[92px] h-[7px] gap-[3px]"
  >
    {total <= 12 ? (
      Array.from({ length: total }, (_, i) => (
        <span key={i} className={`flex-1 rounded-sm ${i < learned ? "bg-ink" : "bg-ink/20"}`} />
      ))
    ) : (
      <span className="flex-1 rounded-sm bg-ink/20 overflow-hidden">
        <span className="block h-full bg-ink" style={{ width: `${(learned / total) * 100}%` }} />
      </span>
    )}
  </span>
);

const YourDay: React.FC<{ blindSpots: BlindSpotInfo[] }> = ({ blindSpots }) => {
  const { misconceptions, recallStats, openCheck, setActiveView } = useAppStore();
  const today = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const spot = blindSpots[0];
  const mistakes = misconceptions.filter((m) => !m.resolved);

  return (
    <aside
      aria-label="Your day"
      className="flex-[1_1_290px] min-w-[290px] max-w-[420px] bg-sidebar border-l border-hairline divide-y divide-hairline"
    >
      <section className="px-6 pt-6 pb-5 flex flex-col gap-3">
        <h2 className="text-[21px] font-[650] leading-tight">{today}</h2>
        {recallStats && <RecallToday stats={recallStats} />}
      </section>

      {recallStats && <Freshness stats={recallStats} />}

      {spot && (
        <section className="px-6 py-[18px] flex flex-col items-start gap-[9px]">
          <h2 className="flex items-center gap-2.5 text-[18px] font-[650]">
            <BlindSpot className="h-[22px] w-[22px] shrink-0" />
            {blindSpots.length === 1 ? "Blind spot" : `${blindSpots.length} blind spots`}
          </h2>
          <p className="text-[15.5px] leading-normal">
            You’re {Math.round(spot.confidence_score * 100)}% sure about{" "}
            <strong className="font-[650]">{spot.title}</strong>. {spot.reasons[0]}
          </p>
          <button type="button" onClick={() => openCheck(spot.concept_id)} className="btn-tool bg-canvas">
            <ClipboardCheck className="h-5 w-5" />
            Test me on it
          </button>
        </section>
      )}

      {mistakes.length > 0 && (
        <section className="px-6 py-[18px] flex flex-col items-start gap-[9px]">
          <h2 className="flex items-center gap-2.5 text-[18px] font-[650]">
            <AlertTriangle className="h-[22px] w-[22px] shrink-0" />
            Mistakes to watch
          </h2>
          {mistakes.slice(0, MISTAKES_SHOWN).map((m) => (
            <p key={m.id} className="text-[15.5px] leading-normal line-clamp-3">
              “{m.description}”
            </p>
          ))}
          {mistakes.length > MISTAKES_SHOWN && (
            <button type="button" onClick={() => setActiveView("notes")} className="btn-tool bg-canvas">
              See all {mistakes.length}
            </button>
          )}
        </section>
      )}
    </aside>
  );
};

const RecallToday: React.FC<{ stats: RecallSummaryStats }> = ({ stats }) => {
  const setActiveView = useAppStore((state) => state.setActiveView);
  const { due_count: due, reviewed_today: reviewed, total_cards: total } = stats;

  let text = "No cards are due.";
  if (due > 0) text = `${cards(due)} due${reviewed > 0 ? `, ${reviewed} done today` : ""}.`;
  else if (total === 0) text = "No recall cards yet. The tutor can suggest some while you study.";
  else if (reviewed > 0) text = `Recall is done. You went through ${cards(reviewed)} today.`;

  return (
    <>
      <p className="text-[16px] leading-normal">{text}</p>
      {due > 0 && (
        <button
          type="button"
          onClick={() => setActiveView("recall")}
          className="btn-second btn-lg w-full text-left"
        >
          <Brain className="h-5 w-5 shrink-0" />
          <span className="flex-1">Recall {cards(due)}</span>
          <ArrowRight className="h-5 w-5 shrink-0" />
        </button>
      )}
    </>
  );
};

const Freshness: React.FC<{ stats: RecallSummaryStats }> = ({ stats }) => {
  const parts = [
    { label: "Fresh", count: stats.fresh_concepts, color: "bg-go" },
    { label: "Fading", count: stats.fading_concepts, color: "bg-check" },
    { label: "Due", count: stats.due_concepts, color: "bg-alert" },
  ];
  if (parts.every((p) => p.count === 0)) return null;

  return (
    <section className="px-6 py-[18px] flex flex-col gap-[11px]">
      <h2 className="text-[18px] font-[650] leading-tight">How fresh it is</h2>
      <div aria-hidden="true" className="flex gap-[3px] h-3">
        {parts
          .filter((p) => p.count > 0)
          .map((p) => (
            <span
              key={p.label}
              className={`rounded-[3px] transition-[flex-grow] duration-500 ${p.color}`}
              style={{ flex: `${p.count} 1 0` }}
            />
          ))}
      </div>
      <div className="flex justify-between gap-2 text-[15px]">
        {parts.map((p) => (
          <span key={p.label} className="inline-flex items-center gap-[7px]">
            <span aria-hidden="true" className={`h-3 w-3 rounded-[3px] border border-ink/70 ${p.color}`} />
            {p.label} {p.count}
          </span>
        ))}
      </div>
    </section>
  );
};
