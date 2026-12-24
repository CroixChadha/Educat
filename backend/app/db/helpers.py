from __future__ import annotations

import json
import re
import uuid
from datetime import datetime, timezone
from typing import Any, Mapping, Sequence

import aiosqlite

MASTERY_WEIGHTS: dict[str, float] = {
    "unseen": 0.0,
    "exposed": 0.25,
    "practicing": 0.6,
    "mastered": 1.0,
}


def new_id() -> str:
    return str(uuid.uuid4())


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def format_iso_utc(dt: datetime) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    else:
        dt = dt.astimezone(timezone.utc)
    return dt.replace(microsecond=0).isoformat().replace("+00:00", "Z")


def utc_now_iso() -> str:
    return format_iso_utc(utc_now())


def parse_iso_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    raw = value.strip()
    if not raw:
        return None
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    dt = datetime.fromisoformat(raw)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def slugify(text: str, max_length: int = 64) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9]+", "-", text.strip().lower()).strip("-")
    if not cleaned:
        cleaned = "item"
    return cleaned[:max_length].strip("-") or "item"


async def unique_topic_slug(db: aiosqlite.Connection, title: str) -> str:
    base = slugify(title)
    candidate = base
    suffix = 2
    while True:
        cur = await db.execute("SELECT 1 FROM topics WHERE slug = ?", (candidate,))
        row = await cur.fetchone()
        if row is None:
            return candidate
        candidate = f"{base}-{suffix}"
        suffix += 1


def compute_topic_mastery(concepts: Sequence[Mapping[str, Any]]) -> tuple[float, int, int]:
    total = len(concepts)
    if total == 0:
        return 0.0, 0, 0
    weight_sum = sum(MASTERY_WEIGHTS.get(str(c["mastery_level"]), 0.0) for c in concepts)
    mastered = sum(1 for c in concepts if str(c["mastery_level"]) == "mastered")
    percent = round((weight_sum / total) * 100.0, 1)
    return percent, total, mastered


def row_to_dict(row: aiosqlite.Row | None) -> dict[str, Any] | None:
    if row is None:
        return None
    return dict(row)


def row_to_misconception(row: aiosqlite.Row) -> dict[str, Any]:
    data = dict(row)
    data["resolved"] = bool(data.get("resolved", 0))
    return data


def row_to_editor_comment(row: aiosqlite.Row) -> dict[str, Any]:
    data = dict(row)
    data["resolved"] = bool(data.get("resolved", 0))
    return data


def row_to_reminder(row: aiosqlite.Row) -> dict[str, Any]:
    data = dict(row)
    raw_days = data.get("days_of_week") or "[]"
    try:
        parsed_days = json.loads(raw_days) if isinstance(raw_days, str) else list(raw_days)
        data["days_of_week"] = [int(d) for d in parsed_days if 0 <= int(d) <= 6]
    except Exception:
        data["days_of_week"] = []
    data["enabled"] = bool(data.get("enabled", 1))
    return data


def row_to_exercise(row: Mapping[str, Any] | aiosqlite.Row) -> dict[str, Any]:
    """Exercise row without its reference solution, which must never leave by accident."""
    data = dict(row)
    solution = data.pop("solution_json", None)
    data["solution_available"] = bool(solution) and bool(data.pop("solution_unlocked", 0))
    data.pop("solution_unlocked", None)
    return data


async def touch_topic_last_studied(db: aiosqlite.Connection, topic_id: str) -> str:
    now = utc_now_iso()
    await db.execute("UPDATE topics SET last_studied_at = ? WHERE id = ?", (now, topic_id))
    return now


async def get_topic_summary(db: aiosqlite.Connection, topic_id: str) -> dict[str, Any] | None:
    cur = await db.execute("SELECT * FROM topics WHERE id = ?", (topic_id,))
    topic_row = await cur.fetchone()
    if topic_row is None:
        return None

    c_cur = await db.execute(
        "SELECT mastery_level FROM concepts WHERE topic_id = ?", (topic_id,)
    )
    concept_rows = await c_cur.fetchall()
    mastery_percent, concept_count, mastered_count = compute_topic_mastery(concept_rows)

    summary = dict(topic_row)
    summary["mastery_percent"] = mastery_percent
    summary["concept_count"] = concept_count
    summary["mastered_count"] = mastered_count
    return summary


async def list_topic_summaries(db: aiosqlite.Connection) -> list[dict[str, Any]]:
    cur = await db.execute("SELECT * FROM topics ORDER BY last_studied_at DESC, created_at DESC")
    topic_rows = await cur.fetchall()
    if not topic_rows:
        return []

    c_cur = await db.execute("SELECT topic_id, mastery_level FROM concepts")
    concept_rows = await c_cur.fetchall()
    by_topic: dict[str, list[dict[str, Any]]] = {}
    for row in concept_rows:
        by_topic.setdefault(row["topic_id"], []).append(dict(row))

    results: list[dict[str, Any]] = []
    for row in topic_rows:
        item = dict(row)
        mastery_percent, concept_count, mastered_count = compute_topic_mastery(
            by_topic.get(item["id"], [])
        )
        item["mastery_percent"] = mastery_percent
        item["concept_count"] = concept_count
        item["mastered_count"] = mastered_count
        results.append(item)
    return results


