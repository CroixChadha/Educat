import asyncio
import sqlite3
from contextlib import closing
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app import config
from app.main import app
from app.mcp_server import server
from app.providers.base import ProviderError
from app.providers import registry


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("HARNESS_DATA_DIR", str(tmp_path / "data"))
    config.set_runtime_paths(
        db_path=tmp_path / "data/test.db",
        workspaces_dir=tmp_path / "workspaces",
        exports_dir=tmp_path / "exports",
    )
    try:
        with TestClient(app) as tc:
            yield tc
    finally:
        config.reset_runtime_paths()


def topic(client, name="Data structures"):
    response = client.post(
        "/api/topics", json={"title": name, "goal": "Practice", "provider": "mock"}
    )
    response.raise_for_status()
    t = response.json()
    return t["id"], t["concepts"][0]["id"]


def lab(client, cid):
    response = client.post(f"/api/concepts/{cid}/exercises/scaffold", json={"language": "python"})
    response.raise_for_status()
    return response.json()


def test_same_prefix_legacy_and_new_workspaces(client):
    prefix = "Hands on practice for building dependable distributed systems "
    a, ca = topic(client, prefix + "with Python")
    b, cb = topic(client, prefix + "with Go")
    x, y = lab(client, ca), lab(client, cb)
    root = config.get_workspaces_dir()
    assert Path(x["workspace_path"]) == root / a / x["id"]
    assert Path(y["workspace_path"]) == root / b / y["id"]
    shared = root / "hands-on-practice-for-building-dependable-distri"
    shared.mkdir()
    extra = shared / "keep.txt"
    extra.write_text("untracked")
    with closing(sqlite3.connect(config.get_db_path())) as db:
        for ex in (x, y):
            folder = shared / ("exercise-" + ex["id"].replace("-", "")[:8])
            Path(ex["workspace_path"]).rename(folder)
            db.execute("UPDATE exercises SET workspace_path=? WHERE id=?", (str(folder), ex["id"]))
        db.commit()
    sibling = folder / "solution.py"
    sibling.write_text("saved work")
    assert client.delete(f"/api/topics/{a}").status_code == 200
    assert sibling.read_text() == "saved work"
    assert extra.read_text() == "untracked"
    assert client.get(f"/api/topics/{b}").status_code == 200
    assert len(list(shared.iterdir())) == 2


def test_conflicting_ownership_blocks_delete(client):
    a, ca = topic(client)
    _, cb = topic(client)
    x, y = lab(client, ca), lab(client, cb)
    with closing(sqlite3.connect(config.get_db_path())) as db:
        db.execute(
            "UPDATE exercises SET workspace_path=? WHERE id=?", (x["workspace_path"], y["id"])
        )
        db.commit()
    assert client.delete(f"/api/topics/{a}").status_code == 409
    assert Path(x["workspace_path"]).is_dir()
    assert client.get(f"/api/topics/{a}").status_code == 200


def test_roadmap_never_replaces_studied_topic(client):
    tid, cid = topic(client)
    client.put(
        f"/api/concepts/{cid}/note", json={"title": "Saved", "markdown_body": "KeepThisNote"}
    )
    assert client.post(f"/api/topics/{tid}/roadmap/regenerate").status_code == 409
    assert "error" in asyncio.run(server.propose_roadmap(tid, "{}"))
    assert client.get(f"/api/topics/{tid}").json()["concepts"][0]["id"] == cid
    assert client.get("/api/notes/search?q=KeepThisNote").json()[0]["concept_id"] == cid


@pytest.mark.parametrize("reply,code", [(ProviderError("Unavailable"), 503), ("{bad", 502)])
def test_generation_is_atomic(client, monkeypatch, reply, code):
    provider = registry._PROVIDERS["codex"]
    monkeypatch.setattr(provider, "is_available", lambda: True)
    call = (
        AsyncMock(side_effect=reply)
        if isinstance(reply, Exception)
        else AsyncMock(return_value=reply)
    )
    monkeypatch.setattr(provider, "complete_turn", call)
    payload = {"title": "Test", "goal": "Practice", "provider": "codex"}
    assert client.post("/api/topics", json=payload).status_code == code
    assert client.get("/api/topics").json() == []
    assert call.await_args.args[0].metadata["needs_whole_reply"]


