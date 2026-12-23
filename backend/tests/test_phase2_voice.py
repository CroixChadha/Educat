from __future__ import annotations

import base64
import shutil
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.config import reset_runtime_paths, set_runtime_paths
from app.editor.live_context import live_editor_store
from app.main import app
from app.models.schemas import VoiceSettings
from app.voice.pipeline import (
    build_spoken_coaching_prompt,
    extract_stream_chunk,
    reset_voice_settings,
    sanitize_for_speech,
    split_complete_sentences,
    synthesize_sentence,
)


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_path = tmp_path / "test_phase2_voice.db"
    ws_dir = tmp_path / "workspaces"
    exp_dir = tmp_path / "exports"
    monkeypatch.setenv("HARNESS_REMINDER_POLL_SECONDS", "300")
    monkeypatch.setenv("HARNESS_DEFAULT_PROVIDER", "mock")
    set_runtime_paths(db_path=db_path, workspaces_dir=ws_dir, exports_dir=exp_dir)
    reset_voice_settings()
    try:
        with TestClient(app) as tc:
            yield tc
    finally:
        reset_voice_settings()
        reset_runtime_paths()


# ---------------------------------------------------------------------------
# 1. REST Voice Status & Settings
# ---------------------------------------------------------------------------


def test_voice_status_and_settings_endpoints(client: TestClient) -> None:
    status_res = client.get("/api/voice/status")
    assert status_res.status_code == 200
    status_data = status_res.json()

    stt_ids = {e["id"] for e in status_data["stt_engines"]}
    tts_ids = {e["id"] for e in status_data["tts_engines"]}
    assert stt_ids == {"mlx_whisper", "faster_whisper", "browser"}
    assert tts_ids == {"kokoro", "piper", "macos_say", "browser"}

    browser_stt = next(e for e in status_data["stt_engines"] if e["id"] == "browser")
    browser_tts = next(e for e in status_data["tts_engines"] if e["id"] == "browser")
    assert browser_stt["available"] is True
    assert browser_tts["available"] is True

    if sys.platform == "darwin" and shutil.which("say") is not None:
        mac_tts = next(e for e in status_data["tts_engines"] if e["id"] == "macos_say")
        assert mac_tts["available"] is True

    settings = status_data["settings"]
    assert settings["tts_voice"] == "Samantha"
    assert settings["vad_enabled"] is False
    assert settings["auto_speak"] is True
    assert settings["speech_rate"] == 1.0

    # Update partial settings
    upd_res = client.post(
        "/api/voice/settings",
        json={
            "stt_engine": "browser",
            "tts_engine": "browser",
            "tts_voice": "Alex",
            "vad_enabled": True,
            "auto_speak": False,
            "speech_rate": 1.25,
        },
    )
    assert upd_res.status_code == 200
    updated = upd_res.json()["settings"]
    assert updated == {
        "stt_engine": "browser",
        "tts_engine": "browser",
        "tts_voice": "Alex",
        "vad_enabled": True,
        "auto_speak": False,
        "speech_rate": 1.25,
    }

    # Verify persistence on subsequent GET
    check_res = client.get("/api/voice/status")
    assert check_res.status_code == 200
    assert check_res.json()["settings"]["speech_rate"] == 1.25

    # Reject unknown engine IDs
    bad_res = client.post("/api/voice/settings", json={"tts_engine": "nonexistent_tts"})
    assert bad_res.status_code == 400


# ---------------------------------------------------------------------------
# 2. Sentence Splitting, Directive Stripping & Spoken Prompt
# ---------------------------------------------------------------------------


