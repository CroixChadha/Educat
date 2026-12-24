from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import reset_runtime_paths, set_runtime_paths
from app.engine.pedagogy import (
    MASTERY_WEIGHTS,
    parse_and_validate_roadmap,
)
from app.main import app
from app.reminders.scheduler import (
    DEFAULT_WEEKLY_DAYS,
    compute_next_run_at,
    is_reminder_due,
    py_weekday_to_js,
)


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_path = tmp_path / "test_harness.db"
    ws_dir = tmp_path / "workspaces"
    exp_dir = tmp_path / "exports"
    monkeypatch.setenv("HARNESS_REMINDER_POLL_SECONDS", "300")
    monkeypatch.setenv("HARNESS_DEFAULT_PROVIDER", "mock")
    set_runtime_paths(db_path=db_path, workspaces_dir=ws_dir, exports_dir=exp_dir)
    try:
        with TestClient(app) as tc:
            yield tc
    finally:
        reset_runtime_paths()


# ---------------------------------------------------------------------------
# 1. Health & Providers
# ---------------------------------------------------------------------------


def test_health_and_providers(client: TestClient) -> None:
    health_resp = client.get("/api/health")
    assert health_resp.status_code == 200
    health = health_resp.json()
    assert health["status"] == "ok"
    assert health["version"] == "0.1.0"
    assert health["db_path"].endswith("test_harness.db")

    prov_resp = client.get("/api/providers")
    assert prov_resp.status_code == 200
    data = prov_resp.json()
    assert data["default_provider"] == "mock"
    ids = [p["id"] for p in data["providers"]]
    assert ids == ["claude", "gemini", "codex", "mock"]
    mock_info = next(p for p in data["providers"] if p["id"] == "mock")
    assert mock_info["available"] is True


# ---------------------------------------------------------------------------
# 2. Topics, Roadmap DAG, Mastery, Regenerate & Obsidian Export
# ---------------------------------------------------------------------------


def test_topic_lifecycle_mastery_and_export(client: TestClient) -> None:
    create_resp = client.post(
        "/api/topics",
        json={
            "title": "Rust Ownership & Borrowing",
            "goal": "Write zero-cost safe Rust without fighting the borrow checker",
            "provider": "mock",
            "generate_roadmap": True,
        },
    )
    assert create_resp.status_code == 201
    topic = create_resp.json()
    topic_id = topic["id"]
    assert topic["mastery_percent"] == 0.0
    assert len(topic["modules"]) == 3
    assert len(topic["concepts"]) == 7
    assert len(topic["edges"]) >= 5

    # Verify topic appears in list
    list_resp = client.get("/api/topics")
    assert list_resp.status_code == 200
    topics = list_resp.json()
    assert len(topics) == 1
    assert topics[0]["id"] == topic_id

    # Update mastery on first two concepts and verify weighted average
    c0 = topic["concepts"][0]["id"]
    c1 = topic["concepts"][1]["id"]

    p0 = client.patch(
        f"/api/concepts/{c0}",
        json={"mastery_level": "mastered", "confidence_score": 0.95},
    )
    assert p0.status_code == 200
    assert p0.json()["mastery_level"] == "mastered"
    assert p0.json()["confidence_score"] == pytest.approx(0.95)
    assert p0.json()["last_reviewed_at"] is not None

    p1 = client.patch(
        f"/api/concepts/{c1}",
        json={"mastery_level": "practicing", "confidence_score": 0.6},
    )
    assert p1.status_code == 200

    detail_resp = client.get(f"/api/topics/{topic_id}")
    assert detail_resp.status_code == 200
    detail = detail_resp.json()
    expected_pct = round(
        ((MASTERY_WEIGHTS["mastered"] + MASTERY_WEIGHTS["practicing"]) / 7) * 100.0, 1
    )
    assert detail["mastery_percent"] == expected_pct
    assert detail["mastered_count"] == 1

    # Add a note, misconception, resource, and lab before exporting
    client.put(
        f"/api/concepts/{c0}/note",
        json={"title": "Ownership Notes", "markdown_body": "Every value has a single owner."},
    )
    client.post(
        f"/api/concepts/{c0}/misconceptions",
        json={"description": "Assuming all types implement Copy automatically"},
    )
    client.post(
        f"/api/topics/{topic_id}/resources",
        json={
            "title": "The Rust Book",
            "url": "https://doc.rust-lang.org/book/",
            "resource_type": "book",
            "status": "in_progress",
        },
    )
    client.post(f"/api/concepts/{c0}/exercises/scaffold", json={"language": "python"})

    # Obsidian Markdown export
    exp_resp = client.post(f"/api/topics/{topic_id}/export")
    assert exp_resp.status_code == 200
    exported = exp_resp.json()
    export_dir = Path(exported["export_dir"])
    assert export_dir.is_dir()
    assert "_index.md" in exported["files"]
    assert "misconceptions.md" in exported["files"]
    assert "resources.md" in exported["files"]
    index_text = (export_dir / "_index.md").read_text(encoding="utf-8")
    assert "flowchart TD" in index_text
    assert "Rust Ownership & Borrowing" in index_text

    # Populated roadmaps are protected from destructive replacement.
    regen_resp = client.post(f"/api/topics/{topic_id}/roadmap/regenerate")
    assert regen_resp.status_code == 409
    assert client.get(f"/api/topics/{topic_id}").json()["concepts"][0]["id"] == c0

    # Delete topic
    del_resp = client.delete(f"/api/topics/{topic_id}")
    assert del_resp.status_code == 200
    del_data = del_resp.json()
    assert del_data["deleted"] is True
    assert isinstance(del_data["removed_workspace_dirs"], list)
    assert len(del_data["removed_workspace_dirs"]) >= 1
    assert client.get(f"/api/topics/{topic_id}").status_code == 404


