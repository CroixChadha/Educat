from __future__ import annotations

import asyncio
import json
from typing import Any, Awaitable, Callable

import aiosqlite
from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect

from app.api.tutor import _load_turn_context
from app.db.database import open_db
from app.db.helpers import (
    new_id,
    row_to_editor_comment,
    touch_topic_last_studied,
    utc_now_iso,
)
from app.editor.live_context import live_editor_store, parse_editor_directives
from app.engine.mastery import note_tutor_exposure
from app.models.schemas import VoiceSettingsUpdate, VoiceStatus
from app.providers.base import ProviderError
from app.providers.registry import (
    get_provider,
    get_routing_settings,
    get_task_provider_id,
)
from app.voice.pipeline import (
    build_spoken_coaching_prompt,
    extract_stream_chunk,
    get_voice_settings,
    get_voice_status,
    sanitize_for_speech,
    split_complete_sentences,
    synthesize_sentence,
    transcribe_audio,
    update_voice_settings,
)

router = APIRouter(tags=["voice"])


@router.get("/api/voice/status", response_model=VoiceStatus)
async def voice_status() -> VoiceStatus:
    return get_voice_status()


@router.post("/api/voice/settings", response_model=VoiceStatus)
async def save_voice_settings(payload: VoiceSettingsUpdate) -> VoiceStatus:
    try:
        update_voice_settings(payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return get_voice_status()


async def _dispatch_voice_directives(
    db: aiosqlite.Connection,
    *,
    directives: list[dict[str, Any]],
    editor_context_id: str | None,
    context_type: str,
    default_file_path: str,
    safe_send: Callable[[dict[str, Any]], Awaitable[None]],
) -> None:
    for directive in directives:
        dtype = directive.get("type")
        if dtype == "editor.highlight_range":
            start_line = max(1, int(directive["start_line"]))
            end_line = max(start_line, int(directive["end_line"]))
            severity = str(directive.get("severity", "info"))
            label = str(directive.get("label", ""))
            action_payload: dict[str, Any] = {
                "type": "editor.highlight_range",
                "context_id": editor_context_id,
                "file_path": default_file_path,
                "start_line": start_line,
                "end_line": end_line,
                "severity": severity,
                "label": label,
            }
            if editor_context_id:
                await live_editor_store.push_highlight(
                    editor_context_id,
                    start_line=start_line,
                    end_line=end_line,
                    severity=severity,
                    label=label,
                    file_path=default_file_path,
                )
            await safe_send({"type": "editor.action", "action": action_payload})

        elif dtype == "editor.reveal_line":
            line = max(1, int(directive["line"]))
            action_payload = {
                "type": "editor.reveal_line",
                "context_id": editor_context_id,
                "file_path": default_file_path,
                "line": line,
            }
            if editor_context_id:
                await live_editor_store.push_reveal_line(
                    editor_context_id,
                    line=line,
                    file_path=default_file_path,
                )
            await safe_send({"type": "editor.action", "action": action_payload})

        elif dtype == "comment":
            line = max(1, int(directive["line"]))
            category = str(directive.get("category") or "feedback")
            body = str(directive.get("body") or "").strip()
            if not body:
                continue
            if editor_context_id:
                comment_id = new_id()
                now = utc_now_iso()
                await db.execute(
                    """
                    INSERT INTO editor_comments (
                        id, context_type, context_id, file_path, start_line, end_line,
                        author, category, body, resolved, created_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, 'agent', ?, ?, 0, ?)
                    """,
                    (
                        comment_id,
                        context_type,
                        editor_context_id,
                        default_file_path,
                        line,
                        line,
                        category,
                        body,
                        now,
                    ),
                )
                await db.commit()
                c_cur = await db.execute(
                    "SELECT * FROM editor_comments WHERE id = ?", (comment_id,)
                )
                comment_dict = row_to_editor_comment(await c_cur.fetchone())
                await live_editor_store.push_inline_comment(
                    editor_context_id, comment_dict
                )
                await safe_send(
                    {
                        "type": "editor.action",
                        "action": {
                            "type": "editor.add_inline_comment",
                            "context_id": editor_context_id,
                            "comment": comment_dict,
                        },
                    }
                )
            else:
                await safe_send(
                    {
                        "type": "editor.action",
                        "action": {
                            "type": "comment",
                            "line": line,
                            "category": category,
                            "body": body,
                        },
                    }
                )


async def _run_spoken_turn(
    *,
    session_id: str,
    committed_audio: bytes,
    payload: dict[str, Any],
    safe_send: Callable[[dict[str, Any]], Awaitable[None]],
) -> None:
    voice_settings = get_voice_settings()

    try:
        transcript = str(payload.get("transcript") or "").strip()
        if not transcript:
            mime_type = str(payload.get("mime_type") or "audio/webm")
            transcript = (
                await transcribe_audio(
                    committed_audio, mime_type=mime_type, settings=voice_settings
                )
            ).strip()

        if not transcript:
            await safe_send({"type": "error", "detail": "No speech detected."})
            return

        await safe_send({"type": "stt.transcript", "text": transcript})

        async with open_db() as db:
            s_cur = await db.execute(
                "SELECT * FROM sessions WHERE id = ?", (session_id,)
            )
            s_row = await s_cur.fetchone()
            if s_row is None:
                await safe_send({"type": "error", "detail": "Session not found."})
                return
            session = dict(s_row)

            mode = str(payload.get("mode") or session["mode"])
            target_provider = str(
                payload.get("provider")
                or get_routing_settings().get("voice_provider")
                or session["provider"]
                or get_task_provider_id("voice")
            ).strip().lower()
            raw_hint = payload.get("hint_level")
            hint_level = int(raw_hint) if raw_hint is not None else None
            raw_editor_ctx = payload.get("editor_context_id")
            editor_context_id = (
                str(raw_editor_ctx).strip() if raw_editor_ctx else None
            )

            turn_ctx, handoff_occurred, from_provider, to_provider = (
                await _load_turn_context(
                    db,
                    session=session,
                    user_content=transcript,
                    mode=mode,
                    target_provider=target_provider,
                    hint_level=hint_level,
                    editor_context_id=editor_context_id,
                    include_diagram_rule=False,  # diagrams can't be spoken
                )
            )

            live_ctx_str = (
                live_editor_store.format_for_prompt(editor_context_id)
                if editor_context_id
                else ""
            )
            turn_ctx.system_prompt = build_spoken_coaching_prompt(
                turn_ctx.system_prompt, live_ctx_str
            )
            turn_ctx.metadata["voice_mode"] = True

            if handoff_occurred:
                await safe_send(
                    {
                        "type": "handoff",
                        "from_provider": from_provider,
                        "to_provider": to_provider,
                    }
                )

            default_file_path = "solution.py"
            context_type = "lab"
            if editor_context_id:
                snapshot = live_editor_store.get_context(editor_context_id)
                if snapshot and snapshot.file_path:
                    default_file_path = snapshot.file_path
                rc_cur = await db.execute(
                    "SELECT 1 FROM review_challenges WHERE id = ?",
                    (editor_context_id,),
                )
                if await rc_cur.fetchone() is not None:
                    context_type = "review"

            provider = get_provider(target_provider)
            raw_chunks: list[str] = []
            pending_raw = ""
            sentence_buffer = ""
            tts_seq = 0

            async def emit_sentence_tts(sentence: str) -> None:
                nonlocal tts_seq
                spoken = sanitize_for_speech(sentence)
                if not spoken:
                    return
                tts_seq += 1
                fmt, audio_b64 = await synthesize_sentence(spoken, voice_settings)
                await safe_send(
                    {
                        "type": "tts.audio_chunk",
                        "seq": tts_seq,
                        "text": spoken,
                        "format": fmt,
                        "audio_base64": audio_b64,
                    }
                )

            try:
                async for event in provider.stream_turn(turn_ctx):
                    if event.type == "status":
                        await safe_send({"type": "status", "detail": event.detail})
                    elif event.type == "delta" and event.content:
                        raw_chunks.append(event.content)
                        clean_delta, pending_raw, directives = extract_stream_chunk(
                            pending_raw + event.content
                        )
                        if directives:
                            await _dispatch_voice_directives(
                                db,
                                directives=directives,
                                editor_context_id=editor_context_id,
                                context_type=context_type,
                                default_file_path=default_file_path,
                                safe_send=safe_send,
                            )
                        if clean_delta:
                            await safe_send(
                                {"type": "assistant.delta", "content": clean_delta}
                            )
                            sentence_buffer += clean_delta
                            sentences, sentence_buffer = split_complete_sentences(
                                sentence_buffer
                            )
                            for sentence in sentences:
                                await emit_sentence_tts(sentence)
                    elif event.type == "error":
                        raise ProviderError(
                            event.detail or "Provider error",
                            rate_limited=event.rate_limited,
                        )
            except ProviderError as exc:
                await safe_send(
                    {
                        "type": "error",
                        "detail": exc.message,
                        "rate_limited": exc.rate_limited,
                    }
                )
                return

            # Flush any trailing buffered text after stream completes
            if pending_raw:
                tail_clean, tail_directives = parse_editor_directives(pending_raw)
                if tail_directives:
                    await _dispatch_voice_directives(
                        db,
                        directives=tail_directives,
                        editor_context_id=editor_context_id,
                        context_type=context_type,
                        default_file_path=default_file_path,
                        safe_send=safe_send,
                    )
                if tail_clean:
                    await safe_send({"type": "assistant.delta", "content": tail_clean})
                    sentence_buffer += tail_clean

            if sentence_buffer.strip():
                rem_clean, rem_directives = parse_editor_directives(sentence_buffer)
                if rem_directives:
                    await _dispatch_voice_directives(
                        db,
                        directives=rem_directives,
                        editor_context_id=editor_context_id,
                        context_type=context_type,
                        default_file_path=default_file_path,
                        safe_send=safe_send,
                    )
                if rem_clean.strip():
                    await emit_sentence_tts(rem_clean)

            raw_assistant_text = "".join(raw_chunks).strip()
            clean_assistant_text, _ = parse_editor_directives(raw_assistant_text)
            assistant_text = clean_assistant_text.strip() or raw_assistant_text

            user_msg_id = new_id()
            user_ts = utc_now_iso()
            await db.execute(
                """
                INSERT INTO messages (
                    id, session_id, role, content, mode, provider, hint_level, created_at
                )
                VALUES (?, ?, 'user', ?, ?, ?, ?, ?)
                """,
                (
                    user_msg_id,
                    session_id,
                    transcript,
                    mode,
                    target_provider,
                    hint_level,
                    user_ts,
                ),
            )

            asst_msg_id = new_id()
            asst_ts = utc_now_iso()
            await db.execute(
                """
                INSERT INTO messages (
                    id, session_id, role, content, mode, provider, hint_level, created_at
                )
                VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?)
                """,
                (
                    asst_msg_id,
                    session_id,
                    assistant_text,
                    mode,
                    target_provider,
                    hint_level,
                    asst_ts,
                ),
            )

            await db.execute(
                "UPDATE sessions SET provider = ?, mode = ?, updated_at = ? WHERE id = ?",
                (target_provider, mode, asst_ts, session_id),
            )
            await touch_topic_last_studied(db, session["topic_id"])
            await db.commit()
            await note_tutor_exposure(db, session["concept_id"])

            u_cur = await db.execute(
                "SELECT * FROM messages WHERE id = ?", (user_msg_id,)
            )
            a_cur = await db.execute(
                "SELECT * FROM messages WHERE id = ?", (asst_msg_id,)
            )
            user_msg = dict(await u_cur.fetchone())
            asst_msg = dict(await a_cur.fetchone())

            await safe_send(
                {
                    "type": "turn.complete",
                    "user_message": user_msg,
                    "assistant_message": asst_msg,
                    "handoff_occurred": handoff_occurred,
                }
            )
    except asyncio.CancelledError:
        return
    except Exception as exc:
        try:
            await safe_send({"type": "error", "detail": str(exc)})
        except Exception:
            pass


# Upper bound on uncommitted audio per socket (well over 10 minutes of WebM/Opus).
MAX_AUDIO_BUFFER_BYTES = 10 * 1024 * 1024


@router.websocket("/ws/voice/{session_id}")
async def ws_voice_session(websocket: WebSocket, session_id: str) -> None:
    await websocket.accept()

    async with open_db() as db:
        cur = await db.execute("SELECT 1 FROM sessions WHERE id = ?", (session_id,))
        exists = await cur.fetchone() is not None

    if not exists:
        await websocket.close(code=4404, reason="Session not found.")
        return

    audio_buffer = bytearray()
    active_turn_task: asyncio.Task[None] | None = None
    send_lock = asyncio.Lock()

    async def safe_send(message: dict[str, Any]) -> None:
        async with send_lock:
            await websocket.send_json(message)

    async def cancel_active_turn() -> None:
        nonlocal active_turn_task
        task = active_turn_task
        active_turn_task = None
        if task is not None and not task.done():
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
            except Exception:
                pass

    try:
        while True:
            frame = await websocket.receive()
            frame_type = frame.get("type")
            if frame_type == "websocket.disconnect":
                break

            raw_bytes = frame.get("bytes")
            if raw_bytes is not None:
                if len(audio_buffer) + len(raw_bytes) > MAX_AUDIO_BUFFER_BYTES:
                    audio_buffer.clear()
                    await safe_send(
                        {
                            "type": "error",
                            "detail": "Recording too long; audio discarded. Send audio.commit sooner.",
                        }
                    )
                    continue
                audio_buffer.extend(raw_bytes)
                continue

            raw_text = frame.get("text")
            if raw_text is None:
                continue

            try:
                payload = json.loads(raw_text)
            except json.JSONDecodeError:
                await safe_send({"type": "error", "detail": "Invalid JSON message."})
                continue

            if not isinstance(payload, dict):
                await safe_send({"type": "error", "detail": "Expected JSON object."})
                continue

            msg_type = str(payload.get("type") or "")
            if msg_type == "voice.barge_in":
                await cancel_active_turn()
                audio_buffer.clear()
                await safe_send({"type": "barge_in.ack"})
            elif msg_type == "audio.clear":
                audio_buffer.clear()
            elif msg_type == "ping":
                await safe_send({"type": "pong"})
            elif msg_type == "audio.commit":
                await cancel_active_turn()
                committed = bytes(audio_buffer)
                audio_buffer.clear()
                active_turn_task = asyncio.create_task(
                    _run_spoken_turn(
                        session_id=session_id,
                        committed_audio=committed,
                        payload=payload,
                        safe_send=safe_send,
                    )
                )
            else:
                await safe_send(
                    {
                        "type": "error",
                        "detail": f"Unsupported voice message type: {msg_type}",
                    }
                )
    except WebSocketDisconnect:
        pass
    finally:
        await cancel_active_turn()
