from __future__ import annotations

import shutil
from pathlib import Path

from fastapi import APIRouter, Body, Depends, HTTPException, status
import aiosqlite

from app.api.attachments import remove_session_attachment_dirs
from app.api.lab_jobs import topic_has_running_job
from app.config import get_workspaces_dir
from app.db.database import get_db
from app.db.helpers import (
    get_topic_detail,
    get_topic_summary,
    list_topic_summaries,
    new_id,
    RoadmapConflict,
    initialize_topic_roadmap,
    slugify,
    touch_topic_last_studied,
    unique_topic_slug,
    utc_now_iso,
)
from app.engine.mastery import load_freshness, set_level_by_hand
from app.engine.roadmaps import generate_roadmap
from app.export.markdown import export_topic_to_markdown
from app.models.schemas import (
    ConceptOut,
    ConceptUpdate,
    ExportResponse,
    TopicCreate,
    TopicDeleteResponse,
    TopicDetail,
    TopicRegenerateRequest,
    TopicSummary,
)
from app.providers.registry import get_task_provider_id
from app.reminders.scheduler import event_broadcaster

router = APIRouter(prefix="/api", tags=["topics"])


@router.get("/topics", response_model=list[TopicSummary])
async def list_topics(db: aiosqlite.Connection = Depends(get_db)) -> list[TopicSummary]:
    rows = await list_topic_summaries(db)
    return [TopicSummary(**row) for row in rows]


@router.post("/topics", response_model=TopicDetail, status_code=status.HTTP_201_CREATED)
async def create_topic(
    payload: TopicCreate,
    db: aiosqlite.Connection = Depends(get_db),
) -> TopicDetail:
    topic_id = new_id()
    now = utc_now_iso()
    provider_name = get_task_provider_id("roadmap", payload.provider)

    roadmap = None
    if payload.generate_roadmap:
        roadmap = await generate_roadmap(
            title=payload.title.strip(),
            goal=payload.goal.strip(),
            provider_id=provider_name,
        )
    await db.execute("BEGIN IMMEDIATE")
    slug = await unique_topic_slug(db, payload.title)
    await db.execute(
        """
        INSERT INTO topics (id, slug, title, goal, status, provider, created_at, last_studied_at)
        VALUES (?, ?, ?, ?, 'active', ?, ?, ?)
        """,
        (topic_id, slug, payload.title.strip(), payload.goal.strip(), provider_name, now, now),
    )
    if roadmap is not None:
        detail = await initialize_topic_roadmap(db, topic_id, roadmap)
    else:
        detail = await get_topic_detail(db, topic_id)
        assert detail is not None

    result = TopicDetail(**detail)
    await db.commit()
    return result


