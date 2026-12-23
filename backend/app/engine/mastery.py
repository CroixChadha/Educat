"""Phase 3 Stage B: mastery earned from evidence.

Every lab run, hint, check and misconception change records a row in `mastery_events`.
`recompute_concept` turns those rows into an `evidence_level`; unless the learner set the
level by hand (`mastery_source = 'self'`), the displayed `mastery_level` follows it.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any, Literal, Mapping, Sequence

import aiosqlite

from app.db.helpers import get_topic_summary, new_id, utc_now_iso

MASTERY_LEVELS: tuple[str, ...] = ("unseen", "exposed", "practicing", "mastered")
MASTERY_RANK: dict[str, int] = {level: i for i, level in enumerate(MASTERY_LEVELS)}

CHECK_PASS_SCORE = 0.7  # B6: average score needed to pass a check (and a recall card)
RECALL_FAIL_SCORE = 0.45  # below this a recall answer missed the point
MASTERED_MAX_HINTS = 2  # B2: a lab passed with at most this many hints
MASTERED_MIN_CHECK_DAYS = 2  # B2: passed checks on at least this many different days
FRESH_DAYS = 7  # B7
DUE_DAYS = 21  # B7
FADING_RETRIEVABILITY = 0.88  # Stage D: below this chance of recall, a concept is fading
BLIND_SPOT_CONFIDENCE = 0.75  # B8

EventSource = Literal[
    "lab_pass",
    "lab_fail",
    "hint_used",
    "check",
    "recall",
    "misconception_logged",
    "misconception_resolved",
    "self_assessed",
]
Outcome = Literal["positive", "negative", "neutral"]
Freshness = Literal["fresh", "fading", "due"]

# Sources that show the learner engaged with the concept (self_assessed does not).
_ENGAGEMENT_SOURCES = {
    "lab_pass",
    "lab_fail",
    "hint_used",
    "check",
    "recall",
    "misconception_logged",
    "misconception_resolved",
}
_PRACTICE_SOURCES = {"lab_pass", "lab_fail", "check", "recall"}


def _detail(event: Mapping[str, Any]) -> dict[str, Any]:
    raw = event.get("detail_json") or "{}"
    if isinstance(raw, dict):
        return raw
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def _about_concept(event: Mapping[str, Any]) -> bool:
    """C3: the general warm-up lab and offline-tutor labs have nothing to do with the
    concept, so passing one is practice but not proof of mastery."""
    return bool(_detail(event).get("concept_specific", True))


def _proves_mastery(event: Mapping[str, Any]) -> bool:
    """A lab pass that counts toward 'mastered': about the concept, solved with few
    hints, and before the reference solution was opened."""
    detail = _detail(event)
    return (
        _about_concept(event)
        and not detail.get("solution_seen", False)
        and int(detail.get("hints_used", 0) or 0) <= MASTERED_MAX_HINTS
    )


def _local_day(value: Any) -> str:
    """The learner's calendar day. A UTC day would split one evening's study in two."""
    parsed = _parse_iso(value)
    return parsed.astimezone().date().isoformat() if parsed else str(value)[:10]


def recall_outcome(score: float, rating: str) -> Outcome:
    """What a recall answer proves. The score decides, because the learner can change the
    rating: rating it higher moves the schedule but is a claim, not evidence. Rating it
    'again' admits the answer was not known, so that does count against it."""
    if rating == "again" or score < RECALL_FAIL_SCORE:
        return "negative"
    return "positive" if score >= CHECK_PASS_SCORE else "neutral"


def compute_evidence_level(
    events: Sequence[Mapping[str, Any]],
    *,
    unresolved_misconceptions: int,
    has_tutor_messages: bool,
) -> str:
    """Apply the B2/Stage D rules to a concept's events (oldest first)."""
    lab_passes = [e for e in events if e["source"] == "lab_pass"]
    checks = [e for e in events if e["source"] in ("check", "recall")]
    practiced = any(e["source"] in _PRACTICE_SOURCES for e in events)

    if practiced:
        good_lab = any(_proves_mastery(e) for e in lab_passes)
        passed_days = {_local_day(e["created_at"]) for e in checks if e["outcome"] == "positive"}
        # A partial recall (neutral) neither passes nor undoes an earlier pass.
        decided = [e for e in checks if e["outcome"] != "neutral"]
        latest_check_passed = bool(decided) and decided[-1]["outcome"] == "positive"
        if (
            good_lab
            and len(passed_days) >= MASTERED_MIN_CHECK_DAYS
            and unresolved_misconceptions == 0
            and latest_check_passed
        ):
            return "mastered"
        return "practicing"

    if has_tutor_messages or any(e["source"] in _ENGAGEMENT_SOURCES for e in events):
        return "exposed"
    return "unseen"


