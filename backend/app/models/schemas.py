from __future__ import annotations

from typing import Any, Literal

from urllib.parse import urlsplit

from pydantic import BaseModel, Field, field_validator, model_validator

MasteryLevel = Literal["unseen", "exposed", "practicing", "mastered"]
TutorMode = Literal["explain", "socratic", "feynman", "lab_coach"]
ExerciseStatus = Literal["not_started", "in_progress", "passed"]
ResourceType = Literal["doc", "video", "article", "book"]
ResourceStatus = Literal["todo", "in_progress", "done"]
ScheduleType = Literal["once", "daily", "weekly", "inactivity", "review_due"]
CommentContextType = Literal["lab", "review"]
CommentAuthor = Literal["user", "agent"]


# --------------------- Health & Providers ---------------------


class HealthResponse(BaseModel):
    status: str = "ok"
    version: str
    db_path: str


class ProviderInfo(BaseModel):
    id: str
    name: str
    binary: str | None = None
    available: bool
    path: str | None = None
    notes: str = ""
    supports_vision: bool = False
    history_depth: int | None = None


class ProvidersResponse(BaseModel):
    default_provider: str
    task_providers: dict[str, str]
    providers: list[ProviderInfo]


# --------------------- Topics & Roadmaps ---------------------


class ModuleOut(BaseModel):
    id: str
    topic_id: str
    title: str
    description: str = ""
    order_index: int = 0


class ConceptOut(BaseModel):
    id: str
    module_id: str
    topic_id: str
    title: str
    summary: str = ""
    mastery_level: MasteryLevel = "unseen"
    confidence_score: float = 0.0
    order_index: int = 0
    last_reviewed_at: str | None = None
    # Phase 3 Stage B / Stage D (FSRS-backed when recall cards exist)
    evidence_level: MasteryLevel = "unseen"
    mastery_source: Literal["evidence", "self"] = "evidence"
    last_evidence_at: str | None = None
    freshness: Literal["fresh", "fading", "due"] | None = None

    @model_validator(mode="after")
    def _default_freshness(self) -> ConceptOut:
        if "freshness" not in self.model_fields_set:
            from app.engine.mastery import freshness as compute_freshness

            self.freshness = compute_freshness(self.last_evidence_at)
        return self


class ConceptEdgeOut(BaseModel):
    from_concept_id: str
    to_concept_id: str


class TopicSummary(BaseModel):
    id: str
    slug: str
    title: str
    goal: str
    status: str = "active"
    provider: str = "mock"
    mastery_percent: float = 0.0
    concept_count: int = 0
    mastered_count: int = 0
    created_at: str
    last_studied_at: str


class TopicDetail(TopicSummary):
    modules: list[ModuleOut] = Field(default_factory=list)
    concepts: list[ConceptOut] = Field(default_factory=list)
    edges: list[ConceptEdgeOut] = Field(default_factory=list)


class TopicCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    goal: str = Field(..., min_length=1, max_length=2000)
    provider: str | None = None
    generate_roadmap: bool = True


class TopicRegenerateRequest(BaseModel):
    provider: str | None = None


class ConceptUpdate(BaseModel):
    mastery_level: MasteryLevel | None = None
    confidence_score: float | None = Field(default=None, ge=0.0, le=1.0)


class DeleteResponse(BaseModel):
    deleted: bool = True


class TopicDeleteResponse(DeleteResponse):
    removed_workspace_dirs: list[str] = Field(default_factory=list)


class ExportResponse(BaseModel):
    export_dir: str
    files: list[str]


# --------------------- Sessions & Tutor ---------------------


class SessionCreate(BaseModel):
    topic_id: str
    concept_id: str | None = None
    provider: str | None = None
    mode: TutorMode = "explain"


class SessionOut(BaseModel):
    id: str
    topic_id: str
    concept_id: str | None = None
    provider: str
    mode: TutorMode
    high_context: bool = False
    created_at: str
    updated_at: str


class SessionUpdate(BaseModel):
    high_context: bool | None = None


class ContextEstimate(BaseModel):
    provider: str
    high_context: bool
    history_depth: int | None = None
    history_messages: int
    notes_included: int
    lab_files_included: int
    estimated_tokens: int


MAX_ATTACHMENTS_PER_MESSAGE = 4


class AttachmentCreate(BaseModel):
    file_name: str = Field(default="image", max_length=200)
    mime: str = Field(..., min_length=1, max_length=50)
    data_base64: str = Field(..., min_length=1)


