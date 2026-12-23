"""Phase 3 Stage D: Spaced-Repetition Recall API (FSRS cards, self-writing suggestions,
daily mixed recall sessions, answer grading, rating overrides, and misconception traps)."""

from __future__ import annotations

import json
from collections import Counter, deque
from datetime import datetime
from typing import Any, Mapping

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.db.database import get_db
from app.db.helpers import format_iso_utc, new_id, parse_iso_dt, touch_topic_last_studied
from app.engine.mastery import (
    load_freshness,
    notify_mastery_change,
    recall_outcome,
    recompute_concept,
    record_event,
)
from app.engine.memory import (
    apply_trap_schedule,
    card_retrievability,
    current_time,
    grade_recall_answer,
    new_fsrs_card_state,
    parse_fsrs_state,
    review_fsrs_card,
    suggest_cards_for_concept,
)
from app.models.schemas import (
    DeleteResponse,
    RecallAnswerRequest,
    RecallAnswerResponse,
    RecallCardCreate,
    RecallCardOut,
    RecallDueSessionOut,
    RecallOverrideRequest,
    RecallRating,
    RecallSuggestRequest,
    RecallSuggestResponse,
    RecallSuggestion,
    RecallSummaryStats,
)

router = APIRouter(prefix="/api", tags=["recall"])


def _row_to_card_out(
    row: Mapping[str, Any],
    *,
    now: datetime,
    before_answer: bool = False,
) -> RecallCardOut:
    """`before_answer` hides the answer key, and makes a misconception trap look like any
    other card: knowing it's a trap gives the answer away (4.3)."""
    disguise = before_answer and row["kind"] == "misconception_trap"
    state = parse_fsrs_state(row.get("fsrs_state_json"))
    retrievability = card_retrievability(state, now=now)
    return RecallCardOut(
        id=str(row["id"]),
        topic_id=str(row["topic_id"]),
        topic_title=str(row.get("topic_title") or ""),
        concept_id=str(row["concept_id"]),
        concept_title=str(row.get("concept_title") or ""),
        kind="contrast" if disguise else row["kind"],
        prompt=str(row["prompt"]),
        answer_key=None if before_answer else str(row.get("answer_key") or ""),
        source="tutor" if disguise else row["source"],
        misconception_id=None if disguise else row.get("misconception_id"),
        trap_stage=None if disguise else row.get("trap_stage"),
        due_at=str(row["due_at"]),
        stability=row.get("stability"),
        difficulty=row.get("difficulty"),
        reps=int(row.get("reps") or 0),
        retrievability=retrievability,
        suspended=bool(row.get("suspended", 0)),
        created_at=str(row["created_at"]),
        last_reviewed_at=row.get("last_reviewed_at"),
    )


async def _fetch_card_with_titles(
    db: aiosqlite.Connection,
    card_id: str,
) -> dict[str, Any] | None:
    cur = await db.execute(
        """
        SELECT rc.*, t.title AS topic_title, c.title AS concept_title
        FROM review_cards rc
        JOIN topics t ON t.id = rc.topic_id
        JOIN concepts c ON c.id = rc.concept_id
        WHERE rc.id = ?
        """,
        (card_id,),
    )
    row = await cur.fetchone()
    return dict(row) if row is not None else None


# CRITICAL (Guardrail 5): Register static paths (/stats, /due, /cards, /reviews/...)
# BEFORE /{card_id} routes so static segments are never captured as a card_id.


@router.get("/review/recall/stats", response_model=RecallSummaryStats)
async def get_recall_stats(
    topic_id: str | None = Query(default=None),
    db: aiosqlite.Connection = Depends(get_db),
) -> RecallSummaryStats:
    now = current_time()
    now_iso = format_iso_utc(now)
    # The learner's own day, not the UTC one: this backend runs on their computer.
    day_start = now.astimezone().replace(hour=0, minute=0, second=0, microsecond=0)

    cur = await db.execute(
        """
        SELECT COUNT(*) AS total_cards,
               COALESCE(SUM(due_at <= ?), 0) AS due_count,
               COALESCE(SUM(kind = 'misconception_trap'), 0) AS active_traps,
               MIN(due_at) AS next_due_at
        FROM review_cards
        WHERE suspended = 0 AND (? IS NULL OR topic_id = ?)
        """,
        (now_iso, topic_id, topic_id),
    )
    totals = dict(await cur.fetchone())
    cur = await db.execute(
        """
        SELECT COUNT(*) AS n
        FROM card_reviews cr JOIN review_cards rc ON rc.id = cr.card_id
        WHERE cr.reviewed_at >= ? AND (? IS NULL OR rc.topic_id = ?)
        """,
        (format_iso_utc(day_start), topic_id, topic_id),
    )
    reviewed_today = int((await cur.fetchone())["n"])
    levels = Counter((await load_freshness(db, topic_id=topic_id)).values())

    return RecallSummaryStats(
        **totals,
        reviewed_today=reviewed_today,
        fresh_concepts=levels["fresh"],
        fading_concepts=levels["fading"],
        due_concepts=levels["due"],
    )


