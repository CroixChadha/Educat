"""Phase 3, Stage B: evidence log, earned mastery, checks, Blind Spots, prerequisites."""

from __future__ import annotations

import asyncio
import json
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import get_db_path, reset_runtime_paths, set_runtime_paths
from app.db.database import init_db, open_db
from app.engine.mastery import compute_evidence_level, freshness, record_event
from app.main import app
from app.mcp_server.server import log_misconception, run_lab_tests, update_mastery
from app.providers.openai_compat import set_http_transport

SOLUTION = (
    "def solve_concept_task(items: list[str]) -> list[str]:\n"
    "    out: list[str] = []\n"
    "    for raw in items:\n"
    "        c = raw.strip().lower()\n"
    "        if c and c not in out:\n"
    "            out.append(c)\n"
    "    return out\n"
)


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("HARNESS_REMINDER_POLL_SECONDS", "300")
    monkeypatch.setenv("HARNESS_DEFAULT_PROVIDER", "mock")
    monkeypatch.setenv("HARNESS_DATA_DIR", str(tmp_path / "data"))
    set_runtime_paths(
        db_path=tmp_path / "stage_b.db",
        workspaces_dir=tmp_path / "workspaces",
        exports_dir=tmp_path / "exports",
    )
    try:
        with TestClient(app) as tc:
            yield tc
    finally:
        set_http_transport(None)
        reset_runtime_paths()


def _topic(client: TestClient) -> dict:
    return client.post(
        "/api/topics",
        json={"title": "Raft", "goal": "Consensus", "provider": "mock", "generate_roadmap": True},
    ).json()


def _concept(client: TestClient, topic_id: str, concept_id: str) -> dict:
    detail = client.get(f"/api/topics/{topic_id}").json()
    return next(c for c in detail["concepts"] if c["id"] == concept_id)


def _add(concept_id: str, source: str, outcome: str, *, days_ago: float = 0, **detail) -> None:
    """Insert dated evidence, which the API can't do (it always uses 'now')."""
    score = detail.pop("score", None)
    when = (datetime.now(timezone.utc) - timedelta(days=days_ago)).strftime("%Y-%m-%dT%H:%M:%SZ")

    async def run() -> None:
        async with open_db() as db:
            await record_event(
                db, concept_id=concept_id, source=source, outcome=outcome,
                score=score, detail=detail, created_at=when,
            )
            await db.commit()

    asyncio.run(run())


def _answers(client: TestClient, check_id: str, good: bool) -> list[str]:
    """Answers the keyword grader passes: the expected points themselves."""
    if not good:
        return ["no", "", "idk"]
    conn = sqlite3.connect(get_db_path())
    raw = conn.execute("SELECT questions_json FROM concept_checks WHERE id = ?", (check_id,)).fetchone()[0]
    conn.close()
    return [f"My answer covers {' and '.join(q['expected_points'])} in detail." for q in json.loads(raw)]


