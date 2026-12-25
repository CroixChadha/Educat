export type NavView =
  | "topics"
  | "study"
  | "review"
  | "recall"
  | "notes"
  | "home"
  | "reminders"
  | "settings";

export type MasteryLevel = "unseen" | "exposed" | "practicing" | "mastered";

export type TutorMode = "explain" | "socratic" | "feynman" | "lab_coach";

export type ExerciseStatus = "not_started" | "in_progress" | "passed";

export type ResourceType = "doc" | "video" | "article" | "book";

export type ResourceStatus = "todo" | "in_progress" | "done";

export type ReminderScheduleType =
  | "once"
  | "daily"
  | "weekly"
  | "inactivity"
  | "review_due";

export type HintLevel = 1 | 2 | 3 | 4;

export interface HealthResponse {
  status: string;
  version: string;
  db_path: string;
}

export interface ProviderInfo {
  id: string;
  name: string;
  binary: string;
  available: boolean;
  path?: string | null;
  notes?: string;
  /** Phase 3 (1.1): can read images attached to a tutor message. */
  supports_vision?: boolean;
  /** Phase 3 (1.3): past messages sent per turn (null = server default). */
  history_depth?: number | null;
}

export interface ProvidersResponse {
  task_providers: Record<"tutor" | "voice" | "roadmap" | "review" | "lab", string>;
  default_provider: string;
  providers: ProviderInfo[];
}

export interface TopicSummary {
  id: string;
  slug: string;
  title: string;
  goal: string;
  status: string;
  provider: string;
  mastery_percent: number;
  concept_count: number;
  mastered_count: number;
  created_at: string;
  last_studied_at: string;
}

export interface Module {
  id: string;
  topic_id: string;
  title: string;
  description: string;
  order_index: number;
}

export interface Concept {
  id: string;
  module_id: string;
  topic_id: string;
  title: string;
  summary: string;
  mastery_level: MasteryLevel;
  confidence_score: number;
  order_index: number;
  last_reviewed_at?: string | null;
  /** Phase 3 Stage B: level earned from labs and checks. */
  evidence_level?: MasteryLevel;
  /** "self" while a hand-set mastery_level differs from the evidence. */
  mastery_source?: "evidence" | "self";
  last_evidence_at?: string | null;
  freshness?: Freshness | null;
}

export type Freshness = "fresh" | "fading" | "due";
export type ConceptFreshness = Freshness;

/** Phase 3 Stage B: a "Test me" check on one concept. */
export interface ConceptCheck {
  id: string;
  concept_id: string;
  topic_id: string;
  kind: "quick" | "prereq";
  provider: string;
  status: "open" | "graded";
  question_source: "model" | "offline";
  grader: "model" | "offline" | null;
  questions: { index: number; question: string }[];
  answers: string[];
  results: { index: number; score: number; feedback: string; expected_points: string[] }[];
  score: number | null;
  passed: boolean | null;
  pass_score: number;
  suggested_misconceptions: string[];
  mastery_level: MasteryLevel | null;
  evidence_level: MasteryLevel | null;
  created_at: string;
  graded_at: string | null;
}

export interface BlindSpot {
  concept_id: string;
  title: string;
  confidence_score: number;
  mastery_level: MasteryLevel;
  evidence_level: MasteryLevel;
  mastery_source: "evidence" | "self";
  reasons: string[];
}

/** One piece of evidence about a concept. What `detail` holds depends on the source. */
export interface MasteryEvent {
  id: string;
  concept_id: string;
  source:
    | "lab_pass"
    | "lab_fail"
    | "hint_used"
    | "check"
    | "recall"
    | "misconception_logged"
    | "misconception_resolved"
    | "self_assessed";
  outcome: "positive" | "negative" | "neutral";
  score: number | null;
  detail: { kind?: string; hints_used?: number; level?: number; reopened?: boolean; reopened_by_trap?: boolean };
  created_at: string;
}

