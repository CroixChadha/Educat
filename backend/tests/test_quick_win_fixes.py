"""Regression tests for the audit quick-win fixes."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.config import reset_runtime_paths, set_runtime_paths
from app.main import app
from app.reminders.scheduler import EventBroadcaster, ReminderScheduler, is_reminder_due

TOKEN = "test-desktop-token"


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("HARNESS_REMINDER_POLL_SECONDS", "300")
    monkeypatch.setenv("HARNESS_DEFAULT_PROVIDER", "mock")
    monkeypatch.setenv("HARNESS_API_TOKEN", TOKEN)
    set_runtime_paths(
        db_path=tmp_path / "test.db",
        workspaces_dir=tmp_path / "workspaces",
        exports_dir=tmp_path / "exports",
    )
    try:
        with TestClient(app) as tc:
            yield tc
    finally:
        reset_runtime_paths()


def _topic_and_concept(client: TestClient) -> tuple[dict, str]:
    topic = client.post(
        "/api/topics", json={"title": "Python Basics", "goal": "Learn loops"}
    ).json()
    return topic, topic["concepts"][0]["id"]


# --------------------------------------------------------------------------- C1 / H1


def test_null_origin_needs_desktop_token(client: TestClient) -> None:
    assert client.get("/api/topics", headers={"Origin": "null"}).status_code == 403
    assert (
        client.get(
            "/api/topics", headers={"Origin": "null", "X-Harness-Token": "wrong"}
        ).status_code
        == 403
    )
    ok = client.get("/api/topics", headers={"Origin": "null", "X-Harness-Token": TOKEN})
    assert ok.status_code == 200
    assert ok.headers.get("access-control-allow-origin") == "null"


def test_null_origin_preflight_still_answered(client: TestClient) -> None:
    resp = client.options(
        "/api/topics",
        headers={"Origin": "null", "Access-Control-Request-Method": "POST"},
    )
    assert resp.status_code == 200


def test_null_origin_rejected_when_no_token_configured(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("HARNESS_API_TOKEN")
    resp = client.get("/api/topics", headers={"Origin": "null", "X-Harness-Token": ""})
    assert resp.status_code == 403


@pytest.mark.parametrize(
    "origin",
    ["https://evil.example", "http://localhost:3000", "http://localhost.evil.com:5173"],
)
def test_foreign_origins_rejected(client: TestClient, origin: str) -> None:
    assert client.get("/api/topics", headers={"Origin": origin}).status_code == 403


def test_app_origin_and_no_origin_allowed(client: TestClient) -> None:
    assert client.get("/api/topics", headers={"Origin": "http://127.0.0.1:5173"}).status_code == 200
    assert client.get("/api/topics").status_code == 200


def test_foreign_host_rejected(client: TestClient) -> None:
    resp = client.get("/api/health", headers={"Host": "rebind.evil.example:8420"})
    assert resp.status_code == 400


def test_websocket_rejects_foreign_origin(client: TestClient) -> None:
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/events", headers={"Origin": "https://evil.example"}):
            pass
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/events", headers={"Origin": "null"}):
            pass
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/events", headers={"Origin": "file://"}):
            pass
    # Electron's file:// page sends "Origin: file://" on WebSockets (verified in
    # Electron); "null" is what sandboxed iframes and some Chromium builds send.
    for origin in ("null", "file://"):
        with client.websocket_connect(
            "/ws/events", headers={"Origin": origin, "X-Harness-Token": TOKEN}
        ) as ws:
            ws.send_text("ping")
            assert ws.receive_json()["type"] == "pong"


# --------------------------------------------------------------------------- H5


def test_daily_reminder_fires_every_day_and_snooze_works(client: TestClient) -> None:
    created = client.post(
        "/api/reminders",
        json={"title": "Daily drill", "schedule_type": "daily", "time_of_day": "09:00"},
    ).json()
    first_due = datetime.fromisoformat(created["next_run_at"].replace("Z", "+00:00"))
    scheduler = ReminderScheduler(EventBroadcaster())

    async def fire(at: datetime) -> list[str]:
        return [r["id"] for r in await scheduler.check_and_trigger_due_reminders(now=at)]

    for day in range(3):
        slot = first_due + timedelta(days=day)
        assert created["id"] in asyncio.run(fire(slot + timedelta(minutes=1))), f"day {day}"
        # Not again within the same slot.
        assert created["id"] not in asyncio.run(fire(slot + timedelta(minutes=5)))

    # Snoozing after it fired brings it back in 10 minutes, not tomorrow.
    rem = client.get(f"/api/reminders/{created['id']}").json()
    fired_at = datetime.fromisoformat(rem["last_triggered_at"].replace("Z", "+00:00"))
    rem["snoozed_until"] = (fired_at + timedelta(minutes=10)).isoformat().replace("+00:00", "Z")
    assert is_reminder_due(rem, now=fired_at + timedelta(minutes=9)) is False
    assert is_reminder_due(rem, now=fired_at + timedelta(minutes=11)) is True


# --------------------------------------------------------------------------- M1 / M2


def test_lab_cannot_create_shadow_modules(client: TestClient) -> None:
    _, concept_id = _topic_and_concept(client)
    ex = client.post(
        f"/api/concepts/{concept_id}/exercises/scaffold", json={"language": "python"}
    ).json()
    resp = client.put(
        f"/api/exercises/{ex['id']}/files",
        json={"path": "unittest.py", "content": "raise SystemExit(0)"},
    )
    assert resp.status_code == 403
    run = client.post(f"/api/exercises/{ex['id']}/run-tests").json()
    assert run["passed"] is False


def test_lab_exit_zero_without_tests_is_not_a_pass(client: TestClient) -> None:
    topic, concept_id = _topic_and_concept(client)
    ex = client.post(
        f"/api/concepts/{concept_id}/exercises/scaffold", json={"language": "python"}
    ).json()
    client.put(
        f"/api/exercises/{ex['id']}/files",
        json={"path": "solution.py", "content": "import os\nos._exit(0)\n"},
    )
    run = client.post(f"/api/exercises/{ex['id']}/run-tests").json()
    assert run["passed"] is False
    detail = client.get(f"/api/topics/{topic['id']}").json()
    concept = next(c for c in detail["concepts"] if c["id"] == concept_id)
    assert concept["mastery_level"] != "mastered"


def test_lab_output_is_capped(client: TestClient) -> None:
    _, concept_id = _topic_and_concept(client)
    ex = client.post(
        f"/api/concepts/{concept_id}/exercises/scaffold", json={"language": "python"}
    ).json()
    client.put(
        f"/api/exercises/{ex['id']}/files",
        json={"path": "solution.py", "content": "import sys\nsys.stderr.write('x' * 2_000_000)\n"},
    )
    run = client.post(f"/api/exercises/{ex['id']}/run-tests").json()
    assert len(run["stderr"]) < 300_000
    assert "output truncated" in run["stderr"]


# --------------------------------------------------------------------------- M5


def test_tutor_ws_survives_bad_messages(client: TestClient) -> None:
    topic, concept_id = _topic_and_concept(client)
    session = client.post(
        "/api/sessions",
        json={"topic_id": topic["id"], "concept_id": concept_id, "provider": "mock"},
    ).json()
    with client.websocket_connect(f"/ws/sessions/{session['id']}") as ws:
        ws.send_text("{not json")
        assert ws.receive_json()["type"] == "error"
        ws.send_json({"type": "message", "content": "hi", "hint_level": "x"})
        assert ws.receive_json()["type"] == "error"
        ws.send_json({"type": "message", "content": "hi", "mode": "bogus"})
        assert ws.receive_json()["type"] == "error"
        # The socket is still usable.
        ws.send_json({"type": "message", "content": "Explain loops", "provider": "mock"})
        while True:
            ev = ws.receive_json()
            if ev["type"] in ("complete", "error"):
                break
        assert ev["type"] == "complete"


# --------------------------------------------------------------------------- L2


def test_resource_url_must_be_http(client: TestClient) -> None:
    topic, _ = _topic_and_concept(client)
    bad = client.post(
        f"/api/topics/{topic['id']}/resources",
        json={"title": "x", "url": "javascript:alert(1)"},
    )
    assert bad.status_code == 422
    good = client.post(
        f"/api/topics/{topic['id']}/resources",
        json={"title": "Docs", "url": "https://docs.python.org/3/"},
    )
    assert good.status_code in (200, 201)