def _parse_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def freshness(last_evidence_at: str | None, now: datetime | None = None) -> Freshness | None:
    """B7: Fresh (< 7 days), Fading (7 to 21 days), Due (> 21 days); None without evidence."""
    last = _parse_iso(last_evidence_at)
    if last is None:
        return None
    days = ((now or datetime.now(timezone.utc)) - last).total_seconds() / 86400.0
    if days < FRESH_DAYS:
        return "fresh"
    if days <= DUE_DAYS:
        return "fading"
    return "due"


def compute_concept_freshness_from_cards(
    cards: Sequence[Mapping[str, Any]],
    last_evidence_at: str | None,
    now: datetime | None = None,
) -> Freshness | None:
    """Stage D (4.1): FSRS-backed freshness from a concept's reviewed cards.

    Cards never answered say nothing about memory, so without a reviewed card this is the
    time-since-evidence `freshness()`. Misconception traps come back on fixed dates, not
    when FSRS expects forgetting, so they only matter once they are due.
    """
    from app.engine.memory import card_retrievability, current_time, parse_fsrs_state

    current = current_time(now)
    lowest: float | None = None
    for card in cards:
        if card.get("suspended"):
            continue
        r = card_retrievability(parse_fsrs_state(card.get("fsrs_state_json")), now=current)
        if r is None:
            continue
        due_dt = _parse_iso(card.get("due_at"))
        if due_dt is not None and due_dt <= current:
            return "due"
        if card.get("kind") != "misconception_trap":
            lowest = r if lowest is None else min(lowest, r)

    if lowest is None:
        return freshness(last_evidence_at, now=current)
    return "fading" if lowest < FADING_RETRIEVABILITY else "fresh"


async def load_freshness(
    db: aiosqlite.Connection,
    *,
    topic_id: str | None = None,
    concept_id: str | None = None,
) -> dict[str, Freshness | None]:
    """Freshness per concept id, for one concept, one topic, or everything."""
    where, params = "", ()
    if concept_id is not None:
        where, params = "WHERE c.id = ?", (concept_id,)
    elif topic_id is not None:
        where, params = "WHERE c.topic_id = ?", (topic_id,)
    cur = await db.execute(f"SELECT c.id, c.last_evidence_at FROM concepts c {where}", params)
    last_evidence = {str(r["id"]): r["last_evidence_at"] for r in await cur.fetchall()}
    cur = await db.execute(
        f"SELECT rc.* FROM review_cards rc JOIN concepts c ON c.id = rc.concept_id {where}", params
    )
    cards: dict[str, list[dict[str, Any]]] = {}
    for row in await cur.fetchall():
        cards.setdefault(str(row["concept_id"]), []).append(dict(row))
    return {
        cid: compute_concept_freshness_from_cards(cards.get(cid, []), last)
        for cid, last in last_evidence.items()
    }


async def load_concept_events(
    db: aiosqlite.Connection, concept_id: str
) -> list[dict[str, Any]]:
    cur = await db.execute(
        "SELECT * FROM mastery_events WHERE concept_id = ? ORDER BY created_at ASC, rowid ASC",
        (concept_id,),
    )
    return [dict(r) for r in await cur.fetchall()]


async def recompute_concept(db: aiosqlite.Connection, concept_id: str) -> dict[str, Any] | None:
    """Recompute evidence_level / mastery_level for one concept. Does not commit.

    Returns {concept_id, topic_id, mastery_level, previous_level, evidence_level,
    mastery_source, changed} or None if the concept does not exist.
    """
    cur = await db.execute("SELECT * FROM concepts WHERE id = ?", (concept_id,))
    row = await cur.fetchone()
    if row is None:
        return None
    concept = dict(row)

    events = await load_concept_events(db, concept_id)
    m_cur = await db.execute(
        "SELECT COUNT(*) AS n FROM misconceptions WHERE concept_id = ? AND resolved = 0",
        (concept_id,),
    )
    unresolved = int((await m_cur.fetchone())["n"])
    t_cur = await db.execute(
        """
        SELECT 1 FROM messages m JOIN sessions s ON s.id = m.session_id
        WHERE s.concept_id = ? LIMIT 1
        """,
        (concept_id,),
    )
    has_tutor_messages = await t_cur.fetchone() is not None

    evidence_level = compute_evidence_level(
        events, unresolved_misconceptions=unresolved, has_tutor_messages=has_tutor_messages
    )
    positives = [str(e["created_at"]) for e in events if e["outcome"] == "positive"]
    last_evidence_at = max(positives) if positives else None

    previous_level = str(concept["mastery_level"])
    source = str(concept.get("mastery_source") or "evidence")
    if source == "self":
        level = previous_level
        if level == evidence_level:
            source = "evidence"  # B4: evidence caught up with the learner's own rating
    else:
        level = evidence_level

    await db.execute(
        """
        UPDATE concepts
        SET evidence_level = ?, mastery_source = ?, mastery_level = ?, last_evidence_at = ?
        WHERE id = ?
        """,
        (evidence_level, source, level, last_evidence_at, concept_id),
    )
    return {
        "concept_id": concept_id,
        "topic_id": str(concept["topic_id"]),
        "mastery_level": level,
        "previous_level": previous_level,
        "evidence_level": evidence_level,
        "mastery_source": source,
        "changed": level != previous_level,
    }