export interface PrerequisiteStatus {
  concept_id: string;
  prerequisites: {
    concept_id: string;
    title: string;
    mastery_level: MasteryLevel;
    evidence_level: MasteryLevel;
    weak: boolean;
    reason: string | null;
  }[];
  weak_count: number;
}

export interface ConceptEdge {
  from_concept_id: string;
  to_concept_id: string;
}

export interface TopicDetail extends TopicSummary {
  modules: Module[];
  concepts: Concept[];
  edges: ConceptEdge[];
}

export interface ExportResult {
  export_dir: string;
  files: string[];
}

export interface Session {
  id: string;
  topic_id: string;
  concept_id?: string | null;
  provider: string;
  mode: TutorMode;
  /** Phase 3 (1.3): send full history + topic notes + lab files each turn. */
  high_context?: boolean;
  created_at: string;
  updated_at: string;
}

/** Phase 3 (1.1): an image pasted into the tutor chat. */
export interface MessageAttachment {
  id: string;
  session_id: string;
  message_id: string | null;
  mime: string;
  file_name: string;
  size_bytes: number;
  /** Path on the backend, e.g. /api/attachments/<id>. */
  url: string;
  created_at: string;
}

export interface ContextEstimate {
  provider: string;
  high_context: boolean;
  history_depth: number | null;
  history_messages: number;
  notes_included: number;
  lab_files_included: number;
  estimated_tokens: number;
}

export interface Message {
  id: string;
  session_id: string;
  role: "user" | "assistant";
  content: string;
  mode: TutorMode;
  provider: string;
  hint_level?: number | null;
  created_at: string;
  attachments?: MessageAttachment[];
}

export interface SendMessageResponse {
  user_message: Message;
  assistant_message: Message;
  handoff_occurred: boolean;
  from_provider?: string | null;
  to_provider?: string | null;
}

export type SessionWsServerEvent =
  | { type: "status"; detail: string }
  | { type: "handoff"; from_provider: string; to_provider: string }
  | { type: "delta"; content: string }
  | {
      type: "complete";
      user_message: Message;
      assistant_message: Message;
      handoff_occurred: boolean;
    }
  | { type: "error"; detail: string; rate_limited?: boolean };

export interface Exercise {
  id: string;
  topic_id: string;
  concept_id: string;
  title: string;
  prompt: string;
  language: string;
  workspace_path: string;
  test_command: string;
  status: ExerciseStatus;
  hints_used: number;
  last_run_output?: string | null;
  created_at: string;
  updated_at: string;
  /** Phase 3 Stage C: "template" is the general warm-up lab; the rest are written by a model. */
  kind?: "template" | LabKind;
  module_id?: string | null;
  provider?: string | null;
  /** True once the hidden solution is earned: after a pass or a level 4 hint. */
  solution_available?: boolean;
}

export type LabKind = "concept" | "debug" | "boss";
export type LabLanguage = "python" | "javascript" | "typescript" | "gdscript";

/** A lab being written and checked in the background. */
export interface LabJob {
  id: string;
  kind: LabKind;
  concept_id: string;
  module_id: string | null;
  provider: string;
  provider_name: string;
  status: "writing" | "checking" | "done" | "failed" | "cancelled";
  attempt: number;
  max_attempts: number;
  problem: string | null;
  error: string | null;
  exercise: Exercise | null;
}

export interface BossFight {
  module_id: string;
  title: string;
  concept_ids: string[];
  unlocked: boolean;
  won: boolean;
  remaining: string[];
}

export interface LabSolution {
  files: { path: string; content: string }[];
  explanation: string;
}

export interface ExerciseFile {
  path: string;
  content: string;
  read_only: boolean;
}

export interface ExerciseFilesResponse {
  workspace_path: string;
  files: ExerciseFile[];
}

export interface RunTestsResponse {
  outcome: "passed" | "failed" | "inconclusive";
  passed: boolean;
  exit_code: number;
  stdout: string;
  stderr: string;
  duration_ms: number;
  exercise: Exercise;
}

export interface HintResponse {
  level: number;
  hint: string;
  hints_used: number;
}