def test_roadmap_parser_rejects_cycles_and_accepts_fences() -> None:
    raw = """```json
    {
      "modules": [
        {
          "title": "Foundations",
          "description": "Intro",
          "concepts": [
            {"key": "c1", "title": "First", "summary": "S1", "prerequisites": ["c1", "c2", "unknown"]},
            {"key": "c2", "title": "Second", "summary": "S2", "prerequisites": ["c1"]}
          ]
        }
      ]
    }
    ```"""
    with pytest.raises(ValueError):
        parse_and_validate_roadmap(raw, "Test", "Goal")
    parsed = parse_and_validate_roadmap(raw.replace('["c1", "c2", "unknown"]', '[]'), "Test", "Goal")
    concepts = parsed["modules"][0]["concepts"]
    assert concepts[0]["prerequisites"] == []
    assert concepts[1]["prerequisites"] == ["c1"]


# ---------------------------------------------------------------------------
# 3. Tutor Sessions (REST, Modes, Provider Handoff, WebSocket)
# ---------------------------------------------------------------------------


def test_tutor_rest_handoff_and_ws(client: TestClient) -> None:
    topic = client.post(
        "/api/topics",
        json={"title": "PostgreSQL Indexing", "goal": "Optimize slow queries"},
    ).json()
    concept_id = topic["concepts"][0]["id"]

    # Create session starting on 'claude' to test mid-topic handoff to 'mock'
    sess_resp = client.post(
        "/api/sessions",
        json={
            "topic_id": topic["id"],
            "concept_id": concept_id,
            "provider": "claude",
            "mode": "explain",
        },
    )
    assert sess_resp.status_code == 200
    session = sess_resp.json()
    session_id = session["id"]
    assert session["provider"] == "claude"

    # Switch mid-topic to 'mock' via REST -> triggers handoff brief
    turn1 = client.post(
        f"/api/sessions/{session_id}/messages",
        json={
            "content": "Why do composite indexes depend on column order?",
            "mode": "socratic",
            "provider": "mock",
        },
    )
    assert turn1.status_code == 200
    body1 = turn1.json()
    assert body1["handoff_occurred"] is True
    assert body1["from_provider"] == "claude"
    assert body1["to_provider"] == "mock"
    assert "Handoff received" in body1["assistant_message"]["content"]
    assert body1["assistant_message"]["mode"] == "socratic"

    # Follow-up on same provider ('mock') -> no handoff
    turn2 = client.post(
        f"/api/sessions/{session_id}/messages",
        json={
            "content": "Let me teach it back: a B-tree sorts by the leading column first.",
            "mode": "feynman",
            "provider": "mock",
        },
    )
    assert turn2.status_code == 200
    assert turn2.json()["handoff_occurred"] is False

    # Verify history endpoint
    msgs = client.get(f"/api/sessions/{session_id}/messages").json()
    assert len(msgs) == 4
    assert [m["role"] for m in msgs] == ["user", "assistant", "user", "assistant"]

    # WebSocket streaming test (create a second session on 'gemini' -> handoff to 'mock')
    ws_session = client.post(
        "/api/sessions",
        json={
            "topic_id": topic["id"],
            "concept_id": concept_id,
            "provider": "gemini",
            "mode": "lab_coach",
        },
    ).json()

    with client.websocket_connect(f"/ws/sessions/{ws_session['id']}") as ws:
        ws.send_json(
            {
                "type": "message",
                "content": "My query still does a sequential scan.",
                "mode": "lab_coach",
                "provider": "mock",
            }
        )
        events = []
        while True:
            ev = ws.receive_json()
            events.append(ev)
            if ev["type"] in ("complete", "error"):
                break

    event_types = [e["type"] for e in events]
    assert "handoff" in event_types
    assert "status" in event_types
    assert "delta" in event_types
    assert event_types[-1] == "complete"
    complete = events[-1]
    assert complete["handoff_occurred"] is True
    assert complete["assistant_message"]["provider"] == "mock"


