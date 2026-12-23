from __future__ import annotations

import json
from typing import Any

try:
    from mcp.server.mcpserver import MCPServer as FastMCP
except ImportError:  # pragma: no cover - compatibility with mcp 1.x
    from mcp.server.fastmcp import FastMCP

from app.db.database import init_db, open_db
from app.db.helpers import (
    get_topic_detail,
    new_id,
    replace_topic_roadmap,
    row_to_editor_comment,
    row_to_exercise,
    row_to_misconception,
    touch_topic_last_studied,
    utc_now_iso,
)
from app.editor.live_context import live_editor_store
from app.engine.mastery import record_event, record_lab_run, set_level_by_hand
from app.engine.pedagogy import parse_and_validate_roadmap
from app.workspaces.manager import workspace_manager

mcp = FastMCP("learning-mcp")


@mcp.tool()
async def get_learner_context(
    topic_id: str,
    concept_id: str | None = None,
) -> dict[str, Any]:
    """Return topic mastery, concepts, unresolved misconceptions, and active exercises."""
    async with open_db() as db:
        detail = await get_topic_detail(db, topic_id)
        if detail is None:
            return {"error": f"Topic '{topic_id}' not found."}

        m_cur = await db.execute(
            """
            SELECT * FROM misconceptions
            WHERE topic_id = ? AND resolved = 0
            ORDER BY created_at DESC
            """,
            (topic_id,),
        )
        misconceptions = [row_to_misconception(r) for r in await m_cur.fetchall()]

        if concept_id:
            e_cur = await db.execute(
                "SELECT * FROM exercises WHERE topic_id = ? AND concept_id = ? ORDER BY updated_at DESC",
                (topic_id, concept_id),
            )
        else:
            e_cur = await db.execute(
                "SELECT * FROM exercises WHERE topic_id = ? ORDER BY updated_at DESC",
                (topic_id,),
            )
        exercises = [row_to_exercise(r) for r in await e_cur.fetchall()]

        active_concept = None
        if concept_id:
            active_concept = next((c for c in detail["concepts"] if c["id"] == concept_id), None)

        return {
            "topic": {
                "id": detail["id"],
                "title": detail["title"],
                "goal": detail["goal"],
                "mastery_percent": detail["mastery_percent"],
                "concept_count": detail["concept_count"],
                "mastered_count": detail["mastered_count"],
            },
            "active_concept": active_concept,
            "concepts": detail["concepts"],
            "unresolved_misconceptions": misconceptions,
            "exercises": exercises,
        }


@mcp.tool()
async def propose_roadmap(topic_id: str, roadmap_json: str) -> dict[str, Any]:
    """Validate and persist a prerequisite roadmap DAG for an existing topic."""
    async with open_db() as db:
        cur = await db.execute("SELECT * FROM topics WHERE id = ?", (topic_id,))
        topic = await cur.fetchone()
        if topic is None:
            return {"error": f"Topic '{topic_id}' not found."}

        roadmap = parse_and_validate_roadmap(roadmap_json, topic["title"], topic["goal"])
        detail = await replace_topic_roadmap(db, topic_id, roadmap)
        return detail


@mcp.tool()
async def update_mastery(
    concept_id: str,
    mastery_level: str,
    confidence_score: float | None = None,
) -> dict[str, Any]:
    """Set a concept's mastery_level (`unseen|exposed|practicing|mastered`) and optional confidence_score.

    This is recorded as a self-assessment, not as evidence: earned mastery comes from
    lab runs and checks.
    """
    valid_levels = {"unseen", "exposed", "practicing", "mastered"}
    if mastery_level not in valid_levels:
        return {"error": f"Invalid mastery_level '{mastery_level}'. Must be one of {sorted(valid_levels)}."}

    async with open_db() as db:
        cur = await db.execute("SELECT * FROM concepts WHERE id = ?", (concept_id,))
        row = await cur.fetchone()
        if row is None:
            return {"error": f"Concept '{concept_id}' not found."}

        new_conf = (
            max(0.0, min(1.0, float(confidence_score)))
            if confidence_score is not None
            else float(row["confidence_score"])
        )
        await set_level_by_hand(
            db, dict(row), level=mastery_level, confidence=new_conf, by="agent"
        )
        await touch_topic_last_studied(db, row["topic_id"])
        await db.commit()

        updated_cur = await db.execute("SELECT * FROM concepts WHERE id = ?", (concept_id,))
        updated = await updated_cur.fetchone()
        return dict(updated) if updated else {"error": "Concept disappeared after update."}


