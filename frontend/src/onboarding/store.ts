import { create } from "zustand";
import { api } from "../api/client";
import { useAppStore } from "../stores/useAppStore";
import type { ProviderTestResponse, TopicDetail } from "../types/api";

/** Ways to get a model. "demo" is the offline tutor with canned answers. */
export type Choice = "claude" | "codex" | "gemini" | "ollama" | "key" | "computer" | "demo";
export type Level = "new" | "some" | "user";
export type TipId = "lab" | "stuck" | "passed" | "blind-spot" | "cards" | "voice";

export const LAST_STEP = 6;

/** What survives quitting halfway. Never holds an API key. */
interface Saved {
  /** Setup is over: finished, skipped, or never needed. */
  finished: boolean;
  step: number;
  choice: Choice | null;
  /** The endpoint and tunnel made on the way, so going back changes them instead of adding more. */
  endpointId: string | null;
  tunnelId: string | null;
  /** The cloud service `endpointId` holds a key for. */
  keyService: string | null;
  draft: { title: string; goal: string; level: Level };
  /** Setup ended without a real model: home offers to finish it. */
  modelMissing: boolean;
  tipsOff: boolean;
  tipsSeen: TipId[];
  firstDay: string | null;
}

type MapState =
  | { status: "idle" }
  | { status: "drawing"; startedAt: number }
  | { status: "done"; topic: TopicDetail }
  | { status: "failed"; error: string };

type TestState =
  | { status: "idle" }
  | { status: "running" }
  | { status: "done"; result: ProviderTestResponse };

interface OnboardingState extends Saved {
  phase: "off" | "setup" | "tour" | "ready";
  tourStop: number;
  /** The tour was started from the menu, so it ends where it began. */
  replaying: boolean;
  /** The model picked in setup, as a provider id. */
  providerId: string | null;
  test: TestState;
  map: MapState;
  tip: TipId | null;

  begin: () => void;
  goTo: (step: number) => void;
  update: (patch: Partial<Saved> & { providerId?: string | null }) => void;
  runTest: () => Promise<void>;
  drawMap: () => Promise<void>;
  skipSetup: () => void;
  /** Go on with the offline tutor. */
  takeDemo: () => Promise<void>;
  connectModel: () => void;
  startTour: () => void;
  goToStop: (stop: number) => void;
  endTour: () => void;
  finish: () => void;
  offerTip: (tip: TipId) => void;
  closeTip: () => void;
}

const STORAGE_KEY = "learning-harness:onboarding:v1";
/** Set by the tutorial this replaced: its owner already knows the app. */
const OLD_TUTORIAL_KEY = "learning-harness:tutorial-seen:v3";

const FRESH: Saved = {
  finished: false,
  step: 1,
  choice: null,
  endpointId: null,
  tunnelId: null,
  keyService: null,
  draft: { title: "", goal: "", level: "new" },
  modelMissing: false,
  tipsOff: false,
  tipsSeen: [],
  firstDay: null,
};

function read(): Saved | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? { ...FRESH, ...(JSON.parse(raw) as Partial<Saved>) } : null;
  } catch {
    return null;
  }
}

function usedTheAppBefore(): boolean {
  try {
    return window.localStorage.getItem(OLD_TUTORIAL_KEY) === "1";
  } catch {
    return false;
  }
}

const today = () => new Date().toDateString();

const LEVEL_NOTE: Record<Level, string> = {
  new: "I'm new to this.",
  some: "I know a little about this already.",
  user: "I already use this and want to go deeper.",
};

/** One model for every job. It can be split up later in Settings. */
async function routeEverythingTo(providerId: string): Promise<void> {
  await api.updateSettings({
    routing: {
      default_provider: providerId,
      roadmap_provider: null,
      tutor_provider: null,
      review_provider: null,
      voice_provider: null,
      lab_provider: null,
    },
  });
  const app = useAppStore.getState();
  app.setSelectedProvider("");
  await app.refreshProviders();
}

/** Only one tip per time the app is opened. */
let tipShown = false;