def test_missing_provider_never_grades_or_consumes_hints(client):
    _, cid = topic(client)
    ex = lab(client, cid)
    bad = {"provider": "retired-model-id"}
    base = f"/api/concepts/{cid}"
    checks = base + "/checks"
    assert client.post(checks, json=bad).status_code == 503
    check = client.post(checks, json={"provider": "mock"}).json()
    url = "/api/checks/" + check["id"]
    assert client.post(url + "/submit", json={**bad, "answers": ["explanation"]}).status_code == 503
    assert client.get(url).json()["status"] == "open"
    assert (
        client.post("/api/exercises/" + ex["id"] + "/hint", json={**bad, "level": 4}).status_code
        == 503
    )
    assert client.post(base + "/exercises/generate", json=bad).status_code == 503
    assert client.get(base + "/exercises").json()[0]["hints_used"] == 0
    assert client.get(base + "/evidence").json() == []
    assert client.patch(
        "/api/settings", json={"routing": {"tutor_provider": bad["provider"]}}
    ).is_success
    assert client.post(checks, json={}).status_code == 503
    assert client.post(checks, json={"provider": "mock"}).is_success


def test_missing_workspace_does_not_count_as_attempt(client):
    _, cid = topic(client)
    ex = lab(client, cid)
    path = Path(ex["workspace_path"])
    path.rename(path.with_name("moved"))
    res = client.post(f"/api/exercises/{ex['id']}/run-tests")
    assert res.status_code == 503
    assert "error" in asyncio.run(server.run_lab_tests(ex["id"]))
    assert client.get(f"/api/concepts/{cid}/evidence").json() == []
    assert client.get(f"/api/concepts/{cid}/exercises").json()[0] == ex


@pytest.mark.parametrize(
    "code,stderr",
    [
        (71, "sandbox-exec: sandbox_apply: Operation not permitted"),
        (127, "missing runtime"),
        (126, "sandbox unavailable"),
        (-1, "timeout"),
        (0, "no tests"),
    ],
)
def test_ungraded_runs_preserve_history(client, monkeypatch, code, stderr):
    from app.workspaces.manager import workspace_manager

    _, cid = topic(client)
    ex = lab(client, cid)
    result = dict(passed=False, exit_code=code, stdout="", stderr=stderr, duration_ms=0)
    monkeypatch.setattr(workspace_manager, "run_tests", AsyncMock(return_value=result))
    response = client.post(f"/api/exercises/{ex['id']}/run-tests")
    mcp = asyncio.run(server.run_lab_tests(ex["id"]))
    if code in (-1, 0):
        assert response.json()["outcome"] == mcp["outcome"] == "inconclusive"
    else:
        assert response.status_code == mcp["status"] == 503
    assert client.get(f"/api/concepts/{cid}/evidence").json() == []
    assert client.get(f"/api/concepts/{cid}/exercises").json()[0] == ex


def test_reported_failure_and_pass_share_evidence_path(client, monkeypatch):
    from app.workspaces.manager import workspace_manager

    _, cid = topic(client)
    ex = lab(client, cid)
    failed = dict(
        passed=False,
        exit_code=1,
        stdout="",
        duration_ms=1,
        stderr="Ran 2 tests in 0.1s\nFAILED (failures=1)",
    )
    passed = dict(
        passed=True, exit_code=0, stdout="", duration_ms=1, stderr="Ran 2 tests in 0.1s\nOK"
    )
    monkeypatch.setattr(workspace_manager, "run_tests", AsyncMock(side_effect=[failed, passed]))
    assert client.post(f"/api/exercises/{ex['id']}/run-tests").json()["passed"] is False
    assert asyncio.run(server.run_lab_tests(ex["id"]))["passed"]
    history = client.get(f"/api/concepts/{cid}/evidence").json()
    assert sorted(r["source"] for r in history) == ["lab_fail", "lab_pass"]


def test_unsupported_host_blocks_execution_and_generation(client, monkeypatch):
    from app.workspaces import sandbox
    from app.workspaces.manager import workspace_manager

    monkeypatch.setattr(sandbox, "sandbox_required", lambda: False)
    run = AsyncMock()
    monkeypatch.setattr(workspace_manager, "_execute", run)
    _, cid = topic(client)
    ex = lab(client, cid)
    assert (
        client.post(
            f"/api/concepts/{cid}/exercises/generate", json={"provider": "mock"}
        ).status_code
        == 503
    )
    assert client.post(f"/api/exercises/{ex['id']}/run-tests").status_code == 503
    run.assert_not_awaited()


