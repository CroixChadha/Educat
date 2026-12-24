from __future__ import annotations

from typing import Any

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect

from app.db.database import get_db
from app.db.helpers import new_id, row_to_editor_comment, utc_now_iso
from app.editor.live_context import live_editor_store, parse_editor_directives
from app.models.schemas import (
    CommentContextType,
    DeleteResponse,
    EditorComment,
    EditorCommentCreate,
    EditorCommentCreateResponse,
    EditorCommentUpdate,
)
from app.providers.base import ProviderError, TurnContext
from app.providers.registry import get_task_provider_id, get_provider

router = APIRouter(tags=["comments"])


def _build_inline_comment_prompts(
    *,
    payload: EditorCommentCreate,
    start_line: int,
    end_line: int,
) -> tuple[str, str]:
    live_ctx = live_editor_store.format_for_prompt(payload.context_id)
    system_parts = [
        "You are a concise, pedagogical pair-programming and code-review coach replying to an inline PR/editor comment.",
        "Guide the learner clearly toward the underlying invariant, edge case, or design trade-off without dumping a full rewrite.",
        "You may include inline editor directives in your reply (stripped before display):",
        "  [[HIGHLIGHT:<start>-<end>:<severity>:<reason>]] (severity: info|warning|error|success)",
        "  [[REVEAL:<line>]]",
    ]
    if live_ctx:
        system_parts.append("")
        system_parts.append(live_ctx)
    system_prompt = "\n".join(system_parts)

    line_label = f"{start_line}" if start_line == end_line else f"{start_line}-{end_line}"
    user_parts = [
        f"Context Type: {payload.context_type}",
        f"File: {payload.file_path}",
        f"Lines: {line_label}",
        f"Comment Category: {payload.category}",
        f"Learner Question: {payload.body.strip()}",
    ]
    if payload.code_snippet:
        user_parts.append(f"Code Snippet:\n```\n{payload.code_snippet[:2000]}\n```")
    user_prompt = "\n".join(user_parts)
    return system_prompt, user_prompt


@router.get("/api/comments", response_model=list[EditorComment])
async def list_comments(
    context_type: CommentContextType | None = Query(default=None),
    context_id: str | None = Query(default=None),
    db: aiosqlite.Connection = Depends(get_db),
) -> list[EditorComment]:
    clauses: list[str] = []
    params: list[Any] = []
    if context_type is not None:
        clauses.append("context_type = ?")
        params.append(context_type)
    if context_id is not None:
        clauses.append("context_id = ?")
        params.append(context_id)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    cur = await db.execute(
        f"""
        SELECT * FROM editor_comments
        {where_sql}
        ORDER BY start_line ASC, created_at ASC, rowid ASC
        """,
        tuple(params),
    )
    rows = await cur.fetchall()
    return [EditorComment(**row_to_editor_comment(r)) for r in rows]


