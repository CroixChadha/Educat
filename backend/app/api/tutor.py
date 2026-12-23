from __future__ import annotations

import json
import logging
from typing import Any, Sequence, get_args

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect

from app.api.attachments import (
    attachments_by_message,
    claim_attachments,
    load_turn_images,
    with_attachments,
)
from app.db.database import get_db, open_db
from app.db.helpers import (
    get_topic_summary,
    new_id,
    row_to_editor_comment,
    row_to_misconception,
    touch_topic_last_studied,
    utc_now_iso,
)
from app.editor.live_context import live_editor_store, parse_editor_directives
from app.engine.mastery import note_tutor_exposure
from app.engine.pedagogy import build_handoff_brief, build_tutor_system_prompt
from app.models.schemas import (
    ContextEstimate,
    MessageCreate,
    MessageOut,
    MessageTurnResponse,
    SessionCreate,
    SessionOut,
    SessionUpdate,
    TutorMode,
)
from app.providers.base import DEFAULT_HISTORY_DEPTH, ProviderError, TurnContext
from app.providers.registry import (
    get_provider,
    get_routing_settings,
    get_task_provider_id,
    list_providers_payload,
)
from app.workspaces.manager import workspace_manager

router = APIRouter(tags=["tutor"])
logger = logging.getLogger(__name__)
_TUTOR_MODES = frozenset(get_args(TutorMode))

# Phase 3 (1.3) context limits. High-context mode lifts the per-message caps and adds
# notes and lab files, bounded so one turn can't grow without limit.
_TEXT_HISTORY_CHAR_CAP = 400  # per message, when history is pasted into the prompt as text
_CHAT_HISTORY_CHAR_CAP = 4000  # per message, when sent as structured chat messages
_HIGH_CONTEXT_FILE_CHAR_CAP = 40_000  # per lab file
_HIGH_CONTEXT_TOTAL_CHAR_CAP = 400_000  # notes + lab files together (~100k tokens)

_DIAGRAM_RULE = (
    "Formatting: when an idea is spatial or stateful (memory layout, event loop, state "
    "machine, data flow, graph traversal, request lifecycle), include ONE small Mermaid "
    "diagram in a ```mermaid fenced block (flowchart, sequenceDiagram, stateDiagram-v2 or "
    "classDiagram). Keep it under 15 nodes and valid Mermaid syntax. Skip diagrams otherwise."
)


def estimate_tokens(text: str) -> int:
    """Rough token estimate (about 4 characters per token for English and code)."""
    return (len(text) + 3) // 4


def _vision_provider_names() -> list[str]:
    return [
        str(p["name"])
        for p in list_providers_payload()["providers"]
        if p.get("supports_vision") and p.get("available") and p.get("id") != "mock"
    ]


async def _high_context_block(
    db: aiosqlite.Connection,
    *,
    topic_id: str,
    active_exercise: dict[str, Any] | None,
) -> tuple[str, int, int]:
    """Return (prompt block, notes included, lab files included) for high-context mode."""
    budget = _HIGH_CONTEXT_TOTAL_CHAR_CAP
    sections: list[str] = []
    notes_included = 0
    files_included = 0

    n_cur = await db.execute(
        "SELECT title, markdown_body FROM notes WHERE topic_id = ? ORDER BY updated_at DESC",
        (topic_id,),
    )
    for row in await n_cur.fetchall():
        body = str(row["markdown_body"] or "").strip()
        if not body:
            continue
        chunk = f"### Note: {row['title']}\n{body}"
        if len(chunk) > budget:
            break
        sections.append(chunk)
        budget -= len(chunk)
        notes_included += 1

    workspace_path = (active_exercise or {}).get("workspace_path")
    if workspace_path:
        for f in workspace_manager.list_files(workspace_path):
            content = str(f.get("content") or "")
            if len(content) > _HIGH_CONTEXT_FILE_CHAR_CAP:
                content = content[:_HIGH_CONTEXT_FILE_CHAR_CAP] + "\n... [truncated]"
            tag = " (read-only test file)" if f.get("read_only") else ""
            chunk = f"### Lab file: {f.get('path')}{tag}\n```\n{content}\n```"
            if len(chunk) > budget:
                break
            sections.append(chunk)
            budget -= len(chunk)
            files_included += 1

    if not sections:
        return "", 0, 0
    block = (
        "=== HIGH-CONTEXT MODE: the learner's notes for this topic and the current lab files ===\n"
        + "\n\n".join(sections)
        + "\n=== END HIGH-CONTEXT ==="
    )
    return block, notes_included, files_included


