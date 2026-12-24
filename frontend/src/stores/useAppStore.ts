import { create } from "zustand";
import { ApiError, api } from "../api/client";
import type {
  Concept,
  Exercise,
  LabJob,
  LabKind,
  LabLanguage,
  MasteryLevel,
  Message,
  Misconception,
  NavView,
  Note,
  ProviderInfo,
  ProvidersResponse,
  RecallSummaryStats,
  Reminder,
  Resource,
  ReviewerSkillProfile,
  Session,
  TopicDetail,
  TopicSummary,
  TutorMode,
} from "../types/api";
import { currentConcept, lessonConcept } from "../utils/concepts";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  kind: "info" | "success" | "warning" | "error";
  title: string;
  description?: string;
  action?: ToastAction;
}

interface AppState {
  // Phase 3 Stage B: the concept being checked ("Test me"), if any
  checkTarget: { conceptId: string; kind: "quick" | "prereq" } | null;

  // Phase 3 Stage C: the lab being written (kept here so it survives changing views)
  labJob: LabJob | null;
  labStarterOpen: boolean;
  /** The kind of lab the starter opens on. */
  labStarterKind: LabKind;

  // Connection & Bootstrap
  backendConnected: boolean;
  backendVersion: string | null;
  bootstrapped: boolean;

  // Navigation & Modals
  activeView: NavView;
  newTopicModalOpen: boolean;
  tutorialOpen: boolean;
  tutorialDocked: boolean;
  tutorialStageIndex: number;
  completedTutorialStages: number[];

  // Providers & Tutor
  providers: ProviderInfo[];
  selectedProvider: string;
  providerOverride: string | null;
  taskProviders: ProvidersResponse["task_providers"];
  tutorMode: TutorMode;

  // Topics & Concepts
  topics: TopicSummary[];
  activeTopicId: string | null;
  activeTopic: TopicDetail | null;
  activeConceptId: string | null;
  loadingTopic: boolean;

  // Sessions & Messages
  sessions: Session[];
  activeSessionId: string | null;
  messages: Message[];

  // Labs
  exercises: Exercise[];
  activeExerciseId: string | null;

  // Notes, Misconceptions, Resources (for active topic)
  notes: Note[];
  misconceptions: Misconception[];
  resources: Resource[];

  // Reminders (global)
  reminders: Reminder[];

  // Code Review Arena profile (global)
  reviewProfile: ReviewerSkillProfile | null;

  // Phase 3 Stage D: Daily Recall summary stats (global)
  recallStats: RecallSummaryStats | null;

  // Toasts
  toasts: ToastItem[];

  // Actions
  setActiveView: (view: NavView) => void;
  setNewTopicModalOpen: (open: boolean) => void;
  openTutorial: (stageIndex?: number) => void;
  closeTutorial: () => void;
  toggleTutorial: () => void;
  setTutorialDocked: (docked: boolean) => void;
  setTutorialStage: (stageIndex: number) => void;
  markTutorialStageComplete: (stageIndex: number) => void;
  resetTutorialProgress: () => void;
  setSelectedProvider: (provider: string) => void;
  setTutorMode: (mode: TutorMode) => void;
  setActiveConceptId: (conceptId: string | null) => void;
  setActiveExerciseId: (exerciseId: string | null) => void;
  setActiveSessionId: (sessionId: string | null) => void;
  setMessages: (messages: Message[]) => void;
  appendMessage: (message: Message) => void;
  upsertExercise: (exercise: Exercise) => void;
  setExercises: (exercises: Exercise[]) => void;
  setNotes: (notes: Note[]) => void;
  setMisconceptions: (misconceptions: Misconception[]) => void;
  setResources: (resources: Resource[]) => void;
  setReminders: (reminders: Reminder[]) => void;
  setReviewProfile: (profile: ReviewerSkillProfile | null) => void;
  setBackendConnected: (connected: boolean, version?: string | null) => void;

  pushToast: (toast: Omit<ToastItem, "id">, durationMs?: number) => void;
  dismissToast: (id: string) => void;