class AttachmentOut(BaseModel):
    id: str
    session_id: str
    message_id: str | None = None
    mime: str
    file_name: str
    size_bytes: int
    url: str
    created_at: str


class MessageOut(BaseModel):
    id: str
    session_id: str
    role: Literal["user", "assistant"]
    content: str
    mode: TutorMode
    provider: str
    hint_level: int | None = None
    created_at: str
    attachments: list[AttachmentOut] = Field(default_factory=list)


class MessageCreate(BaseModel):
    content: str = Field(..., min_length=1)
    mode: TutorMode | None = None
    provider: str | None = None
    hint_level: int | None = Field(default=None, ge=1, le=4)
    editor_context_id: str | None = None
    attachments: list[str] = Field(default_factory=list, max_length=MAX_ATTACHMENTS_PER_MESSAGE)


class MessageTurnResponse(BaseModel):
    user_message: MessageOut
    assistant_message: MessageOut
    handoff_occurred: bool = False
    from_provider: str | None = None
    to_provider: str | None = None


# --------------------- Phase 3 Stage B: Evidence, Checks, Blind Spots ---------------------


class MasteryEventOut(BaseModel):
    id: str
    concept_id: str
    source: str
    outcome: Literal["positive", "negative", "neutral"]
    score: float | None = None
    detail: dict[str, Any] = Field(default_factory=dict)
    created_at: str


class CheckCreate(BaseModel):
    kind: Literal["quick", "prereq"] = "quick"
    provider: str | None = None


class CheckQuestionOut(BaseModel):
    index: int
    question: str


class CheckResultOut(BaseModel):
    index: int
    score: float = Field(..., ge=0.0, le=1.0)
    feedback: str = ""
    expected_points: list[str] = Field(default_factory=list)


class CheckOut(BaseModel):
    id: str
    concept_id: str
    topic_id: str
    kind: Literal["quick", "prereq"]
    provider: str
    status: Literal["open", "graded"]
    # "offline" = fixed questions / keyword grader (explicit mock provider)
    question_source: Literal["model", "offline"] = "offline"
    grader: Literal["model", "offline"] | None = None
    questions: list[CheckQuestionOut]
    answers: list[str] = Field(default_factory=list)
    results: list[CheckResultOut] = Field(default_factory=list)
    score: float | None = None
    passed: bool | None = None
    pass_score: float = 0.7
    suggested_misconceptions: list[str] = Field(default_factory=list)
    mastery_level: MasteryLevel | None = None
    evidence_level: MasteryLevel | None = None
    created_at: str
    graded_at: str | None = None


class CheckSubmit(BaseModel):
    answers: list[str] = Field(..., min_length=1, max_length=10)
    # Grade with a different model than the one that wrote the questions.
    provider: str | None = None


class BlindSpotOut(BaseModel):
    concept_id: str
    title: str
    confidence_score: float
    mastery_level: MasteryLevel
    evidence_level: MasteryLevel
    mastery_source: Literal["evidence", "self"]
    reasons: list[str]


class PrerequisiteOut(BaseModel):
    concept_id: str
    title: str
    mastery_level: MasteryLevel
    evidence_level: MasteryLevel
    weak: bool
    reason: str | None = None


class PrerequisiteStatusOut(BaseModel):
    concept_id: str
    prerequisites: list[PrerequisiteOut]
    weak_count: int


# --------------------- Hands-On Labs ---------------------


class ExerciseOut(BaseModel):
    id: str
    topic_id: str
    concept_id: str
    title: str
    prompt: str
    language: str
    workspace_path: str
    test_command: str
    status: ExerciseStatus
    hints_used: int = 0
    last_run_output: str | None = None
    created_at: str
    updated_at: str
    # Phase 3 Stage C
    kind: Literal["template", "concept", "debug", "boss"] = "template"
    module_id: str | None = None
    provider: str | None = None
    solution_available: bool = False


LabLanguage = Literal["python", "javascript", "typescript", "gdscript"]


class ExerciseScaffoldRequest(BaseModel):
    provider: str | None = None
    language: LabLanguage = "python"


class LabGenerateRequest(BaseModel):
    kind: Literal["concept", "debug"] = "concept"
    language: LabLanguage = "python"
    provider: str | None = None


class BossFightRequest(BaseModel):
    language: LabLanguage = "python"
    provider: str | None = None