def test_profile_recovery_drill(client, tmp_path):
    from app.recovery import create_backup, restore_backup, DB
    from tests.test_phase3_stage_a import PNG_B64

    tid, cid = topic(client, "Understanding async programming and practical concurrency in Python")
    _, other = topic(client, "Understanding async programming and practical concurrency in JS")
    first = lab(client, cid)
    second = client.post(
        f"/api/concepts/{other}/exercises/scaffold", json={"language": "javascript"}
    ).json()
    assert client.put(
        f"/api/concepts/{cid}/note", json={"title": "Note", "markdown_body": "RecoverySearchToken"}
    ).is_success
    sid = client.post("/api/sessions", json={"topic_id": tid, "concept_id": cid}).json()["id"]
    upload = client.post(
        f"/api/sessions/{sid}/attachments", json={"mime": "image/png", "data_base64": PNG_B64}
    )
    assert upload.is_success
    assert client.post(
        "/api/comments",
        json={
            "context_type": "lab",
            "context_id": first["id"],
            "file_path": "solution.py",
            "start_line": 1,
            "end_line": 1,
            "body": "Keep this comment",
        },
    ).is_success
    assert client.post(
        "/api/reminders",
        json={"topic_id": tid, "title": "Review", "schedule_type": "daily", "time_of_day": "09:00"},
    ).is_success
    misconception = client.post(
        f"/api/concepts/{cid}/misconceptions",
        json={"description": "Queues are stacks", "resolution_note": "FIFO"},
    ).json()
    assert client.patch(
        f"/api/misconceptions/{misconception['id']}", json={"resolved": True}
    ).is_success
    card = client.post(
        f"/api/concepts/{cid}/cards",
        json={"kind": "explain", "prompt": "Define a queue", "answer_key": "First in first out"},
    ).json()
    review = client.post(
        "/api/review/recall/" + card["id"] + "/answer",
        json={"answer": "Items leave in arrival order", "provider": "mock"},
    ).json()
    due = review["next_due_at"]
    data = config.get_data_dir()
    (data / "drafts").mkdir()
    (data / "drafts/note").write_text("unsaved")
    with closing(sqlite3.connect(config.get_db_path())) as db:
        db.execute(
            "UPDATE exercises SET solution_json = ?, solution_unlocked = (id=?)",
            ('{"explanation":"private"}', second["id"]),
        )
        db.commit()
    backup, restored = tmp_path / "backup", tmp_path / "restored"
    create_backup(config.get_db_path(), data, config.get_workspaces_dir(), backup)
    restore_backup(backup, restored)
    assert (restored / "data/drafts/note").read_text() == "unsaved"
    with closing(sqlite3.connect(restored / DB)) as db:
        assert (
            db.execute(
                "SELECT count(*) FROM notes_fts WHERE notes_fts MATCH 'RecoverySearchToken'"
            ).fetchone()[0]
            == 1
        )
        assert (
            db.execute("SELECT due_at FROM review_cards WHERE id=?", (card["id"],)).fetchone()[0]
            == due
        )
        assert (
            db.execute(
                "SELECT count(*) FROM review_cards WHERE kind='misconception_trap'"
            ).fetchone()[0]
            == 1
        )
        assert db.execute("SELECT count(*) FROM card_reviews").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM mastery_events").fetchone()[0] >= 1
        assert db.execute("SELECT count(*) FROM editor_comments").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM reminders").fetchone()[0] == 1
        assert db.execute("SELECT count(*) FROM message_attachments").fetchone()[0] == 1
        for eid, path, unlocked in db.execute(
            "SELECT id, workspace_path, solution_unlocked FROM exercises"
        ):
            assert Path(path).is_relative_to(restored)
            assert (Path(path) / "README.md").is_file()
            assert unlocked == (eid == second["id"])
    assert client.get("/api/exercises/" + first["id"] + "/solution").status_code == 403
    assert Path(first["workspace_path"]).is_dir()


def test_runner_refusal_stops_generation_after_first_attempt(client, monkeypatch):
    from app.workspaces.manager import workspace_manager
    import time

    _, cid = topic(client)
    from app.api import lab_jobs

    monkeypatch.setattr(lab_jobs, "require_sandbox", lambda: None)
    run = AsyncMock(
        return_value=dict(
            passed=False,
            exit_code=71,
            stdout="",
            stderr="sandbox-exec: sandbox_apply: Operation not permitted",
            duration_ms=1,
        )
    )
    monkeypatch.setattr(workspace_manager, "run_tests", run)
    job = client.post(f"/api/concepts/{cid}/exercises/generate", json={"provider": "mock"}).json()
    for _ in range(100):
        job = client.get("/api/lab-jobs/" + job["id"]).json()
        if job["status"] == "failed":
            break
        time.sleep(0.01)
    assert job["status"] == "failed" and job["attempt"] == 1
    assert "sandbox-exec" in job["error"]
    run.assert_awaited_once()
    assert client.get(f"/api/concepts/{cid}/exercises").json() == []


