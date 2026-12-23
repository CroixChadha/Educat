from __future__ import annotations

import asyncio
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import reset_runtime_paths, set_runtime_paths
from app.editor.live_context import live_editor_store, parse_editor_directives
from app.main import app
from app.mcp_server.server import (
    get_live_editor_context,
    highlight_code,
    post_inline_comment,
)


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_path = tmp_path / "test_phase2_editor.db"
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
# 1. Directive Parser
# ---------------------------------------------------------------------------


def test_parse_editor_directives_all_types_and_clean_stripping() -> None:
    raw = (
        "Check the loop invariant carefully. [[HIGHLIGHT:12-16:warning:Off-by-one risk]]\n"
        "\n"
        "[[HIGHLIGHT:7:info:Initialization point]]\n"
        "[[REVEAL:14]]\n"
        "[[COMMENT:15:Verify empty list handling]]\n"
        "[[COMMENT:18:warning:Watch out: mutation leaks to caller]]\n"
        "\n"
        "Trace with a 2-element input [[REVEAL:12]] before editing."
    )
    clean_text, directives = parse_editor_directives(raw)

    assert "[[" not in clean_text
    assert "]]" not in clean_text
    assert "Check the loop invariant carefully." in clean_text
    assert "Trace with a 2-element input before editing." in clean_text
    assert "\n\n\n" not in clean_text
    assert "  " not in clean_text

    assert directives == [
        {
            "type": "editor.highlight_range",
            "start_line": 12,
            "end_line": 16,
            "severity": "warning",
            "label": "Off-by-one risk",
        },
        {
            "type": "editor.highlight_range",
            "start_line": 7,
            "end_line": 7,
            "severity": "info",
            "label": "Initialization point",
        },
        {
            "type": "editor.reveal_line",
            "line": 14,
        },
        {
            "type": "comment",
            "line": 15,
            "category": "feedback",
            "body": "Verify empty list handling",
        },
        {
            "type": "comment",
            "line": 18,
            "category": "warning",
            "body": "Watch out: mutation leaks to caller",
        },
        {
            "type": "editor.reveal_line",
            "line": 12,
        },
    ]


def test_parse_editor_directives_passthrough_without_tags() -> None:
    text = "Plain explanation\nwith two lines."
    clean_text, directives = parse_editor_directives(text)
    assert clean_text == text
    assert directives == []


# ---------------------------------------------------------------------------
# 2. Inline Comments REST CRUD & ask_agent
# ---------------------------------------------------------------------------


def test_comments_crud_and_ask_agent(client: TestClient) -> None:
    ctx_id = "lab-ctx-crud-1"
    live_editor_store.clear_context(ctx_id)

    # Create plain user comment
    r1 = client.post(
        "/api/comments",
        json={
            "context_type": "lab",
            "context_id": ctx_id,
            "file_path": "solution.py",
            "start_line": 5,
            "end_line": 7,
            "body": "Should we trim whitespace before lowercasing?",
            "category": "question",
            "author": "user",
            "ask_agent": False,
        },
    )
    assert r1.status_code == 201
    data1 = r1.json()
    assert data1["comment"]["author"] == "user"
    assert data1["comment"]["resolved"] is False
    assert data1["agent_reply"] is None
    comment1_id = data1["comment"]["id"]

    # Create user comment with ask_agent=True
    r2 = client.post(
        "/api/comments",
        json={
            "context_type": "lab",
            "context_id": ctx_id,
            "file_path": "solution.py",
            "start_line": 10,
            "end_line": 12,
            "body": "Why does this fail on empty strings?",
            "category": "question",
            "ask_agent": True,
            "provider": "mock",
            "code_snippet": "for item in items:\n    result.append(item.strip())",
        },
    )
    assert r2.status_code == 201
    data2 = r2.json()
    assert data2["comment"]["author"] == "user"
    assert data2["agent_reply"] is not None
    assert data2["agent_reply"]["author"] == "agent"
    assert data2["agent_reply"]["category"] == "feedback"
    assert data2["agent_reply"]["start_line"] == 10
    assert data2["agent_reply"]["end_line"] == 12
    assert "[[" not in data2["agent_reply"]["body"]

    # List comments for context
    list_resp = client.get(f"/api/comments?context_type=lab&context_id={ctx_id}")
    assert list_resp.status_code == 200
    comments = list_resp.json()
    assert len(comments) == 3

    # Patch (resolve & update body)
    patch_resp = client.patch(
        f"/api/comments/{comment1_id}",
        json={"resolved": True, "body": "Resolved: trim before lowercasing."},
    )
    assert patch_resp.status_code == 200
    patched = patch_resp.json()
    assert patched["resolved"] is True
    assert patched["body"] == "Resolved: trim before lowercasing."

    # Delete comment
    del_resp = client.delete(f"/api/comments/{comment1_id}")
    assert del_resp.status_code == 200
    assert del_resp.json() == {"deleted": True}

    # Verify removed
    list_after = client.get(f"/api/comments?context_type=lab&context_id={ctx_id}")
    assert len(list_after.json()) == 2
    assert client.delete(f"/api/comments/{comment1_id}").status_code == 404