@router.get("/topics/{topic_id}", response_model=TopicDetail)
async def get_topic(
    topic_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> TopicDetail:
    detail = await get_topic_detail(db, topic_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="Topic not found.")
    return TopicDetail(**detail)


async def _owned_workspaces(db, topic_id, slug, exercises):
    """Authorize only exact exercise directories, including pre-UUID layouts."""
    root = get_workspaces_dir().resolve()
    others = await db.execute(
        "SELECT workspace_path FROM exercises WHERE topic_id != ?", (topic_id,)
    )
    paths = [Path(r["workspace_path"]).resolve() for r in await others.fetchall()]
    owned = []
    for row in exercises:
        path = Path(row["workspace_path"])
        eid = row["id"]
        current = root / topic_id / eid
        legacy = path.parent == root / slugify(slug, max_length=48) and path.name.endswith(
            "-" + eid.replace("-", "")[:8]
        )
        if (
            not path.is_absolute()
            or not path.is_relative_to(root)
            or len(path.relative_to(root).parts) != 2
            or ".." in path.parts
            or (path != current and not legacy)
            or path.is_symlink()
            or path.is_junction()
            or path.parent.is_symlink()
            or path.parent.is_junction()
            or path.resolve() != path
            or any(
                path.is_relative_to(p)
                or p.is_relative_to(path)
                or (path.exists() and p.exists() and path.samefile(p))
                for p in paths
            )
        ):
            raise HTTPException(
                409, "Lab ownership is ambiguous. No topic was deleted. Check workspace paths."
            )
        paths.append(path)
        if path.is_dir():
            owned.append(path)
    return owned


def _remove_topic_workspaces(owned: list[Path]) -> list[str]:
    removed = []
    for path in owned:
        if path.resolve() != path or path.is_symlink() or path.parent.is_symlink():
            continue
        shutil.rmtree(path, ignore_errors=True)
        if not path.exists():
            removed.append(str(path))
            try:
                path.parent.rmdir()  # Only if empty, never recurse into a shared parent.
            except OSError:
                continue
            removed.append(str(path.parent))
    return removed


@router.delete("/topics/{topic_id}", response_model=TopicDeleteResponse)
async def delete_topic(
    topic_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> TopicDeleteResponse:
    await db.execute("BEGIN IMMEDIATE")
    t_cur = await db.execute("SELECT slug FROM topics WHERE id = ?", (topic_id,))
    topic_row = await t_cur.fetchone()
    if topic_row is None:
        raise HTTPException(status_code=404, detail="Topic not found.")

    if topic_has_running_job(topic_id):
        raise HTTPException(
            409, "A lab is being generated. Cancel it or wait before deleting this topic."
        )
    slug = str(topic_row["slug"])
    ex_cur = await db.execute(
        "SELECT id, workspace_path FROM exercises WHERE topic_id = ?",
        (topic_id,),
    )
    exercise_rows = await ex_cur.fetchall()
    exercise_ids = [str(r["id"]) for r in exercise_rows]
    owned = await _owned_workspaces(db, topic_id, slug, exercise_rows)

    if exercise_ids:
        for i in range(0, len(exercise_ids), 500):
            batch = exercise_ids[i : i + 500]
            placeholders = ", ".join("?" for _ in batch)
            await db.execute(
                f"DELETE FROM editor_comments WHERE context_type = 'lab' AND context_id IN ({placeholders})",
                tuple(batch),
            )

    s_cur = await db.execute("SELECT id FROM sessions WHERE topic_id = ?", (topic_id,))
    session_ids = [str(r["id"]) for r in await s_cur.fetchall()]

    await db.execute("DELETE FROM topics WHERE id = ?", (topic_id,))
    await db.commit()

    remove_session_attachment_dirs(session_ids)
    removed_workspace_dirs = _remove_topic_workspaces(owned)
    return TopicDeleteResponse(
        deleted=True,
        removed_workspace_dirs=removed_workspace_dirs,
    )


@router.post("/topics/{topic_id}/roadmap/regenerate", response_model=TopicDetail)
async def regenerate_roadmap(
    topic_id: str,
    payload: TopicRegenerateRequest | None = Body(default=None),
    db: aiosqlite.Connection = Depends(get_db),
) -> TopicDetail:
    cur = await db.execute("SELECT * FROM topics WHERE id = ?", (topic_id,))
    topic = await cur.fetchone()
    if topic is None:
        raise HTTPException(status_code=404, detail="Topic not found.")

    existing = await db.execute("SELECT 1 FROM modules WHERE topic_id = ? LIMIT 1", (topic_id,))
    if await existing.fetchone():
        raise HTTPException(
            409, "This roadmap has saved concepts. Create a new topic to try another roadmap."
        )
    roadmap = await generate_roadmap(
        title=topic["title"],
        goal=topic["goal"],
        provider_id=get_task_provider_id("roadmap", payload.provider if payload else None),
    )
    try:
        result = TopicDetail(**await initialize_topic_roadmap(db, topic_id, roadmap))
    except RoadmapConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    await db.commit()
    return result


@router.patch("/concepts/{concept_id}", response_model=ConceptOut)
async def update_concept(
    concept_id: str,
    payload: ConceptUpdate,
    db: aiosqlite.Connection = Depends(get_db),
) -> ConceptOut:
    cur = await db.execute("SELECT * FROM concepts WHERE id = ?", (concept_id,))
    concept = await cur.fetchone()
    if concept is None:
        raise HTTPException(status_code=404, detail="Concept not found.")

    # Phase 3 Stage B (B4): a level set by hand is "self-assessed" until evidence agrees.
    await set_level_by_hand(
        db,
        dict(concept),
        level=payload.mastery_level,
        confidence=(
            payload.confidence_score
            if payload.confidence_score is not None
            else float(concept["confidence_score"])
        ),
    )
    await touch_topic_last_studied(db, concept["topic_id"])
    await db.commit()

    updated_cur = await db.execute("SELECT * FROM concepts WHERE id = ?", (concept_id,))
    updated = dict(await updated_cur.fetchone())
    updated["freshness"] = (await load_freshness(db, concept_id=concept_id)).get(concept_id)

    summary = await get_topic_summary(db, concept["topic_id"])
    if summary is not None:
        await event_broadcaster.broadcast(
            {
                "type": "mastery.updated",
                "topic_id": concept["topic_id"],
                "concept_id": concept_id,
                "mastery_level": updated["mastery_level"],
                "mastery_percent": summary["mastery_percent"],
            }
        )

    return ConceptOut(**updated)


@router.post("/topics/{topic_id}/export", response_model=ExportResponse)
async def export_topic(
    topic_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> ExportResponse:
    try:
        result = await export_topic_to_markdown(db, topic_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return ExportResponse(**result)