@mcp.tool()
async def log_misconception(
    topic_id: str,
    concept_id: str,
    description: str,
    resolution_note: str = "",
) -> dict[str, Any]:
    """Append a conceptual misunderstanding to the Misconception Ledger."""
    async with open_db() as db:
        cur = await db.execute(
            "SELECT id, topic_id FROM concepts WHERE id = ? AND topic_id = ?",
            (concept_id, topic_id),
        )
        concept = await cur.fetchone()
        if concept is None:
            return {"error": f"Concept '{concept_id}' not found in topic '{topic_id}'."}

        mid = new_id()
        now = utc_now_iso()
        await db.execute(
            """
            INSERT INTO misconceptions (
                id, topic_id, concept_id, description, resolved, resolution_note, created_at, resolved_at
            )
            VALUES (?, ?, ?, ?, 0, ?, ?, NULL)
            """,
            (mid, topic_id, concept_id, description.strip(), resolution_note.strip(), now),
        )
        await record_event(
            db,
            concept_id=concept_id,
            source="misconception_logged",
            outcome="negative",
            detail={"misconception_id": mid},
        )
        await touch_topic_last_studied(db, topic_id)
        await db.commit()

        m_cur = await db.execute("SELECT * FROM misconceptions WHERE id = ?", (mid,))
        row = await m_cur.fetchone()
        return row_to_misconception(row)


@mcp.tool()
async def scaffold_lab(concept_id: str, language: str = "python") -> dict[str, Any]:
    """Scaffold a live local hands-on coding exercise for a concept."""
    async with open_db() as db:
        cur = await db.execute(
            """
            SELECT c.*, t.slug AS topic_slug
            FROM concepts c
            JOIN topics t ON t.id = c.topic_id
            WHERE c.id = ?
            """,
            (concept_id,),
        )
        row = await cur.fetchone()
        if row is None:
            return {"error": f"Concept '{concept_id}' not found."}

        ex_id = new_id()
        scaffolded = workspace_manager.scaffold_exercise(
            topic_slug=row["topic_slug"],
            concept_title=row["title"],
            concept_summary=row["summary"],
            language=language,
            exercise_id=ex_id,
        )
        now = utc_now_iso()
        await db.execute(
            """
            INSERT INTO exercises (
                id, topic_id, concept_id, title, prompt, language,
                workspace_path, test_command, status, hints_used,
                last_run_output, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'not_started', 0, NULL, ?, ?)
            """,
            (
                ex_id,
                row["topic_id"],
                concept_id,
                scaffolded["title"],
                scaffolded["prompt"],
                scaffolded["language"],
                scaffolded["workspace_path"],
                scaffolded["test_command"],
                now,
                now,
            ),
        )
        await touch_topic_last_studied(db, row["topic_id"])
        await db.commit()

        ex_cur = await db.execute("SELECT * FROM exercises WHERE id = ?", (ex_id,))
        ex_row = await ex_cur.fetchone()
        return row_to_exercise(ex_row)


@mcp.tool()
async def run_lab_tests(exercise_id: str) -> dict[str, Any]:
    """Run an exercise's automated test suite and return structured pass/fail output."""
    async with open_db() as db:
        cur = await db.execute("SELECT * FROM exercises WHERE id = ?", (exercise_id,))
        ex = await cur.fetchone()
        if ex is None:
            return {"error": f"Exercise '{exercise_id}' not found."}

        result = await workspace_manager.run_tests(ex["workspace_path"], ex["language"])
        combined_output = "\n".join(
            part for part in (result["stdout"].strip(), result["stderr"].strip()) if part
        )
        new_status = "passed" if result["passed"] else "in_progress"
        now = utc_now_iso()

        await db.execute(
            """
            UPDATE exercises
            SET status = ?, last_run_output = ?, updated_at = ?
            WHERE id = ?
            """,
            (new_status, combined_output, now, exercise_id),
        )
        await record_lab_run(db, dict(ex), passed=bool(result["passed"]))
        if result["passed"]:
            await db.execute(
                "UPDATE exercises SET solution_unlocked = 1 WHERE id = ?", (exercise_id,)
            )
        await touch_topic_last_studied(db, ex["topic_id"])
        await db.commit()

        ex_cur = await db.execute("SELECT * FROM exercises WHERE id = ?", (exercise_id,))
        updated_ex = row_to_exercise(await ex_cur.fetchone())
        return {**result, "exercise": updated_ex}