# ---------------------------------------------------------------------------
# 4. Hands-On Coding Labs, Read-Only Guard, Test Runner & 4-Level Hint Ladder
# ---------------------------------------------------------------------------


def test_labs_guardrails_test_runner_and_hints(client: TestClient) -> None:
    topic = client.post(
        "/api/topics",
        json={"title": "Python Algorithms", "goal": "Master clean data transformations"},
    ).json()
    concept_a = topic["concepts"][0]["id"]
    concept_b = topic["concepts"][1]["id"]

    # Scaffold lab for concept_a
    ex_resp = client.post(
        f"/api/concepts/{concept_a}/exercises/scaffold",
        json={"language": "python"},
    )
    assert ex_resp.status_code == 200
    ex = ex_resp.json()
    ex_id = ex["id"]
    assert ex["status"] == "not_started"
    assert ex["hints_used"] == 0

    # List exercises
    ex_list = client.get(f"/api/concepts/{concept_a}/exercises").json()
    assert len(ex_list) == 1

    # List files & verify read-only flags
    files_data = client.get(f"/api/exercises/{ex_id}/files").json()
    file_map = {f["path"]: f for f in files_data["files"]}
    assert file_map["solution.py"]["read_only"] is False
    assert file_map["README.md"]["read_only"] is True
    assert file_map["test_solution.py"]["read_only"] is True

    # Read-only enforcement (403)
    ro_resp = client.put(
        f"/api/exercises/{ex_id}/files",
        json={"path": "test_solution.py", "content": "# tampered"},
    )
    assert ro_resp.status_code == 403

    readme_resp = client.put(
        f"/api/exercises/{ex_id}/files",
        json={"path": "README.md", "content": "# tampered"},
    )
    assert readme_resp.status_code == 403

    # Path traversal rejection (400)
    trav_resp = client.put(
        f"/api/exercises/{ex_id}/files",
        json={"path": "../escaped.py", "content": "print('nope')"},
    )
    assert trav_resp.status_code == 400

    # Initial test run fails because starter raises NotImplementedError
    fail_run = client.post(f"/api/exercises/{ex_id}/run-tests")
    assert fail_run.status_code == 200
    fail_data = fail_run.json()
    assert fail_data["passed"] is False
    assert fail_data["exit_code"] != 0
    assert fail_data["exercise"]["status"] == "in_progress"

    # Request all 4 hint levels
    for lvl in (1, 2, 3, 4):
        hint_resp = client.post(
            f"/api/exercises/{ex_id}/hint",
            json={"level": lvl, "provider": "mock"},
        )
        assert hint_resp.status_code == 200
        h = hint_resp.json()
        assert h["level"] == lvl
        assert h["hints_used"] == lvl
        assert f"Level {lvl}" in h["hint"]

    # Write working implementation to solution.py
    working_solution = (
        "def solve_concept_task(items: list[str]) -> list[str]:\n"
        "    seen: set[str] = set()\n"
        "    out: list[str] = []\n"
        "    for raw in items:\n"
        "        cleaned = raw.strip().lower()\n"
        "        if cleaned and cleaned not in seen:\n"
        "            seen.add(cleaned)\n"
        "            out.append(cleaned)\n"
        "    return out\n"
    )
    save_resp = client.put(
        f"/api/exercises/{ex_id}/files",
        json={"path": "solution.py", "content": working_solution},
    )
    assert save_resp.status_code == 200
    assert save_resp.json() == {"saved": True}

    # Tests pass -> concept_a promoted to 'practicing' (since hints_used > 0)
    pass_run = client.post(f"/api/exercises/{ex_id}/run-tests")
    assert pass_run.status_code == 200
    pass_data = pass_run.json()
    assert pass_data["passed"] is True
    assert pass_data["exit_code"] == 0
    assert pass_data["exercise"]["status"] == "passed"

    detail_after_a = client.get(f"/api/topics/{topic['id']}").json()
    c_a_state = next(c for c in detail_after_a["concepts"] if c["id"] == concept_a)
    assert c_a_state["mastery_level"] == "practicing"

    # Phase 3 Stage B: a zero-hint lab is strong evidence but no longer
    # enough for 'mastered' on its own (that also needs passed checks on 2 days).
    ex_b = client.post(
        f"/api/concepts/{concept_b}/exercises/scaffold",
        json={"language": "python"},
    ).json()
    client.put(
        f"/api/exercises/{ex_b['id']}/files",
        json={"path": "solution.py", "content": working_solution},
    )
    pass_b = client.post(f"/api/exercises/{ex_b['id']}/run-tests").json()
    assert pass_b["passed"] is True

    detail_after_b = client.get(f"/api/topics/{topic['id']}").json()
    c_b_state = next(c for c in detail_after_b["concepts"] if c["id"] == concept_b)
    assert c_b_state["mastery_level"] == "practicing"
    assert c_b_state["evidence_level"] == "practicing"
    assert c_b_state["freshness"] == "fresh"