export interface Note {
  id: string;
  topic_id: string;
  concept_id: string;
  title: string;
  markdown_body: string;
  updated_at: string;
}

export interface NoteSearchResult {
  id: string;
  topic_id: string;
  concept_id: string;
  title: string;
  markdown_body: string;
  snippet: string;
  updated_at: string;
}

export interface Misconception {
  id: string;
  topic_id: string;
  concept_id: string;
  description: string;
  resolved: boolean;
  resolution_note: string;
  created_at: string;
  resolved_at?: string | null;
}

export interface Resource {
  id: string;
  topic_id: string;
  title: string;
  url: string;
  resource_type: ResourceType;
  status: ResourceStatus;
  created_at: string;
}

export interface Reminder {
  id: string;
  topic_id?: string | null;
  title: string;
  message: string;
  schedule_type: ReminderScheduleType;
  time_of_day?: string | null;
  days_of_week: number[]; // 0=Sun..6=Sat
  inactivity_hours?: number | null;
  next_run_at?: string | null;
  last_triggered_at?: string | null;
  enabled: boolean;
  snoozed_until?: string | null;
  created_at: string;
}

export type GlobalWsEvent =
  | { type: "reminder.due"; reminder: Reminder }
  | { type: "review.due"; count: number }
  | {
      type: "mastery.updated";
      topic_id: string;
      concept_id: string;
      mastery_level: MasteryLevel;
      mastery_percent: number;
    };

// Phase 3 Stage D: Memory, Spaced Repetition (FSRS), Self-Writing Cards & Misconception Traps
export type RecallCardKind =
  | "explain"
  | "predict"
  | "contrast"
  | "blank_page"
  | "misconception_trap";

export type RecallRating = "again" | "hard" | "good" | "easy";

export type RecallCardSource =
  | "tutor"
  | "lab"
  | "review"
  | "misconception"
  | "manual";

export interface RecallCard {
  id: string;
  topic_id: string;
  topic_title: string;
  concept_id: string;
  concept_title: string;
  kind: RecallCardKind;
  prompt: string;
  answer_key?: string | null;
  source: RecallCardSource;
  misconception_id?: string | null;
  trap_stage?: number | null;
  due_at: string;
  stability: number | null;
  difficulty: number | null;
  retrievability: number | null;
  reps: number;
  suspended: boolean;
  created_at: string;
  last_reviewed_at: string | null;
}

export interface RecallSuggestion {
  kind: "explain" | "predict" | "contrast" | "blank_page";
  prompt: string;
  answer_key: string;
  source: RecallCardSource;
}

export interface RecallSuggestResponse {
  concept_id: string;
  provider: string;
  suggestions: RecallSuggestion[];
  generator: "model" | "offline";
}

export interface RecallDueSession {
  due_total: number;
  topic_count: number;
  estimated_minutes: number;
  /** Before answering: no answer key, and a misconception trap looks like any other card. */
  cards: RecallCard[];
}

export interface RecallAnswerResponse {
  card: RecallCard;
  suggested_rating: RecallRating;
  applied_rating: RecallRating;
  score: number;
  feedback: string;
  gaps: string[];
  grader: "model" | "offline";
  misconception_reopened: boolean;
  next_due_at: string;
  elapsed_days: number;
  review_id: string;
  mastery_level: MasteryLevel;
  evidence_level: MasteryLevel;
  freshness: ConceptFreshness | null;
}

export interface RecallSummaryStats {
  due_count: number;
  total_cards: number;
  reviewed_today: number;
  fresh_concepts: number;
  fading_concepts: number;
  due_concepts: number;
  active_traps: number;
  next_due_at: string | null;
}

// Phase 2A: Interactive Editor, Telemetry, Highlights & Inline Comments
export type EditorCommentCategory =
  | "question"
  | "bug"
  | "edge_case"
  | "performance"
  | "security"
  | "style"
  | "feedback";

