"""Phase 3, Stage A: image attachments, Mermaid rule, history depth and high-context mode."""

from __future__ import annotations

import base64
import json
import sqlite3
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import reset_runtime_paths, set_runtime_paths
from app.db.database import init_db
from app.main import app
from app.providers.base import TurnContext
from app.providers.openai_compat import OpenAICompatibleProvider, set_http_transport

PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
PNG_B64 = base64.b64encode(PNG_BYTES).decode("ascii")


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("HARNESS_REMINDER_POLL_SECONDS", "300")
    monkeypatch.setenv("HARNESS_DEFAULT_PROVIDER", "mock")
    monkeypatch.setenv("HARNESS_DATA_DIR", str(tmp_path / "data"))
    set_runtime_paths(
        db_path=tmp_path / "stage_a.db",
        workspaces_dir=tmp_path / "workspaces",
        exports_dir=tmp_path / "exports",
    )
    try:
        with TestClient(app) as tc:
            yield tc
    finally:
        set_http_transport(None)
        reset_runtime_paths()


def _topic_and_session(client: TestClient, provider: str = "mock") -> tuple[dict, dict]:
    topic = client.post(
        "/api/topics",
        json={"title": "Event Loops", "goal": "Understand async scheduling", "provider": "mock"},
    ).json()
    session = client.post(
        "/api/sessions",
        json={"topic_id": topic["id"], "provider": provider, "mode": "explain"},
    ).json()
    return topic, session


def _capturing_transport(captured: list[dict]) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == "POST" and request.url.path.endswith("/chat/completions"):
            captured.append(json.loads(request.content.decode("utf-8")))
            return httpx.Response(
                200, json={"choices": [{"message": {"role": "assistant", "content": "ok"}}]}
            )
        return httpx.Response(200, json={"data": [{"id": "vl-model"}]})

    return httpx.MockTransport(handler)


# --------------------------------------------------------------------------- migration


@pytest.mark.asyncio
async def test_column_migration_upgrades_old_database(tmp_path: Path) -> None:
    db_file = tmp_path / "old.db"
    conn = sqlite3.connect(db_file)
    conn.executescript(
        """
        CREATE TABLE sessions (id TEXT PRIMARY KEY, topic_id TEXT NOT NULL, concept_id TEXT,
            provider TEXT NOT NULL DEFAULT 'mock', mode TEXT NOT NULL DEFAULT 'explain',
            created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
        CREATE TABLE model_endpoints (id TEXT PRIMARY KEY, name TEXT NOT NULL, base_url TEXT NOT NULL,
            api_key TEXT NOT NULL DEFAULT '', model_id TEXT NOT NULL,
            provider_type TEXT NOT NULL DEFAULT 'openai_compat', tunnel_id TEXT,
            temperature REAL NOT NULL DEFAULT 0.4, max_tokens INTEGER NOT NULL DEFAULT 2048,
            enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
        INSERT INTO model_endpoints (id, name, base_url, model_id, created_at, updated_at)
            VALUES ('e1', 'Old', 'http://x/v1', 'm', 't', 't');
        """
    )
    conn.commit()
    conn.close()

    await init_db(db_file)
    await init_db(db_file)  # idempotent

    conn = sqlite3.connect(db_file)
    endpoint_cols = {r[1] for r in conn.execute("PRAGMA table_info(model_endpoints)")}
    session_cols = {r[1] for r in conn.execute("PRAGMA table_info(sessions)")}
    row = conn.execute("SELECT supports_vision, history_depth FROM model_endpoints").fetchone()
    conn.close()
    assert {"supports_vision", "history_depth"} <= endpoint_cols
    assert "high_context" in session_cols
    assert row == (0, 6)


# --------------------------------------------------------------------------- 1.1 images