# ---------------------------------------------------------------------------
# 5. Notes (FTS5 Search), Misconceptions & Resources
# ---------------------------------------------------------------------------


def test_notes_fts_misconceptions_and_resources(client: TestClient) -> None:
    topic = client.post(
        "/api/topics",
        json={"title": "Distributed Systems", "goal": "Understand consensus & replication"},
    ).json()
    topic_id = topic["id"]
    concept_id = topic["concepts"][0]["id"]

    # Upsert note (insert then update) & verify FTS5 search stays synced
    n1 = client.put(
        f"/api/concepts/{concept_id}/note",
        json={
            "title": "Quorum Basics",
            "markdown_body": "Read and write quorums overlap when R + W > N.",
        },
    )
    assert n1.status_code == 200
    note_id = n1.json()["id"]

    s1 = client.get("/api/notes/search", params={"q": "quorums"}).json()
    assert len(s1) == 1
    assert s1[0]["id"] == note_id
    assert "quorum" in s1[0]["snippet"].lower()

    # Update note -> old term removed from FTS, new term searchable
    n2 = client.put(
        f"/api/concepts/{concept_id}/note",
        json={
            "title": "Raft Consensus",
            "markdown_body": "Leader election uses randomized timeouts to avoid split votes.",
        },
    )
    assert n2.status_code == 200
    assert n2.json()["id"] == note_id

    assert client.get("/api/notes/search", params={"q": "quorums"}).json() == []
    s2 = client.get("/api/notes/search", params={"q": "randomized"}).json()
    assert len(s2) == 1
    assert s2[0]["title"] == "Raft Consensus"

    # Topic notes list
    t_notes = client.get(f"/api/topics/{topic_id}/notes").json()
    assert len(t_notes) == 1

    # Misconceptions CRUD
    m_create = client.post(
        f"/api/concepts/{concept_id}/misconceptions",
        json={"description": "Thinking TCP guarantees application-level exactly-once delivery"},
    )
    assert m_create.status_code == 200
    misc = m_create.json()
    assert misc["resolved"] is False
    assert misc["resolved_at"] is None

    m_patch = client.patch(
        f"/api/misconceptions/{misc['id']}",
        json={"resolved": True, "resolution_note": "Idempotency keys are required at the app layer."},
    )
    assert m_patch.status_code == 200
    assert m_patch.json()["resolved"] is True
    assert m_patch.json()["resolved_at"] is not None

    m_list = client.get(f"/api/topics/{topic_id}/misconceptions").json()
    assert len(m_list) == 1

    # Resources CRUD
    r_create = client.post(
        f"/api/topics/{topic_id}/resources",
        json={
            "title": "Raft Paper",
            "url": "https://raft.github.io/raft.pdf",
            "resource_type": "doc",
            "status": "todo",
        },
    )
    assert r_create.status_code == 200
    res = r_create.json()
    assert res["status"] == "todo"

    r_patch = client.patch(f"/api/resources/{res['id']}", json={"status": "done"})
    assert r_patch.status_code == 200
    assert r_patch.json()["status"] == "done"

    r_del = client.delete(f"/api/resources/{res['id']}")
    assert r_del.status_code == 200
    assert r_del.json() == {"deleted": True}
    assert client.get(f"/api/topics/{topic_id}/resources").json() == []


# ---------------------------------------------------------------------------
# 6. Reminders, Weekday Indexing (0=Sun..6=Sat), /due Route Order & WS Events
# ---------------------------------------------------------------------------