export interface EditorComment {
  id: string;
  context_type: "lab" | "review";
  context_id: string;
  file_path: string;
  start_line: number;
  end_line: number;
  author: "user" | "agent";
  category: EditorCommentCategory;
  body: string;
  resolved: boolean;
  created_at: string;
}

export interface EditorCommentCreateRequest {
  context_type: "lab" | "review";
  context_id: string;
  file_path: string;
  start_line: number;
  end_line: number;
  body: string;
  category?: EditorCommentCategory;
  author?: "user" | "agent";
  ask_agent?: boolean;
  provider?: string;
  code_snippet?: string;
}

export interface EditorCommentCreateResponse {
  comment: EditorComment;
  agent_reply?: EditorComment | null;
}

export interface EditorCommentUpdateRequest {
  body?: string;
  resolved?: boolean;
  category?: EditorCommentCategory;
}

export type EditorHighlightSeverity = "info" | "warning" | "error" | "success";

export interface EditorHighlight {
  start_line: number;
  end_line: number;
  severity: EditorHighlightSeverity;
  label: string;
  file_path?: string;
}

export interface EditorSelectionRange {
  start_line: number;
  start_col: number;
  end_line: number;
  end_col: number;
  text: string;
}

export interface EditorVisibleRange {
  start_line: number;
  end_line: number;
}

export interface EditorContextUpdatePayload {
  type: "editor.context_update";
  file_path: string;
  language: string;
  cursor_line: number;
  selection?: EditorSelectionRange | null;
  visible_range?: EditorVisibleRange | null;
  active_comment_ids?: string[];
}

export type EditorWsServerEvent =
  | {
      type: "editor.highlight_range";
      start_line: number;
      end_line: number;
      severity: EditorHighlightSeverity;
      label: string;
      file_path?: string;
    }
  | {
      type: "editor.add_inline_comment";
      comment: EditorComment;
    }
  | {
      type: "editor.reveal_line";
      line: number;
      file_path?: string;
    }
  | {
      type: "editor.clear_agent_highlights";
    };

// Phase 2B: Code Review Arena, Skill Radar & ELO Rating
export type ReviewMode = "quiz" | "pr_review";
export type ReviewDifficulty = "beginner" | "intermediate" | "advanced";
export type ReviewLanguage = "python" | "typescript" | "javascript" | "rust" | "go" | "sql";
export type ReviewAxis =
  | "tracing"
  | "bug_spotting"
  | "edge_cases"
  | "performance_design"
  | "clarity_security";
export type ReviewQuestionType = "multiple_choice" | "line_select" | "short_answer";
export type ReviewRubricCategory = "bug" | "edge_case" | "performance" | "security" | "style";
export type ReviewRubricSeverity = "info" | "warning" | "error";
export type ReviewChallengeStatus = "in_progress" | "completed";

export interface RatingHistoryEntry {
  challenge_id: string;
  title: string;
  rating_before: number;
  rating_after: number;
  overall_score: number;
  completed_at: string;
}

export interface ReviewerSkillProfile {
  id: string;
  overall_rating: number;
  tier: string;
  tracing_score: number;
  bug_spotting_score: number;
  edge_cases_score: number;
  performance_design_score: number;
  clarity_security_score: number;
  challenges_completed: number;
  updated_at: string;
  rating_history: RatingHistoryEntry[];
}

export interface ReviewQuestion {
  id: string;
  axis: ReviewAxis | string;
  question_type: ReviewQuestionType;
  prompt: string;
  options?: string[];
  rubric_item_id?: string | null;
}

export interface ReviewRubricItem {
  id: string;
  start_line: number;
  end_line: number;
  category: ReviewRubricCategory | string;
  severity: ReviewRubricSeverity;
  title: string;
  explanation: string;
  axis: ReviewAxis | string;
  suggested_fix: string;
}

export interface ReviewAxisScores {
  tracing: number;
  bug_spotting: number;
  edge_cases: number;
  performance_design: number;
  clarity_security: number;
}