class LabJobOut(BaseModel):
    """Progress of a lab being written in the background."""

    id: str
    kind: Literal["concept", "debug", "boss"]
    concept_id: str
    module_id: str | None = None
    provider: str
    provider_name: str
    status: Literal["writing", "checking", "done", "failed", "cancelled"]
    attempt: int = 1
    max_attempts: int = 3
    problem: str | None = None  # why the previous attempt was rejected
    error: str | None = None
    exercise: ExerciseOut | None = None


class LabSolutionOut(BaseModel):
    files: list[dict[str, str]]
    explanation: str = ""


class BossFightOut(BaseModel):
    module_id: str
    title: str
    concept_ids: list[str]
    unlocked: bool
    won: bool
    remaining: list[str]  # concepts still to prove


class ExerciseFile(BaseModel):
    path: str
    content: str
    read_only: bool


class ExerciseFilesResponse(BaseModel):
    workspace_path: str
    files: list[ExerciseFile]


class ExerciseFileWrite(BaseModel):
    path: str = Field(..., min_length=1)
    content: str


class SaveFileResponse(BaseModel):
    saved: bool = True


class RunTestsResponse(BaseModel):
    outcome: Literal["passed", "failed", "inconclusive"]
    passed: bool
    exit_code: int
    stdout: str
    stderr: str
    duration_ms: int
    exercise: ExerciseOut


class HintRequest(BaseModel):
    level: Literal[1, 2, 3, 4]
    provider: str | None = None


class HintResponse(BaseModel):
    level: int
    hint: str
    hints_used: int


# --------------------- Notes, Misconceptions, Resources ---------------------


class NoteOut(BaseModel):
    id: str
    topic_id: str
    concept_id: str
    title: str
    markdown_body: str
    updated_at: str


class NoteUpsert(BaseModel):
    title: str = Field(..., min_length=1, max_length=250)
    markdown_body: str = ""


class NoteSearchResult(BaseModel):
    id: str
    topic_id: str
    concept_id: str
    title: str
    markdown_body: str
    snippet: str
    updated_at: str


class MisconceptionOut(BaseModel):
    id: str
    topic_id: str
    concept_id: str
    description: str
    resolved: bool
    resolution_note: str = ""
    created_at: str
    resolved_at: str | None = None


class MisconceptionCreate(BaseModel):
    description: str = Field(..., min_length=1, max_length=2000)
    resolution_note: str = ""


class MisconceptionUpdate(BaseModel):
    resolved: bool | None = None
    resolution_note: str | None = None
    description: str | None = Field(default=None, min_length=1, max_length=2000)


class ResourceOut(BaseModel):
    id: str
    topic_id: str
    title: str
    url: str
    resource_type: str
    status: str
    created_at: str


def _require_web_url(value: str | None) -> str | None:
    """Resource links are rendered as <a href>; only allow http(s) URLs."""
    if value is None:
        return value
    value = value.strip()
    parts = urlsplit(value)
    if parts.scheme.lower() not in ("http", "https") or not parts.netloc:
        raise ValueError("URL must start with http:// or https://")
    return value


class ResourceCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=250)
    url: str = Field(..., min_length=1, max_length=2000)
    resource_type: ResourceType = "article"
    status: ResourceStatus = "todo"

    _check_url = field_validator("url")(_require_web_url)


class ResourceUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=250)
    url: str | None = Field(default=None, min_length=1, max_length=2000)
    resource_type: ResourceType | None = None
    status: ResourceStatus | None = None

    _check_url = field_validator("url")(_require_web_url)


# --------------------- Reminders ---------------------


class ReminderOut(BaseModel):
    id: str
    topic_id: str | None = None
    title: str
    message: str = ""
    schedule_type: ScheduleType
    time_of_day: str | None = None
    days_of_week: list[int] = Field(default_factory=list)
    inactivity_hours: int | None = None
    next_run_at: str | None = None
    last_triggered_at: str | None = None
    enabled: bool = True
    snoozed_until: str | None = None
    created_at: str


class ReminderCreate(BaseModel):
    topic_id: str | None = None
    title: str = Field(..., min_length=1, max_length=200)
    message: str = ""
    schedule_type: ScheduleType = "daily"
    time_of_day: str | None = "09:00"
    days_of_week: list[int] | None = None
    inactivity_hours: int | None = Field(default=None, ge=1, le=24 * 90)
    next_run_at: str | None = None
    enabled: bool = True


class ReminderUpdate(BaseModel):
    topic_id: str | None = None
    title: str | None = Field(default=None, min_length=1, max_length=200)
    message: str | None = None
    schedule_type: ScheduleType | None = None
    time_of_day: str | None = None
    days_of_week: list[int] | None = None
    inactivity_hours: int | None = Field(default=None, ge=1, le=24 * 90)
    next_run_at: str | None = None
    enabled: bool | None = None