async def _load_turn_context(
    db: aiosqlite.Connection,
    *,
    session: dict[str, Any],
    user_content: str,
    mode: str,
    target_provider: str,
    hint_level: int | None,
    editor_context_id: str | None = None,
    attachment_ids: Sequence[str] = (),
    include_diagram_rule: bool = True,
) -> tuple[TurnContext, bool, str | None, str | None]:
    provider = get_provider(target_provider)
    images = await load_turn_images(db, session["id"], attachment_ids)
    if images and not provider.supports_vision:
        options = _vision_provider_names()
        suggestion = f" Switch to a vision model: {', '.join(options)}." if options else (
            " Mark a vision-capable endpoint with 'Supports images' in Settings."
        )
        raise HTTPException(
            status_code=400,
            detail=f"{provider.name} can't read images.{suggestion}",
        )

    high_context = bool(session.get("high_context"))
    history_depth = int(provider.history_depth or DEFAULT_HISTORY_DEPTH)

    topic_summary = await get_topic_summary(db, session["topic_id"])
    if topic_summary is None:
        raise HTTPException(status_code=404, detail="Topic for session not found.")

    active_concept = None
    if session.get("concept_id"):
        c_cur = await db.execute(
            "SELECT * FROM concepts WHERE id = ?", (session["concept_id"],)
        )
        c_row = await c_cur.fetchone()
        active_concept = dict(c_row) if c_row else None

    m_cur = await db.execute(
        """
        SELECT * FROM misconceptions
        WHERE topic_id = ? AND resolved = 0
        ORDER BY created_at DESC
        LIMIT 5
        """,
        (session["topic_id"],),
    )
    unresolved = [row_to_misconception(r) for r in await m_cur.fetchall()]

    active_exercise = None
    if session.get("concept_id"):
        e_cur = await db.execute(
            """
            SELECT * FROM exercises
            WHERE concept_id = ?
            ORDER BY updated_at DESC
            LIMIT 1
            """,
            (session["concept_id"],),
        )
        e_row = await e_cur.fetchone()
        active_exercise = dict(e_row) if e_row else None
    else:
        e_cur = await db.execute(
            """
            SELECT * FROM exercises
            WHERE topic_id = ?
            ORDER BY updated_at DESC
            LIMIT 1
            """,
            (session["topic_id"],),
        )
        e_row = await e_cur.fetchone()
        active_exercise = dict(e_row) if e_row else None

    if high_context:
        msg_cur = await db.execute(
            "SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC, rowid ASC",
            (session["id"],),
        )
        recent_messages = [dict(r) for r in await msg_cur.fetchall()]
    else:
        msg_cur = await db.execute(
            """
            SELECT * FROM messages
            WHERE session_id = ?
            ORDER BY created_at DESC, rowid DESC
            LIMIT ?
            """,
            (session["id"], history_depth),
        )
        recent_messages = [dict(r) for r in reversed(await msg_cur.fetchall())]

    # Earlier images are not re-sent; the model sees a marker in their place.
    past_attachments = await attachments_by_message(db, (str(m["id"]) for m in recent_messages))
    for m in recent_messages:
        names = [a["file_name"] for a in past_attachments.get(str(m["id"]), [])]
        if names:
            m["content"] = f"{m['content']}\n[image attached earlier: {', '.join(names)}]"

    previous_provider = str(session["provider"]).strip().lower()
    handoff_occurred = previous_provider != target_provider
    from_provider = previous_provider if handoff_occurred else None
    to_provider = target_provider if handoff_occurred else None

    handoff_brief = None
    if handoff_occurred:
        handoff_brief = build_handoff_brief(
            from_provider=previous_provider,
            to_provider=target_provider,
            topic=topic_summary,
            mastery_percent=float(topic_summary["mastery_percent"]),
            active_concept=active_concept,
            mode=mode,
            unresolved_misconceptions=unresolved,
            active_exercise=active_exercise,
            recent_messages=recent_messages,
        )

    system_prompt = build_tutor_system_prompt(
        mode=mode,
        topic=topic_summary,
        concept=active_concept,
        unresolved_misconceptions=unresolved,
        active_exercise=active_exercise,
        handoff_brief=handoff_brief,
    )
    if include_diagram_rule:
        system_prompt = f"{system_prompt}\n\n{_DIAGRAM_RULE}"

    notes_included = 0
    lab_files_included = 0
    if high_context:
        block, notes_included, lab_files_included = await _high_context_block(
            db, topic_id=session["topic_id"], active_exercise=active_exercise
        )
        if block:
            system_prompt = f"{system_prompt}\n\n{block}"

    editor_snapshot = None
    if editor_context_id:
        editor_snapshot = live_editor_store.get_context(editor_context_id)
        live_ctx_block = live_editor_store.format_for_prompt(editor_context_id)
        if live_ctx_block:
            system_prompt = f"{system_prompt}\n\n{live_ctx_block}"

    # Recent conversation, unless the handoff brief already carries it. Providers that take
    # chat messages (OpenAI-compatible endpoints) get real turns; CLI providers get text.
    prompt_body = user_content.strip()
    structured_history: list[dict[str, str]] = []
    if recent_messages and not handoff_occurred:
        if provider.structured_history:
            cap = None if high_context else _CHAT_HISTORY_CHAR_CAP
            structured_history = [
                {
                    "role": str(m["role"]),
                    "content": str(m["content"]) if cap is None else str(m["content"])[:cap],
                }
                for m in recent_messages
            ]
        else:
            cap = None if high_context else _TEXT_HISTORY_CHAR_CAP
            history_lines = [
                f"[{m['role']}]: {m['content'] if cap is None else m['content'][:cap]}"
                for m in recent_messages
            ]
            prompt_body = (
                "Recent session history:\n"
                + "\n".join(history_lines)
                + f"\n\nLearner message:\n{user_content.strip()}"
            )

    metadata: dict[str, Any] = {
        "topic_title": topic_summary["title"],
        "concept_title": active_concept["title"] if active_concept else topic_summary["title"],
        "exercise_title": active_exercise["title"] if active_exercise else "",
        "language": active_exercise["language"] if active_exercise else "python",
        "context_stats": {
            "high_context": high_context,
            "history_depth": None if high_context else history_depth,
            "history_messages": len(recent_messages),
            "notes_included": notes_included,
            "lab_files_included": lab_files_included,
        },
    }
    if structured_history:
        metadata["history"] = structured_history
    if editor_context_id:
        metadata["editor_context_id"] = editor_context_id
        if editor_snapshot is not None:
            metadata["editor_file_path"] = editor_snapshot.file_path
            metadata["editor_cursor_line"] = editor_snapshot.cursor_line
            metadata["editor_selection"] = editor_snapshot.selection

    turn_ctx = TurnContext(
        prompt=prompt_body,
        system_prompt=system_prompt,
        mode=mode,
        workspace_path=active_exercise["workspace_path"] if active_exercise else None,
        read_only=(mode == "lab_coach"),
        hint_level=hint_level,
        metadata=metadata,
        images=images,
    )
    return turn_ctx, handoff_occurred, from_provider, to_provider


