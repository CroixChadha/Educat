import React, { useEffect } from "react";
import { BlindSpot, Brain, ClipboardCheck, FlaskConical, Lightbulb, Mic } from "../components/icons";
import { useAppStore } from "../stores/useAppStore";
import { isAnotherDay, useOnboarding, type TipId } from "./store";

const TIPS: Record<TipId, { icon: React.ComponentType<{ className?: string }>; title: string; text: string }> = {
  lab: { icon: FlaskConical, title: "Your first lab", text: "Run your code any time. The tests tell you what’s missing." },
  stuck: { icon: Lightbulb, title: "Stuck is fine", text: "Ask for a hint. Hint 1 is only a nudge." },
  passed: { icon: ClipboardCheck, title: "That counted", text: "Watch the square for this concept on your home page." },
  "blind-spot": {
    icon: BlindSpot,
    title: "A blind spot",
    text: "You feel sure about something that nothing backs up yet. A two-minute check settles it.",
  },
  cards: { icon: Brain, title: "Cards to recall", text: "These are from what you studied. Answer in your own words." },
  voice: { icon: Mic, title: "Welcome back", text: "You can also talk it through. The microphone in the answer box turns voice on." },
};

/** One small tip, the first time something comes up, and never more than one per visit. */
export const Tips: React.FC = () => {
  const { closeTip, offerTip, tip } = useOnboarding();
  const { activeExerciseId, activeView, recallStats } = useAppStore();
  const due = recallStats?.due_count ?? 0;

  // The rest are offered where they happen: lab results in Study, blind spots on home
  useEffect(() => {
    if (activeView === "study" && isAnotherDay()) offerTip("voice");
    if (activeView === "study" && activeExerciseId) offerTip("lab");
    if (activeView === "home" && due > 0) offerTip("cards");
  }, [activeExerciseId, activeView, due, offerTip]);

  if (!tip) return null;
  const { icon: Icon, title, text } = TIPS[tip];
  return (
    <aside
      role="status"
      // In Study, on the tutor's side and above the answer box: the tips there are about the lab
      className={`fixed ${activeView === "study" ? "bottom-[152px] left-[112px]" : "bottom-5 right-5"} z-40 w-[330px] px-[18px] py-4 flex gap-3.5 rounded-[11px] border border-ink/60 bg-pick-soft text-ink shadow-xl`}
    >
      <Icon className="h-[25px] w-[25px] shrink-0 mt-0.5" />
      <div className="flex flex-col items-start gap-1">
        <h2 className="text-[16.5px] font-[650]">{title}</h2>
        <p className="text-[15px] leading-normal">{text}</p>
        <button type="button" onClick={closeTip} className="btn-tool mt-2 min-h-[38px] bg-canvas">
          Got it
        </button>
      </div>
    </aside>
  );
};