class ReminderSnoozeRequest(BaseModel):
    minutes: int = Field(default=15, ge=1, le=10080)


class ReminderTestResponse(BaseModel):
    sent: bool = True
    reminder: ReminderOut


# --------------------- Phase 2: Inline Editor Comments ---------------------


class EditorComment(BaseModel):
    id: str
    context_type: CommentContextType
    context_id: str
    file_path: str
    start_line: int
    end_line: int
    author: CommentAuthor
    category: str = "question"
    body: str
    resolved: bool = False
    created_at: str


class EditorCommentCreate(BaseModel):
    context_type: CommentContextType
    context_id: str = Field(..., min_length=1)
    file_path: str = Field(..., min_length=1)
    start_line: int = Field(..., ge=1)
    end_line: int = Field(..., ge=1)
    body: str = Field(..., min_length=1, max_length=4000)
    category: str = "question"
    author: CommentAuthor = "user"
    ask_agent: bool = False
    provider: str | None = None
    code_snippet: str | None = None


class EditorCommentCreateResponse(BaseModel):
    comment: EditorComment
    agent_reply: EditorComment | None = None


class EditorCommentUpdate(BaseModel):
    body: str | None = Field(default=None, min_length=1, max_length=4000)
    resolved: bool | None = None
    category: str | None = None


# --------------------- Phase 2: Code Review Arena ---------------------

ReviewRubricCategory = Literal["bug", "edge_case", "performance", "security", "style"]
ReviewRubricSeverity = Literal["info", "warning", "error"]
ReviewAxis = Literal[
    "tracing",
    "bug_spotting",
    "edge_cases",
    "performance_design",
    "clarity_security",
]
ReviewQuestionType = Literal["multiple_choice", "line_select", "short_answer"]
ReviewMode = Literal["quiz", "pr_review"]


class ReviewRubricItem(BaseModel):
    id: str
    start_line: int
    end_line: int
    category: ReviewRubricCategory
    severity: ReviewRubricSeverity
    title: str
    explanation: str
    axis: ReviewAxis
    suggested_fix: str


class ReviewQuestion(BaseModel):
    id: str
    axis: ReviewAxis
    question_type: ReviewQuestionType
    prompt: str
    options: list[str] = Field(default_factory=list)
    rubric_item_id: str | None = None


class ReviewRecommendation(BaseModel):
    id: str
    title: str
    goal: str
    concept_title: str
    concept_summary: str
    misconception_description: str
    axis: ReviewAxis
    reason: str


class ReviewQuestionResult(BaseModel):
    question_id: str
    axis: ReviewAxis
    score: float = Field(..., ge=0.0, le=100.0)
    correct: bool
    feedback: str
    expected_summary: str


class ReviewRubricResult(BaseModel):
    rubric_item: ReviewRubricItem
    caught: bool
    matched_comment_id: str | None = None


class ReviewAttemptResult(BaseModel):
    id: str
    challenge_id: str
    axis_scores: dict[str, float]
    overall_score: float
    rating_before: int
    rating_after: int
    rating_delta: int
    tier_after: str
    feedback_md: str
    question_results: list[ReviewQuestionResult]
    rubric_results: list[ReviewRubricResult]
    missed_line_comments: list[EditorComment]
    recommendations: list[ReviewRecommendation]
    completed_at: str


class ReviewChallengeDetail(BaseModel):
    id: str
    topic_id: str | None = None
    language: str
    difficulty: str
    mode: ReviewMode
    title: str
    summary: str
    code: str
    questions: list[ReviewQuestion]
    rubric: list[ReviewRubricItem] = Field(default_factory=list)
    status: str
    created_at: str
    latest_attempt: ReviewAttemptResult | None = None


class RatingHistoryEntry(BaseModel):
    challenge_id: str
    title: str
    rating_before: int
    rating_after: int
    overall_score: float
    completed_at: str


class ReviewerSkillProfile(BaseModel):
    id: str
    overall_rating: int
    tier: str
    tracing_score: float
    bug_spotting_score: float
    edge_cases_score: float
    performance_design_score: float
    clarity_security_score: float
    challenges_completed: int
    updated_at: str
    rating_history: list[RatingHistoryEntry] = Field(default_factory=list)


class ReviewChallengeGenerateRequest(BaseModel):
    language: str = "python"
    difficulty: str = "intermediate"
    mode: str = "quiz"
    topic_id: str | None = None
    provider: str | None = None