async def _apply_editor_directives(
    db: aiosqlite.Connection,
    *,
    editor_context_id: str | None,
    raw_text: str,
) -> str:
    if not editor_context_id:
        return raw_text

    clean_text, directives = parse_editor_directives(raw_text)
    if not directives:
        return clean_text or raw_text.strip()

    snapshot = live_editor_store.get_context(editor_context_id)
    default_file_path = (
        snapshot.file_path if (snapshot and snapshot.file_path) else "solution.py"
    )

    rc_cur = await db.execute(
        "SELECT 1 FROM review_challenges WHERE id = ?", (editor_context_id,)
    )
    context_type = "review" if await rc_cur.fetchone() is not None else "lab"

    for directive in directives:
        dtype = directive.get("type")
        if dtype == "editor.highlight_range":
            await live_editor_store.push_highlight(
                editor_context_id,
                start_line=int(directive["start_line"]),
                end_line=int(directive["end_line"]),
                severity=str(directive.get("severity", "info")),
                label=str(directive.get("label", "")),
                file_path=default_file_path,
            )
        elif dtype == "editor.reveal_line":
            await live_editor_store.push_reveal_line(
                editor_context_id,
                line=int(directive["line"]),
                file_path=default_file_path,
            )
        elif dtype == "comment":
            comment_id = new_id()
            now = utc_now_iso()
            line = max(1, int(directive["line"]))
            category = str(directive.get("category") or "feedback")
            body = str(directive.get("body") or "").strip()
            if not body:
                continue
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
            c_cur = await db.execute(
                "SELECT * FROM editor_comments WHERE id = ?", (comment_id,)
            )
            comment_dict = row_to_editor_comment(await c_cur.fetchone())
            await live_editor_store.push_inline_comment(editor_context_id, comment_dict)

    return clean_text or raw_text.strip()