# ---------------------------------------------------------------------------
# 3. Live Editor WS + Tutor Turn & Inline Comment Broadcasts
# ---------------------------------------------------------------------------


def test_ws_editor_context_update_and_tutor_directives(client: TestClient) -> None:
    # Create topic & tutor session
    topic_resp = client.post(
        "/api/topics",
        json={
            "title": "Python Iterators",
            "goal": "Write memory-efficient streaming pipelines",
            "provider": "mock",
            "generate_roadmap": True,
        },
    )
    assert topic_resp.status_code == 201
    topic = topic_resp.json()
    concept_id = topic["concepts"][0]["id"]

    sess_resp = client.post(
        "/api/sessions",
        json={
            "topic_id": topic["id"],
            "concept_id": concept_id,
            "provider": "mock",
            "mode": "lab_coach",
        },
    )
    assert sess_resp.status_code == 200
    session_id = sess_resp.json()["id"]

    ctx_id = f"lab-{concept_id}"
    live_editor_store.clear_context(ctx_id)

    with client.websocket_connect(f"/ws/editor/{ctx_id}") as editor_ws:
        editor_ws.send_json(
            {
                "type": "editor.context_update",
                "file_path": "solution.py",
                "language": "python",
                "cursor_line": 14,
                "selection": {
                    "start_line": 12,
                    "end_line": 16,
                    "text": "for raw in items:\n    cleaned = raw.strip()",
                },
                "visible_range": {"start_line": 1, "end_line": 30},
                "active_comment_ids": [],
            }
        )
        # Synchronize via ping/pong so the server has processed the context update
        editor_ws.send_json({"type": "ping"})
        assert editor_ws.receive_json() == {"type": "pong"}

        snapshot = live_editor_store.get_context(ctx_id)
        assert snapshot is not None
        assert snapshot.file_path == "solution.py"
        assert snapshot.language == "python"
        assert snapshot.cursor_line == 14
        assert snapshot.selection is not None
        assert snapshot.selection["start_line"] == 12
        assert snapshot.selection["end_line"] == 16

        formatted = live_editor_store.format_for_prompt(ctx_id)
        assert "solution.py" in formatted
        assert "Cursor Line: 14" in formatted
        assert "Selection: lines 12-16" in formatted

        # Trigger REST tutor turn with editor_context_id
        turn_resp = client.post(
            f"/api/sessions/{session_id}/messages",
            json={
                "content": "Can you check my selected loop?",
                "mode": "lab_coach",
                "provider": "mock",
                "editor_context_id": ctx_id,
            },
        )
        assert turn_resp.status_code == 200
        asst_content = turn_resp.json()["assistant_message"]["content"]
        assert "[[" not in asst_content
        assert "solution.py" in asst_content

        # Receive broadcasted directive events on editor WS
        events = [
            editor_ws.receive_json(),
            editor_ws.receive_json(),
            editor_ws.receive_json(),
        ]
        event_types = [e["type"] for e in events]
        assert "editor.highlight_range" in event_types
        assert "editor.reveal_line" in event_types
        assert "editor.add_inline_comment" in event_types

        hl_event = next(e for e in events if e["type"] == "editor.highlight_range")
        assert hl_event["start_line"] == 12
        assert hl_event["end_line"] == 16
        assert hl_event["file_path"] == "solution.py"

        comment_event = next(e for e in events if e["type"] == "editor.add_inline_comment")
        assert comment_event["comment"]["author"] == "agent"
        assert comment_event["comment"]["start_line"] == 12

        # Also test POST /api/comments with ask_agent=True pushing to live WS
        c_resp = client.post(
            "/api/comments",
            json={
                "context_type": "lab",
                "context_id": ctx_id,
                "file_path": "solution.py",
                "start_line": 14,
                "end_line": 15,
                "body": "Is this strip call enough?",
                "ask_agent": True,
                "provider": "mock",
            },
        )
        assert c_resp.status_code == 201

        comment_events = [
            editor_ws.receive_json(),
            editor_ws.receive_json(),
            editor_ws.receive_json(),
            editor_ws.receive_json(),
        ]
        c_types = [e["type"] for e in comment_events]
        assert c_types.count("editor.add_inline_comment") == 2
        assert "editor.highlight_range" in c_types
        assert "editor.reveal_line" in c_types

    # Verify persisted comments include both directive comment + user/agent thread
    stored = client.get(f"/api/comments?context_type=lab&context_id={ctx_id}").json()
    assert len(stored) == 3

    # Clean up in-memory state
    live_editor_store.clear_context(ctx_id)