class ReviewSubmitRequest(BaseModel):
    answers: dict[str, Any] = Field(default_factory=dict)
    inline_comment_ids: list[str] = Field(default_factory=list)
    provider: str | None = None


class ApplyRecommendationRequest(BaseModel):
    recommendation_id: str
    action: Literal["new_topic", "add_to_topic"]
    target_topic_id: str | None = None
    provider: str | None = None


class ApplyRecommendationResponse(BaseModel):
    action: str
    topic: TopicDetail
    added_concept_id: str | None = None
    added_misconception_id: str | None = None


# --------------------- Phase 2: Speaking Mode Voice Pipeline ---------------------


class VoiceEngineInfo(BaseModel):
    id: str
    name: str
    available: bool
    notes: str = ""


class VoiceSettings(BaseModel):
    stt_engine: str = "browser"
    tts_engine: str = "browser"
    tts_voice: str = "Samantha"
    vad_enabled: bool = False
    auto_speak: bool = True
    speech_rate: float = Field(default=1.0, ge=0.5, le=2.5)


class VoiceSettingsUpdate(BaseModel):
    stt_engine: str | None = None
    tts_engine: str | None = None
    tts_voice: str | None = None
    vad_enabled: bool | None = None
    auto_speak: bool | None = None
    speech_rate: float | None = Field(default=None, ge=0.5, le=2.5)


class VoiceStatus(BaseModel):
    stt_engines: list[VoiceEngineInfo]
    tts_engines: list[VoiceEngineInfo]
    settings: VoiceSettings


# --------------------- Phase 2: Settings, Custom Endpoints & SSH Tunnels ---------------------


class ModelRoutingSettings(BaseModel):
    default_provider: str = "mock"
    roadmap_provider: str | None = None
    tutor_provider: str | None = None
    review_provider: str | None = None
    voice_provider: str | None = None
    lab_provider: str | None = None


class AppSettingsResponse(BaseModel):
    theme: dict[str, Any] | None = None
    routing: ModelRoutingSettings
    db_path: str
    workspaces_dir: str
    exports_dir: str
    version: str
    # Where API keys are kept
    key_storage: Literal["keychain", "database"]


class AppSettingsUpdate(BaseModel):
    theme: dict[str, Any] | None = None
    routing: dict[str, str | None] | None = None


class ModelEndpoint(BaseModel):
    id: str
    provider_id: str
    name: str
    base_url: str
    has_api_key: bool
    api_key_preview: str
    model_id: str
    provider_type: str = "openai_compat"
    tunnel_id: str | None = None
    temperature: float = 0.4
    max_tokens: int = 2048
    enabled: bool = True
    supports_vision: bool = False
    history_depth: int = 6
    created_at: str
    updated_at: str


class ModelEndpointCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    base_url: str = Field(..., min_length=1, max_length=2000)
    api_key: str = ""
    model_id: str = Field(..., min_length=1, max_length=300)
    provider_type: str = "openai_compat"
    tunnel_id: str | None = None
    temperature: float = Field(default=0.4, ge=0.0, le=2.0)
    max_tokens: int = Field(default=2048, ge=1, le=262144)
    enabled: bool = True
    supports_vision: bool = False
    history_depth: int = Field(default=6, ge=1, le=200)


class ModelEndpointUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    base_url: str | None = Field(default=None, min_length=1, max_length=2000)
    api_key: str | None = None
    model_id: str | None = Field(default=None, min_length=1, max_length=300)
    provider_type: str | None = None
    tunnel_id: str | None = None
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    max_tokens: int | None = Field(default=None, ge=1, le=262144)
    enabled: bool | None = None
    supports_vision: bool | None = None
    history_depth: int | None = Field(default=None, ge=1, le=200)


class ModelEndpointTestRequest(BaseModel):
    base_url: str = Field(..., min_length=1, max_length=2000)
    api_key: str = ""
    model_id: str | None = None


class ModelEndpointTestResponse(BaseModel):
    ok: bool
    latency_ms: int
    models: list[str] = Field(default_factory=list)
    error: str | None = None


class ProviderSignIn(BaseModel):
    """Whether a command-line app is installed and signed in (null = it can't tell us)."""

    installed: bool
    signed_in: bool | None = None
    install_command: str
    sign_in_command: str


class ProviderTestResponse(BaseModel):
    """What happened when a model was asked to say hello."""

    ok: bool
    reply: str = ""
    latency_ms: int
    cause: Literal["sign_in", "bad_key", "no_model", "unreachable", "limit", "slow", "other"] | None = None
    detail: str = ""