def _take_check(client: TestClient, concept_id: str, good: bool = True, provider: str = "mock") -> dict:
    check = client.post(f"/api/concepts/{concept_id}/checks", json={"provider": provider}).json()
    resp = client.post(
        f"/api/checks/{check['id']}/submit", json={"answers": _answers(client, check["id"], good)}
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


# --------------------------------------------------------------------------- rules


def _ev(source: str, outcome: str, day: str, **detail) -> dict:
    return {
        "source": source, "outcome": outcome,
        "created_at": f"{day}T10:00:00Z", "detail_json": json.dumps(detail),
    }


LAB = _ev("lab_pass", "positive", "2026-01-01", hints_used=2)
CHECK1 = _ev("check", "positive", "2026-01-01")
CHECK2 = _ev("check", "positive", "2026-01-02")


@pytest.mark.parametrize(
    ("events", "unresolved", "messages", "expected"),
    [
        ([], 0, False, "unseen"),
        ([], 0, True, "exposed"),
        ([_ev("hint_used", "neutral", "2026-01-01")], 0, False, "exposed"),
        ([_ev("self_assessed", "neutral", "2026-01-01")], 0, False, "unseen"),
        ([LAB], 0, False, "practicing"),
        ([_ev("lab_fail", "negative", "2026-01-01")], 0, False, "practicing"),
        ([LAB, CHECK1, CHECK2], 0, False, "mastered"),
        ([LAB, CHECK1, CHECK1], 0, False, "practicing"),  # both checks on one day
        ([CHECK1, CHECK2], 0, False, "practicing"),  # no lab
        ([LAB, CHECK1, CHECK2], 1, False, "practicing"),  # open misconception
        ([_ev("lab_pass", "positive", "2026-01-01", hints_used=3), CHECK1, CHECK2], 0, False, "practicing"),
        ([LAB, CHECK1, CHECK2, _ev("check", "negative", "2026-01-03")], 0, False, "practicing"),
    ],
)
def test_evidence_level_rules(events, unresolved, messages, expected) -> None:
    assert (
        compute_evidence_level(
            events, unresolved_misconceptions=unresolved, has_tutor_messages=messages
        )
        == expected
    )


def test_freshness_boundaries() -> None:
    now = datetime(2026, 1, 31, tzinfo=timezone.utc)
    ago = lambda d: (now - timedelta(days=d)).isoformat()  # noqa: E731
    assert freshness(None, now) is None
    assert freshness("not a date", now) is None
    assert freshness(ago(6.9), now) == "fresh"
    assert freshness(ago(7), now) == "fading"
    assert freshness(ago(21), now) == "fading"
    assert freshness(ago(21.1), now) == "due"


# --------------------------------------------------------------------------- evidence sources


def test_mastered_is_earned_then_lost_and_regained(client: TestClient) -> None:
    topic = _topic(client)
    cid = topic["concepts"][0]["id"]
    _add(cid, "lab_pass", "positive", days_ago=2, hints_used=0)
    _add(cid, "check", "positive", days_ago=1, score=0.9)
    assert _concept(client, topic["id"], cid)["mastery_level"] == "practicing"

    result = _take_check(client, cid)
    assert result["passed"] is True and result["mastery_level"] == "mastered"
    assert client.get(f"/api/topics/{topic['id']}").json()["mastered_count"] == 1

    m = client.post(f"/api/concepts/{cid}/misconceptions", json={"description": "x"}).json()
    assert _concept(client, topic["id"], cid)["mastery_level"] == "practicing"
    client.patch(f"/api/misconceptions/{m['id']}", json={"resolved": True})
    assert _concept(client, topic["id"], cid)["mastery_level"] == "mastered"

    assert _take_check(client, cid, good=False)["mastery_level"] == "practicing"


def test_hand_set_level_is_self_assessed_until_evidence_agrees(client: TestClient) -> None:
    topic = _topic(client)
    cid = topic["concepts"][0]["id"]
    c = client.patch(f"/api/concepts/{cid}", json={"mastery_level": "practicing"}).json()
    assert (c["mastery_level"], c["evidence_level"], c["mastery_source"]) == ("practicing", "unseen", "self")

    # Changing only confidence leaves the source alone.
    c = client.patch(f"/api/concepts/{cid}", json={"confidence_score": 0.9}).json()
    assert c["mastery_source"] == "self" and c["mastery_level"] == "practicing"

    _take_check(client, cid)
    c = _concept(client, topic["id"], cid)
    assert (c["mastery_level"], c["evidence_level"], c["mastery_source"]) == (
        "practicing", "practicing", "evidence",
    )


def test_tutor_message_marks_concept_exposed(client: TestClient) -> None:
    topic = _topic(client)
    cid = topic["concepts"][0]["id"]
    s = client.post("/api/sessions", json={"topic_id": topic["id"], "concept_id": cid, "provider": "mock"}).json()
    client.post(f"/api/sessions/{s['id']}/messages", json={"content": "Explain this"})
    assert _concept(client, topic["id"], cid)["mastery_level"] == "exposed"


def test_lab_runs_and_hints_are_logged_without_flooding(client: TestClient) -> None:
    topic = _topic(client)
    cid = topic["concepts"][0]["id"]
    ex = client.post(f"/api/concepts/{cid}/exercises/scaffold", json={"language": "python"}).json()
    for _ in range(3):
        client.post(f"/api/exercises/{ex['id']}/run-tests")
    client.post(f"/api/exercises/{ex['id']}/hint", json={"level": 1, "provider": "mock"})
    client.put(f"/api/exercises/{ex['id']}/files", json={"path": "solution.py", "content": SOLUTION})
    for _ in range(2):
        assert client.post(f"/api/exercises/{ex['id']}/run-tests").json()["passed"] is True

    events = client.get(f"/api/concepts/{cid}/evidence").json()
    assert sorted(e["source"] for e in events) == ["hint_used", "lab_fail", "lab_pass"]
    lab_pass = next(e for e in events if e["source"] == "lab_pass")
    assert lab_pass["detail"]["exercise_id"] == ex["id"] and lab_pass["detail"]["hints_used"] == 1
    # Stage C (C3): the general warm-up lab is practice, not proof of this concept.
    assert lab_pass["detail"]["concept_specific"] is False
    assert client.get("/api/concepts/missing/evidence").status_code == 404


def test_mcp_agents_follow_the_same_rules(client: TestClient) -> None:
    topic = _topic(client)
    a, b = topic["concepts"][0]["id"], topic["concepts"][1]["id"]

    claimed = asyncio.run(update_mastery(a, "mastered"))
    assert claimed["mastery_source"] == "self" and claimed["evidence_level"] == "unseen"

    ex = client.post(f"/api/concepts/{b}/exercises/scaffold", json={"language": "python"}).json()
    client.put(f"/api/exercises/{ex['id']}/files", json={"path": "solution.py", "content": SOLUTION})
    assert asyncio.run(run_lab_tests(ex["id"]))["passed"] is True
    assert _concept(client, topic["id"], b)["mastery_level"] == "practicing"

    asyncio.run(log_misconception(topic["id"], b, "Leaders never change"))
    sources = [e["source"] for e in client.get(f"/api/concepts/{b}/evidence").json()]
    assert sources == ["misconception_logged", "lab_pass"]


# --------------------------------------------------------------------------- checks


def test_check_flow_with_mock(client: TestClient) -> None:
    topic = _topic(client)
    cid = topic["concepts"][0]["id"]
    created = client.post(f"/api/concepts/{cid}/checks", json={"provider": "mock"})
    assert created.status_code == 201
    check = created.json()
    assert len(check["questions"]) == 3 and check["question_source"] == "offline"
    assert "expected_points" not in json.dumps(check)  # no peeking before grading

    url = f"/api/checks/{check['id']}/submit"
    done = client.post(url, json={"answers": _answers(client, check["id"], True)}).json()
    assert done["passed"] is True and done["score"] >= 0.7 and done["grader"] == "offline"
    assert done["results"][0]["expected_points"]
    assert client.post(url, json={"answers": ["a"]}).status_code == 409
    assert client.get(f"/api/checks/{check['id']}").json()["status"] == "graded"

    failed = _take_check(client, cid, good=False)
    assert failed["passed"] is False and failed["score"] == 0
    assert failed["suggested_misconceptions"] == []  # blanks aren't misconceptions

    vague = client.post(f"/api/concepts/{cid}/checks", json={"provider": "mock"}).json()
    vague = client.post(
        f"/api/checks/{vague['id']}/submit", json={"answers": ["Something about computers I think", "", ""]}
    ).json()
    assert len(vague["suggested_misconceptions"]) == 1
    # Suggestions are never logged on their own.
    assert client.get(f"/api/topics/{topic['id']}/misconceptions").json() == []

    assert client.post("/api/concepts/missing/checks", json={}).status_code == 404
    assert client.get("/api/checks/missing").status_code == 404
    assert client.post("/api/checks/missing/submit", json={"answers": ["a"]}).status_code == 404


def _model_endpoint(client: TestClient, replies: list[str]) -> str:
    """An endpoint whose model answers with `replies` in order (the last one repeats)."""

    def handler(request: httpx.Request) -> httpx.Response:
        text = replies.pop(0) if len(replies) > 1 else replies[0]
        return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": text}}]})

    set_http_transport(httpx.MockTransport(handler))
    return client.post(
        "/api/settings/endpoints",
        json={"name": "Spark", "base_url": "http://spark.local/v1", "model_id": "m"},
    ).json()["provider_id"]


QUESTIONS = json.dumps(
    {"questions": [{"question": f"Q{i}?", "expected_points": ["quorum"]} for i in range(3)]}
)


def _grades(*scores: float) -> str:
    body = {
        "results": [{"index": i, "score": s, "feedback": "ok"} for i, s in enumerate(scores)],
        "misconceptions": ["Thinks logs never conflict", "none"],
    }
    return f"Sure!\n```json\n{json.dumps(body)}\n```"


def test_check_with_model_retries_unusable_grades(client: TestClient) -> None:
    cid = _topic(client)["concepts"][0]["id"]
    provider = _model_endpoint(client, [QUESTIONS, _grades(85, 50, 60), _grades(1.0, 0.5, 0.6)])
    check = client.post(f"/api/concepts/{cid}/checks", json={"provider": provider}).json()
    assert check["question_source"] == "model" and check["questions"][0]["question"] == "Q0?"
    # Scores out of 100 are unusable (85 must not become 1.0), so it retries and succeeds.
    done = client.post(f"/api/checks/{check['id']}/submit", json={"answers": ["a", "b", "c"]}).json()
    assert [r["score"] for r in done["results"]] == [1.0, 0.5, 0.6]
    assert done["score"] == 0.7 and done["passed"] is True and done["grader"] == "model"
    assert done["suggested_misconceptions"] == ["Thinks logs never conflict"]


def test_unreadable_grade_records_nothing_and_can_be_retried(client: TestClient) -> None:
    cid = _topic(client)["concepts"][0]["id"]
    provider = _model_endpoint(client, ["no json here", QUESTIONS, "bad grade"])
    assert client.post(f"/api/concepts/{cid}/checks", json={"provider": provider}).status_code == 502
    check = client.post(f"/api/concepts/{cid}/checks", json={"provider": provider}).json()
    assert check["question_source"] == "model"

    url = f"/api/checks/{check['id']}/submit"
    assert client.post(url, json={"answers": ["a", "b", "c"]}).status_code == 502
    assert client.get(f"/api/concepts/{cid}/evidence").json() == []
    assert client.get(f"/api/checks/{check['id']}").json()["status"] == "open"
    again = client.post(url, json={"answers": ["a", "b", "c"], "provider": "mock"})
    assert again.status_code == 200 and again.json()["grader"] == "offline"


def test_offline_model_is_reported_not_swapped_for_mock(client: TestClient) -> None:
    cid = _topic(client)["concepts"][0]["id"]
    tunnel = client.post(
        "/api/settings/tunnels",
        json={"name": "T", "ssh_host": "spark", "remote_port": 8000, "local_port": 18999},
    ).json()
    ep = client.post(
        "/api/settings/endpoints",
        json={"name": "Spark", "base_url": "http://127.0.0.1:18999/v1", "model_id": "m", "tunnel_id": tunnel["id"]},
    ).json()
    resp = client.post(f"/api/concepts/{cid}/checks", json={"provider": ep["provider_id"]})
    assert resp.status_code == 503 and "isn't available" in resp.json()["detail"]


# --------------------------------------------------------------------------- blind spots & prerequisites


def test_blind_spots(client: TestClient) -> None:
    topic = _topic(client)
    ids = [c["id"] for c in topic["concepts"]]
    url = f"/api/topics/{topic['id']}/blind-spots"
    assert client.get(url).json() == []

    client.patch(f"/api/concepts/{ids[0]}", json={"mastery_level": "mastered", "confidence_score": 0.95})
    client.patch(f"/api/concepts/{ids[1]}", json={"confidence_score": 0.75})
    client.patch(f"/api/concepts/{ids[2]}", json={"confidence_score": 0.74})  # just under
    client.patch(f"/api/concepts/{ids[3]}", json={"confidence_score": 0.9})
    _take_check(client, ids[3])  # confident and backed by evidence

    spots = client.get(url).json()
    assert [s["concept_id"] for s in spots] == ids[:2]  # most reasons first
    assert any("by hand" in r for r in spots[0]["reasons"])
    assert spots[1]["reasons"] == ["No lab or check yet: your confidence hasn't been tested."]

    _add(ids[4], "lab_pass", "positive", days_ago=30, hints_used=4)
    client.patch(f"/api/concepts/{ids[4]}", json={"confidence_score": 0.8})
    reasons = next(s for s in client.get(url).json() if s["concept_id"] == ids[4])["reasons"]
    assert any("4 hints" in r for r in reasons) and any("21 days" in r for r in reasons)
    assert client.get("/api/topics/missing/blind-spots").status_code == 404


def test_prerequisite_status(client: TestClient) -> None:
    topic = _topic(client)
    edge = topic["edges"][0]
    pre, dep = edge["from_concept_id"], edge["to_concept_id"]

    def status() -> dict:
        body = client.get(f"/api/concepts/{dep}/prerequisites").json()
        return next(p for p in body["prerequisites"] if p["concept_id"] == pre)

    assert status()["weak"] is True and status()["reason"] == "Not practiced yet."
    _take_check(client, pre)
    assert status()["weak"] is False
    _take_check(client, pre, good=False)
    assert "latest check" in status()["reason"]

    roots = {c["id"] for c in topic["concepts"]} - {e["to_concept_id"] for e in topic["edges"]}
    assert client.get(f"/api/concepts/{roots.pop()}/prerequisites").json()["weak_count"] == 0


# --------------------------------------------------------------------------- upgrade


def test_upgrade_keeps_old_levels_and_backfills_labs(tmp_path: Path, monkeypatch) -> None:
    workspaces = tmp_path / "workspaces"
    lab = workspaces / "legacy"
    lab.mkdir(parents=True)
    monkeypatch.setenv("HARNESS_WORKSPACES_DIR", str(workspaces))
    monkeypatch.setenv("HARNESS_DATA_DIR", str(tmp_path / "data"))
    db_file = tmp_path / "old.db"
    asyncio.run(init_db(db_file))
    conn = sqlite3.connect(db_file)
    conn.executescript("DROP TABLE schema_migrations; PRAGMA user_version=0;")
    for col in ("evidence_level", "mastery_source", "last_evidence_at"):
        conn.execute(f"ALTER TABLE concepts DROP COLUMN {col}")
    conn.execute("DROP TABLE mastery_events")
    conn.execute("DROP TABLE concept_checks")
    t = "2026-01-01T00:00:00Z"
    conn.execute(
        "INSERT INTO topics (id, slug, title, goal, created_at, last_studied_at) VALUES ('t','t','T','G',?,?)", (t, t)
    )
    conn.execute("INSERT INTO modules (id, topic_id, title) VALUES ('m','t','M')")
    for cid, level in (("untouched", "unseen"), ("by_lab", "mastered"), ("by_hand", "practicing")):
        conn.execute(
            "INSERT INTO concepts (id, module_id, topic_id, title, mastery_level) VALUES (?,'m','t',?,?)",
            (cid, cid, level),
        )
    conn.execute(
        """INSERT INTO exercises (id, topic_id, concept_id, title, prompt, language, workspace_path,
           test_command, status, hints_used, created_at, updated_at)
           VALUES ('e','t','by_lab','L','P','python',?,'cmd','passed',0,?,?)""",
        (str(lab), t, t),
    )
    conn.commit()
    conn.close()

    asyncio.run(init_db(db_file))
    asyncio.run(init_db(db_file))  # a second start must not backfill twice

    conn = sqlite3.connect(db_file)
    rows = {
        r[0]: r[1:]
        for r in conn.execute("SELECT id, mastery_level, evidence_level, mastery_source FROM concepts")
    }
    events = conn.execute("SELECT concept_id, source, created_at FROM mastery_events").fetchall()
    conn.close()
    assert rows == {
        "untouched": ("unseen", "unseen", "evidence"),
        "by_lab": ("mastered", "practicing", "self"),
        "by_hand": ("practicing", "unseen", "self"),
    }
    assert events == [("by_lab", "lab_pass", t)]