@router.get("/review/recall/due", response_model=RecallDueSessionOut)
async def get_due_recall_session(
    limit: int = Query(default=10, ge=1, le=50),
    topic_id: str | None = Query(default=None),
    db: aiosqlite.Connection = Depends(get_db),
) -> RecallDueSessionOut:
    now = current_time()
    now_iso = format_iso_utc(now)

    if topic_id:
        cur = await db.execute(
            """
            SELECT rc.*, t.title AS topic_title, c.title AS concept_title
            FROM review_cards rc
            JOIN topics t ON t.id = rc.topic_id
            JOIN concepts c ON c.id = rc.concept_id
            WHERE rc.suspended = 0 AND rc.topic_id = ? AND rc.due_at <= ?
            ORDER BY rc.due_at ASC, rc.created_at ASC
            """,
            (topic_id, now_iso),
        )
        all_due = [dict(r) for r in await cur.fetchall()]
        selected = all_due[:limit]
    else:
        cur = await db.execute(
            """
            SELECT rc.*, t.title AS topic_title, c.title AS concept_title
            FROM review_cards rc
            JOIN topics t ON t.id = rc.topic_id
            JOIN concepts c ON c.id = rc.concept_id
            WHERE rc.suspended = 0 AND rc.due_at <= ?
            ORDER BY rc.due_at ASC, rc.created_at ASC
            """,
            (now_iso,),
        )
        all_due = [dict(r) for r in await cur.fetchall()]
        # Mix across topics round-robin so daily recall interleaves subjects.
        by_topic: dict[str, list[dict[str, Any]]] = {}
        for row in all_due:
            by_topic.setdefault(str(row["topic_id"]), []).append(row)
        queues: deque[deque[dict[str, Any]]] = deque(deque(items) for items in by_topic.values())
        selected = []
        while queues and len(selected) < limit:
            bucket = queues.popleft()
            selected.append(bucket.popleft())
            if bucket:
                queues.append(bucket)

    cards_out = [_row_to_card_out(r, now=now, before_answer=True) for r in selected]
    distinct_topics = len({c.topic_id for c in cards_out})
    estimated_minutes = max(1, (len(cards_out) + 1) // 2) if cards_out else 0

    return RecallDueSessionOut(
        due_total=len(all_due),
        topic_count=distinct_topics,
        estimated_minutes=estimated_minutes,
        cards=cards_out,
    )


@router.get("/review/recall/cards", response_model=list[RecallCardOut])
async def list_recall_cards(
    topic_id: str | None = Query(default=None),
    concept_id: str | None = Query(default=None),
    db: aiosqlite.Connection = Depends(get_db),
) -> list[RecallCardOut]:
    now = current_time()
    clauses = ["rc.suspended = 0"]
    params: list[Any] = []
    if topic_id:
        clauses.append("rc.topic_id = ?")
        params.append(topic_id)
    if concept_id:
        clauses.append("rc.concept_id = ?")
        params.append(concept_id)

    where_sql = " AND ".join(clauses)
    cur = await db.execute(
        f"""
        SELECT rc.*, t.title AS topic_title, c.title AS concept_title
        FROM review_cards rc
        JOIN topics t ON t.id = rc.topic_id
        JOIN concepts c ON c.id = rc.concept_id
        WHERE {where_sql}
        ORDER BY rc.due_at ASC, rc.created_at DESC
        """,
        tuple(params),
    )
    return [_row_to_card_out(dict(r), now=now) for r in await cur.fetchall()]


@router.post("/concepts/{concept_id}/cards/suggest", response_model=RecallSuggestResponse)
async def suggest_concept_cards(
    concept_id: str,
    payload: RecallSuggestRequest | None = None,
    db: aiosqlite.Connection = Depends(get_db),
) -> RecallSuggestResponse:
    req = payload or RecallSuggestRequest()
    suggestions, provider_id, generator = await suggest_cards_for_concept(
        db,
        concept_id,
        source=req.source,
        provider_id=req.provider,
        count=req.count,
        challenge_id=req.challenge_id,
    )
    return RecallSuggestResponse(
        concept_id=concept_id,
        provider=provider_id,
        generator=generator,  # type: ignore[arg-type]
        suggestions=[RecallSuggestion(**item) for item in suggestions],
    )


@router.post(
    "/concepts/{concept_id}/cards",
    response_model=RecallCardOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_concept_card(
    concept_id: str,
    payload: RecallCardCreate,
    db: aiosqlite.Connection = Depends(get_db),
) -> RecallCardOut:
    c_cur = await db.execute("SELECT id, topic_id FROM concepts WHERE id = ?", (concept_id,))
    concept = await c_cur.fetchone()
    if concept is None:
        raise HTTPException(status_code=404, detail="Concept not found.")

    now = current_time()
    now_iso = format_iso_utc(now)
    state, due_iso, stability, difficulty = new_fsrs_card_state(now=now)
    card_id = new_id()

    await db.execute(
        """
        INSERT INTO review_cards (
            id, topic_id, concept_id, kind, prompt, answer_key, source,
            misconception_id, trap_stage, fsrs_state_json, due_at,
            stability, difficulty, reps, suspended, created_at, last_reviewed_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, 0, 0, ?, NULL)
        """,
        (
            card_id,
            concept["topic_id"],
            concept_id,
            payload.kind,
            payload.prompt.strip(),
            payload.answer_key.strip(),
            payload.source,
            json.dumps(state),
            due_iso,
            stability,
            difficulty,
            now_iso,
        ),
    )
    await touch_topic_last_studied(db, str(concept["topic_id"]))
    await db.commit()

    full = await _fetch_card_with_titles(db, card_id)
    assert full is not None
    return _row_to_card_out(full, now=now)


async def _reschedule_card(
    db: aiosqlite.Connection,
    card: Mapping[str, Any],
    *,
    prev_state: dict[str, Any],
    prev_trap_stage: int | None,
    rating: RecallRating,
    now: datetime,
) -> dict[str, Any] | None:
    """Apply one rating to a card, starting from its state before the review.

    Returns None, changing nothing, if the card was reviewed, rescheduled or deleted since
    `card` was read (grading can take minutes). Does not commit.
    """
    state, due_iso, stability, difficulty, elapsed_days = review_fsrs_card(
        prev_state, rating, now=now
    )
    trap_stage, due_iso, state, trap_failed = apply_trap_schedule(
        {**card, "trap_stage": prev_trap_stage},
        applied_rating=rating,
        next_state=state,
        default_due_iso=due_iso,
        now=now,
    )
    state_json = json.dumps(state)
    cur = await db.execute(
        """
        UPDATE review_cards
        SET fsrs_state_json = ?, due_at = ?, stability = ?, difficulty = ?, trap_stage = ?
        WHERE id = ? AND fsrs_state_json = ?
        """,
        (state_json, due_iso, stability, difficulty, trap_stage, card["id"], card["fsrs_state_json"]),
    )
    if cur.rowcount != 1:
        return None
    return {"state_json": state_json, "elapsed_days": elapsed_days, "trap_failed": trap_failed}


async def _trap_reopen_event(
    db: aiosqlite.Connection, concept_id: str, review_id: str
) -> dict[str, Any] | None:
    """The evidence row written when this review reopened a misconception, if it did."""
    cur = await db.execute(
        """
        SELECT id, detail_json FROM mastery_events
        WHERE concept_id = ? AND source = 'misconception_logged'
          AND json_extract(detail_json, '$.review_id') = ?
        """,
        (concept_id, review_id),
    )
    row = await cur.fetchone()
    return dict(row) if row is not None else None


async def _sync_trap_misconception(
    db: aiosqlite.Connection,
    card: Mapping[str, Any],
    review_id: str,
    *,
    trap_failed: bool,
    at: str,
) -> bool:
    """Reopen the misconception behind a failed trap, or undo that if the rating was
    corrected. Returns whether this review has it reopened. Does not commit."""
    if not card.get("misconception_id"):
        return False
    mid, concept_id = str(card["misconception_id"]), str(card["concept_id"])
    event = await _trap_reopen_event(db, concept_id, review_id)

    if trap_failed and event is None:
        cur = await db.execute("SELECT resolved, resolved_at FROM misconceptions WHERE id = ?", (mid,))
        row = await cur.fetchone()
        if row is None or not row["resolved"]:
            return False  # already open: nothing to reopen
        await db.execute(
            "UPDATE misconceptions SET resolved = 0, resolved_at = NULL WHERE id = ?", (mid,)
        )
        await record_event(
            db,
            concept_id=concept_id,
            source="misconception_logged",
            outcome="negative",
            detail={
                "misconception_id": mid,
                "reopened_by_trap": True,
                "card_id": str(card["id"]),
                "review_id": review_id,
                "resolved_at": row["resolved_at"],
            },
            created_at=at,
        )
        return True

    if not trap_failed and event is not None:
        resolved_at = json.loads(event["detail_json"]).get("resolved_at")
        await db.execute(
            "UPDATE misconceptions SET resolved = 1, resolved_at = ? WHERE id = ?", (resolved_at, mid)
        )
        await db.execute("DELETE FROM mastery_events WHERE id = ?", (event["id"],))
    return trap_failed


async def _review_response(
    db: aiosqlite.Connection,
    review_id: str,
    mastery_result: Mapping[str, Any],
    *,
    misconception_reopened: bool,
) -> RecallAnswerResponse:
    cur = await db.execute("SELECT * FROM card_reviews WHERE id = ?", (review_id,))
    review = await cur.fetchone()
    card = await _fetch_card_with_titles(db, str(review["card_id"]))
    concept_id = str(review["concept_id"])
    return RecallAnswerResponse(
        review_id=review_id,
        card=_row_to_card_out(card, now=current_time()),
        score=review["score"],
        suggested_rating=review["suggested_rating"],
        applied_rating=review["applied_rating"],
        feedback=review["feedback"],
        gaps=json.loads(review["gaps_json"]),
        grader=review["grader"],
        next_due_at=card["due_at"],
        elapsed_days=review["elapsed_days"],
        misconception_reopened=misconception_reopened,
        mastery_level=mastery_result["mastery_level"],
        evidence_level=mastery_result["evidence_level"],
        freshness=(await load_freshness(db, concept_id=concept_id))[concept_id],
    )


@router.patch("/review/recall/reviews/{review_id}/override", response_model=RecallAnswerResponse)
async def override_recall_review(
    review_id: str,
    payload: RecallOverrideRequest,
    db: aiosqlite.Connection = Depends(get_db),
) -> RecallAnswerResponse:
    """Change the rating of a card's latest review, as if it had been rated that way.

    This moves the schedule. The evidence keeps the graded score (see `recall_outcome`), so
    rating a wrong answer "easy" can't earn mastery.
    """
    rev_cur = await db.execute("SELECT * FROM card_reviews WHERE id = ?", (review_id,))
    review = await rev_cur.fetchone()
    if review is None:
        raise HTTPException(status_code=404, detail="Review record not found.")
    card = await _fetch_card_with_titles(db, str(review["card_id"]))
    if card is None:
        raise HTTPException(status_code=404, detail="Recall card not found.")

    reviewed_at = str(review["reviewed_at"])
    change = None
    if card["fsrs_state_json"] == review["next_state_json"]:
        change = await _reschedule_card(
            db,
            card,
            prev_state=parse_fsrs_state(review["prev_state_json"]),
            prev_trap_stage=review["prev_trap_stage"],
            rating=payload.rating,
            now=parse_iso_dt(reviewed_at) or current_time(),
        )
    if change is None:
        await db.rollback()
        raise HTTPException(
            status_code=409,
            detail="This card has been reviewed or rescheduled since, so that rating can't be changed anymore.",
        )

    await db.execute(
        "UPDATE card_reviews SET applied_rating = ?, next_state_json = ? WHERE id = ?",
        (payload.rating, change["state_json"], review_id),
    )
    reopened = await _sync_trap_misconception(
        db, card, review_id, trap_failed=change["trap_failed"], at=reviewed_at
    )
    await db.execute(
        """
        UPDATE mastery_events
        SET outcome = ?, detail_json = json_set(detail_json, '$.rating', ?, '$.overridden', json('true'))
        WHERE concept_id = ? AND source = 'recall' AND json_extract(detail_json, '$.review_id') = ?
        """,
        (
            recall_outcome(float(review["score"]), payload.rating),
            payload.rating,
            card["concept_id"],
            review_id,
        ),
    )
    mastery_result = await recompute_concept(db, str(card["concept_id"]))
    assert mastery_result is not None
    await db.commit()
    await notify_mastery_change(db, mastery_result)
    return await _review_response(db, review_id, mastery_result, misconception_reopened=reopened)


@router.post("/review/recall/{card_id}/answer", response_model=RecallAnswerResponse)
async def answer_recall_card(
    card_id: str,
    payload: RecallAnswerRequest,
    db: aiosqlite.Connection = Depends(get_db),
) -> RecallAnswerResponse:
    card = await _fetch_card_with_titles(db, card_id)
    if card is None:
        raise HTTPException(status_code=404, detail="Recall card not found.")
    concept_id = str(card["concept_id"])
    cur = await db.execute("SELECT * FROM concepts WHERE id = ?", (concept_id,))
    concept = dict(await cur.fetchone())
    cur = await db.execute("SELECT markdown_body FROM notes WHERE concept_id = ?", (concept_id,))
    note = await cur.fetchone()

    # Grade BEFORE writing anything so 503/502 failures leave the database untouched.
    score, suggested_rating, feedback, gaps, grader = await grade_recall_answer(
        card,
        concept,
        str(note["markdown_body"] or "") if note else "",
        payload.answer,
        provider_id=payload.provider,
    )
    rating: RecallRating = payload.rating_override or suggested_rating

    now = current_time()
    now_iso = format_iso_utc(now)
    change = await _reschedule_card(
        db,
        card,
        prev_state=parse_fsrs_state(card["fsrs_state_json"]),
        prev_trap_stage=card["trap_stage"],
        rating=rating,
        now=now,
    )
    if change is None:
        await db.rollback()
        raise HTTPException(
            status_code=409,
            detail="This card was already answered or changed while grading. Nothing was recorded.",
        )
    await db.execute(
        "UPDATE review_cards SET reps = reps + 1, last_reviewed_at = ? WHERE id = ?",
        (now_iso, card_id),
    )

    review_id = new_id()
    await db.execute(
        """
        INSERT INTO card_reviews (
            id, card_id, concept_id, answer_text, suggested_rating, applied_rating,
            score, confidence, feedback, gaps_json, grader, elapsed_days,
            prev_state_json, next_state_json, prev_trap_stage, reviewed_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            review_id,
            card_id,
            concept_id,
            payload.answer,
            suggested_rating,
            rating,
            score,
            payload.confidence,
            feedback,
            json.dumps(gaps),
            grader,
            change["elapsed_days"],
            card["fsrs_state_json"],
            change["state_json"],
            card["trap_stage"],
            now_iso,
        ),
    )
    reopened = await _sync_trap_misconception(
        db, card, review_id, trap_failed=change["trap_failed"], at=now_iso
    )
    mastery_result = await record_event(
        db,
        concept_id=concept_id,
        source="recall",
        outcome=recall_outcome(score, rating),
        score=score,
        detail={
            "card_id": card_id,
            "review_id": review_id,
            "kind": card["kind"],
            "rating": rating,
            "grader": grader,
        },
        created_at=now_iso,
    )
    assert mastery_result is not None
    await db.execute(
        "UPDATE concepts SET last_reviewed_at = ? WHERE id = ?", (now_iso, concept_id)
    )
    await touch_topic_last_studied(db, str(card["topic_id"]))
    await db.commit()
    await notify_mastery_change(db, mastery_result)
    return await _review_response(db, review_id, mastery_result, misconception_reopened=reopened)


@router.delete("/review/recall/{card_id}", response_model=DeleteResponse)
async def delete_recall_card(
    card_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> DeleteResponse:
    cur = await db.execute("DELETE FROM review_cards WHERE id = ?", (card_id,))
    await db.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Recall card not found.")
    return DeleteResponse(deleted=True)