def test_split_complete_sentences_and_directive_stripping() -> None:
    text = (
        "Check lines 4 to 8! [[HIGHLIGHT:4-8:warning:Off-by-one risk]] "
        "Notice how 3.14 stays intact in the loop. [[REVEAL:6]]\n"
        "What happens on empty input? Partial trailing clause"
    )
    sentences, remainder = split_complete_sentences(text)

    assert sentences == [
        "Check lines 4 to 8!",
        "Notice how 3.14 stays intact in the loop.",
        "What happens on empty input?",
    ]
    assert remainder == "Partial trailing clause"
    for s in sentences:
        assert "[[" not in s
        assert "]]" not in s

    # Incomplete directive split across chunks must be held in remainder
    s1, rem1 = split_complete_sentences("First sentence done. [[HIGHLIGHT:10-12:info")
    assert s1 == ["First sentence done."]
    assert rem1 == "[[HIGHLIGHT:10-12:info"

    # Streaming chunk extraction across chunk boundary
    c1, p1, d1 = extract_stream_chunk("Look here. [[HIGHLIGHT:5-7:info:Loop ")
    assert "Look here." in c1
    assert "[[" not in c1
    assert p1 == "[[HIGHLIGHT:5-7:info:Loop "
    assert d1 == []

    c2, p2, d2 = extract_stream_chunk(p1 + "invariant]] Now trace it.")
    assert "[[" not in c2
    assert "Now trace it." in c2
    assert p2 == ""
    assert len(d2) == 1
    assert d2[0]["type"] == "editor.highlight_range"
    assert d2[0]["start_line"] == 5
    assert d2[0]["end_line"] == 7

    # Speech sanitizer strips directives and markdown syntax
    spoken = sanitize_for_speech(
        "### **Mental Model**: Check `items` [[HIGHLIGHT:1-2:info:Check]] right away."
    )
    assert spoken == "Mental Model: Check items right away."

    prompt = build_spoken_coaching_prompt(
        "Base tutor prompt.", "=== LIVE EDITOR CONTEXT ===\nActive File: app.py"
    )
    assert "=== SPOKEN COACHING MODE ===" in prompt
    assert "[[HIGHLIGHT:" in prompt
    assert "Active File: app.py" in prompt


# ---------------------------------------------------------------------------
# 3. End-to-End Voice WebSocket + Live Editor Sync + Persistence + Barge-in
# ---------------------------------------------------------------------------


def test_ws_voice_rejects_missing_session(client: TestClient) -> None:
    with pytest.raises(WebSocketDisconnect) as exc_info:
        with client.websocket_connect("/ws/voice/does-not-exist-session") as ws:
            ws.receive_json()
    assert exc_info.value.code == 4404