@router.get("/api/topics/{topic_id}/sessions", response_model=list[SessionOut])
async def list_topic_sessions(
    topic_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> list[SessionOut]:
    t_cur = await db.execute("SELECT 1 FROM topics WHERE id = ?", (topic_id,))
    if await t_cur.fetchone() is None:
        raise HTTPException(status_code=404, detail="Topic not found.")
    cur = await db.execute(
        "SELECT * FROM sessions WHERE topic_id = ? ORDER BY updated_at DESC",
        (topic_id,),
    )
    return [SessionOut(**dict(r)) for r in await cur.fetchall()]


@router.post("/api/sessions", response_model=SessionOut)
async def create_session(
    payload: SessionCreate,
    db: aiosqlite.Connection = Depends(get_db),
) -> SessionOut:
    t_cur = await db.execute("SELECT * FROM topics WHERE id = ?", (payload.topic_id,))
    topic = await t_cur.fetchone()
    if topic is None:
        raise HTTPException(status_code=404, detail="Topic not found.")

    if payload.concept_id is not None:
        c_cur = await db.execute(
            "SELECT 1 FROM concepts WHERE id = ? AND topic_id = ?",
            (payload.concept_id, payload.topic_id),
        )
        if await c_cur.fetchone() is None:
            raise HTTPException(status_code=404, detail="Concept not found in topic.")

    session_id = new_id()
    now = utc_now_iso()
    provider_name = (
        payload.provider
        or get_routing_settings().get("tutor_provider")
        or topic["provider"]
        or get_task_provider_id("tutor")
    ).strip().lower()

    await db.execute(
        """
        INSERT INTO sessions (id, topic_id, concept_id, provider, mode, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (session_id, payload.topic_id, payload.concept_id, provider_name, payload.mode, now, now),
    )
    await touch_topic_last_studied(db, payload.topic_id)
    await db.commit()

    cur = await db.execute("SELECT * FROM sessions WHERE id = ?", (session_id,))
    return SessionOut(**dict(await cur.fetchone()))


@router.get("/api/sessions/{session_id}/messages", response_model=list[MessageOut])
async def list_session_messages(
    session_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> list[MessageOut]:
    s_cur = await db.execute("SELECT 1 FROM sessions WHERE id = ?", (session_id,))
    if await s_cur.fetchone() is None:
        raise HTTPException(status_code=404, detail="Session not found.")
    cur = await db.execute(
        "SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC, rowid ASC",
        (session_id,),
    )
    rows = [dict(r) for r in await cur.fetchall()]
    return [MessageOut(**m) for m in await with_attachments(db, rows)]


@router.patch("/api/sessions/{session_id}", response_model=SessionOut)
async def update_session(
    session_id: str,
    payload: SessionUpdate,
    db: aiosqlite.Connection = Depends(get_db),
) -> SessionOut:
    cur = await db.execute("SELECT * FROM sessions WHERE id = ?", (session_id,))
    if await cur.fetchone() is None:
        raise HTTPException(status_code=404, detail="Session not found.")
    if payload.high_context is not None:
        await db.execute(
            "UPDATE sessions SET high_context = ?, updated_at = ? WHERE id = ?",
            (1 if payload.high_context else 0, utc_now_iso(), session_id),
        )
        await db.commit()
    cur = await db.execute("SELECT * FROM sessions WHERE id = ?", (session_id,))
    return SessionOut(**dict(await cur.fetchone()))


@router.get("/api/sessions/{session_id}/context-estimate", response_model=ContextEstimate)
async def estimate_session_context(
    session_id: str,
    provider: str | None = None,
    mode: str | None = None,
    db: aiosqlite.Connection = Depends(get_db),
) -> ContextEstimate:
    """Estimate how many tokens the next turn will send (before the learner's new message)."""
    cur = await db.execute("SELECT * FROM sessions WHERE id = ?", (session_id,))
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Session not found.")
    session = dict(row)
    target_provider = (provider or session["provider"] or get_task_provider_id("tutor")).strip().lower()
    turn_mode = mode if mode in _TUTOR_MODES else session["mode"]
    turn_ctx, _, _, _ = await _load_turn_context(
        db,
        session=session,
        user_content="",
        mode=turn_mode,
        target_provider=target_provider,
        hint_level=None,
    )
    history_text = "".join(str(h.get("content", "")) for h in turn_ctx.metadata.get("history", []))
    stats = turn_ctx.metadata.get("context_stats", {})
    return ContextEstimate(
        provider=target_provider,
        high_context=bool(stats.get("high_context")),
        history_depth=stats.get("history_depth"),
        history_messages=int(stats.get("history_messages", 0)),
        notes_included=int(stats.get("notes_included", 0)),
        lab_files_included=int(stats.get("lab_files_included", 0)),
        estimated_tokens=estimate_tokens(turn_ctx.system_prompt + turn_ctx.prompt + history_text),
    )


@router.post("/api/sessions/{session_id}/messages", response_model=MessageTurnResponse)
async def post_session_message(
    session_id: str,
    payload: MessageCreate,
    db: aiosqlite.Connection = Depends(get_db),
) -> MessageTurnResponse:
    s_cur = await db.execute("SELECT * FROM sessions WHERE id = ?", (session_id,))
    s_row = await s_cur.fetchone()
    if s_row is None:
        raise HTTPException(status_code=404, detail="Session not found.")
    session = dict(s_row)

    mode = payload.mode or session["mode"]
    target_provider = (
        payload.provider
        or session["provider"]
        or get_task_provider_id("tutor")
    ).strip().lower()

    turn_ctx, handoff_occurred, from_provider, to_provider = await _load_turn_context(
        db,
        session=session,
        user_content=payload.content,
        mode=mode,
        target_provider=target_provider,
        hint_level=payload.hint_level,
        editor_context_id=payload.editor_context_id,
        attachment_ids=payload.attachments,
    )

    provider = get_provider(target_provider)
    try:
        raw_assistant_text = await provider.complete_turn(turn_ctx)
    except ProviderError as exc:
        status_code = 429 if exc.rate_limited else 503
        raise HTTPException(status_code=status_code, detail=exc.message) from exc

    assistant_text = await _apply_editor_directives(
        db,
        editor_context_id=payload.editor_context_id,
        raw_text=raw_assistant_text,
    )

    user_msg_id = new_id()
    user_ts = utc_now_iso()
    await db.execute(
        """
        INSERT INTO messages (id, session_id, role, content, mode, provider, hint_level, created_at)
        VALUES (?, ?, 'user', ?, ?, ?, ?, ?)
        """,
        (user_msg_id, session_id, payload.content.strip(), mode, target_provider, payload.hint_level, user_ts),
    )
    await claim_attachments(db, payload.attachments, user_msg_id)

    asst_msg_id = new_id()
    asst_ts = utc_now_iso()
    await db.execute(
        """
        INSERT INTO messages (id, session_id, role, content, mode, provider, hint_level, created_at)
        VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?)
        """,
        (asst_msg_id, session_id, assistant_text, mode, target_provider, payload.hint_level, asst_ts),
    )

    await db.execute(
        "UPDATE sessions SET provider = ?, mode = ?, updated_at = ? WHERE id = ?",
        (target_provider, mode, asst_ts, session_id),
    )
    await touch_topic_last_studied(db, session["topic_id"])
    await db.commit()
    await note_tutor_exposure(db, session.get("concept_id"))

    u_cur = await db.execute("SELECT * FROM messages WHERE id = ?", (user_msg_id,))
    a_cur = await db.execute("SELECT * FROM messages WHERE id = ?", (asst_msg_id,))
    user_dict, asst_dict = await with_attachments(
        db, [dict(await u_cur.fetchone()), dict(await a_cur.fetchone())]
    )
    user_msg = MessageOut(**user_dict)
    asst_msg = MessageOut(**asst_dict)

    return MessageTurnResponse(
        user_message=user_msg,
        assistant_message=asst_msg,
        handoff_occurred=handoff_occurred,
        from_provider=from_provider,
        to_provider=to_provider,
    )


@router.websocket("/ws/sessions/{session_id}")
async def ws_tutor_session(websocket: WebSocket, session_id: str) -> None:
    await websocket.accept()
    try:
        while True:
            try:
                raw = await websocket.receive_text()
                data = json.loads(raw)
            except (KeyError, json.JSONDecodeError):  # KeyError: a binary frame
                await websocket.send_json(
                    {"type": "error", "detail": "Invalid JSON message.", "rate_limited": False}
                )
                continue
            # One bad message must not close the socket: report it and keep going.
            try:
                await _handle_tutor_ws_message(websocket, session_id, data)
            except WebSocketDisconnect:
                raise
            except HTTPException as exc:
                await websocket.send_json(
                    {"type": "error", "detail": str(exc.detail), "rate_limited": False}
                )
            except ProviderError as exc:
                await websocket.send_json(
                    {"type": "error", "detail": exc.message, "rate_limited": exc.rate_limited}
                )
            except Exception:
                logger.exception("Tutor WebSocket turn failed (session %s)", session_id)
                await websocket.send_json(
                    {"type": "error", "detail": "The tutor turn failed unexpectedly.", "rate_limited": False}
                )
    except WebSocketDisconnect:
        return


async def _handle_tutor_ws_message(
    websocket: WebSocket, session_id: str, data: Any
) -> None:
    if not isinstance(data, dict) or data.get("type") != "message":
        await websocket.send_json(
            {"type": "error", "detail": "Unsupported message type.", "rate_limited": False}
        )
        return

    content = str(data.get("content") or "").strip()
    if not content:
        await websocket.send_json(
            {"type": "error", "detail": "Message content cannot be empty.", "rate_limited": False}
        )
        return

    async with open_db() as db:
        s_cur = await db.execute("SELECT * FROM sessions WHERE id = ?", (session_id,))
        s_row = await s_cur.fetchone()
        if s_row is None:
            await websocket.send_json(
                {"type": "error", "detail": "Session not found.", "rate_limited": False}
            )
            return
        session = dict(s_row)

        mode = str(data.get("mode") or session["mode"])
        if mode not in _TUTOR_MODES:
            await websocket.send_json(
                {"type": "error", "detail": f"Unknown tutor mode: {mode}", "rate_limited": False}
            )
            return
        target_provider = str(
            data.get("provider")
            or session["provider"]
            or get_task_provider_id("tutor")
        ).strip().lower()
        raw_hint = data.get("hint_level")
        try:
            hint_level = int(raw_hint) if raw_hint is not None else None
        except (TypeError, ValueError):
            hint_level = 0
        if hint_level is not None and not 1 <= hint_level <= 4:
            await websocket.send_json(
                {"type": "error", "detail": "hint_level must be 1 to 4.", "rate_limited": False}
            )
            return
        raw_editor_ctx = data.get("editor_context_id")
        editor_context_id = (
            str(raw_editor_ctx).strip() if raw_editor_ctx else None
        )
        raw_attachments = data.get("attachments") or []
        if not isinstance(raw_attachments, list):
            await websocket.send_json(
                {"type": "error", "detail": "attachments must be a list of ids.", "rate_limited": False}
            )
            return
        attachment_ids = [str(a) for a in raw_attachments if a]

        turn_ctx, handoff_occurred, from_provider, to_provider = await _load_turn_context(
            db,
            session=session,
            user_content=content,
            mode=mode,
            target_provider=target_provider,
            hint_level=hint_level,
            editor_context_id=editor_context_id,
            attachment_ids=attachment_ids,
        )

        if handoff_occurred:
            await websocket.send_json(
                {
                    "type": "handoff",
                    "from_provider": from_provider,
                    "to_provider": to_provider,
                }
            )

        provider = get_provider(target_provider)
        chunks: list[str] = []
        try:
            async for event in provider.stream_turn(turn_ctx):
                if event.type == "status":
                    await websocket.send_json(
                        {"type": "status", "detail": event.detail}
                    )
                elif event.type == "delta" and event.content:
                    chunks.append(event.content)
                    await websocket.send_json(
                        {"type": "delta", "content": event.content}
                    )
                elif event.type == "error":
                    raise ProviderError(
                        event.detail or "Provider error",
                        rate_limited=event.rate_limited,
                    )
        except ProviderError as exc:
            await websocket.send_json(
                {
                    "type": "error",
                    "detail": exc.message,
                    "rate_limited": exc.rate_limited,
                }
            )
            return

        raw_assistant_text = "".join(chunks).strip()
        assistant_text = await _apply_editor_directives(
            db,
            editor_context_id=editor_context_id,
            raw_text=raw_assistant_text,
        )
        user_msg_id = new_id()
        user_ts = utc_now_iso()
        await db.execute(
            """
            INSERT INTO messages (id, session_id, role, content, mode, provider, hint_level, created_at)
            VALUES (?, ?, 'user', ?, ?, ?, ?, ?)
            """,
            (user_msg_id, session_id, content, mode, target_provider, hint_level, user_ts),
        )
        await claim_attachments(db, attachment_ids, user_msg_id)
        asst_msg_id = new_id()
        asst_ts = utc_now_iso()
        await db.execute(
            """
            INSERT INTO messages (id, session_id, role, content, mode, provider, hint_level, created_at)
            VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?)
            """,
            (asst_msg_id, session_id, assistant_text, mode, target_provider, hint_level, asst_ts),
        )
        await db.execute(
            "UPDATE sessions SET provider = ?, mode = ?, updated_at = ? WHERE id = ?",
            (target_provider, mode, asst_ts, session_id),
        )
        await touch_topic_last_studied(db, session["topic_id"])
        await db.commit()
        await note_tutor_exposure(db, session.get("concept_id"))

        u_cur = await db.execute("SELECT * FROM messages WHERE id = ?", (user_msg_id,))
        a_cur = await db.execute("SELECT * FROM messages WHERE id = ?", (asst_msg_id,))
        user_msg, asst_msg = await with_attachments(
            db, [dict(await u_cur.fetchone()), dict(await a_cur.fetchone())]
        )

        await websocket.send_json(
            {
                "type": "complete",
                "user_message": user_msg,
                "assistant_message": asst_msg,
                "handoff_occurred": handoff_occurred,
            }
        )