def test_attachment_upload_validation(client: TestClient) -> None:
    _, session = _topic_and_session(client)
    url = f"/api/sessions/{session['id']}/attachments"

    ok = client.post(url, json={"file_name": "tree.png", "mime": "image/png", "data_base64": PNG_B64})
    assert ok.status_code == 201
    body = ok.json()
    assert body["mime"] == "image/png" and body["size_bytes"] == len(PNG_BYTES)
    assert body["message_id"] is None
    served = client.get(body["url"])
    assert served.status_code == 200 and served.content == PNG_BYTES
    assert served.headers["content-type"] == "image/png"

    # data: URL prefix is accepted
    assert client.post(
        url, json={"mime": "image/png", "data_base64": f"data:image/png;base64,{PNG_B64}"}
    ).status_code == 201

    assert client.post(url, json={"mime": "application/pdf", "data_base64": PNG_B64}).status_code == 415
    assert client.post(url, json={"mime": "image/jpeg", "data_base64": PNG_B64}).status_code == 400
    assert client.post(url, json={"mime": "image/png", "data_base64": "!!notbase64"}).status_code == 400
    huge = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * (8 * 1024 * 1024)).decode("ascii")
    assert client.post(url, json={"mime": "image/png", "data_base64": huge}).status_code == 413
    assert client.post(
        "/api/sessions/nope/attachments", json={"mime": "image/png", "data_base64": PNG_B64}
    ).status_code == 404


def test_image_turn_with_mock_links_attachment(client: TestClient) -> None:
    _, session = _topic_and_session(client)
    att = client.post(
        f"/api/sessions/{session['id']}/attachments",
        json={"file_name": "scene.png", "mime": "image/png", "data_base64": PNG_B64},
    ).json()

    turn = client.post(
        f"/api/sessions/{session['id']}/messages",
        json={"content": "What is wrong in this scene tree?", "attachments": [att["id"]]},
    )
    assert turn.status_code == 200, turn.text
    data = turn.json()
    assert "I received 1 image" in data["assistant_message"]["content"]
    assert [a["id"] for a in data["user_message"]["attachments"]] == [att["id"]]

    listed = client.get(f"/api/sessions/{session['id']}/messages").json()
    assert listed[0]["attachments"][0]["file_name"] == "scene.png"
    assert listed[1]["attachments"] == []

    # An attachment can only be sent once.
    again = client.post(
        f"/api/sessions/{session['id']}/messages",
        json={"content": "And now?", "attachments": [att["id"]]},
    )
    assert again.status_code == 400


def test_image_to_non_vision_provider_is_rejected(client: TestClient) -> None:
    _, session = _topic_and_session(client)
    att = client.post(
        f"/api/sessions/{session['id']}/attachments",
        json={"mime": "image/png", "data_base64": PNG_B64},
    ).json()
    resp = client.post(
        f"/api/sessions/{session['id']}/messages",
        json={"content": "Look", "provider": "claude", "attachments": [att["id"]]},
    )
    assert resp.status_code == 400
    assert "can't read images" in resp.json()["detail"]


def test_attachment_from_other_session_is_rejected(client: TestClient) -> None:
    topic, session_a = _topic_and_session(client)
    session_b = client.post(
        "/api/sessions", json={"topic_id": topic["id"], "provider": "mock"}
    ).json()
    att = client.post(
        f"/api/sessions/{session_a['id']}/attachments",
        json={"mime": "image/png", "data_base64": PNG_B64},
    ).json()
    resp = client.post(
        f"/api/sessions/{session_b['id']}/messages",
        json={"content": "Look", "attachments": [att["id"]]},
    )
    assert resp.status_code == 404


def test_openai_provider_sends_image_parts_only_when_vision() -> None:
    ctx = TurnContext(
        prompt="Explain this diagram",
        images=[{"mime": "image/png", "data_base64": PNG_B64, "file_name": "d.png"}],
    )
    common = dict(endpoint_id="e", name="E", base_url="http://x/v1", model_id="m")
    vision = OpenAICompatibleProvider(**common, supports_vision=True)._build_messages(ctx)
    content = vision[-1]["content"]
    assert content[0] == {"type": "text", "text": "Explain this diagram"}
    assert content[1]["image_url"]["url"] == f"data:image/png;base64,{PNG_B64}"

    text_only = OpenAICompatibleProvider(**common)._build_messages(ctx)
    assert text_only[-1]["content"] == "Explain this diagram"


def test_vision_endpoint_receives_image_over_http(client: TestClient) -> None:
    captured: list[dict] = []
    set_http_transport(_capturing_transport(captured))
    ep = client.post(
        "/api/settings/endpoints",
        json={"name": "VL", "base_url": "http://vl.local:8000/v1", "model_id": "vl-model",
              "supports_vision": True},
    ).json()
    assert ep["supports_vision"] is True
    providers = {p["id"]: p for p in client.get("/api/providers").json()["providers"]}
    assert providers[ep["provider_id"]]["supports_vision"] is True

    _, session = _topic_and_session(client, provider=ep["provider_id"])
    att = client.post(
        f"/api/sessions/{session['id']}/attachments",
        json={"mime": "image/png", "data_base64": PNG_B64},
    ).json()
    resp = client.post(
        f"/api/sessions/{session['id']}/messages",
        json={"content": "Read this", "attachments": [att["id"]]},
    )
    assert resp.status_code == 200, resp.text
    last_user = captured[-1]["messages"][-1]
    assert last_user["content"][1]["type"] == "image_url"


