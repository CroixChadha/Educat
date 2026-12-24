import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  BlindSpot,
  Brain,
  Bug,
  Check,
  ChevronDown,
  ClipboardCheck,
  Code2,
  FlaskConical,
  FolderKanban,
  GitBranch,
  Loader2,
  NotePage,
  Plus,
  Swords,
  X,
} from "../components/icons";
import { api } from "../api/client";
import { ModelPicker } from "../components/ModelPicker";
import { useOnboarding } from "../onboarding/store";
import { useAppStore } from "../stores/useAppStore";
import type {
  BlindSpot as BlindSpotInfo,
  BossFight,
  Concept,
  MasteryLevel,
  RecallCard,
  RecallSummaryStats,
  Reminder,
  TopicDetail,
} from "../types/api";
import { lessonConcept, orderConcepts } from "../utils/concepts";
import { WEEKDAY_LABELS, formatRelativeTime } from "../utils/format";
import { usePopover } from "../utils/usePopover";

const TOPICS_SHOWN = 5;
const MISTAKES_SHOWN = 2;
const REVIEWS_SHOWN = 12;
/** Below this, a code review skill is pointed out as weak. */
const WEAK_SKILL = 50;

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const NUMBERS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/** "third of seven", or "14 of 30" once the words get long. */
function placeInOrder(index: number, total: number): string {
  return total <= NUMBERS.length
    ? `${ORDINALS[index]} of ${NUMBERS[total - 1]}`
    : `${index + 1} of ${total}`;
}

const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;

const LEVELS: Record<MasteryLevel, { label: string; cell: string; action: string }> = {
  mastered: { label: "Learned", cell: "bg-learn", action: "Go over it" },
  practicing: { label: "Practicing", cell: "bg-go", action: "Continue" },
  exposed: { label: "Seen", cell: "bg-check", action: "Study" },
  unseen: { label: "Not started", cell: "border-dashed text-ink", action: "Start" },
};

/** A topic with everything its row of squares needs. */
interface TopicRow {
  topic: TopicDetail;
  blindSpots: BlindSpotInfo[];
}

export const HomeView: React.FC = () => {
  const {
    activeTopic,
    backendConnected,
    bootstrapped,
    loadingTopic,
    topics,
    refreshRecallStats,
    refreshReviewProfile,
    refreshTopics,
  } = useAppStore();
  const [rows, setRows] = useState<TopicRow[] | null>(null);
  const [fights, setFights] = useState<{ topicId: string; list: BossFight[] } | null>(null);

  useEffect(() => {
    void refreshRecallStats();
    void refreshReviewProfile();
    void refreshTopics();
  }, [refreshRecallStats, refreshReviewProfile, refreshTopics]);

  // activeTopic is replaced whenever mastery changes, so all of this stays current
  const shownIds = topics.slice(0, TOPICS_SHOWN).map((t) => t.id).join(" ");
  useEffect(() => {
    if (!activeTopic) return;
    let cancelled = false;
    void Promise.all(
      shownIds.split(" ").filter(Boolean).map(async (id): Promise<TopicRow | null> => {
        try {
          const [topic, blindSpots] = await Promise.all([
            id === activeTopic.id ? activeTopic : api.getTopic(id),
            api.listBlindSpots(id).catch(() => []),
          ]);
          return { topic, blindSpots };
        } catch {
          return null;
        }
      })
    ).then((loaded) => {
      if (!cancelled) setRows(loaded.filter((row) => row !== null));
    });
    api
      .listBossFights(activeTopic.id)
      .then((list) => !cancelled && setFights({ topicId: activeTopic.id, list }))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeTopic, shownIds]);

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

  const fight =
    fights && fights.topicId === activeTopic?.id
      ? fights.list.find((f) => f.unlocked && !f.won)
      : undefined;

  return (
    <div className="h-full overflow-y-auto bg-canvas text-ink">
      <div className="min-h-full flex items-stretch">
        <div className="flex-[3_1_560px] min-w-0 flex flex-col">
          {activeTopic ? <Lesson topic={activeTopic} /> : topics.length === 0 && <FirstTopic />}
          <ModelMissing />
          {topics.length > 0 && <Knowledge rows={rows} />}
          <div className="flex-1 flex items-stretch">
            <Practice />
            <Recall />
          </div>
        </div>
        <YourDay fight={fight} />
      </div>
    </div>
  );
};

