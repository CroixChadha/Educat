from __future__ import annotations

import shutil
from pathlib import Path

from fastapi import APIRouter, Body, Depends, HTTPException, status
import aiosqlite

from app.api.attachments import remove_session_attachment_dirs
from app.config import get_workspaces_dir
from app.db.database import get_db
from app.db.helpers import (
    get_topic_detail,
    get_topic_summary,
    list_topic_summaries,
    new_id,
    replace_topic_roadmap,
    slugify,
    touch_topic_last_studied,
    unique_topic_slug,
    utc_now_iso,
)
from app.engine.mastery import load_freshness, set_level_by_hand
from app.engine.pedagogy import (
    build_fallback_roadmap,
    build_roadmap_prompt,
    parse_and_validate_roadmap,
)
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
from app.providers.base import ProviderError, TurnContext
from app.providers.registry import (
    get_routing_settings,
    get_task_provider_id,
    resolve_effective_provider,
)
from app.reminders.scheduler import event_broadcaster

router = APIRouter(prefix="/api", tags=["topics"])


async def _generate_roadmap_dict(
    *,
    title: str,
    goal: str,
    provider_id: str | None,
) -> dict:
    provider = resolve_effective_provider(provider_id, fallback_to_mock=True)
    system_prompt, user_prompt = build_roadmap_prompt(title, goal)
    ctx = TurnContext(
        prompt=user_prompt,
        system_prompt=system_prompt,
        mode="explain",
        read_only=True,
        metadata={
            "task": "roadmap",
            "topic_title": title,
            "topic_goal": goal,
        },
    )
    try:
        raw = await provider.complete_turn(ctx)
        return parse_and_validate_roadmap(raw, title, goal)
    except ProviderError:
        return build_fallback_roadmap(title, goal)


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
    slug = await unique_topic_slug(db, payload.title)
    now = utc_now_iso()
    provider_name = get_task_provider_id("roadmap", payload.provider)

    await db.execute(
        """
        INSERT INTO topics (id, slug, title, goal, status, provider, created_at, last_studied_at)
        VALUES (?, ?, ?, ?, 'active', ?, ?, ?)
        """,
        (topic_id, slug, payload.title.strip(), payload.goal.strip(), provider_name, now, now),
    )
    await db.commit()

    if payload.generate_roadmap:
        roadmap = await _generate_roadmap_dict(
            title=payload.title.strip(),
            goal=payload.goal.strip(),
            provider_id=provider_name,
        )
        detail = await replace_topic_roadmap(db, topic_id, roadmap)
    else:
        detail = await get_topic_detail(db, topic_id)
        assert detail is not None

    return TopicDetail(**detail)


@router.get("/topics/{topic_id}", response_model=TopicDetail)
async def get_topic(
    topic_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> TopicDetail:
    detail = await get_topic_detail(db, topic_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="Topic not found.")
    return TopicDetail(**detail)


def _remove_topic_workspaces(
    slug: str,
    exercise_workspace_paths: list[str],
) -> list[str]:
    """Safely delete local lab workspace directories strictly inside WORKSPACES_DIR."""
    workspaces_root = get_workspaces_dir().resolve()
    candidates: list[Path] = []
    if slug and slug.strip():
        cleaned_slug = slug.strip()
        candidates.append(workspaces_root / cleaned_slug)
        short_slug = slugify(cleaned_slug, max_length=48)
        if short_slug != cleaned_slug:
            candidates.append(workspaces_root / short_slug)

    for raw_path in exercise_workspace_paths:
        raw_str = (raw_path or "").strip()
        if raw_str:
            candidates.append(Path(raw_str))

    removed_workspace_dirs: list[str] = []
    seen: set[Path] = set()
    for candidate in candidates:
        try:
            resolved = candidate.resolve()
        except OSError:
            continue
        if resolved in seen:
            continue
        seen.add(resolved)
        if resolved == workspaces_root or not resolved.is_relative_to(workspaces_root):
            continue
        if not resolved.exists() or not resolved.is_dir():
            continue
        shutil.rmtree(resolved, ignore_errors=True)
        if not resolved.exists():
            removed_workspace_dirs.append(str(resolved))

    return removed_workspace_dirs


@router.delete("/topics/{topic_id}", response_model=TopicDeleteResponse)
async def delete_topic(
    topic_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> TopicDeleteResponse:
    t_cur = await db.execute("SELECT slug FROM topics WHERE id = ?", (topic_id,))
    topic_row = await t_cur.fetchone()
    if topic_row is None:
        raise HTTPException(status_code=404, detail="Topic not found.")

    slug = str(topic_row["slug"])
    ex_cur = await db.execute(
        "SELECT id, workspace_path FROM exercises WHERE topic_id = ?",
        (topic_id,),
    )
    exercise_rows = await ex_cur.fetchall()
    exercise_ids = [str(r["id"]) for r in exercise_rows]
    exercise_workspace_paths = [
        str(r["workspace_path"]) for r in exercise_rows if r["workspace_path"]
    ]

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
    removed_workspace_dirs = _remove_topic_workspaces(slug, exercise_workspace_paths)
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

    explicit_provider = payload.provider if payload and payload.provider else None
    routed_roadmap = get_routing_settings().get("roadmap_provider")
    provider_id = explicit_provider or routed_roadmap or topic["provider"]
    roadmap = await _generate_roadmap_dict(
        title=topic["title"],
        goal=topic["goal"],
        provider_id=provider_id,
    )
    detail = await replace_topic_roadmap(db, topic_id, roadmap)
    return TopicDetail(**detail)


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