# --------------------------------------------------------------------------- 1.2 diagrams


def test_mermaid_rule_in_tutor_system_prompt(client: TestClient) -> None:
    captured: list[dict] = []
    set_http_transport(_capturing_transport(captured))
    ep = client.post(
        "/api/settings/endpoints",
        json={"name": "E", "base_url": "http://e.local/v1", "model_id": "m"},
    ).json()
    _, session = _topic_and_session(client, provider=ep["provider_id"])
    client.post(f"/api/sessions/{session['id']}/messages", json={"content": "Explain the event loop"})
    system = captured[-1]["messages"][0]["content"]
    assert "```mermaid" in system


# --------------------------------------------------------------------------- 1.3 history and high context


def test_history_depth_controls_structured_history(client: TestClient) -> None:
    captured: list[dict] = []
    set_http_transport(_capturing_transport(captured))
    ep = client.post(
        "/api/settings/endpoints",
        json={"name": "E", "base_url": "http://e.local/v1", "model_id": "m", "history_depth": 2},
    ).json()
    assert ep["history_depth"] == 2
    _, session = _topic_and_session(client, provider=ep["provider_id"])
    for i in range(3):
        r = client.post(f"/api/sessions/{session['id']}/messages", json={"content": f"turn {i}"})
        assert r.status_code == 200

    msgs = captured[-1]["messages"]
    # system + 2 history turns + new user message
    assert [m["role"] for m in msgs] == ["system", "user", "assistant", "user"]
    assert msgs[1]["content"] == "turn 1"
    assert msgs[-1]["content"] == "turn 2"

    patched = client.patch(
        f"/api/settings/endpoints/{ep['id']}", json={"history_depth": 4}
    ).json()
    assert patched["history_depth"] == 4
    assert client.patch(
        f"/api/settings/endpoints/{ep['id']}", json={"history_depth": 0}
    ).status_code == 422


def test_high_context_mode_adds_notes_history_and_estimate(client: TestClient) -> None:
    captured: list[dict] = []
    set_http_transport(_capturing_transport(captured))
    ep = client.post(
        "/api/settings/endpoints",
        json={"name": "E", "base_url": "http://e.local/v1", "model_id": "m", "history_depth": 1},
    ).json()
    topic = client.post(
        "/api/topics",
        json={"title": "Raft", "goal": "Consensus", "provider": "mock", "generate_roadmap": True},
    ).json()
    concept_id = topic["concepts"][0]["id"]
    client.put(
        f"/api/concepts/{concept_id}/note",
        json={"title": "Raft note", "markdown_body": "Leader election uses randomized timeouts."},
    )
    session = client.post(
        "/api/sessions",
        json={"topic_id": topic["id"], "concept_id": concept_id, "provider": ep["provider_id"]},
    ).json()
    assert session["high_context"] is False
    for i in range(3):
        client.post(f"/api/sessions/{session['id']}/messages", json={"content": f"q{i}"})

    low = client.get(f"/api/sessions/{session['id']}/context-estimate").json()
    assert low["high_context"] is False and low["history_messages"] == 1
    assert low["notes_included"] == 0

    updated = client.patch(f"/api/sessions/{session['id']}", json={"high_context": True}).json()
    assert updated["high_context"] is True

    high = client.get(f"/api/sessions/{session['id']}/context-estimate").json()
    assert high["high_context"] is True
    assert high["history_messages"] == 6
    assert high["notes_included"] == 1
    assert high["estimated_tokens"] > low["estimated_tokens"]

    client.post(f"/api/sessions/{session['id']}/messages", json={"content": "final"})
    sent = captured[-1]["messages"]
    assert "randomized timeouts" in sent[0]["content"]
    assert len(sent) == 1 + 6 + 1  # system + full history + new message

    assert client.patch("/api/sessions/missing", json={"high_context": True}).status_code == 404