/** The next thing to learn, and one button to get going. The band also moves the window. */
const Lesson: React.FC<{ topic: TopicDetail }> = ({ topic }) => {
  const {
    activeConceptId,
    sessions,
    openCheck,
    openLabStarter,
    setActiveConceptId,
    setActiveView,
    studyConcept,
  } = useAppStore();
  const { open, setOpen, ref } = usePopover();
  const concept = lessonConcept(topic, activeConceptId, sessions);

  if (!concept) {
    return (
      <Band
        title={topic.title}
        text={
          topic.concepts.length === 0
            ? "This topic has no roadmap yet."
            : `You’ve learned everything here, all ${topic.concepts.length} concepts.`
        }
      >
        <button type="button" onClick={() => setActiveView("roadmap")} className="btn-main btn-lg">
          Open the map
          <ArrowRight className="h-5 w-5" />
        </button>
      </Band>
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
    <Band title={concept.title} text={`${topic.title}, ${place}`}>
      <div ref={ref} className="relative flex">
        <button
          type="button"
          onClick={() => void studyConcept(concept.id)}
          className="btn-main btn-lg rounded-r-none px-5"
        >
          {started ? "Continue" : "Start"}
          <ArrowRight className="h-5 w-5" />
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
          <div className="drop-menu right-0 w-[250px]">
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
    </Band>
  );
};

const Band: React.FC<{ title: string; text: string; children: React.ReactNode }> = ({
  title,
  text,
  children,
}) => (
  <section
    data-tour="lesson"
    className="relative z-10 min-h-[116px] px-7 py-6 flex items-center justify-between gap-6 bg-pick app-drag-region"
  >
    <div className="min-w-0 flex flex-col gap-1.5">
      <h1 className="font-editorial text-[34px] font-[650] leading-[1.06] tracking-[-0.026em] text-balance">
        {title}
      </h1>
      <p className="text-[16.5px] leading-normal max-w-[62ch]">{text}</p>
    </div>
    <div className="shrink-0 app-no-drag">{children}</div>
  </section>
);

const FirstTopic: React.FC = () => {
  const setNewTopicModalOpen = useAppStore((state) => state.setNewTopicModalOpen);
  return (
    <Band
      title="What do you want to learn?"
      text="Name a topic and what you want to be able to do. Educat turns it into a map of concepts, then teaches, quizzes and gives you labs on each one."
    >
      <button
        type="button"
        onClick={() => setNewTopicModalOpen(true)}
        className="btn-main btn-lg"
      >
        <Plus className="h-5 w-5" />
        New topic
      </button>
    </Band>
  );
};

/** Setup was skipped or ended with the demo tutor, so say what that means and offer a way on. */
const ModelMissing: React.FC = () => {
  const { connectModel, modelMissing, update } = useOnboarding();
  const tutor = useAppStore((state) => state.taskProviders.tutor);
  if (!modelMissing || tutor !== "mock") return null;
  return (
    <section className="px-7 py-3 flex items-center gap-4 border-b border-hairline bg-check-soft">
      <p className="flex-1 text-[15.5px] leading-snug">
        You’re using the demo tutor. Its answers are canned, and nothing counts yet.
      </p>
      <button type="button" onClick={connectModel} className="btn-tool bg-canvas shrink-0">
        Connect a model
      </button>
      <button
        type="button"
        aria-label="Hide this"
        title="Hide this"
        onClick={() => update({ modelMissing: false })}
        className="btn-icon h-10 w-10 shrink-0 grid place-items-center"
      >
        <X className="h-5 w-5" />
      </button>
    </section>
  );
};

/** Every concept as a square, one row per topic. Pick one to see where it stands. */
const Knowledge: React.FC<{ rows: TopicRow[] | null }> = ({ rows }) => {
  const {
    activeConceptId,
    activeTopicId,
    topics,
    openCheck,
    selectTopic,
    setActiveView,
    setNewTopicModalOpen,
    studyConcept,
  } = useAppStore();
  const offerTip = useOnboarding((state) => state.offerTip);
  const [pickedId, setPickedId] = useState<string | null>(null);

  const learned = topics.reduce((sum, t) => sum + t.mastered_count, 0);
  const total = topics.reduce((sum, t) => sum + t.concept_count, 0);

  const hasBlindSpot = rows?.some((row) => row.blindSpots.length > 0) ?? false;
  useEffect(() => {
    if (hasBlindSpot) offerTip("blind-spot");
  }, [hasBlindSpot, offerTip]);

  // Until one is picked, show the first blind spot, or the current lesson
  const all = (rows ?? []).flatMap(({ topic, blindSpots }) =>
    topic.concepts.map((concept) => ({
      topic,
      concept,
      spot: blindSpots.find((b) => b.concept_id === concept.id),
    }))
  );
  const picked =
    all.find((x) => x.concept.id === pickedId) ??
    all.find((x) => x.spot) ??
    all.find((x) => x.concept.id === activeConceptId) ??
    all[0];

  const openTopic = async (topicId: string, conceptId?: string) => {
    if (topicId !== activeTopicId) await selectTopic(topicId, { keepView: true, conceptId });
  };

  return (
    <section
      data-tour="knowledge"
      className="px-7 pt-[18px] pb-5 flex flex-col gap-3.5 border-b border-hairline"
    >
      <div className="flex items-center justify-between gap-4">
        <PanelTitle icon={FolderKanban}>
          {learned} of {count(total, "concept")} learned
        </PanelTitle>
        <div className="flex items-center gap-5">
          <button
            type="button"
            onClick={() => setNewTopicModalOpen(true)}
            className="group min-h-10 flex items-center gap-1.5 text-[15.5px] font-semibold"
          >
            <Plus className="h-[18px] w-[18px]" />
            New topic
          </button>
          <PanelLink onClick={() => setActiveView("topics")}>
            {topics.length > TOPICS_SHOWN ? `All ${topics.length} topics` : "All topics"}
          </PanelLink>
        </div>
      </div>

      <div className="flex flex-col gap-[9px]">
        {rows?.map(({ topic, blindSpots }) => (
          <div key={topic.id} className="flex items-center gap-3.5">
            <button
              type="button"
              title={`Open the map for ${topic.title}`}
              onClick={() => void openTopic(topic.id).then(() => setActiveView("roadmap"))}
              className="w-[150px] min-[1180px]:w-[178px] shrink-0 text-left text-[15.5px] font-semibold leading-tight line-clamp-2 hover:underline underline-offset-4 decoration-2"
            >
              {topic.title}
            </button>
            <Squares
              topic={topic}
              blindSpots={blindSpots}
              pickedId={picked?.concept.id}
              onPick={setPickedId}
            />
            <span className="w-11 shrink-0 text-right font-mono text-[14.5px]">
              {topic.mastered_count}/{topic.concept_count}
            </span>
          </div>
        ))}
      </div>

      {picked && (
        <>
          <Legend />
          <div
            aria-live="polite"
            className="min-h-14 pl-4 pr-[7px] py-[7px] flex items-center justify-between gap-5 rounded-lg bg-sidebar"
          >
            <p className="text-[15.5px] leading-snug">
              <strong className="font-[650]">{picked.concept.title}</strong>
              <span className="ml-2">
                {picked.spot
                  ? `You’re ${Math.round(picked.spot.confidence_score * 100)}% sure. ${picked.spot.reasons[0] ?? ""}`
                  : standing(picked.concept)}
              </span>
            </p>
            <button
              type="button"
              onClick={() =>
                void openTopic(picked.topic.id, picked.concept.id).then(() =>
                  picked.spot ? openCheck(picked.concept.id) : studyConcept(picked.concept.id)
                )
              }
              className="btn-tool bg-canvas shrink-0"
            >
              {picked.spot ? "Test me on it" : LEVELS[picked.concept.mastery_level].action}
              <ArrowRight className="h-[17px] w-[17px]" />
            </button>
          </div>
        </>
      )}
    </section>
  );
};

function standing({ mastery_level, freshness }: Concept): string {
  const { label } = LEVELS[mastery_level];
  if (freshness === "due") return `${label}, time to go over it again`;
  if (freshness === "fading") return `${label}, starting to fade`;
  return label;
}

const Squares: React.FC<{
  topic: TopicDetail;
  blindSpots: BlindSpotInfo[];
  pickedId?: string;
  onPick: (conceptId: string) => void;
}> = ({ topic, blindSpots, pickedId, onPick }) => {
  const concepts = orderConcepts(topic);
  if (concepts.length === 0) {
    return <p className="flex-1 text-[15px] text-ink-muted">No roadmap yet</p>;
  }
  // With many concepts the squares get too narrow for a mark; their labels still say it all
  const roomForMarks = concepts.length <= 16;
  return (
    <div className={`flex-1 min-w-0 flex ${roomForMarks ? "gap-[5px]" : "gap-[3px]"}`}>
      {concepts.map((concept) => {
        const { label, cell } = LEVELS[concept.mastery_level];
        const isBlindSpot = blindSpots.some((b) => b.concept_id === concept.id);
        const name = `${concept.title}: ${label}${isBlindSpot ? ", blind spot" : ""}`;
        return (
          <button
            key={concept.id}
            type="button"
            title={name}
            aria-label={name}
            aria-pressed={concept.id === pickedId}
            onClick={() => onPick(concept.id)}
            className={`concept-square ${cell}`}
          >
            {roomForMarks &&
              (isBlindSpot ? (
                <BlindSpot className="h-5 w-5" />
              ) : (
                concept.mastery_level === "mastered" && <Check className="h-[18px] w-[18px]" />
              ))}
          </button>
        );
      })}
    </div>
  );
};

const Legend: React.FC = () => (
  <div className="flex flex-wrap items-center gap-x-[18px] gap-y-1.5 text-[15px]">
    {(["mastered", "practicing", "exposed", "unseen"] as const).map((level) => (
      <span key={level} className="inline-flex items-center gap-[7px]">
        <span
          aria-hidden="true"
          className={`h-3.5 w-3.5 rounded-[3px] border border-ink/70 ${LEVELS[level].cell}`}
        />
        {LEVELS[level].label}
      </span>
    ))}
    <span className="inline-flex items-center gap-1.5">
      <BlindSpot className="h-[19px] w-[19px]" />
      Blind spot
    </span>
  </div>
);

const Practice: React.FC = () => {
  const { activeConceptId, activeTopic, reviewProfile, sessions, openLabStarter, setActiveView } =
    useAppStore();
  const concept = activeTopic && lessonConcept(activeTopic, activeConceptId, sessions);
  const reviewed = reviewProfile && reviewProfile.challenges_completed > 0;

  return (
    <section className="flex-[1.15_1_300px] min-w-0 px-7 pt-[18px] pb-5 flex flex-col gap-3.5 border-r border-hairline">
      <PanelHead icon={Code2} link="Open practice" onClick={() => setActiveView("review")}>
        Practice
      </PanelHead>
      {reviewed ? (
        <>
          <div className="flex items-center gap-[22px]">
            <BigNumber value={Math.round(reviewProfile.overall_rating)} label="Review rating" />
            <RatingLine history={reviewProfile.rating_history} />
          </div>
          <div className="flex flex-col gap-2">
            <Skill label="Tracing code" score={reviewProfile.tracing_score} />
            <Skill label="Spotting bugs" score={reviewProfile.bug_spotting_score} />
            <Skill label="Edge cases" score={reviewProfile.edge_cases_score} />
            <Skill label="Performance" score={reviewProfile.performance_design_score} />
            <Skill label="Clarity and security" score={reviewProfile.clarity_security_score} />
          </div>
        </>
      ) : (
        <>
          <p className="text-[15.5px] leading-normal">
            Review some code to get a rating and see which skills need work.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setActiveView("review")} className="btn-tool">
              <Code2 className="h-5 w-5" />
              Review code
            </button>
            {concept && (
              <>
                <button
                  type="button"
                  onClick={() => void openLabStarter(concept.id, "concept")}
                  className="btn-tool"
                >
                  <FlaskConical className="h-5 w-5" />
                  Start a lab
                </button>
                <button
                  type="button"
                  onClick={() => void openLabStarter(concept.id, "debug")}
                  className="btn-tool"
                >
                  <Bug className="h-5 w-5" />
                  Break my code
                </button>
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
};

const RatingLine: React.FC<{ history: { rating_before: number; rating_after: number }[] }> = ({
  history,
}) => {
  const recent = history.slice(-REVIEWS_SHOWN);
  if (recent.length === 0) return null;
  const ratings = [recent[0].rating_before, ...recent.map((entry) => entry.rating_after)];
  const low = Math.min(...ratings);
  const range = Math.max(...ratings) - low || 1;
  const x = (i: number) => (i / (ratings.length - 1)) * 100;
  const y = (rating: number) => 100 - ((rating - low) / range) * 100;
  const last = ratings[ratings.length - 1];

  return (
    <div
      role="img"
      aria-label={`Rating over the last ${count(recent.length, "review")}: from ${Math.round(ratings[0])} to ${Math.round(last)}`}
      className="flex-1 min-w-0 h-[58px] pt-2 pb-2 pr-2 border-b border-hairline"
    >
      <div className="relative h-full">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full overflow-visible">
          <polyline
            points={ratings.map((rating, i) => `${x(i)},${y(rating)}`).join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span
          className="absolute left-full h-[13px] w-[13px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-ink bg-go"
          style={{ top: `${y(last)}%` }}
        />
      </div>
    </div>
  );
};

/** Scores run from 0 to 100. */
const Skill: React.FC<{ label: string; score: number }> = ({ label, score }) => (
  <div className="flex items-center gap-3 text-[15px]">
    <span className="w-[142px] shrink-0">{label}</span>
    <span aria-hidden="true" className="flex-1 h-[9px] rounded-[3px] bg-ink/15 overflow-hidden">
      <span
        className={`block h-full ${score < WEAK_SKILL ? "bg-alert" : "bg-go"}`}
        style={{ width: `${score}%` }}
      />
    </span>
    <span className="w-7 text-right font-mono text-[14px]">{Math.round(score)}</span>
  </div>
);

const Recall: React.FC = () => {
  const { recallStats, setActiveView } = useAppStore();
  const due = recallStats?.due_count ?? 0;
  const [first, setFirst] = useState<RecallCard | null>(null);

  useEffect(() => {
    if (due === 0) {
      setFirst(null);
      return;
    }
    let cancelled = false;
    api
      .getRecallDue({ limit: 1 })
      .then((session) => !cancelled && setFirst(session.cards[0] ?? null))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [due]);

  return (
    <section className="flex-[1_1_280px] min-w-0 px-7 pt-[18px] pb-5 flex flex-col gap-3.5">
      <PanelHead icon={Brain} link="Open recall" onClick={() => setActiveView("recall")}>
        Recall
      </PanelHead>
      {recallStats &&
        (due > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <BigNumber value={due} label={`Card${due === 1 ? "" : "s"} due`} />
            <button
              type="button"
              onClick={() => setActiveView("recall")}
              className="btn-second btn-lg"
            >
              Recall {count(due, "card")}
            </button>
          </div>
        ) : (
          <p className="text-[15.5px] leading-normal">{nothingDue(recallStats)}</p>
        ))}
      {recallStats && <Freshness stats={recallStats} />}
      {first && (
        <div className="pt-3.5 flex flex-col gap-1 border-t border-hairline">
          <p className="text-[15px] text-ink-muted">First card</p>
          <p className="text-[16.5px] font-semibold leading-snug line-clamp-3">{first.prompt}</p>
        </div>
      )}
    </section>
  );
};

function nothingDue({ total_cards, reviewed_today, next_due_at }: RecallSummaryStats): string {
  if (total_cards === 0) return "No recall cards yet. The tutor can suggest some while you study.";
  const next = next_due_at ? ` The next card is due ${formatRelativeTime(next_due_at)}.` : "";
  return reviewed_today > 0
    ? `Recall is done. You went through ${count(reviewed_today, "card")} today.${next}`
    : `No cards are due.${next}`;
}

const Freshness: React.FC<{ stats: RecallSummaryStats }> = ({ stats }) => {
  const parts = [
    { label: "fresh", count: stats.fresh_concepts, color: "bg-go" },
    { label: "fading", count: stats.fading_concepts, color: "bg-check" },
    { label: "due", count: stats.due_concepts, color: "bg-alert" },
  ];
  if (parts.every((p) => p.count === 0)) return null;

  return (
    <div className="flex flex-col gap-[9px]">
      <p className="text-[15px] text-ink-muted">How fresh your concepts are</p>
      <div aria-hidden="true" className="flex gap-[3px] h-3.5">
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
      <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-[15px]">
        {parts.map((p) => (
          <span key={p.label} className="inline-flex items-center gap-[7px]">
            <span aria-hidden="true" className={`h-3 w-3 rounded-[3px] border border-ink/70 ${p.color}`} />
            {p.count} {p.label}
          </span>
        ))}
      </div>
    </div>
  );
};

const YourDay: React.FC<{ fight?: BossFight }> = ({ fight }) => {
  const {
    activeTopic,
    misconceptions,
    notes,
    recallStats,
    reminders,
    openLabStarter,
    setActiveView,
  } = useAppStore();
  const today = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  const due = recallStats?.due_count ?? 0;
  // A boss fight is started from any concept in its module
  const fightConcept = activeTopic?.concepts.find((c) => fight?.concept_ids.includes(c.id));
  const lastNote = [...notes].sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
  const mistakes = misconceptions.filter((m) => !m.resolved);
  const section = "px-6 py-[18px] flex flex-col items-start gap-[9px]";

  return (
    <aside
      aria-label="Your day"
      className="relative z-20 flex-[1_1_260px] min-w-[260px] max-w-[390px] border-l border-hairline divide-y divide-hairline"
    >
      <section className={`${section} app-drag-region`}>
        <h2 className="text-[21px] font-[650] leading-tight">{today}</h2>
        <p className="text-[15.5px] leading-normal">
          {due > 0 ? `${count(due, "card")} due` : "No cards due"}
          {fight ? " and a boss fight ready." : "."}
        </p>
        <ModelPicker />
      </section>

      {fight && fightConcept && (
        <section className={section}>
          <h2 className="flex items-center gap-2.5 text-[18px] font-[650]">
            <Swords className="h-[23px] w-[23px] shrink-0" />
            Boss fight ready
          </h2>
          <p className="text-[15.5px] leading-normal">
            You’ve proven all {fight.concept_ids.length} concepts in {fight.title}. One program needs
            them together.
          </p>
          <button
            type="button"
            onClick={() => void openLabStarter(fightConcept.id, "boss")}
            className="btn-tool"
          >
            Start the fight
          </button>
        </section>
      )}

      <section className={section}>
        <PanelHead icon={NotePage} link="Open notes" onClick={() => setActiveView("notes")}>
          Notes
        </PanelHead>
        <p className="text-[15.5px] leading-normal">
          {lastNote
            ? `Last edited: ${lastNote.title}`
            : activeTopic
              ? "Nothing written for this topic yet."
              : "No notes yet."}
        </p>
        {mistakes.length > 0 && (
          <>
            <h3 className="mt-1.5 flex items-center gap-[9px] text-[16px] font-[650]">
              <AlertTriangle className="h-[21px] w-[21px] shrink-0" />
              {count(mistakes.length, "mistake")} to watch
            </h3>
            {mistakes.slice(0, MISTAKES_SHOWN).map((m) => (
              <p key={m.id} className="text-[15.5px] leading-normal line-clamp-3">
                “{m.description}”
              </p>
            ))}
          </>
        )}
      </section>

      <NextReminder reminders={reminders} />
    </aside>
  );
};

const NextReminder: React.FC<{ reminders: Reminder[] }> = ({ reminders }) => {
  const setActiveView = useAppStore((state) => state.setActiveView);
  const next = reminders
    .filter((r) => r.enabled && r.next_run_at)
    .sort((a, b) => Date.parse(a.next_run_at ?? "") - Date.parse(b.next_run_at ?? ""))[0];

  return (
    <section className="px-6 py-[18px] flex flex-col gap-[9px]">
      <PanelHead
        icon={Bell}
        link={next ? "Change" : "Add one"}
        onClick={() => setActiveView("reminders")}
      >
        {next ? "Next reminder" : "No reminders"}
      </PanelHead>
      {next?.next_run_at && (
        <p className="text-[15.5px] leading-normal">
          {next.title}, {reminderTime(new Date(next.next_run_at))}
        </p>
      )}
      {next?.schedule_type === "weekly" && (
        <div
          role="img"
          aria-label={`Every ${next.days_of_week.map((d) => WEEKDAY_LABELS[d]).join(", ")}`}
          className="flex gap-[5px]"
        >
          {WEEKDAY_LABELS.map((day, i) => (
            <span
              key={day}
              className={`flex-1 h-8 grid place-items-center rounded-md border font-mono text-[14px] ${
                next.days_of_week.includes(i)
                  ? "bg-alert-soft border-ink/55 font-semibold"
                  : "border-hairline"
              }`}
            >
              {day[0]}
            </span>
          ))}
        </div>
      )}
    </section>
  );
};

/** "today at 7:00 PM", or "Friday, December 25 at 7:00 PM" */
function reminderTime(when: Date): string {
  const time = when.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const day =
    when.toDateString() === new Date().toDateString()
      ? "today"
      : when.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  return `${day} at ${time}`;
}

type IconType = React.ComponentType<{ className?: string }>;

const PanelTitle: React.FC<{ icon: IconType; children: React.ReactNode }> = ({
  icon: Icon,
  children,
}) => (
  <h2 className="flex items-center gap-[11px] text-[20px] font-[650] leading-tight">
    <Icon className="h-[23px] w-[23px] shrink-0" />
    <span>{children}</span>
  </h2>
);

const PanelLink: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({
  onClick,
  children,
}) => (
  <button
    type="button"
    onClick={onClick}
    className="group min-h-10 shrink-0 flex items-center gap-[7px] text-[15.5px] font-semibold"
  >
    {children}
    <ArrowRight className="h-[18px] w-[18px] transition-transform duration-200 group-hover:translate-x-[5px]" />
  </button>
);

const PanelHead: React.FC<{
  icon: IconType;
  link: string;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ icon, link, onClick, children }) => (
  <div className="w-full flex items-center justify-between gap-3">
    <PanelTitle icon={icon}>{children}</PanelTitle>
    <PanelLink onClick={onClick}>{link}</PanelLink>
  </div>
);

const BigNumber: React.FC<{ value: number; label: string }> = ({ value, label }) => (
  <p className="shrink-0">
    <span className="block font-editorial text-[36px] font-[650] leading-none tracking-[-0.02em]">
      {value}
    </span>
    <span className="text-[15px] text-ink-muted">{label}</span>
  </p>
);