export const useOnboarding = create<OnboardingState>((set, get) => {
  /** Change what is saved, and save it. */
  const save = (patch: Partial<OnboardingState>) => {
    set(patch);
    const state = get();
    const saved = Object.fromEntries(
      (Object.keys(FRESH) as (keyof Saved)[]).map((key) => [key, state[key]])
    );
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    } catch {
      // Private mode: setup still works, it just can't resume
    }
  };

  /** Remove the endpoint or tunnel made on the way if the model in use doesn't need it. */
  const removeLeftovers = async () => {
    const { endpointId, tunnelId, choice } = get();
    const inUse = useAppStore.getState().taskProviders.tutor;
    const usesEndpoint = endpointId !== null && inUse === `endpoint:${endpointId}`;
    if (endpointId && !usesEndpoint) {
      await api.deleteModelEndpoint(endpointId).catch(() => undefined);
      save({ endpointId: null, keyService: null });
    }
    if (tunnelId && !(usesEndpoint && choice === "computer")) {
      await api.deleteSSHTunnel(tunnelId).catch(() => undefined);
      save({ tunnelId: null });
    }
  };

  return {
    ...(read() ?? FRESH),
    phase: "off",
    tourStop: 0,
    replaying: false,
    providerId: null,
    test: { status: "idle" },
    map: { status: "idle" },
    tip: null,

    begin: () => {
      const saved = read();
      if (saved?.finished || get().phase !== "off") return;
      const { topics } = useAppStore.getState();
      if (!saved && (topics.length > 0 || usedTheAppBefore())) {
        // Someone who already uses Educat: no setup and no tips
        save({ finished: true, tipsOff: true });
        return;
      }
      // Quit while the map was being drawn: it either arrived, or has to be asked for again
      const drawn = topics.find((t) => t.title === saved?.draft.title.trim());
      if (saved && saved.step >= 5 && drawn) {
        save({ phase: "ready" });
        return;
      }
      // Step 4 needs the choice made in step 3 again, and step 6 what was typed in step 5
      const step = saved?.step ?? 1;
      save({
        phase: "setup",
        step: step === 4 ? 3 : Math.min(step, 5),
        firstDay: saved?.firstDay ?? today(),
      });
    },

    goTo: (step) => save({ step }),
    update: (patch) => save(patch),

    runTest: async () => {
      const { providerId } = get();
      if (!providerId || get().test.status === "running") return;
      set({ test: { status: "running" } });
      let result: ProviderTestResponse;
      try {
        result = await api.testProvider(providerId);
        if (result.ok) {
          await routeEverythingTo(providerId);
        }
      } catch (err) {
        result = {
          ok: false,
          reply: "",
          latency_ms: 0,
          cause: "unreachable",
          detail: err instanceof Error ? err.message : "Unknown error",
        };
      }
      if (get().providerId !== providerId) return; // they chose another one meanwhile
      if (result.ok) {
        save({ modelMissing: false });
        void removeLeftovers();
      }
      set({ test: { status: "done", result } });
    },

    drawMap: async () => {
      if (get().map.status === "drawing") return;
      const { title, goal, level } = get().draft;
      save({ step: 6 });
      set({ map: { status: "drawing", startedAt: Date.now() } });
      try {
        const app = useAppStore.getState();
        // An earlier try may have arrived after the window was closed or reloaded
        await app.refreshTopics();
        const arrived = useAppStore.getState().topics.find((t) => t.title === title.trim());
        const topic = arrived
          ? await api.getTopic(arrived.id)
          : await api.createTopic({
              title: title.trim(),
              goal: `${goal.trim() || `Understand ${title.trim()} well enough to use it with confidence.`} ${LEVEL_NOTE[level]}`,
              generate_roadmap: true,
            });
        await app.refreshTopics();
        await app.selectTopic(topic.id, { keepView: true });
        app.setActiveView("home");
        set({ map: { status: "done", topic } });
      } catch (err) {
        set({
          map: { status: "failed", error: err instanceof Error ? err.message : "Unknown error" },
        });
      }
    },

    skipSetup: () => {
      const { topics, taskProviders, setActiveView } = useAppStore.getState();
      const modelMissing = taskProviders.tutor === "mock";
      setActiveView("home");
      save({ finished: true, modelMissing, step: 1, phase: "off" });
      void removeLeftovers();
      // Nothing to show around yet without a topic
      if (topics.length > 0) get().startTour();
    },

    takeDemo: async () => {
      await routeEverythingTo("mock").catch(() => undefined);
      save({ modelMissing: true, providerId: null });
      void removeLeftovers();
      if (useAppStore.getState().topics.length > 0) get().finish();
      else save({ step: 5 });
    },

    connectModel: () => {
      set({ test: { status: "idle" }, providerId: null });
      save({ phase: "setup", step: 2 });
    },

    startTour: () => {
      if (useAppStore.getState().topics.length === 0) {
        save({ phase: "setup", step: 1, finished: false });
        return;
      }
      set({ replaying: get().finished });
      save({ phase: "tour", tourStop: 0, finished: true });
      get().goToStop(0);
    },

    goToStop: (tourStop) => {
      set({ tourStop });
      const app = useAppStore.getState();
      if (tourStop === 1) void app.openCurrentLesson();
      else app.setActiveView("home");
    },

    endTour: () => {
      useAppStore.getState().setActiveView("home");
      save({ phase: get().replaying ? "off" : "ready" });
    },

    finish: () => save({ finished: true, phase: "off" }),

    offerTip: (tip) => {
      const { finished, phase, tipsOff, tipsSeen } = get();
      if (!finished || phase !== "off" || tipsOff || tipShown || tipsSeen.includes(tip)) return;
      tipShown = true;
      save({ tip, tipsSeen: [...tipsSeen, tip] });
    },

    closeTip: () => set({ tip: null }),
  };
});

/** True from the second day someone uses the app. */
export function isAnotherDay(): boolean {
  const { firstDay } = useOnboarding.getState();
  return firstDay !== null && firstDay !== today();
}