  // Async loaders
  bootstrap: () => Promise<void>;
  refreshProviders: () => Promise<void>;
  refreshTopics: () => Promise<void>;
  refreshReminders: () => Promise<void>;
  refreshReviewProfile: () => Promise<void>;
  refreshRecallStats: () => Promise<void>;
  selectTopic: (topicId: string, options?: { keepView?: boolean; conceptId?: string }) => Promise<void>;
  createTopic: (payload: {
    title: string;
    goal: string;
    provider?: string;
    generate_roadmap?: boolean;
  }) => Promise<TopicDetail>;
  deleteTopic: (topicId: string) => Promise<void>;
  regenerateActiveRoadmap: () => Promise<void>;
  updateConceptMastery: (
    conceptId: string,
    payload: { mastery_level?: MasteryLevel; confidence_score?: number }
  ) => Promise<Concept | null>;
  loadConceptExercises: (conceptId: string) => Promise<void>;
  ensureSessionForConcept: (conceptId: string | null) => Promise<Session | null>;
  loadSessionMessages: (sessionId: string) => Promise<void>;
  /** Reload the active topic's mastery data without touching the open session or lab. */
  refreshActiveTopic: () => Promise<void>;
  startLab: (options: {
    kind: LabKind;
    conceptId: string;
    moduleId?: string;
    language: LabLanguage;
    provider?: string;
  }) => Promise<void>;
  cancelLab: () => Promise<void>;
  dismissLabJob: () => void;
  openLab: (exercise: Exercise) => Promise<void>;
  /** Open the study screen on a concept of the active topic, with its chat and labs. */
  studyConcept: (conceptId: string) => Promise<void>;
  /** Open the study screen on the lesson the learner is in the middle of. */
  openCurrentLesson: () => Promise<void>;
  /** Like studyConcept, with the choice of labs open. */
  openLabStarter: (conceptId: string, kind: LabKind) => Promise<void>;
  setLabStarterOpen: (open: boolean) => void;
  openCheck: (conceptId: string, kind?: "quick" | "prereq") => void;
  closeCheck: () => void;
  applyMasteryEvent: (
    topicId: string,
    conceptId: string,
    masteryLevel: MasteryLevel,
    masteryPercent: number
  ) => void;
}

const TUTORIAL_SEEN_KEY = "learning-harness:tutorial-seen:v3";
const TUTORIAL_COMPLETED_KEY = "learning-harness:tutorial-completed:v3";

function loadInitialTutorialOpen(): boolean {
  try {
    return window.localStorage.getItem(TUTORIAL_SEEN_KEY) !== "1";
  } catch {
    return true;
  }
}