def test_ws_voice_end_to_end_with_live_editor_and_barge_in(client: TestClient) -> None:
    # Configure browser TTS for lightning-fast deterministic test execution
    set_res = client.post(
        "/api/voice/settings",
        json={"stt_engine": "browser", "tts_engine": "browser", "auto_speak": True},
    )
    assert set_res.status_code == 200

    # Create topic & tutor session
    t_res = client.post(
        "/api/topics",
        json={
            "title": "Async Concurrency",
            "goal": "Master structured concurrency and cancellation",
            "provider": "mock",
            "generate_roadmap": True,
        },
    )
    assert t_res.status_code == 201
    topic = t_res.json()
    concept_id = topic["concepts"][0]["id"]

    s_res = client.post(
        "/api/sessions",
        json={
            "topic_id": topic["id"],
            "concept_id": concept_id,
            "provider": "mock",
            "mode": "lab_coach",
        },
    )
    assert s_res.status_code == 200
    session_id = s_res.json()["id"]

    editor_ctx_id = f"lab-voice-{session_id[:8]}"
    live_editor_store.clear_context(editor_ctx_id)

    with client.websocket_connect(f"/ws/editor/{editor_ctx_id}") as editor_ws:
        # Send live editor cursor/selection snapshot
        editor_ws.send_json(
            {
                "type": "editor.context_update",
                "file_path": "solution.py",
                "language": "python",
                "cursor_line": 12,
                "selection": {"start_line": 10, "end_line": 14, "text": "async def run():\n    pass"},
            }
        )
        # Round-trip ping to guarantee update_context has completed before voice turn
        editor_ws.send_json({"type": "ping"})
        assert editor_ws.receive_json() == {"type": "pong"}

        with client.websocket_connect(f"/ws/voice/{session_id}") as voice_ws:
            # Test audio.clear + empty commit -> error
            voice_ws.send_bytes(b"\x00\x01\x02\x03")
            voice_ws.send_json({"type": "audio.clear"})
            voice_ws.send_json({"type": "audio.commit", "transcript": ""})
            err_msg = voice_ws.receive_json()
            assert err_msg["type"] == "error"
            assert "No speech detected" in err_msg["detail"]

            # Send binary audio frame + audio.commit with transcript & editor_context_id
            voice_ws.send_bytes(b"RIFF\x24\x00\x00\x00WAVEfmt ")
            voice_ws.send_json(
                {
                    "type": "audio.commit",
                    "transcript": "Why does my loop skip empty lines here?",
                    "editor_context_id": editor_ctx_id,
                    "mode": "lab_coach",
                    "provider": "mock",
                }
            )

            voice_events: list[dict] = []
            while True:
                evt = voice_ws.receive_json()
                voice_events.append(evt)
                if evt["type"] in ("turn.complete", "error"):
                    break

            event_types = [e["type"] for e in voice_events]
            assert "stt.transcript" in event_types
            assert "assistant.delta" in event_types
            assert "editor.action" in event_types
            assert "tts.audio_chunk" in event_types
            assert event_types[-1] == "turn.complete"

            stt_evt = next(e for e in voice_events if e["type"] == "stt.transcript")
            assert stt_evt["text"] == "Why does my loop skip empty lines here?"

            tts_chunks = [e for e in voice_events if e["type"] == "tts.audio_chunk"]
            assert len(tts_chunks) >= 2
            assert [c["seq"] for c in tts_chunks] == list(range(1, len(tts_chunks) + 1))
            for chunk in tts_chunks:
                assert chunk["format"] == "text_only"
                assert chunk["audio_base64"] == ""
                assert "[[" not in chunk["text"]
                assert "]]" not in chunk["text"]

            deltas = "".join(
                e["content"] for e in voice_events if e["type"] == "assistant.delta"
            )
            assert "[[" not in deltas
            assert "]]" not in deltas

            editor_actions = [
                e["action"] for e in voice_events if e["type"] == "editor.action"
            ]
            highlight_actions = [
                a for a in editor_actions if a["type"] == "editor.highlight_range"
            ]
            assert len(highlight_actions) >= 1
            assert highlight_actions[0]["start_line"] == 10
            assert highlight_actions[0]["end_line"] == 14

            complete_evt = voice_events[-1]
            assert complete_evt["handoff_occurred"] is False
            assert complete_evt["user_message"]["role"] == "user"
            assert (
                complete_evt["user_message"]["content"]
                == "Why does my loop skip empty lines here?"
            )
            assert complete_evt["assistant_message"]["role"] == "assistant"
            assert "[[" not in complete_evt["assistant_message"]["content"]

            # Test voice.barge_in returns barge_in.ack cleanly
            voice_ws.send_bytes(b"\x01\x02\x03\x04")
            voice_ws.send_json({"type": "voice.barge_in"})
            ack = voice_ws.receive_json()
            assert ack == {"type": "barge_in.ack"}

        # Verify WS /ws/editor/{context_id} received live highlight event
        editor_events: list[dict] = []
        editor_ws.send_json({"type": "ping"})
        while True:
            ev = editor_ws.receive_json()
            if ev.get("type") == "pong":
                break
            editor_events.append(ev)

        ed_highlights = [
            e for e in editor_events if e.get("type") == "editor.highlight_range"
        ]
        assert len(ed_highlights) >= 1
        assert ed_highlights[0]["start_line"] == 10
        assert ed_highlights[0]["end_line"] == 14
        assert ed_highlights[0]["file_path"] == "solution.py"

    # Verify spoken turn persisted seamlessly in SQLite session history
    msgs_res = client.get(f"/api/sessions/{session_id}/messages")
    assert msgs_res.status_code == 200
    messages = msgs_res.json()
    assert len(messages) == 2
    assert messages[0]["role"] == "user"
    assert messages[0]["content"] == "Why does my loop skip empty lines here?"
    assert messages[1]["role"] == "assistant"
    assert "[[" not in messages[1]["content"]


# ---------------------------------------------------------------------------
# 4. Native macOS `say` TTS Smoke Test & Fast-TTS Env Guard
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_macos_say_synthesis_and_fast_tts_flag(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cfg = VoiceSettings(
        stt_engine="browser",
        tts_engine="macos_say",
        tts_voice="Samantha",
        vad_enabled=False,
        auto_speak=True,
        speech_rate=1.0,
    )

    # Fast-TTS flag must short-circuit local synthesis cleanly for fast test suites
    monkeypatch.setenv("HARNESS_VOICE_FAST_TTS", "1")
    fast_fmt, fast_b64 = await synthesize_sentence("Quick test sentence.", cfg)
    assert fast_fmt == "text_only"
    assert fast_b64 == ""

    # Real macOS `say` + `afconvert` smoke test on darwin
    monkeypatch.delenv("HARNESS_VOICE_FAST_TTS", raising=False)
    if sys.platform == "darwin" and shutil.which("say") and shutil.which("afconvert"):
        fmt, b64 = await synthesize_sentence("Hello from Learning Agent Harness.", cfg)
        assert fmt == "wav"
        assert len(b64) > 0
        raw_wav = base64.b64decode(b64)
        assert raw_wav[:4] == b"RIFF"
        assert b"WAVE" in raw_wav[:16]