@mcp.tool()
async def save_concept_note(
    concept_id: str,
    title: str,
    markdown_body: str,
) -> dict[str, Any]:
    """Upsert a learner note for a concept (automatically synced to SQLite FTS5)."""
    async with open_db() as db:
        cur = await db.execute("SELECT id, topic_id FROM concepts WHERE id = ?", (concept_id,))
        concept = await cur.fetchone()
        if concept is None:
            return {"error": f"Concept '{concept_id}' not found."}

        now = utc_now_iso()
        existing_cur = await db.execute(
            "SELECT id FROM notes WHERE concept_id = ?", (concept_id,)
        )
        existing = await existing_cur.fetchone()
        if existing:
            note_id = existing["id"]
            await db.execute(
                "UPDATE notes SET title = ?, markdown_body = ?, updated_at = ? WHERE id = ?",
                (title.strip(), markdown_body, now, note_id),
            )
        else:
            note_id = new_id()
            await db.execute(
                """
                INSERT INTO notes (id, topic_id, concept_id, title, markdown_body, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (note_id, concept["topic_id"], concept_id, title.strip(), markdown_body, now),
            )
        await touch_topic_last_studied(db, concept["topic_id"])
        await db.commit()

        n_cur = await db.execute("SELECT * FROM notes WHERE id = ?", (note_id,))
        return dict(await n_cur.fetchone())


@mcp.tool()
async def get_live_editor_context(context_id: str) -> dict[str, Any]:
    """Return the learner's latest live Monaco editor cursor, selection, and visible range."""
    snapshot = live_editor_store.get_context(context_id)
    if snapshot is None:
        return {
            "found": False,
            "context_id": context_id,
            "context": None,
        }
    return {
        "found": True,
        "context_id": context_id,
        "context": snapshot.to_dict(),
    }


@mcp.tool()
async def highlight_code(
    context_id: str,
    start_line: int,
    end_line: int,
    severity: str = "info",
    label: str = "",
) -> dict[str, Any]:
    """Push a live Monaco line-range highlight decoration to the learner's editor."""
    s_line = max(1, int(start_line))
    e_line = max(s_line, int(end_line))
    await live_editor_store.push_highlight(
        context_id,
        start_line=s_line,
        end_line=e_line,
        severity=severity,
        label=label,
    )
    return {
        "highlighted": True,
        "context_id": context_id,
        "start_line": s_line,
        "end_line": e_line,
        "severity": severity,
        "label": label,
    }


@mcp.tool()
async def post_inline_comment(
    context_id: str,
    file_path: str,
    line: int,
    body: str,
    category: str = "feedback",
) -> dict[str, Any]:
    """Persist and broadcast an agent inline PR/editor comment anchored to a specific line."""
    line_num = max(1, int(line))
    comment_id = new_id()
    now = utc_now_iso()
    async with open_db() as db:
        rc_cur = await db.execute(
            "SELECT 1 FROM review_challenges WHERE id = ?", (context_id,)
        )
        context_type = "review" if await rc_cur.fetchone() is not None else "lab"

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
                context_id.strip(),
                file_path.strip(),
                line_num,
                line_num,
                category.strip() or "feedback",
                body.strip(),
                now,
            ),
        )
        await db.commit()
        cur = await db.execute("SELECT * FROM editor_comments WHERE id = ?", (comment_id,))
        comment_dict = row_to_editor_comment(await cur.fetchone())

    await live_editor_store.push_inline_comment(context_id, comment_dict)
    return comment_dict


async def _ensure_initialized() -> None:
    await init_db()


if __name__ == "__main__":
    import asyncio

    asyncio.run(_ensure_initialized())
    mcp.run(transport="stdio")