function loadCompletedTutorialStages(): number[] {
  try {
    const raw = window.localStorage.getItem(TUTORIAL_COMPLETED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((n) => typeof n === "number") : [];
  } catch {
    return [];
  }
}

function persistTutorialSeen(): void {
  try {
    window.localStorage.setItem(TUTORIAL_SEEN_KEY, "1");
  } catch {
    // ignore storage restrictions
  }
}

function persistCompletedTutorialStages(stages: number[]): void {
  try {
    window.localStorage.setItem(TUTORIAL_COMPLETED_KEY, JSON.stringify(stages));
  } catch {
    // ignore storage restrictions
  }
}

export const useAppStore = create<AppState>((set, get) => ({
  backendConnected: false,
  backendVersion: null,
  bootstrapped: false,
  checkTarget: null,
  labJob: null,
  labStarterOpen: false,
  labStarterKind: "concept",

  activeView: "home",
  newTopicModalOpen: false,
  tutorialOpen: loadInitialTutorialOpen(),
  tutorialDocked: false,
  tutorialStageIndex: 0,
  completedTutorialStages: loadCompletedTutorialStages(),

  providers: [],
  selectedProvider: "mock",
  providerOverride: null,
  taskProviders: { tutor: "mock", voice: "mock", review: "mock", lab: "mock", roadmap: "mock" },
  tutorMode: "explain",

  topics: [],
  activeTopicId: null,
  activeTopic: null,
  activeConceptId: null,
  loadingTopic: false,

  sessions: [],
  activeSessionId: null,
  messages: [],

  exercises: [],
  activeExerciseId: null,

  notes: [],
  misconceptions: [],
  resources: [],

  reminders: [],
  reviewProfile: null,
  recallStats: null,
  toasts: [],

  // Leaving the study screen closes the lab starter, so it never reopens on another concept
  setActiveView: (activeView) =>
    set(
      activeView === "study"
        ? { activeView }
        : { activeView, labStarterOpen: false, labStarterKind: "concept" }
    ),
  setNewTopicModalOpen: (newTopicModalOpen) => set({ newTopicModalOpen }),
  openTutorial: (stageIndex) =>
    set((state) => ({
      tutorialOpen: true,
      tutorialStageIndex:
        typeof stageIndex === "number" ? stageIndex : state.tutorialStageIndex,
    })),
  closeTutorial: () => {
    persistTutorialSeen();
    set({ tutorialOpen: false });
  },
  toggleTutorial: () =>
    set((state) => {
      if (state.tutorialOpen) {
        persistTutorialSeen();
        return { tutorialOpen: false };
      }
      return { tutorialOpen: true };
    }),
  setTutorialDocked: (tutorialDocked) => set({ tutorialDocked }),
  setTutorialStage: (tutorialStageIndex) =>
    set((state) => {
      const prev = state.tutorialStageIndex;
      const completed = state.completedTutorialStages.includes(prev)
        ? state.completedTutorialStages
        : [...state.completedTutorialStages, prev];
      persistCompletedTutorialStages(completed);
      return { tutorialStageIndex, completedTutorialStages: completed };
    }),
  markTutorialStageComplete: (stageIndex) =>
    set((state) => {
      if (state.completedTutorialStages.includes(stageIndex)) return state;
      const completed = [...state.completedTutorialStages, stageIndex];
      persistCompletedTutorialStages(completed);
      return { completedTutorialStages: completed };
    }),
  resetTutorialProgress: () => {
    try {
      window.localStorage.removeItem(TUTORIAL_COMPLETED_KEY);
    } catch {
      // ignore
    }
    set({ tutorialStageIndex: 0, completedTutorialStages: [] });
  },
  setSelectedProvider: (id) => set((state) => ({
    providerOverride: id || null,
    selectedProvider: id || state.taskProviders.tutor,
  })),
  setTutorMode: (tutorMode) => set({ tutorMode }),
  setActiveConceptId: (activeConceptId) => set({ activeConceptId }),
  setActiveExerciseId: (activeExerciseId) => set({ activeExerciseId }),
  setActiveSessionId: (activeSessionId) => set({ activeSessionId }),
  setMessages: (messages) => set({ messages }),
  appendMessage: (message) =>
    set((state) => {
      if (state.messages.some((m) => m.id === message.id)) {
        return state;
      }
      return { messages: [...state.messages, message] };
    }),
  upsertExercise: (exercise) =>
    set((state) => {
      const exists = state.exercises.some((e) => e.id === exercise.id);
      const next = exists
        ? state.exercises.map((e) => (e.id === exercise.id ? exercise : e))
        : [exercise, ...state.exercises];
      return { exercises: next, activeExerciseId: exercise.id };
    }),
  setExercises: (exercises) => set({ exercises }),
  setNotes: (notes) => set({ notes }),
  setMisconceptions: (misconceptions) => set({ misconceptions }),
  setResources: (resources) => set({ resources }),
  setReminders: (reminders) => set({ reminders }),
  setReviewProfile: (reviewProfile) => set({ reviewProfile }),
  setBackendConnected: (backendConnected, version) =>
    set((state) => ({
      backendConnected,
      backendVersion: version !== undefined ? version : state.backendVersion,
    })),

  pushToast: (toast, durationMs = 5000) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    set((state) => ({ toasts: [...state.toasts, { ...toast, id }] }));
    if (durationMs > 0) {
      window.setTimeout(() => {
        get().dismissToast(id);
      }, durationMs);
    }
  },

  dismissToast: (id) =>
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),

  bootstrap: async () => {
    try {
      const [health, providersRes, topics, reminders, reviewProfile, recallStats] =
        await Promise.all([
          api.getHealth(),
          api.getProviders(),
          api.listTopics(),
          api.listReminders(),
          api.getReviewProfile().catch(() => null),
          api.getRecallStats().catch(() => null),
        ]);

      set({
        backendConnected: health.status === "ok",
        backendVersion: health.version,
        providers: providersRes.providers,
        taskProviders: providersRes.task_providers,
        selectedProvider: get().providerOverride ?? providersRes.task_providers.tutor,
        topics,
        reminders,
        reviewProfile,
        recallStats,
        bootstrapped: true,
      });

      const currentTopicId = get().activeTopicId;
      if (currentTopicId && topics.some((t) => t.id === currentTopicId)) {
        await get().selectTopic(currentTopicId, { keepView: true });
      } else if (topics.length > 0) {
        await get().selectTopic(topics[0].id, { keepView: true });
      }
    } catch {
      set({ backendConnected: false, bootstrapped: true });
    }
  },

  refreshProviders: async () => {
    try {
      const providersRes = await api.getProviders();
      // Never silently replace a pinned model after endpoint removal.
      set((state) => ({
        providers: providersRes.providers,
        taskProviders: providersRes.task_providers,
        selectedProvider: state.providerOverride ?? providersRes.task_providers.tutor,
      }));
    } catch {
      // ignore transient errors
    }
  },

  refreshTopics: async () => {
    try {
      const topics = await api.listTopics();
      set({ topics });
    } catch {
      // ignore transient errors
    }
  },

  refreshReminders: async () => {
    try {
      const reminders = await api.listReminders();
      set({ reminders });
    } catch {
      // ignore
    }
  },

  refreshReviewProfile: async () => {
    try {
      const reviewProfile = await api.getReviewProfile();
      set({ reviewProfile });
    } catch {
      // ignore transient errors
    }
  },

  refreshRecallStats: async () => {
    try {
      const recallStats = await api.getRecallStats();
      set({ recallStats });
    } catch {
      // ignore transient errors
    }
  },

  selectTopic: async (topicId, options) => {
    set({ loadingTopic: true, activeTopicId: topicId });
    try {
      const [detail, sessions, notes, misconceptions, resources] = await Promise.all([
        api.getTopic(topicId),
        api.listSessions(topicId),
        api.listNotes(topicId),
        api.listMisconceptions(topicId),
        api.listResources(topicId),
      ]);

      const preferredConceptId =
        options?.conceptId && detail.concepts.some((c) => c.id === options.conceptId)
          ? options.conceptId
          : (currentConcept(detail, sessions) ?? detail.concepts[0])?.id ?? null;

      set((state) => ({
        activeTopic: detail,
        activeTopicId: detail.id,
        activeConceptId: preferredConceptId,
        sessions,
        notes,
        misconceptions,
        resources,
        loadingTopic: false,
        topics: state.topics.map((t) =>
          t.id === detail.id
            ? {
                ...t,
                title: detail.title,
                goal: detail.goal,
                mastery_percent: detail.mastery_percent,
                concept_count: detail.concept_count,
                mastered_count: detail.mastered_count,
                last_studied_at: detail.last_studied_at,
                provider: detail.provider,
              }
            : t
        ),
      }));

      if (preferredConceptId) {
        await get().loadConceptExercises(preferredConceptId);
      } else {
        set({ exercises: [], activeExerciseId: null });
      }

      // Restore matching session if available
      const matchingSession =
        sessions.find((s) => s.concept_id === preferredConceptId) ?? sessions[0] ?? null;
      if (matchingSession) {
        set({ activeSessionId: matchingSession.id, tutorMode: matchingSession.mode });
        await get().loadSessionMessages(matchingSession.id);
      } else {
        set({ activeSessionId: null, messages: [] });
      }
    } catch (err) {
      set({ loadingTopic: false });
      get().pushToast({
        kind: "error",
        title: "Could not load topic",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  },

  createTopic: async (payload) => {
    const detail = await api.createTopic(payload);
    const topics = await api.listTopics();
    set({
      topics,
      activeTopicId: detail.id,
      activeTopic: detail,
      activeConceptId: detail.concepts[0]?.id ?? null,
      activeView: "roadmap",
      newTopicModalOpen: false,
      sessions: [],
      activeSessionId: null,
      messages: [],
      exercises: [],
      activeExerciseId: null,
      notes: [],
      misconceptions: [],
      resources: [],
    });
    get().pushToast({
      kind: "success",
      title: `Created "${detail.title}"`,
      description: `${detail.concepts.length} roadmap concepts synthesized.`,
    });
    return detail;
  },

  deleteTopic: async (topicId) => {
    await api.deleteTopic(topicId);
    const topics = await api.listTopics();
    const wasActive = get().activeTopicId === topicId;
    set({ topics });
    void get().refreshReminders();
    if (topics.length === 0) {
      set({
        activeTopicId: null,
        activeTopic: null,
        activeConceptId: null,
        sessions: [],
        activeSessionId: null,
        messages: [],
        exercises: [],
        activeExerciseId: null,
        notes: [],
        misconceptions: [],
        resources: [],
      });
    } else if (wasActive) {
      await get().selectTopic(topics[0].id, { keepView: true });
    }
    get().pushToast({ kind: "info", title: "Topic deleted" });
  },

  regenerateActiveRoadmap: async () => {
    const { activeTopicId, providerOverride } = get();
    if (!activeTopicId) return;
    set({ loadingTopic: true });
    try {
      const detail = await api.regenerateRoadmap(activeTopicId, providerOverride ?? undefined);
      set({
        activeTopic: detail,
        activeConceptId: detail.concepts[0]?.id ?? null,
        loadingTopic: false,
      });
      await get().refreshTopics();
      get().pushToast({
        kind: "success",
        title: "Roadmap regenerated",
        description: `${detail.concepts.length} concepts across ${detail.modules.length} modules.`,
      });
    } catch (err) {
      set({ loadingTopic: false });
      get().pushToast({
        kind: "error",
        title: "Roadmap regeneration failed",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
  },

  updateConceptMastery: async (conceptId, payload) => {
    try {
      const updated = await api.updateConcept(conceptId, payload);
      const activeTopic = get().activeTopic;
      if (activeTopic && activeTopic.id === updated.topic_id) {
        const refreshed = await api.getTopic(activeTopic.id);
        set((state) => ({
          activeTopic: refreshed,
          topics: state.topics.map((t) =>
            t.id === refreshed.id
              ? {
                  ...t,
                  mastery_percent: refreshed.mastery_percent,
                  mastered_count: refreshed.mastered_count,
                  last_studied_at: refreshed.last_studied_at,
                }
              : t
          ),
        }));
      }
      return updated;
    } catch (err) {
      get().pushToast({
        kind: "error",
        title: "Failed to update mastery",
        description: err instanceof Error ? err.message : "Unknown error",
      });
      return null;
    }
  },

  loadConceptExercises: async (conceptId) => {
    try {
      const exercises = await api.listConceptExercises(conceptId);
      set({
        exercises,
        activeExerciseId: exercises[0]?.id ?? null,
      });
    } catch {
      set({ exercises: [], activeExerciseId: null });
    }
  },

  ensureSessionForConcept: async (conceptId) => {
    const { activeTopicId, sessions, selectedProvider, tutorMode } = get();
    if (!activeTopicId) return null;

    const existing = sessions.find((s) =>
      conceptId ? s.concept_id === conceptId : !s.concept_id
    );
    if (existing) {
      set({ activeSessionId: existing.id });
      await get().loadSessionMessages(existing.id);
      return existing;
    }

    const created = await api.createSession({
      topic_id: activeTopicId,
      concept_id: conceptId,
      provider: selectedProvider,
      mode: tutorMode,
    });
    set((state) => ({
      sessions: [created, ...state.sessions],
      activeSessionId: created.id,
      messages: [],
    }));
    return created;
  },

  loadSessionMessages: async (sessionId) => {
    try {
      const messages = await api.listMessages(sessionId);
      set({ messages });
    } catch {
      set({ messages: [] });
    }
  },

  refreshActiveTopic: async () => {
    const topicId = get().activeTopicId;
    if (!topicId) return;
    try {
      const [detail, misconceptions] = await Promise.all([
        api.getTopic(topicId),
        api.listMisconceptions(topicId),
      ]);
      if (get().activeTopicId !== topicId) return; // switched topics meanwhile
      set((state) => ({
        activeTopic: detail,
        misconceptions,
        topics: state.topics.map((t) =>
          t.id === topicId
            ? {
                ...t,
                mastery_percent: detail.mastery_percent,
                mastered_count: detail.mastered_count,
                last_studied_at: detail.last_studied_at,
              }
            : t
        ),
      }));
    } catch {
      // ignore transient errors
    }
  },

  startLab: async ({ kind, conceptId, moduleId, language, provider }) => {
    let job: LabJob;
    try {
      job =
        kind === "boss"
          ? await api.startBossFight(moduleId ?? "", { language, provider })
          : await api.generateLab(conceptId, { kind, language, provider });
    } catch (err) {
      get().pushToast({
        kind: "error",
        title: "Could not start the lab",
        description: err instanceof Error ? err.message : "Unknown error",
      });
      return;
    }
    set({ labJob: job });

    let misses = 0;
    while (job.status === "writing" || job.status === "checking") {
      await new Promise((resolve) => window.setTimeout(resolve, 1500));
      if (get().labJob?.id !== job.id) return; // cancelled or replaced
      try {
        job = await api.getLabJob(job.id);
        misses = 0;
      } catch (err) {
        misses += 1;
        const gone = err instanceof ApiError && err.status === 404;
        if (!gone && misses < 20) continue; // the backend may just be busy
        job = {
          ...job,
          status: "failed",
          error: gone
            ? "The app's backend restarted while the lab was being written. Start it again."
            : "Lost contact with the app's backend.",
        };
      }
      if (get().labJob?.id !== job.id) return;
      set({ labJob: job });
    }

    if (job.status === "done" && job.exercise) {
      const lab = job.exercise;
      const waiting =
        get().activeView === "study" &&
        get().activeConceptId === lab.concept_id &&
        (get().labStarterOpen || get().exercises.length === 0);
      set({ labJob: null });
      if (waiting) {
        await get().openLab(lab);
        return;
      }
      // Never pull the learner out of something else they are working on.
      if (get().activeConceptId === lab.concept_id) {
        set((state) => ({ exercises: [lab, ...state.exercises] }));
      }
      get().pushToast(
        {
          kind: "success",
          title: "Your lab is ready",
          description: lab.title,
          action: { label: "Open it", onClick: () => void get().openLab(lab) },
        },
        20000
      );
    } else if (job.status === "failed") {
      get().pushToast({ kind: "error", title: "The lab couldn't be written", description: job.error ?? undefined });
    } else {
      set({ labJob: null });
    }
  },

  cancelLab: async () => {
    const job = get().labJob;
    set({ labJob: null });
    if (job) await api.cancelLabJob(job.id).catch(() => undefined);
  },

  dismissLabJob: () => set({ labJob: null }),
  setLabStarterOpen: (labStarterOpen) => set({ labStarterOpen, labStarterKind: "concept" }),

  studyConcept: async (conceptId) => {
    set({ activeConceptId: conceptId });
    try {
      await Promise.all([
        get().loadConceptExercises(conceptId),
        get().ensureSessionForConcept(conceptId),
      ]);
    } catch (err) {
      get().pushToast({
        kind: "error",
        title: "Could not open the tutor chat",
        description: err instanceof Error ? err.message : "Unknown error",
      });
    }
    // Only now: the study screen starts a chat of its own if it opens without one
    set({ activeView: "study" });
  },

  openCurrentLesson: async () => {
    const { activeTopic, activeConceptId, activeView, sessions } = get();
    if (activeView === "study") return;
    const concept = activeTopic && lessonConcept(activeTopic, activeConceptId, sessions);
    if (concept) await get().studyConcept(concept.id);
    else set({ activeView: "study" });
  },

  openLabStarter: async (conceptId, kind) => {
    await get().studyConcept(conceptId);
    set({ labStarterOpen: true, labStarterKind: kind });
  },

  openLab: async (exercise) => {
    if (get().activeTopicId !== exercise.topic_id) {
      await get().selectTopic(exercise.topic_id, { keepView: true, conceptId: exercise.concept_id });
    } else if (get().activeConceptId !== exercise.concept_id) {
      set({ activeConceptId: exercise.concept_id });
      await get().ensureSessionForConcept(exercise.concept_id);
    }
    await get().loadConceptExercises(exercise.concept_id);
    set({ activeExerciseId: exercise.id, activeView: "study", labStarterOpen: false });
  },

  openCheck: (conceptId, kind = "quick") => set({ checkTarget: { conceptId, kind } }),
  closeCheck: () => set({ checkTarget: null }),

  applyMasteryEvent: (topicId, conceptId, masteryLevel, masteryPercent) => {
    set((state) => {
      const nextTopics = state.topics.map((t) =>
        t.id === topicId ? { ...t, mastery_percent: masteryPercent } : t
      );
      if (state.activeTopic && state.activeTopic.id === topicId) {
        const nextConcepts = state.activeTopic.concepts.map((c) =>
          c.id === conceptId ? { ...c, mastery_level: masteryLevel } : c
        );
        const masteredCount = nextConcepts.filter((c) => c.mastery_level === "mastered").length;
        return {
          topics: nextTopics.map((t) =>
            t.id === topicId ? { ...t, mastered_count: masteredCount } : t
          ),
          activeTopic: {
            ...state.activeTopic,
            mastery_percent: masteryPercent,
            mastered_count: masteredCount,
            concepts: nextConcepts,
          },
        };
      }
      return { topics: nextTopics };
    });
  },
}));
