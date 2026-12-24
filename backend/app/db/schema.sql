PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- ===================== PHASE 1 TABLES =====================

CREATE TABLE IF NOT EXISTS topics (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    goal TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    provider TEXT NOT NULL DEFAULT 'mock',
    created_at TEXT NOT NULL,
    last_studied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS modules (
    id TEXT PRIMARY KEY,
    topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    order_index INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS concepts (
    id TEXT PRIMARY KEY,
    module_id TEXT NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
    topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    mastery_level TEXT NOT NULL DEFAULT 'unseen', -- unseen | exposed | practicing | mastered
    confidence_score REAL NOT NULL DEFAULT 0.0,
    order_index INTEGER NOT NULL DEFAULT 0,
    last_reviewed_at TEXT,
    -- Phase 3 Stage B: level earned from mastery_events, whether mastery_level was set by
    -- hand ('self') or follows the evidence ('evidence'), and the last positive evidence.
    evidence_level TEXT NOT NULL DEFAULT 'unseen',
    mastery_source TEXT NOT NULL DEFAULT 'evidence',
    last_evidence_at TEXT
);

-- Phase 3 Stage B (2.1): every piece of evidence about a concept.
CREATE TABLE IF NOT EXISTS mastery_events (
    id TEXT PRIMARY KEY,
    topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    source TEXT NOT NULL,   -- lab_pass | lab_fail | hint_used | check | recall | misconception_logged | misconception_resolved | self_assessed
    outcome TEXT NOT NULL,  -- positive | negative | neutral
    score REAL,
    detail_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);

-- Phase 3 Stage B (2.3 / 2.4): short-answer checks ("Test me") on a concept.
CREATE TABLE IF NOT EXISTS concept_checks (
    id TEXT PRIMARY KEY,
    topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'quick', -- quick | prereq
    provider TEXT NOT NULL DEFAULT 'mock',
    status TEXT NOT NULL DEFAULT 'open', -- open | graded
    question_source TEXT NOT NULL DEFAULT 'offline', -- model | offline (fixed questions)
    grader TEXT,                         -- model | offline (keyword overlap); NULL until graded
    questions_json TEXT NOT NULL,        -- [{question, expected_points[]}]
    answers_json TEXT NOT NULL DEFAULT '[]',
    results_json TEXT NOT NULL DEFAULT '[]',
    score REAL,
    passed INTEGER,
    created_at TEXT NOT NULL,
    graded_at TEXT
);

CREATE TABLE IF NOT EXISTS concept_edges (
    from_concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    to_concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    PRIMARY KEY (from_concept_id, to_concept_id)
);

CREATE TABLE IF NOT EXISTS exercises (
    id TEXT PRIMARY KEY,
    topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    prompt TEXT NOT NULL,
    language TEXT NOT NULL DEFAULT 'python',
    workspace_path TEXT NOT NULL,
    test_command TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'not_started', -- not_started | in_progress | passed
    hints_used INTEGER NOT NULL DEFAULT 0,
    last_run_output TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    -- Phase 3 Stage C: template = the general warm-up lab; the others are written by a model.
    kind TEXT NOT NULL DEFAULT 'template', -- template | concept | debug | boss
    module_id TEXT,                        -- boss fights: the module they combine
    provider TEXT,                         -- who wrote it
    solution_json TEXT,                    -- {files, explanation}; never sent before it is earned
    solution_unlocked INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS misconceptions (
    id TEXT PRIMARY KEY,
    topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    description TEXT NOT NULL,
    resolved INTEGER NOT NULL DEFAULT 0,
    resolution_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    concept_id TEXT NOT NULL UNIQUE REFERENCES concepts(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    markdown_body TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
    note_id UNINDEXED,
    topic_id UNINDEXED,
    concept_id UNINDEXED,
    title,
    markdown_body
);

CREATE TRIGGER IF NOT EXISTS notes_ai AFTER INSERT ON notes BEGIN
    INSERT INTO notes_fts(note_id, topic_id, concept_id, title, markdown_body)
    VALUES (new.id, new.topic_id, new.concept_id, new.title, new.markdown_body);
END;

CREATE TRIGGER IF NOT EXISTS notes_au AFTER UPDATE ON notes BEGIN
    DELETE FROM notes_fts WHERE note_id = old.id;
    INSERT INTO notes_fts(note_id, topic_id, concept_id, title, markdown_body)
    VALUES (new.id, new.topic_id, new.concept_id, new.title, new.markdown_body);
END;

CREATE TRIGGER IF NOT EXISTS notes_ad AFTER DELETE ON notes BEGIN
    DELETE FROM notes_fts WHERE note_id = old.id;
END;

CREATE TABLE IF NOT EXISTS resources (
    id TEXT PRIMARY KEY,
    topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    resource_type TEXT NOT NULL DEFAULT 'article', -- doc | video | article | book
    status TEXT NOT NULL DEFAULT 'todo',           -- todo | in_progress | done
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    concept_id TEXT REFERENCES concepts(id) ON DELETE SET NULL,
    provider TEXT NOT NULL DEFAULT 'mock',
    mode TEXT NOT NULL DEFAULT 'explain',
    high_context INTEGER NOT NULL DEFAULT 0, -- Phase 3 (1.3): send full history + notes + lab files
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    role TEXT NOT NULL, -- user | assistant
    content TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'explain',
    provider TEXT NOT NULL DEFAULT 'mock',
    hint_level INTEGER,
    created_at TEXT NOT NULL
);

-- Phase 3 (1.1): images pasted into the tutor chat. Files live under DATA_DIR/attachments/<session_id>/.
-- message_id stays NULL between upload and the turn that sends it.
CREATE TABLE IF NOT EXISTS message_attachments (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
    mime TEXT NOT NULL,
    file_name TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reminders (
    id TEXT PRIMARY KEY,
    topic_id TEXT REFERENCES topics(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    schedule_type TEXT NOT NULL DEFAULT 'daily', -- once | daily | weekly | inactivity | review_due
    time_of_day TEXT,
    days_of_week TEXT NOT NULL DEFAULT '[]',     -- JSON array of ints 0=Sun..6=Sat
    inactivity_hours INTEGER,
    next_run_at TEXT,
    last_triggered_at TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    snoozed_until TEXT,
    created_at TEXT NOT NULL
);

-- ===================== PHASE 2 TABLES =====================

CREATE TABLE IF NOT EXISTS review_challenges (
    id TEXT PRIMARY KEY,
    topic_id TEXT REFERENCES topics(id) ON DELETE SET NULL,
    language TEXT NOT NULL,
    difficulty TEXT NOT NULL,
    mode TEXT NOT NULL, -- quiz | pr_review
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    code TEXT NOT NULL,
    rubric_json TEXT NOT NULL,
    questions_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'in_progress', -- in_progress | completed
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS review_attempts (
    id TEXT PRIMARY KEY,
    challenge_id TEXT NOT NULL REFERENCES review_challenges(id) ON DELETE CASCADE,
    answers_json TEXT NOT NULL,
    inline_comments_json TEXT NOT NULL,
    axis_scores_json TEXT NOT NULL,
    overall_score REAL NOT NULL,
    rating_before INTEGER NOT NULL,
    rating_after INTEGER NOT NULL,
    feedback_md TEXT NOT NULL,
    recommendations_json TEXT NOT NULL,
    completed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reviewer_skill_profile (
    id TEXT PRIMARY KEY DEFAULT 'default',
    overall_rating INTEGER NOT NULL DEFAULT 1000,
    tier TEXT NOT NULL DEFAULT 'Apprentice Reviewer',
    tracing_score REAL NOT NULL DEFAULT 50.0,
    bug_spotting_score REAL NOT NULL DEFAULT 50.0,
    edge_cases_score REAL NOT NULL DEFAULT 50.0,
    performance_design_score REAL NOT NULL DEFAULT 50.0,
    clarity_security_score REAL NOT NULL DEFAULT 50.0,
    challenges_completed INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS editor_comments (
    id TEXT PRIMARY KEY,
    context_type TEXT NOT NULL, -- lab | review
    context_id TEXT NOT NULL,
    file_path TEXT NOT NULL,
    start_line INTEGER NOT NULL,
    end_line INTEGER NOT NULL,
    author TEXT NOT NULL, -- user | agent
    category TEXT NOT NULL DEFAULT 'question',
    body TEXT NOT NULL,
    resolved INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

-- ===================== PHASE 2 SETTINGS, ENDPOINTS & SSH TUNNELS =====================

CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ssh_tunnels (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    ssh_host TEXT NOT NULL,
    ssh_port INTEGER NOT NULL DEFAULT 22,
    ssh_user TEXT NOT NULL DEFAULT '',
    identity_file TEXT NOT NULL DEFAULT '',
    proxy_jump TEXT NOT NULL DEFAULT '',
    remote_host TEXT NOT NULL DEFAULT '127.0.0.1',
    remote_port INTEGER NOT NULL,
    local_port INTEGER NOT NULL,
    auto_connect INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS model_endpoints (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    base_url TEXT NOT NULL,
    api_key TEXT NOT NULL DEFAULT '',
    model_id TEXT NOT NULL,
    provider_type TEXT NOT NULL DEFAULT 'openai_compat',
    tunnel_id TEXT REFERENCES ssh_tunnels(id) ON DELETE SET NULL,
    temperature REAL NOT NULL DEFAULT 0.4,
    max_tokens INTEGER NOT NULL DEFAULT 2048,
    enabled INTEGER NOT NULL DEFAULT 1,
    supports_vision INTEGER NOT NULL DEFAULT 0, -- Phase 3 (1.1): accepts image_url content parts
    history_depth INTEGER NOT NULL DEFAULT 6,   -- Phase 3 (1.3): past messages sent per turn
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- ===================== PHASE 3 STAGE D: MEMORY & SPACED REPETITION =====================

CREATE TABLE IF NOT EXISTS review_cards (
    id TEXT PRIMARY KEY,
    topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'explain', -- explain | predict | contrast | blank_page | misconception_trap
    prompt TEXT NOT NULL,
    answer_key TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'manual', -- tutor | lab | review | misconception | manual
    misconception_id TEXT REFERENCES misconceptions(id) ON DELETE CASCADE,
    trap_stage INTEGER, -- misconception_trap: 1 (week 1) | 2 (week 3) | 3 (week 8 and later)
    fsrs_state_json TEXT NOT NULL DEFAULT '{}',
    due_at TEXT NOT NULL,
    stability REAL,
    difficulty REAL,
    reps INTEGER NOT NULL DEFAULT 0,
    suspended INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    last_reviewed_at TEXT
);

CREATE TABLE IF NOT EXISTS card_reviews (
    id TEXT PRIMARY KEY,
    card_id TEXT NOT NULL REFERENCES review_cards(id) ON DELETE CASCADE,
    concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
    answer_text TEXT NOT NULL DEFAULT '',
    suggested_rating TEXT NOT NULL,
    applied_rating TEXT NOT NULL,
    score REAL NOT NULL,
    confidence REAL,
    feedback TEXT NOT NULL DEFAULT '',
    gaps_json TEXT NOT NULL DEFAULT '[]',
    grader TEXT NOT NULL DEFAULT 'offline',
    elapsed_days REAL NOT NULL DEFAULT 0.0,
    prev_state_json TEXT NOT NULL DEFAULT '{}',
    next_state_json TEXT NOT NULL DEFAULT '{}',
    prev_trap_stage INTEGER, -- trap_stage before this review, so an override can start over
    reviewed_at TEXT NOT NULL
);

-- ===================== INDEXES =====================

CREATE INDEX IF NOT EXISTS idx_modules_topic ON modules(topic_id, order_index);
CREATE INDEX IF NOT EXISTS idx_concepts_topic ON concepts(topic_id, order_index);
CREATE INDEX IF NOT EXISTS idx_concepts_module ON concepts(module_id, order_index);
CREATE INDEX IF NOT EXISTS idx_exercises_concept ON exercises(concept_id);
CREATE INDEX IF NOT EXISTS idx_exercises_topic ON exercises(topic_id);
CREATE INDEX IF NOT EXISTS idx_misconceptions_topic ON misconceptions(topic_id);
CREATE INDEX IF NOT EXISTS idx_notes_topic ON notes(topic_id);
CREATE INDEX IF NOT EXISTS idx_resources_topic ON resources(topic_id);
CREATE INDEX IF NOT EXISTS idx_sessions_topic ON sessions(topic_id);
CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_message_attachments_session ON message_attachments(session_id);
CREATE INDEX IF NOT EXISTS idx_mastery_events_concept ON mastery_events(concept_id, created_at);
CREATE INDEX IF NOT EXISTS idx_mastery_events_topic ON mastery_events(topic_id);
CREATE INDEX IF NOT EXISTS idx_concept_checks_concept ON concept_checks(concept_id, created_at);
CREATE INDEX IF NOT EXISTS idx_message_attachments_message ON message_attachments(message_id);
CREATE INDEX IF NOT EXISTS idx_reminders_topic ON reminders(topic_id);
CREATE INDEX IF NOT EXISTS idx_reminders_enabled_next ON reminders(enabled, next_run_at);
CREATE INDEX IF NOT EXISTS idx_editor_comments_ctx ON editor_comments(context_type, context_id);
CREATE INDEX IF NOT EXISTS idx_review_attempts_challenge ON review_attempts(challenge_id);
CREATE INDEX IF NOT EXISTS idx_model_endpoints_enabled ON model_endpoints(enabled);
CREATE INDEX IF NOT EXISTS idx_model_endpoints_tunnel ON model_endpoints(tunnel_id);
CREATE INDEX IF NOT EXISTS idx_review_cards_due ON review_cards(suspended, due_at);
CREATE INDEX IF NOT EXISTS idx_review_cards_concept ON review_cards(concept_id);
CREATE INDEX IF NOT EXISTS idx_review_cards_topic ON review_cards(topic_id);
CREATE INDEX IF NOT EXISTS idx_review_cards_misconception ON review_cards(misconception_id);
CREATE INDEX IF NOT EXISTS idx_card_reviews_card ON card_reviews(card_id, reviewed_at);