def test_ws_tutor_session_accepts_editor_context_id(client: TestClient) -> None:
    topic = client.post(
        "/api/topics",
        json={
            "title": "Asyncio Internals",
            "goal": "Understand event loops and cancellation",
            "provider": "mock",
            "generate_roadmap": True,
        },
    ).json()
    session = client.post(
        "/api/sessions",
        json={"topic_id": topic["id"], "provider": "mock", "mode": "explain"},
    ).json()

    ctx_id = "lab-ws-tutor-1"
    live_editor_store.clear_context(ctx_id)

    with client.websocket_connect(f"/ws/editor/{ctx_id}") as editor_ws:
        editor_ws.send_json(
            {
                "type": "editor.context_update",
                "file_path": "loop.py",
                "language": "python",
                "cursor_line": 9,
            }
        )
        editor_ws.send_json({"type": "ping"})
        assert editor_ws.receive_json() == {"type": "pong"}

        with client.websocket_connect(f"/ws/sessions/{session['id']}") as tutor_ws:
            tutor_ws.send_json(
                {
                    "type": "message",
                    "content": "Explain line 9 in my editor",
                    "editor_context_id": ctx_id,
                }
            )
            complete_msg = None
            while True:
                frame = tutor_ws.receive_json()
                if frame["type"] == "complete":
                    complete_msg = frame
                    break
            assert complete_msg is not None
            assert "[[" not in complete_msg["assistant_message"]["content"]

        received = [
            editor_ws.receive_json(),
            editor_ws.receive_json(),
            editor_ws.receive_json(),
        ]
        types = {e["type"] for e in received}
        assert types == {
            "editor.highlight_range",
            "editor.reveal_line",
            "editor.add_inline_comment",
        }
        hl = next(e for e in received if e["type"] == "editor.highlight_range")
        assert hl["start_line"] == 9
        assert hl["end_line"] == 9

    live_editor_store.clear_context(ctx_id)


# ---------------------------------------------------------------------------
# 4. Phase 2 MCP Tools
# ---------------------------------------------------------------------------


def test_phase2_mcp_editor_tools(client: TestClient) -> None:
    ctx_id = "lab-mcp-1"
    live_editor_store.clear_context(ctx_id)

    missing = asyncio.run(get_live_editor_context(ctx_id))
    assert missing["found"] is False

    asyncio.run(
        live_editor_store.update_context(
            ctx_id,
            {
                "file_path": "app.py",
                "language": "python",
                "cursor_line": 22,
            },
        )
    )
    found = asyncio.run(get_live_editor_context(ctx_id))
    assert found["found"] is True
    assert found["context"]["file_path"] == "app.py"
    assert found["context"]["cursor_line"] == 22

    hl = asyncio.run(
        highlight_code(ctx_id, 20, 24, severity="warning", label="Check edge case")
    )
    assert hl["highlighted"] is True
    assert hl["start_line"] == 20
    assert hl["end_line"] == 24

    posted = asyncio.run(
        post_inline_comment(
            ctx_id, "app.py", 22, "Consider guarding against None here.", category="suggestion"
        )
    )
    assert posted["author"] == "agent"
    assert posted["start_line"] == 22
    assert posted["category"] == "suggestion"

    stored = client.get(f"/api/comments?context_id={ctx_id}").json()
    assert len(stored) == 1
    assert stored[0]["id"] == posted["id"]

    live_editor_store.clear_context(ctx_id)