export interface ReviewQuestionResult {
  question_id: string;
  axis: ReviewAxis | string;
  score: number;
  correct: boolean;
  feedback: string;
  expected_summary: string;
}

export interface ReviewRubricResult {
  rubric_item: ReviewRubricItem;
  caught: boolean;
  matched_comment_id?: string | null;
}

export interface ReviewRecommendation {
  id: string;
  title: string;
  goal: string;
  concept_title: string;
  concept_summary: string;
  misconception_description: string;
  axis: ReviewAxis | string;
  reason: string;
}

export interface ReviewAttemptResult {
  id: string;
  challenge_id: string;
  axis_scores: ReviewAxisScores;
  overall_score: number;
  rating_before: number;
  rating_after: number;
  rating_delta: number;
  tier_after: string;
  feedback_md: string;
  question_results: ReviewQuestionResult[];
  rubric_results: ReviewRubricResult[];
  missed_line_comments: EditorComment[];
  recommendations: ReviewRecommendation[];
  completed_at: string;
}

export interface ReviewChallengeDetail {
  id: string;
  topic_id?: string | null;
  language: string;
  difficulty: string;
  mode: ReviewMode;
  title: string;
  summary: string;
  code: string;
  questions: ReviewQuestion[];
  rubric: ReviewRubricItem[];
  status: ReviewChallengeStatus;
  created_at: string;
  latest_attempt?: ReviewAttemptResult | null;
}

export interface GenerateReviewChallengeRequest {
  language?: string;
  difficulty?: string;
  mode?: ReviewMode;
  topic_id?: string | null;
  provider?: string;
}

export type ReviewAnswerValue = string | number | number[];

export interface SubmitReviewChallengeRequest {
  answers?: Record<string, ReviewAnswerValue>;
  inline_comment_ids?: string[];
  provider?: string;
}

export interface ApplyReviewRecommendationRequest {
  recommendation_id: string;
  action: "new_topic" | "add_to_topic";
  target_topic_id?: string | null;
  provider?: string;
}

export interface ApplyReviewRecommendationResponse {
  action: "new_topic" | "add_to_topic";
  topic: TopicDetail;
  added_concept_id?: string | null;
  added_misconception_id?: string | null;
}

// Phase 2C: Speaking Mode / Voice Pipeline
export interface VoiceEngineInfo {
  id: string;
  name: string;
  available: boolean;
  notes?: string;
}

export interface VoiceSettings {
  stt_engine: string;
  tts_engine: string;
  tts_voice: string;
  vad_enabled: boolean;
  auto_speak: boolean;
  speech_rate: number;
}

export interface VoiceStatus {
  stt_engines: VoiceEngineInfo[];
  tts_engines: VoiceEngineInfo[];
  settings: VoiceSettings;
}

export type VoiceWsServerEvent =
  | { type: "status"; detail: string }
  | { type: "stt.transcript"; text: string }
  | { type: "assistant.delta"; content: string }
  | { type: "editor.action"; action: Record<string, unknown> }
  | {
      type: "tts.audio_chunk";
      seq: number;
      text: string;
      format: "wav" | "text_only";
      audio_base64: string;
    }
  | {
      type: "turn.complete";
      user_message: Message;
      assistant_message: Message;
      handoff_occurred: boolean;
    }
  | { type: "barge_in.ack" }
  | { type: "error"; detail: string; rate_limited?: boolean };

// Phase 2 Settings: Local/Spark Model Endpoints, SSH Tunnels & Routing
export type ModelEndpointProviderType =
  | "openai_compat"
  | "vllm"
  | "ollama"
  | "llamacpp"
  | "docker";

export type SSHTunnelStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "error";

export interface ModelRoutingSettings {
  default_provider: string;
  roadmap_provider: string | null;
  tutor_provider: string | null;
  review_provider: string | null;
  voice_provider: string | null;
  lab_provider: string | null;
}