async def get_topic_detail(db: aiosqlite.Connection, topic_id: str) -> dict[str, Any] | None:
    cur = await db.execute("SELECT * FROM topics WHERE id = ?", (topic_id,))
    topic_row = await cur.fetchone()
    if topic_row is None:
        return None

    m_cur = await db.execute(
        "SELECT * FROM modules WHERE topic_id = ? ORDER BY order_index ASC",
        (topic_id,),
    )
    modules = [dict(r) for r in await m_cur.fetchall()]

    c_cur = await db.execute(
        "SELECT * FROM concepts WHERE topic_id = ? ORDER BY order_index ASC",
        (topic_id,),
    )
    concepts = [dict(r) for r in await c_cur.fetchall()]

    from app.engine.mastery import load_freshness  # local import: avoid a cycle

    fresh = await load_freshness(db, topic_id=topic_id)
    for concept in concepts:
        concept["freshness"] = fresh.get(str(concept["id"]))

    e_cur = await db.execute(
        """
        SELECT ce.from_concept_id, ce.to_concept_id
        FROM concept_edges ce
        JOIN concepts c1 ON c1.id = ce.from_concept_id
        JOIN concepts c2 ON c2.id = ce.to_concept_id
        WHERE c1.topic_id = ? AND c2.topic_id = ?
        """,
        (topic_id, topic_id),
    )
    edges = [dict(r) for r in await e_cur.fetchall()]

    mastery_percent, concept_count, mastered_count = compute_topic_mastery(concepts)
    detail = dict(topic_row)
    detail["mastery_percent"] = mastery_percent
    detail["concept_count"] = concept_count
    detail["mastered_count"] = mastered_count
    detail["modules"] = modules
    detail["concepts"] = concepts
    detail["edges"] = edges
    return detail


class RoadmapConflict(ValueError):
    """An existing graph cannot be replaced without a reviewed revision."""


async def initialize_topic_roadmap(
    db: aiosqlite.Connection,
    topic_id: str,
    roadmap: dict[str, Any],
) -> dict[str, Any]:
    """Initialize an empty topic only. Acquire the write lock before rechecking."""
    if not db.in_transaction:
        await db.execute("BEGIN IMMEDIATE")
    cur = await db.execute(
        "SELECT 1 FROM topics WHERE id = ? AND NOT EXISTS (SELECT 1 FROM modules WHERE topic_id = ?)",
        (topic_id, topic_id),
    )
    if await cur.fetchone() is None:
        raise RoadmapConflict("Roadmap already exists or topic was removed. No changes were made.")

    key_to_concept_id: dict[str, str] = {}
    pending_edges: list[tuple[str, str]] = []
    global_concept_order = 0

    for mod_idx, mod in enumerate(roadmap.get("modules", [])):
        mod_id = new_id()
        await db.execute(
            """
            INSERT INTO modules (id, topic_id, title, description, order_index)
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                mod_id,
                topic_id,
                str(mod.get("title") or f"Module {mod_idx + 1}").strip(),
                str(mod.get("description") or "").strip(),
                mod_idx,
            ),
        )
        for concept in mod.get("concepts", []):
            concept_id = new_id()
            key = str(concept.get("key") or f"c{global_concept_order + 1}").strip()
            key_to_concept_id[key] = concept_id
            await db.execute(
                """
                INSERT INTO concepts (
                    id, module_id, topic_id, title, summary,
                    mastery_level, confidence_score, order_index, last_reviewed_at
                )
                VALUES (?, ?, ?, ?, ?, 'unseen', 0.0, ?, NULL)
                """,
                (
                    concept_id,
                    mod_id,
                    topic_id,
                    str(concept.get("title") or f"Concept {global_concept_order + 1}").strip(),
                    str(concept.get("summary") or "").strip(),
                    global_concept_order,
                ),
            )
            for prereq_key in concept.get("prerequisites", []) or []:
                pending_edges.append((str(prereq_key), key))
            global_concept_order += 1

    seen_edges: set[tuple[str, str]] = set()
    for from_key, to_key in pending_edges:
        from_id = key_to_concept_id.get(from_key)
        to_id = key_to_concept_id.get(to_key)
        if not from_id or not to_id or from_id == to_id:
            continue
        pair = (from_id, to_id)
        if pair in seen_edges:
            continue
        seen_edges.add(pair)
        await db.execute(
            """
            INSERT OR IGNORE INTO concept_edges (from_concept_id, to_concept_id)
            VALUES (?, ?)
            """,
            pair,
        )

    await touch_topic_last_studied(db, topic_id)
    detail = await get_topic_detail(db, topic_id)
    assert detail is not None
    return detail
