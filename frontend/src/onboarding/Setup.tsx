import React, { useState } from "react";
import { ArrowRight, Bell, BookOpen, Brain, FlaskConical } from "../components/icons";
import { api } from "../api/client";
import { useAppStore } from "../stores/useAppStore";
import { WEEKDAY_LABELS } from "../utils/format";
import { CheckModel } from "./CheckModel";
import { Choose } from "./Choose";
import { Connect } from "./Connect";
import { HappyCat, Step } from "./parts";
import { useOnboarding } from "./store";
import { DrawMap, FirstTopic } from "./Topic";

/** First-time setup: from nothing to a model that answers and a map to follow. */
export const Setup: React.FC = () => {
  const { phase, step } = useOnboarding();
  if (phase === "ready") return <Ready />;
  if (step === 2) return <Choose />;
  if (step === 3) return <Connect />;
  if (step === 4) return <CheckModel />;
  if (step === 5) return <FirstTopic />;
  if (step === 6) return <DrawMap />;
  return <Welcome />;
};

const Welcome: React.FC = () => {
  const { goTo, skipSetup } = useOnboarding();
  return (
    <Step
      title="Hi, I’m Educat"
      text="I help you really learn technical things, not just get answers."
      picture={<HappyCat />}
      pictureClass="bg-pick"
      onSubmit={() => goTo(2)}
      actions={
        <>
          <button type="button" onClick={skipSetup} className="btn-second btn-lg">
            Look around first
          </button>
          <button type="submit" className="btn-main btn-lg">
            Get started
            <ArrowRight className="h-5 w-5" />
          </button>
        </>
      }
    >
      <ul>
        {[
          { icon: BookOpen, name: "Learn", text: "with a tutor that asks as well as tells" },
          { icon: FlaskConical, name: "Practice", text: "in small labs that check your work" },
          { icon: Brain, name: "Remember", text: "with cards that come back at the right time" },
        ].map(({ icon: Icon, name, text }) => (
          <li key={name} className="min-h-[54px] flex items-center gap-[15px] border-t border-hairline text-[16.5px]">
            <Icon className="h-[26px] w-[26px] shrink-0" />
            <span>
              <strong className="font-[650]">{name}</strong> {text}
            </span>
          </li>
        ))}
      </ul>
    </Step>
  );
};

/** After the tour: a reminder if they want one, and the first lesson. */
const Ready: React.FC = () => {
  const { activeTopic, activeConceptId, openCurrentLesson, pushToast, refreshReminders } = useAppStore();
  const finish = useOnboarding((state) => state.finish);
  const [days, setDays] = useState<number[]>([]);
  const [time, setTime] = useState("19:00");
  const [busy, setBusy] = useState(false);
  const first = activeTopic?.concepts.find((c) => c.id === activeConceptId);

  const leave = async (toLesson: boolean) => {
    if (busy) return;
    setBusy(true);
    if (days.length > 0) {
      try {
        await api.createReminder({
          title: "Time to learn",
          message: "A few minutes is enough.",
          schedule_type: "weekly",
          time_of_day: time || "19:00",
          days_of_week: days,
        });
        void refreshReminders();
        // The first notification is what makes macOS ask for permission
        void window.learningDesktop?.showNotification?.({
          title: "Reminders are on",
          body: "Educat will let you know when it’s time to learn.",
        });
      } catch (err) {
        pushToast({
          kind: "error",
          title: "Couldn’t save the reminder",
          description: err instanceof Error ? err.message : undefined,
        });
      }
    }
    if (toLesson) await openCurrentLesson();
    finish();
  };

  return (
    <Step
      title="You’re ready"
      text={
        first && (
          <>
            First up is <strong className="font-[650]">{first.title}</strong>.
          </>
        )
      }
      picture={<HappyCat />}
      pictureClass="bg-pick"
      onSubmit={() => void leave(true)}
      actions={
        <>
          <button type="button" disabled={busy} onClick={() => void leave(false)} className="btn-second btn-lg">
            Go to home
          </button>
          <button type="submit" disabled={busy} className="btn-main btn-lg">
            Start my first lesson
            <ArrowRight className="h-5 w-5" />
          </button>
        </>
      }
    >
      <div className="pt-[18px] flex flex-col gap-[13px] border-t border-hairline">
        <h2 className="flex items-center gap-[11px] text-[20px] font-[650]">
          <Bell className="h-6 w-6 shrink-0" />
          Want a nudge?
        </h2>
        <p className="text-[16px] leading-normal">
          Pick some days and Educat will remind you. Your computer may ask if that’s okay.
        </p>
        <div role="group" aria-label="Days" className="flex flex-wrap gap-1.5">
          {WEEKDAY_LABELS.map((day, i) => (
            <button
              key={day}
              type="button"
              aria-label={day}
              aria-pressed={days.includes(i)}
              onClick={() =>
                setDays((prev) => (prev.includes(i) ? prev.filter((d) => d !== i) : [...prev, i]))
              }
              className="btn-tool h-11 w-11 justify-center p-0 font-mono"
            >
              {day[0]}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-3 text-[16px] font-semibold">
          At
          <input
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className="field w-[150px] font-normal"
          />
        </label>
      </div>
    </Step>
  );
};