def test_missing_model_preserves_recall_and_session(client):
    tid, cid = topic(client)
    card = client.post(
        f"/api/concepts/{cid}/cards",
        json={"kind": "explain", "prompt": "Explain a queue", "answer_key": "FIFO"},
    ).json()
    assert (
        client.post(
            "/api/review/recall/" + card["id"] + "/answer",
            json={"answer": "first in first out", "provider": "retired-model-id"},
        ).status_code
        == 503
    )
    sid = client.post("/api/sessions", json={"topic_id": tid, "concept_id": cid}).json()["id"]
    with client.websocket_connect(f"/ws/sessions/{sid}") as ws:
        ws.send_json({"type": "message", "content": "explain", "provider": "retired-model-id"})
        reply = ws.receive_json()
        assert reply["type"] == "error"
    assert client.get(f"/api/sessions/{sid}/messages").json() == []
    with closing(sqlite3.connect(config.get_db_path())) as db:
        assert db.execute("SELECT count(*) FROM card_reviews").fetchone()[0] == 0
        assert db.execute("SELECT due_at FROM review_cards").fetchone()[0] == card["due_at"]
    assert not client.get(f"/api/concepts/{cid}/evidence").json()


def test_routing_precedence_preserves_deleted_override(client, monkeypatch):
    from app.engine.pedagogy import build_fallback_roadmap
    import json

    calls = []
    for name in ["gemini", "codex", "claude"]:

        async def fake(ctx, selected=name):
            calls.append(selected)
            return json.dumps(build_fallback_roadmap("Routes", "Test"))

        monkeypatch.setattr(registry._PROVIDERS[name], "is_available", lambda: True)
        monkeypatch.setattr(registry._PROVIDERS[name], "complete_turn", fake)
    settings = {
        "default_provider": "gemini",
        "roadmap_provider": "codex",
        "voice_provider": "claude",
    }
    assert client.patch("/api/settings", json={"routing": settings}).is_success
    routed = client.get("/api/providers").json()["task_providers"]
    assert (
        routed["roadmap"] == "codex" and routed["voice"] == "claude" and routed["tutor"] == "gemini"
    )
    body = {"title": "Routes", "goal": "Test"}
    assert client.post("/api/topics", json={**body, "provider": "claude"}).is_success
    assert client.post("/api/topics", json=body).is_success
    assert client.post("/api/topics", json={**body, "provider": "gone"}).status_code == 503
    assert client.patch(
        "/api/settings", json={"routing": {**settings, "roadmap_provider": None}}
    ).is_success
    assert client.post("/api/topics", json=body).is_success
    assert calls == ["claude", "codex", "gemini"]


def test_valid_mcp_proposal_cannot_erase_populated_graph(client):
    import json
    from app.engine.pedagogy import build_fallback_roadmap

    tid, cid = topic(client)
    valid = json.dumps(build_fallback_roadmap("Queues", "Practice"))
    assert "error" in asyncio.run(server.propose_roadmap(tid, valid))
    assert client.get(f"/api/topics/{tid}").json()["concepts"][0]["id"] == cid
    empty = client.post(
        "/api/topics", json={"title": "Empty", "goal": "Practice", "generate_roadmap": False}
    ).json()
    assert client.post(
        f"/api/topics/{empty['id']}/roadmap/regenerate", json={"provider": "mock"}
    ).is_success


def test_running_generation_blocks_deletion(client, monkeypatch):
    from app.workspaces.manager import workspace_manager
    from app.api import lab_jobs

    async def pending(*args, **kwargs):
        await asyncio.sleep(30)

    monkeypatch.setattr(lab_jobs, "require_sandbox", lambda: None)
    monkeypatch.setattr(workspace_manager, "run_tests", pending)
    tid, cid = topic(client)
    job = client.post(f"/api/concepts/{cid}/exercises/generate", json={"provider": "mock"}).json()
    assert client.delete(f"/api/topics/{tid}").status_code == 409
    assert client.delete("/api/lab-jobs/" + job["id"]).json()["status"] == "cancelled"
    assert client.get(f"/api/topics/{tid}").is_success
