import type {
  AppSettingsResponse,
  AppSettingsUpdate,
  ApplyReviewRecommendationRequest,
  ApplyReviewRecommendationResponse,
  Concept,
  EditorComment,
  EditorCommentCreateRequest,
  EditorCommentCreateResponse,
  EditorCommentUpdateRequest,
  Exercise,
  ExerciseFilesResponse,
  ExportResult,
  GenerateReviewChallengeRequest,
  HealthResponse,
  HintLevel,
  HintResponse,
  MasteryLevel,
  Message,
  Misconception,
  ModelEndpoint,
  ModelEndpointCreate,
  ModelEndpointTestRequest,
  ModelEndpointTestResponse,
  ModelEndpointUpdate,
  Note,
  NoteSearchResult,
  ProviderSignIn,
  ProvidersResponse,
  ProviderTestResponse,
  RecallAnswerResponse,
  RecallCard,
  RecallCardKind,
  RecallCardSource,
  RecallDueSession,
  RecallRating,
  RecallSuggestResponse,
  RecallSummaryStats,
  Reminder,
  ReminderScheduleType,
  Resource,
  ResourceStatus,
  ResourceType,
  ReviewAttemptResult,
  ReviewChallengeDetail,
  ReviewerSkillProfile,
  RunTestsResponse,
  SSHTunnel,
  SSHTunnelCreate,
  SSHTunnelUpdate,
  SendMessageResponse,
  Session,
  BlindSpot,
  BossFight,
  LabJob,
  LabKind,
  LabLanguage,
  LabSolution,
  MasteryEvent,
  ConceptCheck,
  ContextEstimate,
  PrerequisiteStatus,
  MessageAttachment,
  SubmitReviewChallengeRequest,
  TopicDetail,
  TopicSummary,
  TutorMode,
  VoiceSettings,
  VoiceStatus,
} from "../types/api";

export function resolveBackendBaseUrl(): string {
  if (typeof window !== "undefined") {
    if (window.learningDesktop?.backendUrl) {
      return window.learningDesktop.backendUrl.replace(/\/+$/, "");
    }
    const envUrl = import.meta.env.VITE_BACKEND_URL as string | undefined;
    if (envUrl) {
      return envUrl.replace(/\/+$/, "");
    }
    if (window.location.protocol === "file:") {
      return "http://127.0.0.1:8420";
    }
  }
  return "";
}