@router.post("/api/comments", response_model=EditorCommentCreateResponse, status_code=201)
async def create_comment(
    payload: EditorCommentCreate,
    db: aiosqlite.Connection = Depends(get_db),
) -> EditorCommentCreateResponse:
    start_line = max(1, int(payload.start_line))
    end_line = max(start_line, int(payload.end_line))
    comment_id = new_id()
    now = utc_now_iso()

    if payload.ask_agent:
        target_provider = get_task_provider_id("tutor", payload.provider)
        provider = get_provider(target_provider)
        system_prompt, user_prompt = _build_inline_comment_prompts(
            payload=payload,
            start_line=start_line,
            end_line=end_line,
        )
        turn_ctx = TurnContext(
            prompt=user_prompt,
            system_prompt=system_prompt,
            mode="lab_coach",
            read_only=True,
            metadata={
                "task": "inline_comment",
                "context_type": payload.context_type,
                "context_id": payload.context_id,
                "file_path": payload.file_path,
                "start_line": start_line,
                "end_line": end_line,
                "code_snippet": payload.code_snippet or "",
            },
        )
        try:
            raw_reply = await provider.complete_turn(turn_ctx)
        except ProviderError as exc:
            status_code = 429 if exc.rate_limited else 503
            raise HTTPException(status_code=status_code, detail=exc.message) from exc

        if not raw_reply.strip():
            raise HTTPException(502, "Empty agent response. The comment was not saved.")
        clean_reply, directives = parse_editor_directives(raw_reply)
        final_body = clean_reply or raw_reply.strip() or "Check the invariants and boundary inputs on this line range."

    await db.execute(
        """
        INSERT INTO editor_comments (
            id, context_type, context_id, file_path, start_line, end_line,
            author, category, body, resolved, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
        """,
        (
            comment_id,
            payload.context_type,
            payload.context_id.strip(),
            payload.file_path.strip(),
            start_line,
            end_line,
            payload.author,
            payload.category.strip() or "question",
            payload.body.strip(),
            now,
        ),
    )
    await db.commit()

    cur = await db.execute("SELECT * FROM editor_comments WHERE id = ?", (comment_id,))
    comment_dict = row_to_editor_comment(await cur.fetchone())
    comment = EditorComment(**comment_dict)

    await live_editor_store.push_inline_comment(payload.context_id, comment_dict)

    agent_reply: EditorComment | None = None
    if payload.ask_agent:
        for directive in directives:
            dtype = directive.get("type")
            if dtype == "editor.highlight_range":
                await live_editor_store.push_highlight(
                    payload.context_id,
                    start_line=int(directive["start_line"]),
                    end_line=int(directive["end_line"]),
                    severity=str(directive.get("severity", "info")),
                    label=str(directive.get("label", "")),
                    file_path=payload.file_path,
                )
            elif dtype == "editor.reveal_line":
                await live_editor_store.push_reveal_line(
                    payload.context_id,
                    line=int(directive["line"]),
                    file_path=payload.file_path,
                )

        reply_id = new_id()
        reply_ts = utc_now_iso()
        await db.execute(
            """
            INSERT INTO editor_comments (
                id, context_type, context_id, file_path, start_line, end_line,
                author, category, body, resolved, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, 'agent', 'feedback', ?, 0, ?)
            """,
            (
                reply_id,
                payload.context_type,
                payload.context_id.strip(),
                payload.file_path.strip(),
                start_line,
                end_line,
                final_body,
                reply_ts,
            ),
        )
        await db.commit()

        r_cur = await db.execute("SELECT * FROM editor_comments WHERE id = ?", (reply_id,))
        reply_dict = row_to_editor_comment(await r_cur.fetchone())
        agent_reply = EditorComment(**reply_dict)
        await live_editor_store.push_inline_comment(payload.context_id, reply_dict)

    return EditorCommentCreateResponse(comment=comment, agent_reply=agent_reply)


@router.patch("/api/comments/{comment_id}", response_model=EditorComment)
async def update_comment(
    comment_id: str,
    payload: EditorCommentUpdate,
    db: aiosqlite.Connection = Depends(get_db),
) -> EditorComment:
    cur = await db.execute("SELECT * FROM editor_comments WHERE id = ?", (comment_id,))
    existing = await cur.fetchone()
    if existing is None:
        raise HTTPException(status_code=404, detail="Comment not found.")

    new_body = payload.body.strip() if payload.body is not None else existing["body"]
    new_resolved = (
        (1 if payload.resolved else 0)
        if payload.resolved is not None
        else int(existing["resolved"])
    )
    new_category = (
        payload.category.strip()
        if payload.category is not None and payload.category.strip()
        else existing["category"]
    )

    await db.execute(
        """
        UPDATE editor_comments
        SET body = ?, resolved = ?, category = ?
        WHERE id = ?
        """,
        (new_body, new_resolved, new_category, comment_id),
    )
    await db.commit()

    u_cur = await db.execute("SELECT * FROM editor_comments WHERE id = ?", (comment_id,))
    return EditorComment(**row_to_editor_comment(await u_cur.fetchone()))


@router.delete("/api/comments/{comment_id}", response_model=DeleteResponse)
async def delete_comment(
    comment_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> DeleteResponse:
    cur = await db.execute("SELECT 1 FROM editor_comments WHERE id = ?", (comment_id,))
    if await cur.fetchone() is None:
        raise HTTPException(status_code=404, detail="Comment not found.")
    await db.execute("DELETE FROM editor_comments WHERE id = ?", (comment_id,))
    await db.commit()
    return DeleteResponse(deleted=True)


@router.websocket("/ws/editor/{context_id}")
async def ws_editor_context(websocket: WebSocket, context_id: str) -> None:
    await live_editor_store.connect(context_id, websocket)
    try:
        while True:
            data = await websocket.receive_json()
            if not isinstance(data, dict):
                continue
            msg_type = str(data.get("type") or "")
            if msg_type == "editor.context_update":
                await live_editor_store.update_context(context_id, data)
            elif msg_type == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        await live_editor_store.disconnect(context_id, websocket)