def test_weekday_indexing_and_scheduler_logic() -> None:
    # 2026-06-07 is Sunday, 2026-06-08 is Monday, ..., 2026-06-13 is Saturday
    sunday = datetime(2026, 6, 7, 10, 0, tzinfo=timezone.utc)
    monday = datetime(2026, 6, 8, 10, 0, tzinfo=timezone.utc)
    wednesday = datetime(2026, 6, 10, 10, 0, tzinfo=timezone.utc)
    saturday = datetime(2026, 6, 13, 10, 0, tzinfo=timezone.utc)

    assert py_weekday_to_js(sunday) == 0
    assert py_weekday_to_js(monday) == 1
    assert py_weekday_to_js(wednesday) == 3
    assert py_weekday_to_js(saturday) == 6
    assert DEFAULT_WEEKLY_DAYS == [1, 3, 5]

    # From Sunday 10:00 with default [1, 3, 5] at 09:00 -> next is Monday 09:00
    next_run = compute_next_run_at("weekly", time_of_day="09:00", days_of_week=[1, 3, 5], now=sunday)
    assert next_run == "2026-06-08T09:00:00Z"

    # Anti-spam check: due before last_triggered_at -> False; due after -> True
    rem = {
        "enabled": True,
        "schedule_type": "daily",
        "next_run_at": "2026-06-08T09:00:00Z",
        "last_triggered_at": None,
        "snoozed_until": None,
    }
    assert is_reminder_due(rem, now=datetime(2026, 6, 8, 9, 1, tzinfo=timezone.utc)) is True
    rem["last_triggered_at"] = "2026-06-08T09:00:30Z"
    assert is_reminder_due(rem, now=datetime(2026, 6, 8, 9, 1, tzinfo=timezone.utc)) is False


def test_reminders_api_due_precedence_and_ws_broadcast(client: TestClient) -> None:
    topic = client.post(
        "/api/topics",
        json={"title": "TypeScript Generics", "goal": "Master conditional types"},
    ).json()

    # Create a past-due 'once' reminder
    past_iso = (datetime.now(timezone.utc) - timedelta(minutes=10)).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    create_resp = client.post(
        "/api/reminders",
        json={
            "topic_id": topic["id"],
            "title": "Evening TS Drill",
            "message": "Review mapped types for 20 minutes",
            "schedule_type": "once",
            "next_run_at": past_iso,
        },
    )
    assert create_resp.status_code == 201
    rem = create_resp.json()
    rem_id = rem["id"]

    # GET /api/reminders/due MUST match the /due route (not /{reminder_id} -> 404!)
    due_resp = client.get("/api/reminders/due")
    assert due_resp.status_code == 200
    due_ids = [r["id"] for r in due_resp.json()]
    assert rem_id in due_ids

    # Create weekly reminder without days_of_week -> defaults to [1, 3, 5]
    weekly = client.post(
        "/api/reminders",
        json={
            "topic_id": topic["id"],
            "title": "MWF Study Block",
            "schedule_type": "weekly",
            "time_of_day": "08:30",
        },
    ).json()
    assert weekly["days_of_week"] == [1, 3, 5]

    # Snooze past-due reminder -> no longer due
    snoozed = client.post(f"/api/reminders/{rem_id}/snooze", json={"minutes": 30})
    assert snoozed.status_code == 200
    assert snoozed.json()["snoozed_until"] is not None
    assert rem_id not in [r["id"] for r in client.get("/api/reminders/due").json()]

    # Test broadcast over WS /ws/events
    with client.websocket_connect("/ws/events") as ws:
        test_resp = client.post(f"/api/reminders/{rem_id}/test")
        assert test_resp.status_code == 200
        assert test_resp.json()["sent"] is True
        ws_event = ws.receive_json()
        assert ws_event["type"] == "reminder.due"
        assert ws_event["reminder"]["id"] == rem_id

    # Dismiss 'once' reminder -> disables it
    dismissed = client.post(f"/api/reminders/{rem_id}/dismiss")
    assert dismissed.status_code == 200
    assert dismissed.json()["enabled"] is False
    assert dismissed.json()["snoozed_until"] is None

    # Update & delete weekly reminder
    patched = client.patch(
        f"/api/reminders/{weekly['id']}",
        json={"title": "Updated MWF Block", "days_of_week": [0, 2, 4]},
    )
    assert patched.status_code == 200
    assert patched.json()["days_of_week"] == [0, 2, 4]

    deleted = client.delete(f"/api/reminders/{weekly['id']}")
    assert deleted.status_code == 200
    assert deleted.json() == {"deleted": True}
