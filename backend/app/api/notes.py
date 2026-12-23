from __future__ import annotations

import re

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException, Query

from app.db.database import get_db
from app.db.helpers import new_id, row_to_misconception, touch_topic_last_studied, utc_now_iso
from app.engine.mastery import notify_mastery_change, record_event
from app.engine.memory import refresh_trap_text, schedule_misconception_trap
from app.models.schemas import (
    DeleteResponse,
    MisconceptionCreate,
    MisconceptionOut,
    MisconceptionUpdate,
    NoteOut,
    NoteSearchResult,
    NoteUpsert,
    ResourceCreate,
    ResourceOut,
    ResourceUpdate,
)

router = APIRouter(prefix="/api", tags=["notes"])


def _build_fts_query(raw: str) -> str:
    tokens = re.findall(r"[A-Za-z0-9_]+", raw)
    if not tokens:
        return ""
    return " ".join(f'"{t}"*' for t in tokens)


# --------------------- Notes ---------------------


@router.get("/topics/{topic_id}/notes", response_model=list[NoteOut])
async def list_topic_notes(
    topic_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> list[NoteOut]:
    t_cur = await db.execute("SELECT 1 FROM topics WHERE id = ?", (topic_id,))
    if await t_cur.fetchone() is None:
        raise HTTPException(status_code=404, detail="Topic not found.")
    cur = await db.execute(
        "SELECT * FROM notes WHERE topic_id = ? ORDER BY updated_at DESC",
        (topic_id,),
    )
    return [NoteOut(**dict(r)) for r in await cur.fetchall()]


@router.put("/concepts/{concept_id}/note", response_model=NoteOut)
async def upsert_concept_note(
    concept_id: str,
    payload: NoteUpsert,
    db: aiosqlite.Connection = Depends(get_db),
) -> NoteOut:
    c_cur = await db.execute("SELECT id, topic_id FROM concepts WHERE id = ?", (concept_id,))
    concept = await c_cur.fetchone()
    if concept is None:
        raise HTTPException(status_code=404, detail="Concept not found.")

    now = utc_now_iso()
    existing_cur = await db.execute("SELECT id FROM notes WHERE concept_id = ?", (concept_id,))
    existing = await existing_cur.fetchone()

    if existing:
        note_id = existing["id"]
        await db.execute(
            """
            UPDATE notes
            SET title = ?, markdown_body = ?, updated_at = ?
            WHERE id = ?
            """,
            (payload.title.strip(), payload.markdown_body, now, note_id),
        )
    else:
        note_id = new_id()
        await db.execute(
            """
            INSERT INTO notes (id, topic_id, concept_id, title, markdown_body, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (note_id, concept["topic_id"], concept_id, payload.title.strip(), payload.markdown_body, now),
        )

    await touch_topic_last_studied(db, concept["topic_id"])
    await db.commit()

    cur = await db.execute("SELECT * FROM notes WHERE id = ?", (note_id,))
    return NoteOut(**dict(await cur.fetchone()))


@router.get("/notes/search", response_model=list[NoteSearchResult])
async def search_notes(
    q: str = Query(default="", description="Full-text search query"),
    db: aiosqlite.Connection = Depends(get_db),
) -> list[NoteSearchResult]:
    trimmed = q.strip()
    if not trimmed:
        return []

    fts_query = _build_fts_query(trimmed)
    if not fts_query:
        return []

    try:
        cur = await db.execute(
            """
            SELECT
                n.id,
                n.topic_id,
                n.concept_id,
                n.title,
                n.markdown_body,
                snippet(notes_fts, 4, '<mark>', '</mark>', '...', 24) AS snippet,
                n.updated_at
            FROM notes_fts
            JOIN notes n ON n.id = notes_fts.note_id
            WHERE notes_fts MATCH ?
            ORDER BY bm25(notes_fts), n.updated_at DESC
            LIMIT 50
            """,
            (fts_query,),
        )
        rows = await cur.fetchall()
    except aiosqlite.OperationalError:
        like = f"%{trimmed}%"
        cur = await db.execute(
            """
            SELECT id, topic_id, concept_id, title, markdown_body,
                   substr(markdown_body, 1, 160) AS snippet, updated_at
            FROM notes
            WHERE title LIKE ? OR markdown_body LIKE ?
            ORDER BY updated_at DESC
            LIMIT 50
            """,
            (like, like),
        )
        rows = await cur.fetchall()

    results: list[NoteSearchResult] = []
    for r in rows:
        item = dict(r)
        if not item.get("snippet"):
            item["snippet"] = item["markdown_body"][:160] or item["title"]
        results.append(NoteSearchResult(**item))
    return results


# --------------------- Misconceptions ---------------------


@router.get("/topics/{topic_id}/misconceptions", response_model=list[MisconceptionOut])
async def list_topic_misconceptions(
    topic_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> list[MisconceptionOut]:
    t_cur = await db.execute("SELECT 1 FROM topics WHERE id = ?", (topic_id,))
    if await t_cur.fetchone() is None:
        raise HTTPException(status_code=404, detail="Topic not found.")
    cur = await db.execute(
        """
        SELECT * FROM misconceptions
        WHERE topic_id = ?
        ORDER BY resolved ASC, created_at DESC
        """,
        (topic_id,),
    )
    return [MisconceptionOut(**row_to_misconception(r)) for r in await cur.fetchall()]


@router.post("/concepts/{concept_id}/misconceptions", response_model=MisconceptionOut)
async def create_misconception(
    concept_id: str,
    payload: MisconceptionCreate,
    db: aiosqlite.Connection = Depends(get_db),
) -> MisconceptionOut:
    c_cur = await db.execute("SELECT id, topic_id FROM concepts WHERE id = ?", (concept_id,))
    concept = await c_cur.fetchone()
    if concept is None:
        raise HTTPException(status_code=404, detail="Concept not found.")

    mid = new_id()
    now = utc_now_iso()
    await db.execute(
        """
        INSERT INTO misconceptions (
            id, topic_id, concept_id, description, resolved, resolution_note, created_at, resolved_at
        )
        VALUES (?, ?, ?, ?, 0, ?, ?, NULL)
        """,
        (mid, concept["topic_id"], concept_id, payload.description.strip(), payload.resolution_note.strip(), now),
    )
    mastery_result = await record_event(
        db,
        concept_id=concept_id,
        source="misconception_logged",
        outcome="negative",
        detail={"misconception_id": mid},
    )
    await touch_topic_last_studied(db, concept["topic_id"])
    await db.commit()
    await notify_mastery_change(db, mastery_result)

    cur = await db.execute("SELECT * FROM misconceptions WHERE id = ?", (mid,))
    return MisconceptionOut(**row_to_misconception(await cur.fetchone()))


@router.patch("/misconceptions/{misconception_id}", response_model=MisconceptionOut)
async def update_misconception(
    misconception_id: str,
    payload: MisconceptionUpdate,
    db: aiosqlite.Connection = Depends(get_db),
) -> MisconceptionOut:
    cur = await db.execute("SELECT * FROM misconceptions WHERE id = ?", (misconception_id,))
    existing = await cur.fetchone()
    if existing is None:
        raise HTTPException(status_code=404, detail="Misconception not found.")

    new_desc = payload.description.strip() if payload.description is not None else existing["description"]
    new_note = (
        payload.resolution_note.strip()
        if payload.resolution_note is not None
        else existing["resolution_note"]
    )
    new_resolved = int(payload.resolved) if payload.resolved is not None else int(existing["resolved"])
    resolved_at = existing["resolved_at"]
    if payload.resolved is True:
        resolved_at = utc_now_iso()
    elif payload.resolved is False:
        resolved_at = None

    await db.execute(
        """
        UPDATE misconceptions
        SET description = ?, resolution_note = ?, resolved = ?, resolved_at = ?
        WHERE id = ?
        """,
        (new_desc, new_note, new_resolved, resolved_at, misconception_id),
    )
    updated = {**dict(existing), "description": new_desc, "resolution_note": new_note}
    mastery_result = None
    if payload.resolved is not None and bool(payload.resolved) != bool(existing["resolved"]):
        mastery_result = await record_event(
            db,
            concept_id=str(existing["concept_id"]),
            source="misconception_resolved" if payload.resolved else "misconception_logged",
            outcome="positive" if payload.resolved else "negative",
            detail={"misconception_id": misconception_id, "reopened": not payload.resolved},
        )
        if payload.resolved:
            # Stage D (4.3): schedule a disguised trick question 1 week later.
            await schedule_misconception_trap(db, updated)
    elif new_resolved and (new_desc, new_note) != (existing["description"], existing["resolution_note"]):
        await refresh_trap_text(db, updated)
    await touch_topic_last_studied(db, existing["topic_id"])
    await db.commit()
    await notify_mastery_change(db, mastery_result)

    updated_cur = await db.execute("SELECT * FROM misconceptions WHERE id = ?", (misconception_id,))
    return MisconceptionOut(**row_to_misconception(await updated_cur.fetchone()))


# --------------------- Resources ---------------------


@router.get("/topics/{topic_id}/resources", response_model=list[ResourceOut])
async def list_topic_resources(
    topic_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> list[ResourceOut]:
    t_cur = await db.execute("SELECT 1 FROM topics WHERE id = ?", (topic_id,))
    if await t_cur.fetchone() is None:
        raise HTTPException(status_code=404, detail="Topic not found.")
    cur = await db.execute(
        "SELECT * FROM resources WHERE topic_id = ? ORDER BY created_at DESC",
        (topic_id,),
    )
    return [ResourceOut(**dict(r)) for r in await cur.fetchall()]


@router.post("/topics/{topic_id}/resources", response_model=ResourceOut)
async def create_resource(
    topic_id: str,
    payload: ResourceCreate,
    db: aiosqlite.Connection = Depends(get_db),
) -> ResourceOut:
    t_cur = await db.execute("SELECT 1 FROM topics WHERE id = ?", (topic_id,))
    if await t_cur.fetchone() is None:
        raise HTTPException(status_code=404, detail="Topic not found.")

    rid = new_id()
    now = utc_now_iso()
    await db.execute(
        """
        INSERT INTO resources (id, topic_id, title, url, resource_type, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (rid, topic_id, payload.title.strip(), payload.url.strip(), payload.resource_type, payload.status, now),
    )
    await touch_topic_last_studied(db, topic_id)
    await db.commit()

    cur = await db.execute("SELECT * FROM resources WHERE id = ?", (rid,))
    return ResourceOut(**dict(await cur.fetchone()))


@router.patch("/resources/{resource_id}", response_model=ResourceOut)
async def update_resource(
    resource_id: str,
    payload: ResourceUpdate,
    db: aiosqlite.Connection = Depends(get_db),
) -> ResourceOut:
    cur = await db.execute("SELECT * FROM resources WHERE id = ?", (resource_id,))
    existing = await cur.fetchone()
    if existing is None:
        raise HTTPException(status_code=404, detail="Resource not found.")

    title = payload.title.strip() if payload.title is not None else existing["title"]
    url = payload.url.strip() if payload.url is not None else existing["url"]
    rtype = payload.resource_type if payload.resource_type is not None else existing["resource_type"]
    status_val = payload.status if payload.status is not None else existing["status"]

    await db.execute(
        """
        UPDATE resources
        SET title = ?, url = ?, resource_type = ?, status = ?
        WHERE id = ?
        """,
        (title, url, rtype, status_val, resource_id),
    )
    await touch_topic_last_studied(db, existing["topic_id"])
    await db.commit()

    updated_cur = await db.execute("SELECT * FROM resources WHERE id = ?", (resource_id,))
    return ResourceOut(**dict(await updated_cur.fetchone()))


@router.delete("/resources/{resource_id}", response_model=DeleteResponse)
async def delete_resource(
    resource_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> DeleteResponse:
    cur = await db.execute("DELETE FROM resources WHERE id = ?", (resource_id,))
    await db.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Resource not found.")
    return DeleteResponse(deleted=True)