class SSHTunnel(BaseModel):
    id: str
    name: str
    ssh_host: str
    ssh_port: int
    ssh_user: str
    identity_file: str
    proxy_jump: str
    remote_host: str
    remote_port: int
    local_port: int
    auto_connect: bool
    status: str
    pid: int | None = None
    last_error: str | None = None
    local_url: str
    created_at: str
    updated_at: str


class SSHTunnelCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    ssh_host: str = Field(..., min_length=1, max_length=300)
    ssh_port: int = Field(default=22, ge=1, le=65535)
    ssh_user: str = ""
    identity_file: str = ""
    proxy_jump: str = ""
    remote_host: str = "127.0.0.1"
    remote_port: int = Field(..., ge=1, le=65535)
    local_port: int = Field(..., ge=1, le=65535)
    auto_connect: bool = False


class SSHTunnelUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    ssh_host: str | None = Field(default=None, min_length=1, max_length=300)
    ssh_port: int | None = Field(default=None, ge=1, le=65535)
    ssh_user: str | None = None
    identity_file: str | None = None
    proxy_jump: str | None = None
    remote_host: str | None = Field(default=None, min_length=1, max_length=300)
    remote_port: int | None = Field(default=None, ge=1, le=65535)
    local_port: int | None = Field(default=None, ge=1, le=65535)
    auto_connect: bool | None = None


# --------------------- Phase 3 Stage D: Memory & Spaced Repetition ---------------------

RecallCardKind = Literal["explain", "predict", "contrast", "blank_page", "misconception_trap"]
# Traps are only made by resolving a misconception.
RecallAuthorableKind = Literal["explain", "predict", "contrast", "blank_page"]
RecallRating = Literal["again", "hard", "good", "easy"]
RecallCardSource = Literal["tutor", "lab", "review", "misconception", "manual"]


class RecallCardOut(BaseModel):
    id: str
    topic_id: str
    topic_title: str = ""
    concept_id: str
    concept_title: str = ""
    kind: RecallCardKind
    prompt: str
    answer_key: str | None = None
    source: RecallCardSource
    misconception_id: str | None = None
    trap_stage: int | None = None
    due_at: str
    stability: float | None = None
    difficulty: float | None = None
    reps: int = 0
    retrievability: float | None = None
    suspended: bool = False
    created_at: str
    last_reviewed_at: str | None = None


class RecallCardCreate(BaseModel):
    kind: RecallAuthorableKind = "explain"
    prompt: str = Field(..., min_length=1, max_length=2000)
    answer_key: str = Field(default="", max_length=4000)
    source: RecallCardSource = "manual"


class RecallSuggestion(BaseModel):
    kind: RecallAuthorableKind
    prompt: str
    answer_key: str = ""
    source: RecallCardSource = "tutor"


class RecallSuggestRequest(BaseModel):
    source: RecallCardSource = "tutor"
    provider: str | None = None
    count: int = Field(default=3, ge=1, le=5)
    challenge_id: str | None = None  # source "review": the Review Arena challenge


class RecallSuggestResponse(BaseModel):
    concept_id: str
    provider: str
    generator: Literal["model", "offline"]
    suggestions: list[RecallSuggestion]


class RecallDueSessionOut(BaseModel):
    due_total: int
    topic_count: int
    estimated_minutes: int
    cards: list[RecallCardOut]


class RecallAnswerRequest(BaseModel):
    answer: str = Field(default="", max_length=8000)
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    rating_override: RecallRating | None = None
    provider: str | None = None


class RecallAnswerResponse(BaseModel):
    review_id: str
    card: RecallCardOut
    score: float = Field(..., ge=0.0, le=1.0)
    suggested_rating: RecallRating
    applied_rating: RecallRating
    feedback: str
    gaps: list[str] = Field(default_factory=list)
    grader: Literal["model", "offline"]
    next_due_at: str
    elapsed_days: float
    misconception_reopened: bool = False
    mastery_level: MasteryLevel
    evidence_level: MasteryLevel
    freshness: Literal["fresh", "fading", "due"] | None = None


class RecallOverrideRequest(BaseModel):
    rating: RecallRating


class RecallSummaryStats(BaseModel):
    total_cards: int
    due_count: int
    reviewed_today: int
    active_traps: int
    fresh_concepts: int
    fading_concepts: int
    due_concepts: int
    next_due_at: str | None = None