export function buildWsUrl(path: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const base = resolveBackendBaseUrl();
  if (base) {
    const wsBase = base.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:");
    return `${wsBase}${normalizedPath}`;
  }
  if (typeof window !== "undefined" && window.location.protocol !== "file:") {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${window.location.host}${normalizedPath}`;
  }
  return `ws://127.0.0.1:8420${normalizedPath}`;
}

/** Absolute URL for a backend path such as an attachment's `url`. */
export function backendAssetUrl(path: string): string {
  return `${resolveBackendBaseUrl()}${path}`;
}

export class ApiError extends Error {
  status: number;
  detail: string;
  rateLimited: boolean;

  constructor(status: number, detail: string, rateLimited = false) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
    this.rateLimited = rateLimited;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const base = resolveBackendBaseUrl();
  const url = `${base}${path}`;
  const headers: Record<string, string> = {
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (init?.body !== undefined && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    let rateLimited = res.status === 429;
    try {
      const data = await res.json();
      if (typeof data?.detail === "string") {
        detail = data.detail;
      } else if (data?.detail?.message) {
        detail = String(data.detail.message);
      } else if (data?.message) {
        detail = String(data.message);
      }
      if (data?.rate_limited) rateLimited = true;
    } catch {
      const text = await res.text().catch(() => "");
      if (text) detail = text;
    }
    if (/rate[_ ]?limit|too many requests|quota|429/i.test(detail)) {
      rateLimited = true;
    }
    throw new ApiError(res.status, detail, rateLimited);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export const api = {
  // Health & Providers
  getHealth: () => request<HealthResponse>("/api/health"),
  getProviders: () => request<ProvidersResponse>("/api/providers"),
  getSignIn: (providerId: string) =>
    request<ProviderSignIn>(`/api/providers/${encodeURIComponent(providerId)}/sign-in`),
  testProvider: (providerId: string) =>
    request<ProviderTestResponse>(`/api/providers/${encodeURIComponent(providerId)}/test`, {
      method: "POST",
    }),

  // Topics & Roadmap
  listTopics: () => request<TopicSummary[]>("/api/topics"),
  createTopic: (payload: {
    title: string;
    goal: string;
    provider?: string;
    generate_roadmap?: boolean;
  }) =>
    request<TopicDetail>("/api/topics", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getTopic: (topicId: string) => request<TopicDetail>(`/api/topics/${encodeURIComponent(topicId)}`),
  deleteTopic: (topicId: string) =>
    request<{ deleted: boolean }>(`/api/topics/${encodeURIComponent(topicId)}`, {
      method: "DELETE",
    }),
  regenerateRoadmap: (topicId: string, provider?: string) =>
    request<TopicDetail>(`/api/topics/${encodeURIComponent(topicId)}/roadmap/regenerate`, {
      method: "POST",
      body: JSON.stringify(provider ? { provider } : {}),
    }),
  updateConcept: (
    conceptId: string,
    payload: { mastery_level?: MasteryLevel; confidence_score?: number }
  ) =>
    request<Concept>(`/api/concepts/${encodeURIComponent(conceptId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  exportTopic: (topicId: string) =>
    request<ExportResult>(`/api/topics/${encodeURIComponent(topicId)}/export`, {
      method: "POST",
    }),

  // Sessions & Tutor
  listSessions: (topicId: string) =>
    request<Session[]>(`/api/topics/${encodeURIComponent(topicId)}/sessions`),
  createSession: (payload: {
    topic_id: string;
    concept_id?: string | null;
    provider?: string;
    mode?: TutorMode;
  }) =>
    request<Session>("/api/sessions", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  listMessages: (sessionId: string) =>
    request<Message[]>(`/api/sessions/${encodeURIComponent(sessionId)}/messages`),
  sendMessageRest: (
    sessionId: string,
    payload: {
      content: string;
      mode?: TutorMode;
      provider?: string;
      hint_level?: HintLevel | null;
      editor_context_id?: string | null;
      attachments?: string[];
    }
  ) =>
    request<SendMessageResponse>(`/api/sessions/${encodeURIComponent(sessionId)}/messages`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateSession: (sessionId: string, payload: { high_context?: boolean }) =>
    request<Session>(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  getContextEstimate: (sessionId: string, provider?: string, mode?: TutorMode) => {
    const params = new URLSearchParams();
    if (provider) params.set("provider", provider);
    if (mode) params.set("mode", mode);
    const qs = params.toString();
    return request<ContextEstimate>(
      `/api/sessions/${encodeURIComponent(sessionId)}/context-estimate${qs ? `?${qs}` : ""}`
    );
  },
  uploadAttachment: (
    sessionId: string,
    payload: { file_name: string; mime: string; data_base64: string }
  ) =>
    request<MessageAttachment>(`/api/sessions/${encodeURIComponent(sessionId)}/attachments`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // Phase 3 Stage B: checks, Blind Spots, prerequisites
  createCheck: (conceptId: string, payload: { kind: "quick" | "prereq"; provider?: string }) =>
    request<ConceptCheck>(`/api/concepts/${encodeURIComponent(conceptId)}/checks`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  submitCheck: (checkId: string, payload: { answers: string[]; provider?: string }) =>
    request<ConceptCheck>(`/api/checks/${encodeURIComponent(checkId)}/submit`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  listBlindSpots: (topicId: string) =>
    request<BlindSpot[]>(`/api/topics/${encodeURIComponent(topicId)}/blind-spots`),
  listEvidence: (conceptId: string) =>
    request<MasteryEvent[]>(`/api/concepts/${encodeURIComponent(conceptId)}/evidence`),
  getPrerequisiteStatus: (conceptId: string) =>
    request<PrerequisiteStatus>(`/api/concepts/${encodeURIComponent(conceptId)}/prerequisites`),

  // Hands-On Labs
  listTopicExercises: (topicId: string) =>
    request<Exercise[]>(`/api/topics/${encodeURIComponent(topicId)}/exercises`),
  listConceptExercises: (conceptId: string) =>
    request<Exercise[]>(`/api/concepts/${encodeURIComponent(conceptId)}/exercises`),
  scaffoldExercise: (
    conceptId: string,
    payload: { provider?: string; language?: string }
  ) =>
    request<Exercise>(`/api/concepts/${encodeURIComponent(conceptId)}/exercises/scaffold`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  // Phase 3 Stage C: labs written by a model, boss fights, hidden solutions
  generateLab: (
    conceptId: string,
    payload: { kind: Exclude<LabKind, "boss">; language: LabLanguage; provider?: string }
  ) =>
    request<LabJob>(`/api/concepts/${encodeURIComponent(conceptId)}/exercises/generate`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  startBossFight: (moduleId: string, payload: { language: LabLanguage; provider?: string }) =>
    request<LabJob>(`/api/modules/${encodeURIComponent(moduleId)}/boss-fight`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getLabJob: (jobId: string) => request<LabJob>(`/api/lab-jobs/${encodeURIComponent(jobId)}`),
  cancelLabJob: (jobId: string) =>
    request<LabJob>(`/api/lab-jobs/${encodeURIComponent(jobId)}`, { method: "DELETE" }),
  listBossFights: (topicId: string) =>
    request<BossFight[]>(`/api/topics/${encodeURIComponent(topicId)}/boss-fights`),
  getLabSolution: (exerciseId: string) =>
    request<LabSolution>(`/api/exercises/${encodeURIComponent(exerciseId)}/solution`),

  getExerciseFiles: (exerciseId: string) =>
    request<ExerciseFilesResponse>(`/api/exercises/${encodeURIComponent(exerciseId)}/files`),
  saveExerciseFile: (exerciseId: string, payload: { path: string; content: string }) =>
    request<{ saved: boolean }>(`/api/exercises/${encodeURIComponent(exerciseId)}/files`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  runExerciseTests: (exerciseId: string) =>
    request<RunTestsResponse>(`/api/exercises/${encodeURIComponent(exerciseId)}/run-tests`, {
      method: "POST",
    }),
  requestExerciseHint: (
    exerciseId: string,
    payload: { level: HintLevel; provider?: string }
  ) =>
    request<HintResponse>(`/api/exercises/${encodeURIComponent(exerciseId)}/hint`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // Notes, Misconceptions & Resources
  listNotes: (topicId: string) =>
    request<Note[]>(`/api/topics/${encodeURIComponent(topicId)}/notes`),
  saveConceptNote: (conceptId: string, payload: { title: string; markdown_body: string }) =>
    request<Note>(`/api/concepts/${encodeURIComponent(conceptId)}/note`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  searchNotes: (query: string) =>
    request<NoteSearchResult[]>(`/api/notes/search?q=${encodeURIComponent(query)}`),

  listMisconceptions: (topicId: string) =>
    request<Misconception[]>(`/api/topics/${encodeURIComponent(topicId)}/misconceptions`),
  createMisconception: (
    conceptId: string,
    payload: { description: string; resolution_note?: string }
  ) =>
    request<Misconception>(`/api/concepts/${encodeURIComponent(conceptId)}/misconceptions`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateMisconception: (
    misconceptionId: string,
    payload: { resolved?: boolean; resolution_note?: string; description?: string }
  ) =>
    request<Misconception>(`/api/misconceptions/${encodeURIComponent(misconceptionId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  listResources: (topicId: string) =>
    request<Resource[]>(`/api/topics/${encodeURIComponent(topicId)}/resources`),
  createResource: (
    topicId: string,
    payload: {
      title: string;
      url: string;
      resource_type?: ResourceType;
      status?: ResourceStatus;
    }
  ) =>
    request<Resource>(`/api/topics/${encodeURIComponent(topicId)}/resources`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateResource: (
    resourceId: string,
    payload: {
      title?: string;
      url?: string;
      resource_type?: ResourceType;
      status?: ResourceStatus;
    }
  ) =>
    request<Resource>(`/api/resources/${encodeURIComponent(resourceId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteResource: (resourceId: string) =>
    request<{ deleted: boolean }>(`/api/resources/${encodeURIComponent(resourceId)}`, {
      method: "DELETE",
    }),

  // Reminders
  listDueReminders: () => request<Reminder[]>("/api/reminders/due"),
  listReminders: (topicId?: string) =>
    request<Reminder[]>(
      topicId ? `/api/reminders?topic_id=${encodeURIComponent(topicId)}` : "/api/reminders"
    ),
  createReminder: (payload: {
    topic_id?: string | null;
    title: string;
    message?: string;
    schedule_type: ReminderScheduleType;
    time_of_day?: string | null;
    days_of_week?: number[];
    inactivity_hours?: number | null;
    next_run_at?: string | null;
    enabled?: boolean;
  }) =>
    request<Reminder>("/api/reminders", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateReminder: (
    reminderId: string,
    payload: Partial<{
      topic_id: string | null;
      title: string;
      message: string;
      schedule_type: ReminderScheduleType;
      time_of_day: string | null;
      days_of_week: number[];
      inactivity_hours: number | null;
      next_run_at: string | null;
      enabled: boolean;
    }>
  ) =>
    request<Reminder>(`/api/reminders/${encodeURIComponent(reminderId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteReminder: (reminderId: string) =>
    request<{ deleted: boolean }>(`/api/reminders/${encodeURIComponent(reminderId)}`, {
      method: "DELETE",
    }),
  snoozeReminder: (reminderId: string, minutes: number) =>
    request<Reminder>(`/api/reminders/${encodeURIComponent(reminderId)}/snooze`, {
      method: "POST",
      body: JSON.stringify({ minutes }),
    }),
  dismissReminder: (reminderId: string) =>
    request<Reminder>(`/api/reminders/${encodeURIComponent(reminderId)}/dismiss`, {
      method: "POST",
    }),
  testReminder: (reminderId: string) =>
    request<{ sent: boolean; reminder: Reminder }>(
      `/api/reminders/${encodeURIComponent(reminderId)}/test`,
      { method: "POST" }
    ),

  // Phase 2A: Interactive Editor Inline Comments
  listComments: (contextType: "lab" | "review", contextId: string) =>
    request<EditorComment[]>(
      `/api/comments?context_type=${encodeURIComponent(contextType)}&context_id=${encodeURIComponent(contextId)}`
    ),
  createComment: (payload: EditorCommentCreateRequest) =>
    request<EditorCommentCreateResponse>("/api/comments", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateComment: (commentId: string, payload: EditorCommentUpdateRequest) =>
    request<EditorComment>(`/api/comments/${encodeURIComponent(commentId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteComment: (commentId: string) =>
    request<{ deleted: boolean }>(`/api/comments/${encodeURIComponent(commentId)}`, {
      method: "DELETE",
    }),

  // Phase 2B: Code Review Arena
  getReviewProfile: () => request<ReviewerSkillProfile>("/api/review/profile"),
  listReviewChallenges: () => request<ReviewChallengeDetail[]>("/api/review/challenges"),
  generateReviewChallenge: (payload: GenerateReviewChallengeRequest) =>
    request<ReviewChallengeDetail>("/api/review/challenges/generate", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getReviewChallenge: (challengeId: string) =>
    request<ReviewChallengeDetail>(`/api/review/challenges/${encodeURIComponent(challengeId)}`),
  submitReviewChallenge: (challengeId: string, payload: SubmitReviewChallengeRequest) =>
    request<ReviewAttemptResult>(
      `/api/review/challenges/${encodeURIComponent(challengeId)}/submit`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  applyReviewRecommendation: (
    challengeId: string,
    payload: ApplyReviewRecommendationRequest
  ) =>
    request<ApplyReviewRecommendationResponse>(
      `/api/review/challenges/${encodeURIComponent(challengeId)}/apply-recommendation`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),

  // Phase 3 Stage D: Memory, Spaced Repetition (FSRS) & Daily Recall
  getRecallStats: () => request<RecallSummaryStats>("/api/review/recall/stats"),
  getRecallDue: (params?: { limit?: number; topicId?: string | null }) => {
    const qs = new URLSearchParams();
    qs.set("limit", String(params?.limit ?? 10));
    if (params?.topicId) qs.set("topic_id", params.topicId);
    return request<RecallDueSession>(`/api/review/recall/due?${qs.toString()}`);
  },
  listRecallCards: (params?: { topicId?: string | null; conceptId?: string | null }) => {
    const qs = new URLSearchParams();
    if (params?.topicId) qs.set("topic_id", params.topicId);
    if (params?.conceptId) qs.set("concept_id", params.conceptId);
    const query = qs.toString();
    return request<RecallCard[]>(`/api/review/recall/cards${query ? `?${query}` : ""}`);
  },
  suggestConceptCards: (
    conceptId: string,
    payload?: {
      source?: RecallCardSource;
      provider?: string;
      count?: number;
      challenge_id?: string;
    }
  ) =>
    request<RecallSuggestResponse>(
      `/api/concepts/${encodeURIComponent(conceptId)}/cards/suggest`,
      {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      }
    ),
  createRecallCard: (
    conceptId: string,
    payload: {
      kind: RecallCardKind;
      prompt: string;
      answer_key: string;
      source?: RecallCardSource;
    }
  ) =>
    request<RecallCard>(`/api/concepts/${encodeURIComponent(conceptId)}/cards`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  answerRecallCard: (
    cardId: string,
    payload: {
      answer: string;
      rating_override?: RecallRating | null;
      confidence?: number | null;
      provider?: string;
    }
  ) =>
    request<RecallAnswerResponse>(
      `/api/review/recall/${encodeURIComponent(cardId)}/answer`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  overrideRecallReview: (reviewId: string, rating: RecallRating) =>
    request<RecallAnswerResponse>(
      `/api/review/recall/reviews/${encodeURIComponent(reviewId)}/override`,
      {
        method: "PATCH",
        body: JSON.stringify({ rating }),
      }
    ),
  deleteRecallCard: (cardId: string) =>
    request<{ deleted: boolean }>(`/api/review/recall/${encodeURIComponent(cardId)}`, {
      method: "DELETE",
    }),

  // Phase 2C: Speaking Mode / Voice Pipeline
  getVoiceStatus: () => request<VoiceStatus>("/api/voice/status"),
  updateVoiceSettings: (payload: Partial<VoiceSettings>) =>
    request<VoiceStatus>("/api/voice/settings", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // Phase 2 Settings: App Preferences, Model Endpoints & SSH Tunnels
  getSettings: () => request<AppSettingsResponse>("/api/settings"),
  updateSettings: (payload: AppSettingsUpdate) =>
    request<AppSettingsResponse>("/api/settings", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  listModelEndpoints: () => request<ModelEndpoint[]>("/api/settings/endpoints"),
  createModelEndpoint: (payload: ModelEndpointCreate) =>
    request<ModelEndpoint>("/api/settings/endpoints", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateModelEndpoint: (endpointId: string, payload: ModelEndpointUpdate) =>
    request<ModelEndpoint>(
      `/api/settings/endpoints/${encodeURIComponent(endpointId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    ),
  deleteModelEndpoint: (endpointId: string) =>
    request<{ deleted: boolean }>(
      `/api/settings/endpoints/${encodeURIComponent(endpointId)}`,
      {
        method: "DELETE",
      }
    ),
  testAdhocEndpoint: (payload: ModelEndpointTestRequest) =>
    request<ModelEndpointTestResponse>("/api/settings/endpoints/test", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  testSavedEndpoint: (endpointId: string) =>
    request<ModelEndpointTestResponse>(
      `/api/settings/endpoints/${encodeURIComponent(endpointId)}/test`,
      {
        method: "POST",
      }
    ),

  listSSHTunnels: () => request<SSHTunnel[]>("/api/settings/tunnels"),
  createSSHTunnel: (payload: SSHTunnelCreate) =>
    request<SSHTunnel>("/api/settings/tunnels", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateSSHTunnel: (tunnelId: string, payload: SSHTunnelUpdate) =>
    request<SSHTunnel>(
      `/api/settings/tunnels/${encodeURIComponent(tunnelId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      }
    ),
  deleteSSHTunnel: (tunnelId: string) =>
    request<{ deleted: boolean }>(
      `/api/settings/tunnels/${encodeURIComponent(tunnelId)}`,
      {
        method: "DELETE",
      }
    ),
  startSSHTunnel: (tunnelId: string) =>
    request<SSHTunnel>(
      `/api/settings/tunnels/${encodeURIComponent(tunnelId)}/start`,
      {
        method: "POST",
      }
    ),
  stopSSHTunnel: (tunnelId: string) =>
    request<SSHTunnel>(
      `/api/settings/tunnels/${encodeURIComponent(tunnelId)}/stop`,
      {
        method: "POST",
      }
    ),
};