export interface AppSettingsResponse {
  theme: Record<string, unknown> | null;
  routing: ModelRoutingSettings;
  db_path: string;
  workspaces_dir: string;
  exports_dir: string;
  version: string;
  /** Where API keys are kept: the Mac's Keychain, or the app's own database elsewhere. */
  key_storage: "keychain" | "database";
}

export interface AppSettingsUpdate {
  theme?: Record<string, unknown> | null;
  routing?: Partial<ModelRoutingSettings>;
}

export interface ModelEndpoint {
  id: string;
  provider_id: string;
  name: string;
  base_url: string;
  has_api_key: boolean;
  api_key_preview: string | null;
  model_id: string;
  provider_type: ModelEndpointProviderType;
  tunnel_id: string | null;
  temperature: number;
  max_tokens: number;
  enabled: boolean;
  supports_vision: boolean;
  history_depth: number;
  created_at: string;
  updated_at: string;
}

export interface ModelEndpointCreate {
  name: string;
  base_url: string;
  api_key?: string | null;
  model_id: string;
  provider_type?: ModelEndpointProviderType;
  tunnel_id?: string | null;
  temperature?: number;
  max_tokens?: number;
  enabled?: boolean;
  supports_vision?: boolean;
  history_depth?: number;
}

export interface ModelEndpointUpdate {
  name?: string;
  base_url?: string;
  api_key?: string | null;
  model_id?: string;
  provider_type?: ModelEndpointProviderType;
  tunnel_id?: string | null;
  temperature?: number;
  max_tokens?: number;
  enabled?: boolean;
  supports_vision?: boolean;
  history_depth?: number;
}

export interface ModelEndpointTestRequest {
  base_url: string;
  api_key?: string | null;
  model_id?: string | null;
}

export interface ModelEndpointTestResponse {
  ok: boolean;
  latency_ms: number;
  models: string[];
  error: string | null;
}

/** Whether a command-line app is installed and signed in (null = it can't tell us). */
export interface ProviderSignIn {
  installed: boolean;
  signed_in: boolean | null;
  install_command: string;
  sign_in_command: string;
}

/** What happened when a model was asked to say hello. */
export interface ProviderTestResponse {
  ok: boolean;
  reply: string;
  latency_ms: number;
  cause: "sign_in" | "bad_key" | "no_model" | "unreachable" | "limit" | "slow" | "other" | null;
  detail: string;
}

export interface SSHTunnel {
  id: string;
  name: string;
  ssh_host: string;
  ssh_port: number;
  ssh_user: string | null;
  identity_file: string | null;
  proxy_jump: string | null;
  remote_host: string;
  remote_port: number;
  local_port: number;
  auto_connect: boolean;
  status: SSHTunnelStatus;
  pid: number | null;
  last_error: string | null;
  local_url: string;
  created_at: string;
  updated_at: string;
}

export interface SSHTunnelCreate {
  name: string;
  ssh_host: string;
  ssh_port?: number;
  ssh_user?: string | null;
  identity_file?: string | null;
  proxy_jump?: string | null;
  remote_host?: string;
  remote_port: number;
  local_port: number;
  auto_connect?: boolean;
}

export interface SSHTunnelUpdate {
  name?: string;
  ssh_host?: string;
  ssh_port?: number;
  ssh_user?: string | null;
  identity_file?: string | null;
  proxy_jump?: string | null;
  remote_host?: string;
  remote_port?: number;
  local_port?: number;
  auto_connect?: boolean;
}

export interface LearningDesktopAPI {
  isElectron: true;
  backendUrl: string;
  showNotification: (payload: {
    title: string;
    body: string;
    topicId?: string;
    reminderId?: string;
  }) => Promise<void>;
  onNavigateToTopic: (callback: (topicId: string) => void) => () => void;
  onNavigateToView?: (callback: (view: string) => void) => () => void;
  openPath: (targetPath: string) => Promise<void>;
  getAppInfo: () => Promise<{ version: string; platform: string; backendUrl: string }>;
  requestMicrophonePermission?: () => Promise<boolean>;
}

declare global {
  interface Window {
    learningDesktop?: LearningDesktopAPI;
  }
}