async def record_event(
    db: aiosqlite.Connection,
    *,
    concept_id: str,
    source: EventSource,
    outcome: Outcome,
    score: float | None = None,
    detail: Mapping[str, Any] | None = None,
    created_at: str | None = None,
) -> dict[str, Any] | None:
    """Insert one evidence row and recompute the concept. Does not commit."""
    cur = await db.execute("SELECT topic_id FROM concepts WHERE id = ?", (concept_id,))
    row = await cur.fetchone()
    if row is None:
        return None
    await db.execute(
        """
        INSERT INTO mastery_events (id, topic_id, concept_id, source, outcome, score, detail_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            new_id(),
            str(row["topic_id"]),
            concept_id,
            source,
            outcome,
            score,
            json.dumps(dict(detail or {})),
            created_at or utc_now_iso(),
        ),
    )
    return await recompute_concept(db, concept_id)


async def record_lab_run(
    db: aiosqlite.Connection, exercise: Mapping[str, Any], *, passed: bool
) -> list[dict[str, Any]]:
    """Record a lab test run as evidence. `exercise` is the row from BEFORE the run.

    A boss fight passes for every concept in its module. Failing one is not recorded: it
    doesn't show which concept was the problem.

    A pass is recorded when the exercise reaches "passed"; failures at most once per
    exercise per day, so repeated test runs don't flood the log. Does not commit.
    """
    now = utc_now_iso()
    concept_id = str(exercise["concept_id"])
    kind = str(exercise["kind"] or "template")
    detail = {
        "exercise_id": str(exercise["id"]),
        "hints_used": int(exercise["hints_used"]),
        "kind": kind,
        "concept_specific": kind != "template" and str(exercise["provider"] or "") != "mock",
        "solution_seen": bool(exercise["solution_unlocked"]),
    }
    if passed:
        if str(exercise["status"]) == "passed":
            return []
        concept_ids = [concept_id]
        if kind == "boss" and exercise["module_id"]:
            m_cur = await db.execute(
                "SELECT id FROM concepts WHERE module_id = ? ORDER BY order_index ASC",
                (exercise["module_id"],),
            )
            concept_ids = [str(r["id"]) for r in await m_cur.fetchall()] or concept_ids
        results = []
        for cid in concept_ids:
            results.append(
                await record_event(
                    db, concept_id=cid, source="lab_pass", outcome="positive",
                    detail=detail, created_at=now,
                )
            )
            await db.execute("UPDATE concepts SET last_reviewed_at = ? WHERE id = ?", (now, cid))
        return [r for r in results if r]
    if kind == "boss":
        return []

    cur = await db.execute(
        """
        SELECT 1 FROM mastery_events
        WHERE concept_id = ? AND source = 'lab_fail'
          AND json_extract(detail_json, '$.exercise_id') = ?
          AND substr(created_at, 1, 10) = substr(?, 1, 10)
        LIMIT 1
        """,
        (concept_id, detail["exercise_id"], now),
    )
    if await cur.fetchone() is not None:
        return []
    result = await record_event(
        db, concept_id=concept_id, source="lab_fail", outcome="negative",
        detail=detail, created_at=now,
    )
    return [result] if result else []


async def set_level_by_hand(
    db: aiosqlite.Connection,
    concept: Mapping[str, Any],
    *,
    level: str | None,
    confidence: float,
    by: Literal["learner", "agent"] = "learner",
) -> None:
    """B4: store a hand-set level (and confidence). Does not commit.

    The level counts as self-assessed until the evidence agrees with it. An agent
    setting a level through MCP is treated the same way: it is a claim, not evidence.
    """
    now = utc_now_iso()
    previous = str(concept["mastery_level"])
    new_level = level if level is not None else previous
    if level is None:
        source = str(concept["mastery_source"] or "evidence")
    else:
        source = "evidence" if level == str(concept["evidence_level"] or "unseen") else "self"
    await db.execute(
        """
        UPDATE concepts
        SET mastery_level = ?, confidence_score = ?, last_reviewed_at = ?, mastery_source = ?
        WHERE id = ?
        """,
        (new_level, confidence, now, source, concept["id"]),
    )
    if new_level != previous:
        await record_event(
            db, concept_id=str(concept["id"]), source="self_assessed", outcome="neutral",
            detail={"from": previous, "to": new_level, "by": by}, created_at=now,
        )


async def note_tutor_exposure(db: aiosqlite.Connection, concept_id: str | None) -> None:
    """A tutor conversation (typed or spoken) on an unseen concept makes it 'exposed'.

    Commits and broadcasts; call after the turn's messages are committed.
    """
    if not concept_id:
        return
    cur = await db.execute("SELECT evidence_level FROM concepts WHERE id = ?", (concept_id,))
    row = await cur.fetchone()
    if row is None or str(row["evidence_level"]) != "unseen":
        return
    result = await recompute_concept(db, concept_id)
    await db.commit()
    await notify_mastery_change(db, result)


async def notify_mastery_change(db: aiosqlite.Connection, result: Mapping[str, Any] | None) -> None:
    """Broadcast `mastery.updated` on /ws/events when the displayed level changed.

    Call after commit.
    """
    if not result or not result.get("changed"):
        return
    from app.reminders.scheduler import event_broadcaster  # local import: avoid a cycle

    summary = await get_topic_summary(db, str(result["topic_id"]))
    if summary is None:
        return
    await event_broadcaster.broadcast(
        {
            "type": "mastery.updated",
            "topic_id": result["topic_id"],
            "concept_id": result["concept_id"],
            "mastery_level": result["mastery_level"],
            "mastery_percent": summary["mastery_percent"],
            "source": "evidence",
        }
    )


async def backfill_legacy_mastery(conn: aiosqlite.Connection) -> None:
    """B5: run once when the Stage B columns are first added to an existing database."""
    await conn.execute(
        "UPDATE concepts SET mastery_source = 'self' WHERE mastery_level != 'unseen'"
    )
    cur = await conn.execute(
        "SELECT id, topic_id, concept_id, hints_used, updated_at FROM exercises WHERE status = 'passed'"
    )
    for ex in await cur.fetchall():
        await conn.execute(
            """
            INSERT INTO mastery_events (id, topic_id, concept_id, source, outcome, score, detail_json, created_at)
            VALUES (?, ?, ?, 'lab_pass', 'positive', NULL, ?, ?)
            """,
            (
                new_id(),
                ex["topic_id"],
                ex["concept_id"],
                json.dumps(
                    {"exercise_id": ex["id"], "hints_used": int(ex["hints_used"]), "concept_specific": False, "backfilled": True}
                ),
                ex["updated_at"],
            ),
        )
    c_cur = await conn.execute("SELECT id FROM concepts")
    for c in await c_cur.fetchall():
        await recompute_concept(conn, str(c["id"]))


async def concept_signals(db: aiosqlite.Connection, concept: Mapping[str, Any]) -> dict[str, Any]:
    """Evidence summary used by Blind Spots (B8) and the prerequisite gate (B9)."""
    events = await load_concept_events(db, str(concept["id"]))
    checks = [e for e in events if e["source"] == "check"]
    recent_scores = [float(e["score"]) for e in checks[-3:] if e["score"] is not None]
    lab_passes = [e for e in events if e["source"] == "lab_pass"]
    lab_fails = [e for e in events if e["source"] == "lab_fail"]
    m_cur = await db.execute(
        "SELECT COUNT(*) AS n FROM misconceptions WHERE concept_id = ? AND resolved = 0",
        (concept["id"],),
    )
    recalls = [e for e in events if e["source"] == "recall"]
    return {
        "has_practice": any(e["source"] in _PRACTICE_SOURCES for e in events),
        "check_count": len(checks),
        "recent_check_avg": (sum(recent_scores) / len(recent_scores)) if recent_scores else None,
        "latest_check_passed": (checks[-1]["outcome"] == "positive") if checks else None,
        "lab_passed": bool(lab_passes),
        "lab_attempted": bool(lab_passes or lab_fails),
        "min_hints_on_pass": min(
            (int(_detail(e).get("hints_used", 0) or 0) for e in lab_passes if _about_concept(e)),
            default=None,
        ),
        "only_general_lab": bool(lab_passes) and not any(_about_concept(e) for e in lab_passes),
        "unresolved_misconceptions": int((await m_cur.fetchone())["n"]),
        "latest_recall_failed": bool(recalls) and recalls[-1]["outcome"] == "negative",
        "freshness": (await load_freshness(db, concept_id=str(concept["id"])))[str(concept["id"])],
    }


def blind_spot_reasons(concept: Mapping[str, Any], signals: Mapping[str, Any]) -> list[str]:
    """B8: why a confident concept might not be as solid as it feels."""
    reasons: list[str] = []
    if not signals["has_practice"]:
        reasons.append("No lab or check yet: your confidence hasn't been tested.")
    avg = signals["recent_check_avg"]
    if avg is not None and avg < CHECK_PASS_SCORE:
        reasons.append(f"Recent checks average {round(avg * 100)}% (pass is {round(CHECK_PASS_SCORE * 100)}%).")
    if signals["latest_recall_failed"]:
        reasons.append("You missed its latest recall card.")
    if signals["lab_attempted"] and not signals["lab_passed"]:
        reasons.append("A lab was attempted but hasn't passed yet.")
    if signals["only_general_lab"]:
        reasons.append("Only a general practice lab has passed, not one about this concept.")
    min_hints = signals["min_hints_on_pass"]
    if min_hints is not None and min_hints > MASTERED_MAX_HINTS:
        reasons.append(f"The lab only passed with {min_hints} hints.")
    if signals["unresolved_misconceptions"]:
        n = signals["unresolved_misconceptions"]
        reasons.append(f"{n} unresolved misconception{'s' if n != 1 else ''} in your ledger.")
    level = str(concept.get("mastery_level") or "unseen")
    evidence = str(concept.get("evidence_level") or "unseen")
    if concept.get("mastery_source") == "self" and MASTERY_RANK.get(level, 0) > MASTERY_RANK.get(evidence, 0):
        reasons.append(f"Rated '{level}' by hand, but the evidence says '{evidence}'.")
    if signals["freshness"] == "due":
        if freshness(concept.get("last_evidence_at")) == "due":
            reasons.append(f"No successful practice in over {DUE_DAYS} days.")
        else:
            reasons.append("A recall card on it is due for review.")
    return reasons


def prerequisite_weakness(concept: Mapping[str, Any], signals: Mapping[str, Any]) -> str | None:
    """B9: a reason this prerequisite looks weak, or None if it looks solid."""
    evidence = str(concept.get("evidence_level") or "unseen")
    if signals.get("latest_check_passed") is False:
        return "Its latest check didn't pass."
    if evidence in ("unseen", "exposed"):
        return "Not practiced yet." if evidence == "unseen" else "Only explained so far, not practiced."
    return None


async def boss_fight_status(db: aiosqlite.Connection, topic_id: str) -> list[dict[str, Any]]:
    """C4: a module's boss fight opens once each of its concepts has a passed lab or check."""
    cur = await db.execute(
        """
        SELECT m.id AS module_id, m.title AS module_title, c.id AS concept_id, c.title AS concept_title,
               EXISTS(
                   SELECT 1 FROM mastery_events e
                   WHERE e.concept_id = c.id AND e.outcome = 'positive'
                     AND e.source IN ('lab_pass', 'check')
               ) AS proven
        FROM modules m JOIN concepts c ON c.module_id = m.id
        WHERE m.topic_id = ?
        ORDER BY m.order_index ASC, c.order_index ASC
        """,
        (topic_id,),
    )
    modules: dict[str, dict[str, Any]] = {}
    for row in await cur.fetchall():
        entry = modules.setdefault(
            str(row["module_id"]),
            {
                "module_id": str(row["module_id"]),
                "title": str(row["module_title"]),
                "concept_ids": [],
                "remaining": [],
                "won": False,
            },
        )
        entry["concept_ids"].append(str(row["concept_id"]))
        if not row["proven"]:
            entry["remaining"].append(str(row["concept_title"]))
    w_cur = await db.execute(
        "SELECT DISTINCT module_id FROM exercises WHERE topic_id = ? AND kind = 'boss' "
        "AND (status = 'passed' OR solution_unlocked = 1) AND module_id IS NOT NULL",
        (topic_id,),
    )
    won = {str(r["module_id"]) for r in await w_cur.fetchall()}
    # One concept has nothing to combine with.
    result = [m for m in modules.values() if len(m["concept_ids"]) >= 2]
    for m in result:
        m["won"] = m["module_id"] in won
        m["unlocked"] = not m["remaining"]
    return result
