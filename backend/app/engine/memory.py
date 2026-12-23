"""Phase 3 Stage D: Memory Engine (FSRS spaced repetition, self-writing cards,
blank-page recall grading, and misconception trick-question scheduling)."""

from __future__ import annotations

import json
import re
from collections.abc import Set
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Mapping, Sequence

import aiosqlite
import fsrs
from fastapi import HTTPException

from app.db.helpers import format_iso_utc, new_id, utc_now
from app.engine.model_tasks import BARE_TERMS_RULE, complete_task, keywords, parse_unit_score, require_provider
from app.engine.pedagogy import _extract_json_object
from app.models.schemas import RecallAuthorableKind, RecallRating
from app.providers.registry import get_task_provider_id

# Section 4.3: a resolved misconception returns 1, 3 and 8 weeks after it was resolved.
# Each value is the gap before that stage, so they add up to days 7, 21 and 56.
TRAP_INTERVAL_DAYS: dict[int, int] = {
    1: 7,
    2: 14,
    3: 35,
}

_VALID_SUGGEST_KINDS: tuple[RecallAuthorableKind, ...] = (
    "explain",
    "predict",
    "contrast",
    "blank_page",
)
_VALID_RATINGS: tuple[RecallRating, ...] = ("again", "hard", "good", "easy")

# A trap answer scoring below this means the old misconception is back.
TRAP_PASS_SCORE = 0.60

# Words from the card templates themselves; matching them proves nothing.
_CARD_TEMPLATE_WORDS = frozenset(
    "claim teammate concept explain answer question recall notes blank page looking".split()
)

# Injectable clock hook for deterministic fake-clock tests across API and engine calls.
_clock_override: Callable[[], datetime] | None = None


def set_clock(clock: Callable[[], datetime] | None) -> None:
    """Override the current UTC time used by the memory engine (tests only)."""
    global _clock_override
    _clock_override = clock


def current_time(now: datetime | None = None) -> datetime:
    dt = now if now is not None else (_clock_override() if _clock_override is not None else utc_now())
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _scheduler() -> fsrs.Scheduler:
    """Deterministic FSRS-6 scheduler tuned for daily study recall sessions.

    desired_retention=0.85 makes a card due when its recall probability falls to about
    0.85, so a concept goes Fresh (>=0.88) -> Fading (<0.88) -> Due (due_at); a single 10m learning step keeps Again/Hard short
    while graduating Good/Easy into multi-day intervals.
    """
    return fsrs.Scheduler(
        desired_retention=0.85,
        enable_fuzzing=False,
        learning_steps=(timedelta(minutes=10),),
        relearning_steps=(timedelta(minutes=10),),
    )


# --------------------------------------------------------------------------- FSRS helpers


def rating_to_fsrs(rating_str: str) -> fsrs.Rating:
    normalized = rating_str.strip().lower()
    mapping = {
        "again": fsrs.Rating.Again,
        "hard": fsrs.Rating.Hard,
        "good": fsrs.Rating.Good,
        "easy": fsrs.Rating.Easy,
    }
    if normalized not in mapping:
        raise ValueError(f"Unsupported recall rating: {rating_str!r}")
    return mapping[normalized]


def score_to_rating(score: float) -> RecallRating:
    clamped = max(0.0, min(1.0, float(score)))
    if clamped < 0.45:
        return "again"
    if clamped < 0.70:
        return "hard"
    if clamped < 0.90:
        return "good"
    return "easy"


def parse_fsrs_state(raw: str | Mapping[str, Any] | None) -> dict[str, Any]:
    if not raw:
        return {}
    if isinstance(raw, Mapping):
        return dict(raw)
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else {}
    except (TypeError, ValueError):
        return {}


def new_fsrs_card_state(
    due_at: datetime | None = None,
    *,
    now: datetime | None = None,
) -> tuple[dict[str, Any], str, float | None, float | None]:
    """Create an initial FSRS card state dictionary and scheduling metadata."""
    target_due = current_time(due_at) if due_at is not None else current_time(now)
    card = fsrs.Card(due=target_due)
    state = card.to_dict()
    return state, format_iso_utc(target_due), card.stability, card.difficulty


def review_fsrs_card(
    prev_state_dict: Mapping[str, Any] | None,
    rating_str: str,
    now: datetime | None = None,
) -> tuple[dict[str, Any], str, float | None, float | None, float]:
    """Advance an FSRS card state for one review.

    Returns (next_state_dict, due_iso, stability, difficulty, elapsed_days).
    """
    current = current_time(now)
    if prev_state_dict and prev_state_dict.get("card_id") is not None:
        card = fsrs.Card.from_dict(dict(prev_state_dict))
    else:
        card = fsrs.Card(due=current)

    if card.last_review is not None:
        elapsed_days = max(0.0, round((current - card.last_review).total_seconds() / 86400.0, 4))
    else:
        elapsed_days = 0.0

    next_card, _log = _scheduler().review_card(
        card,
        rating_to_fsrs(rating_str),
        review_datetime=current,
    )
    next_state = next_card.to_dict()
    due_iso = format_iso_utc(next_card.due)
    return next_state, due_iso, next_card.stability, next_card.difficulty, elapsed_days


def card_retrievability(
    state_dict: Mapping[str, Any] | None,
    now: datetime | None = None,
) -> float | None:
    """Return estimated recall probability (0.0..1.0), or None if never reviewed."""
    if not state_dict:
        return None
    if state_dict.get("stability") is None or state_dict.get("last_review") is None:
        return None
    try:
        card = fsrs.Card.from_dict(dict(state_dict))
    except Exception:
        return None
    current = current_time(now)
    if card.last_review is not None and current <= card.last_review:
        return 1.0
    try:
        r = float(_scheduler().get_card_retrievability(card, current_datetime=current))
    except Exception:
        return None
    return round(max(0.0, min(1.0, r)), 4)


# --------------------------------------------------------------------------- misconception traps


async def _trap_text(
    db: aiosqlite.Connection, misconception_row: Mapping[str, Any]
) -> tuple[str, str]:
    """The (prompt, answer_key) of a misconception's trick question."""
    c_cur = await db.execute(
        "SELECT title, summary FROM concepts WHERE id = ?",
        (str(misconception_row["concept_id"]),),
    )
    concept = await c_cur.fetchone()
    title = str(concept["title"]) if concept else "this concept"
    summary = str(concept["summary"] or "").strip() if concept else ""
    desc = str(misconception_row.get("description") or "").strip()
    resolution = str(misconception_row.get("resolution_note") or "").strip()

    # Never reveals that the claim is already known to be wrong.
    prompt = (
        f"Sanity-check this reasoning about {title}: "
        f'A colleague argues: "{desc}" '
        "Does that hold up, or is there a flaw? Explain which mental model actually applies and why."
    )
    key_parts: list[str] = []
    if resolution:
        key_parts.append(f"Correct model: {resolution}")
    elif summary:
        key_parts.append(f"Correct model for {title}: {summary}")
    key_parts.append(f"Flaw in claim: {desc}")
    return prompt, " ".join(key_parts)


async def refresh_trap_text(
    db: aiosqlite.Connection, misconception_row: Mapping[str, Any]
) -> None:
    """Keep the trick question in step with an edited misconception. Does not commit."""
    prompt, answer_key = await _trap_text(db, misconception_row)
    await db.execute(
        """
        UPDATE review_cards SET prompt = ?, answer_key = ?
        WHERE misconception_id = ? AND kind = 'misconception_trap'
        """,
        (prompt, answer_key, str(misconception_row["id"])),
    )


async def schedule_misconception_trap(
    db: aiosqlite.Connection,
    misconception_row: Mapping[str, Any],
    now: datetime | None = None,
) -> dict[str, Any]:
    """Schedule (or re-arm) a disguised trick-question card 1 week after resolution.

    Does not commit so callers can commit atomically with the misconception update.
    """
    current = current_time(now)
    now_iso = format_iso_utc(current)
    due_dt = current + timedelta(days=TRAP_INTERVAL_DAYS[1])
    due_iso = format_iso_utc(due_dt)

    mid = str(misconception_row["id"])
    concept_id = str(misconception_row["concept_id"])
    topic_id = str(misconception_row["topic_id"])

    prompt, answer_key = await _trap_text(db, misconception_row)

    existing_cur = await db.execute(
        """
        SELECT * FROM review_cards
        WHERE misconception_id = ? AND kind = 'misconception_trap' AND suspended = 0
        ORDER BY created_at DESC
        LIMIT 1
        """,
        (mid,),
    )
    existing = await existing_cur.fetchone()
    if existing is not None:
        # Re-arm the stage 1 trap when the misconception was reopened and resolved again.
        prev_state = parse_fsrs_state(existing["fsrs_state_json"])
        if prev_state:
            prev_state["due"] = due_dt.isoformat()
        else:
            prev_state, _, _, _ = new_fsrs_card_state(due_at=due_dt)
        await db.execute(
            """
            UPDATE review_cards
            SET trap_stage = 1, due_at = ?, fsrs_state_json = ?, prompt = ?, answer_key = ?
            WHERE id = ?
            """,
            (due_iso, json.dumps(prev_state), prompt, answer_key, existing["id"]),
        )
        refreshed = await db.execute("SELECT * FROM review_cards WHERE id = ?", (existing["id"],))
        return dict(await refreshed.fetchone())

    state, _, stability, difficulty = new_fsrs_card_state(due_at=due_dt)
    card_id = new_id()
    await db.execute(
        """
        INSERT INTO review_cards (
            id, topic_id, concept_id, kind, prompt, answer_key, source,
            misconception_id, trap_stage, fsrs_state_json, due_at,
            stability, difficulty, reps, suspended, created_at, last_reviewed_at
        )
        VALUES (?, ?, ?, 'misconception_trap', ?, ?, 'misconception', ?, 1, ?, ?, ?, ?, 0, 0, ?, NULL)
        """,
        (
            card_id,
            topic_id,
            concept_id,
            prompt,
            answer_key,
            mid,
            json.dumps(state),
            due_iso,
            stability,
            difficulty,
            now_iso,
        ),
    )
    cur = await db.execute("SELECT * FROM review_cards WHERE id = ?", (card_id,))
    return dict(await cur.fetchone())


def apply_trap_schedule(
    card: Mapping[str, Any],
    *,
    applied_rating: RecallRating,
    next_state: dict[str, Any],
    default_due_iso: str,
    now: datetime,
) -> tuple[int | None, str, dict[str, Any], bool]:
    """Compute next (trap_stage, due_iso, next_state, should_reopen) for a trap card."""
    if str(card.get("kind")) != "misconception_trap":
        return card.get("trap_stage"), default_due_iso, next_state, False

    if applied_rating == "again":
        # Failed the trap: reset to stage 1 and signal automatic misconception reopen.
        return 1, default_due_iso, next_state, True

    stage = int(card.get("trap_stage") or 1)
    if stage >= max(TRAP_INTERVAL_DAYS):
        return stage, default_due_iso, next_state, False  # all traps passed: normal FSRS spacing
    due_dt = now + timedelta(days=TRAP_INTERVAL_DAYS[stage + 1])
    return stage + 1, format_iso_utc(due_dt), {**next_state, "due": due_dt.isoformat()}, False


# --------------------------------------------------------------------------- text helpers


def _keywords(*texts: str, limit: int = 16) -> list[str]:
    return keywords(*texts, limit=limit, ignore=_CARD_TEMPLATE_WORDS)


def _extract_reference_points(*texts: str, limit: int = 8) -> list[str]:
    """Split notes/summaries into concise clauses for concrete gap reporting."""
    points: list[str] = []
    seen: set[str] = set()
    for text in texts:
        if not text:
            continue
        for raw_line in text.splitlines():
            cleaned = re.sub(r"^[\s#*\-\d.)]+", "", raw_line).strip()
            if not cleaned or len(cleaned) < 8:
                continue
            for sentence in re.split(r"(?<=[.!?;])\s+", cleaned):
                clause = sentence.strip().rstrip(".")
                if len(clause) < 8:
                    continue
                key = clause.lower()
                if key not in seen:
                    seen.add(key)
                    points.append(clause[:180])
                if len(points) >= limit:
                    return points
    return points


# --------------------------------------------------------------------------- card suggestions (4.2)


def _prompt_key(prompt: str) -> str:
    return " ".join(prompt.lower().split())


async def _studied_material(
    db: aiosqlite.Connection, concept_id: str, source: str, challenge_id: str | None
) -> str:
    """What the learner just did (4.2: cards come from the session, lab or review)."""
    if source == "tutor":
        cur = await db.execute(
            """
            SELECT role, content FROM messages
            WHERE session_id = (
                SELECT s.id FROM sessions s
                WHERE s.concept_id = ? AND EXISTS (SELECT 1 FROM messages m WHERE m.session_id = s.id)
                ORDER BY s.updated_at DESC LIMIT 1
            )
            ORDER BY created_at DESC, rowid DESC LIMIT 8
            """,
            (concept_id,),
        )
        turns = [
            f"{'Learner' if r['role'] == 'user' else 'Tutor'}: {str(r['content'])[:800]}"
            for r in reversed(list(await cur.fetchall()))
        ]
        return "Recent tutor conversation:\n" + "\n".join(turns) if turns else ""
    if source == "lab":
        # Never select solution_json here (Guardrail 12).
        cur = await db.execute(
            "SELECT title, prompt FROM exercises WHERE concept_id = ? ORDER BY updated_at DESC LIMIT 1",
            (concept_id,),
        )
        lab = await cur.fetchone()
        return f"Lab: {lab['title']}\n{str(lab['prompt'])[:3000]}" if lab else ""
    if source == "review" and challenge_id:
        cur = await db.execute(
            """
            SELECT c.title, c.summary, a.feedback_md
            FROM review_challenges c JOIN review_attempts a ON a.challenge_id = c.id
            WHERE c.id = ? ORDER BY a.completed_at DESC LIMIT 1
            """,
            (challenge_id,),
        )
        review = await cur.fetchone()
        if review is None:
            return ""
        return (
            f"Code review: {review['title']}\n{str(review['summary'])[:1000]}\n"
            f"Feedback on the learner's review:\n{str(review['feedback_md'])[:2000]}"
        )
    return ""


def _deterministic_card_suggestions(
    concept: Mapping[str, Any],
    *,
    note_body: str,
    misconception_desc: str | None,
    has_exercise: bool,
    source: str,
    count: int,
    existing_prompts: Set[str] = frozenset(),
) -> list[dict[str, Any]]:
    title = str(concept.get("title") or "this concept").strip()
    summary = str(concept.get("summary") or f"Core mechanics and tradeoffs of {title}.").strip()
    note_excerpt = " ".join(note_body.split())[:260].strip()

    explain_key = summary
    if note_excerpt:
        explain_key = f"{summary} Key note: {note_excerpt}"

    if has_exercise:
        second_card: dict[str, Any] = {
            "kind": "predict",
            "prompt": (
                f"In a small implementation of {title}, what happens on an edge-case input "
                "(empty input, duplicate entries, or boundary state), and why?"
            ),
            "answer_key": (
                f"Predict the edge-case behavior using {title}: {summary}"
                + (f" Watch out for: {misconception_desc}" if misconception_desc else "")
            ),
            "source": source,
        }
    else:
        contrast_focus = (
            f"the misconception '{misconception_desc}'"
            if misconception_desc
            else f"a naive alternative to {title}"
        )
        second_card = {
            "kind": "contrast",
            "prompt": (
                f"Contrast {title} with {contrast_focus}. "
                "When does each apply, and what breaks if you pick the wrong one?"
            ),
            "answer_key": (
                f"{title} differs because: {summary}"
                + (f" Pitfall to avoid: {misconception_desc}." if misconception_desc else "")
            ),
            "source": source,
        }

    blank_key_parts = [summary]
    if note_excerpt:
        blank_key_parts.append(note_excerpt)
    if misconception_desc:
        blank_key_parts.append(f"Avoid confusing with: {misconception_desc}")

    pool: list[dict[str, Any]] = [
        {
            "kind": "explain",
            "prompt": f"Explain {title} in 2-3 sentences in your own words, including the problem it solves.",
            "answer_key": explain_key,
            "source": source,
        },
        second_card,
        {
            "kind": "blank_page",
            "prompt": (
                f"Blank-page recall: Without looking at your notes, write down everything you know "
                f"about {title} — its core idea, how it works, and key pitfalls."
            ),
            "answer_key": " ".join(blank_key_parts),
            "source": source,
        },
        {
            "kind": "contrast" if has_exercise else "predict",
            "prompt": (
                f"When would you choose NOT to use {title}, and what failure mode signals a misuse?"
                if has_exercise
                else f"Trace a concrete scenario using {title}: what output or state change do you expect?"
            ),
            "answer_key": f"Apply {title} carefully: {summary}",
            "source": source,
        },
        {
            "kind": "explain",
            "prompt": f"What invariant or guarantee does {title} depend on to work correctly?",
            "answer_key": explain_key,
            "source": source,
        },
    ]
    fresh = [c for c in pool if _prompt_key(c["prompt"]) not in existing_prompts]
    return fresh[:count]


def _suggest_cards_prompt(
    *,
    topic_title: str,
    concept: Mapping[str, Any],
    note_body: str,
    misconceptions: list[str],
    material: str,
    existing_prompts: Sequence[str],
    count: int,
) -> tuple[str, str]:
    system = (
        "You write crisp spaced-repetition recall cards for a self-directed learner. "
        "Each card tests active recall, prediction, contrast, or blank-page synthesis — never trivia. "
        "Respond with strict JSON only."
    )
    note_section = f"\nLearner's personal note:\n{note_body[:1500]}\n" if note_body.strip() else ""
    misc_section = (
        "\nRecorded misconceptions:\n" + "\n".join(f"- {m}" for m in misconceptions[:5]) + "\n"
        if misconceptions
        else ""
    )
    material_section = (
        f"\nWhat the learner just worked on (base the cards on this):\n{material}\n" if material else ""
    )
    deck_section = (
        "\nAlready in the learner's deck, don't repeat:\n"
        + "\n".join(f"- {p[:200]}" for p in existing_prompts[:20])
        + "\n"
        if existing_prompts
        else ""
    )
    user = (
        f"Topic: {topic_title}\n"
        f"Concept: {concept.get('title', '')}\n"
        f"Summary: {concept.get('summary', '')}\n"
        f"{note_section}{misc_section}{material_section}{deck_section}\n"
        f"Generate exactly {count} recall cards using a mix of kinds from: "
        '"explain", "predict", "contrast", "blank_page".\n'
        'Return strict JSON: {"cards": [{"kind": "explain", "prompt": "...", "answer_key": "..."}]}'
    )
    return system, user


def _parse_suggested_cards(raw: str, *, source: str, count: int) -> list[dict[str, Any]] | None:
    parsed = _extract_json_object(raw)
    if not parsed or not isinstance(parsed.get("cards"), list):
        return None
    cards: list[dict[str, Any]] = []
    for item in parsed["cards"]:
        if not isinstance(item, dict):
            continue
        kind = str(item.get("kind") or "explain").strip().lower()
        if kind not in _VALID_SUGGEST_KINDS:
            kind = "explain"
        prompt = str(item.get("prompt") or "").strip()
        answer_key = str(item.get("answer_key") or "").strip()
        if not prompt or not answer_key:  # nothing to grade against without a key
            continue
        cards.append(
            {
                "kind": kind,
                "prompt": prompt[:2000],
                "answer_key": answer_key[:4000],
                "source": source,
            }
        )
    return cards[:count] if cards else None


async def suggest_cards_for_concept(
    db: aiosqlite.Connection,
    concept_id: str,
    *,
    source: str = "tutor",
    provider_id: str | None = None,
    count: int = 3,
    challenge_id: str | None = None,
) -> tuple[list[dict[str, Any]], str, str]:
    """Draft up to `count` recall cards for a concept, leaving out ones already in the deck.

    Returns (suggestions, provider_id, generator["model"|"offline"]).
    """
    c_cur = await db.execute("SELECT * FROM concepts WHERE id = ?", (concept_id,))
    c_row = await c_cur.fetchone()
    if c_row is None:
        raise HTTPException(status_code=404, detail="Concept not found.")
    concept = dict(c_row)

    t_cur = await db.execute("SELECT title FROM topics WHERE id = ?", (concept["topic_id"],))
    t_row = await t_cur.fetchone()
    topic_title = str(t_row["title"]) if t_row else ""

    n_cur = await db.execute("SELECT markdown_body FROM notes WHERE concept_id = ?", (concept_id,))
    n_row = await n_cur.fetchone()
    note_body = str(n_row["markdown_body"] or "") if n_row else ""

    m_cur = await db.execute(
        "SELECT description FROM misconceptions WHERE concept_id = ? ORDER BY created_at DESC LIMIT 5",
        (concept_id,),
    )
    misconceptions = [str(r["description"]) for r in await m_cur.fetchall()]

    e_cur = await db.execute(
        "SELECT 1 FROM exercises WHERE concept_id = ? LIMIT 1",
        (concept_id,),
    )
    has_exercise = await e_cur.fetchone() is not None

    d_cur = await db.execute(
        "SELECT prompt FROM review_cards WHERE concept_id = ? AND kind != 'misconception_trap' "
        "ORDER BY created_at DESC",
        (concept_id,),
    )
    deck_prompts = [str(r["prompt"]) for r in await d_cur.fetchall()]
    deck_keys = {_prompt_key(p) for p in deck_prompts}

    provider = require_provider(get_task_provider_id("tutor", provider_id))

    if provider.id == "mock":
        cards = _deterministic_card_suggestions(
            concept,
            note_body=note_body,
            misconception_desc=misconceptions[0] if misconceptions else None,
            has_exercise=has_exercise,
            source=source,
            count=count,
            existing_prompts=deck_keys,
        )
        return cards, provider.id, "offline"

    system, prompt = _suggest_cards_prompt(
        topic_title=topic_title,
        concept=concept,
        note_body=note_body,
        misconceptions=misconceptions,
        material=await _studied_material(db, concept_id, source, challenge_id),
        existing_prompts=deck_prompts,
        count=count,
    )
    parsed_cards: list[dict[str, Any]] | None = None
    for _ in range(2):  # retry once on unreadable JSON
        raw = await complete_task(provider, system, prompt, "recall_suggest")
        parsed_cards = _parse_suggested_cards(raw, source=source, count=count)
        if parsed_cards:
            break
    if not parsed_cards:
        raise HTTPException(
            status_code=502,
            detail=f"{provider.name} returned card suggestions the app couldn't read. Try again.",
        )
    new_cards = [c for c in parsed_cards if _prompt_key(c["prompt"]) not in deck_keys]
    return new_cards, provider.id, "model"


# --------------------------------------------------------------------------- recall grading (4.2)


def _heuristic_grade_recall(
    card: Mapping[str, Any],
    concept: Mapping[str, Any],
    note_body: str,
    answer: str,
) -> tuple[float, RecallRating, str, list[str], str]:
    """Deterministic offline grader used ONLY when the learner chose the mock provider."""
    cleaned_answer = (answer or "").strip()
    kind = str(card.get("kind") or "explain")
    answer_key = str(card.get("answer_key") or "").strip()
    summary = str(concept.get("summary") or "").strip()
    title = str(concept.get("title") or "").strip()

    if kind == "blank_page":
        ref_texts = [answer_key, summary, note_body]
    elif kind == "misconception_trap" and "Flaw in claim:" in answer_key:
        # Prioritize the correct mental model over the flawed claim text during offline grading.
        primary_key = answer_key.split("Flaw in claim:", 1)[0].strip()
        ref_texts = [primary_key or summary]
    else:
        ref_texts = [answer_key or summary]

    ref_points = _extract_reference_points(*ref_texts, limit=6)
    # The title helps match an answer, but it isn't a point the learner could have missed.
    ref_keywords = _keywords(*ref_texts, *([title] if kind != "blank_page" else []), limit=16)

    if len(cleaned_answer) < 12:
        gaps = ref_points[:4] if ref_points else ref_keywords[:4]
        return (
            0.0,
            "again",
            "Too brief to demonstrate recall. Review the key points and try explaining from memory.",
            gaps,
            "offline",
        )

    lowered = cleaned_answer.lower()
    hits = [kw for kw in ref_keywords if kw in lowered]
    missing_kw = [kw for kw in ref_keywords if kw not in lowered]

    if not ref_keywords:
        score = 0.8 if len(cleaned_answer) >= 40 else 0.55
    elif not hits:
        score = 0.15
    else:
        target = max(2, min(len(ref_keywords), 7))
        ratio = min(1.0, len(hits) / target)
        score = round(min(1.0, 0.25 + 0.75 * ratio), 2)

    # Identify concrete gaps: for blank_page (or when reference points exist), check which
    # clauses from the notes/summary/answer_key have little or no keyword overlap with the answer.
    gaps: list[str] = []
    if kind == "blank_page" or score < 0.90:
        for point in ref_points:
            p_kw = _keywords(point, limit=6)
            if not p_kw:
                continue
            p_hits = sum(1 for kw in p_kw if kw in lowered)
            if p_hits / len(p_kw) < 0.5:
                gaps.append(point)
            if len(gaps) >= 5:
                break
        if not gaps and score < 0.90 and missing_kw:
            gaps = [f"Mention: {kw}" for kw in missing_kw[:4]]

    suggested = score_to_rating(score)
    if kind == "misconception_trap" and score < TRAP_PASS_SCORE:
        suggested = "again"

    if score >= 0.90:
        feedback = "Strong recall — you covered the core mechanics and key details cleanly."
    elif score >= 0.70:
        feedback = "Solid recall. A couple of finer points from the answer key could be sharper."
    elif score >= 0.45:
        feedback = "Partial recall. You remembered some pieces, but important details were missing."
    else:
        feedback = "Missed the core points. Review the answer key carefully and revisit this card soon."

    return score, suggested, feedback, gaps, "offline"


def _recall_grading_prompt(
    card: Mapping[str, Any],
    concept: Mapping[str, Any],
    note_body: str,
    answer: str,
) -> tuple[str, str]:
    kind = str(card.get("kind") or "explain")
    system = (
        "You grade a learner's active-recall answer fairly and concisely. "
        "Score from 0.0 to 1.0 based on conceptual correctness and completeness (wording does not matter). "
        f"{BARE_TERMS_RULE}"
        'Assign an FSRS rating: "again" (forgot/wrong), "hard" (partial/struggled), '
        '"good" (solid recall), or "easy" (complete and effortless). '
        "List concrete missing points in gaps (empty list if nothing important was missed). "
        "Respond with strict JSON only."
    )
    extra_ref = ""
    if kind == "blank_page" and note_body.strip():
        extra_ref = f"\nLearner's saved personal note (compare against this too):\n{note_body[:2000]}\n"
    if kind == "misconception_trap":
        extra_ref += (
            "\nNote: This is a misconception trap card. If the learner agrees with the flawed claim "
            'or fails to identify the core mistake, rate "again" with score < 0.5.\n'
        )
    user = (
        f"Concept: {concept.get('title', '')}\n"
        f"Concept summary: {concept.get('summary', '')}\n"
        f"Card kind: {kind}\n"
        f"Prompt: {card.get('prompt', '')}\n"
        f"Reference answer key: {card.get('answer_key', '')}"
        f"{extra_ref}\n"
        f"Learner's answer:\n{answer}\n\n"
        'Return strict JSON: {"score": 0.0, "rating": "again|hard|good|easy", '
        '"feedback": "1-2 concise sentences", "gaps": ["missing point 1"]}'
    )
    return system, user


def _parse_recall_grade(
    raw: str,
    *,
    kind: str,
) -> tuple[float, RecallRating, str, list[str]] | None:
    parsed = _extract_json_object(raw)
    score = parse_unit_score(parsed.get("score")) if parsed else None
    if score is None:
        return None

    # Follow the model's rating only while it roughly agrees with its own score;
    # {"score": 0.1, "rating": "easy"} must not push the card months away.
    rating = score_to_rating(score)
    raw_rating = str(parsed.get("rating") or "").strip().lower()
    if raw_rating in _VALID_RATINGS and (
        abs(_VALID_RATINGS.index(raw_rating) - _VALID_RATINGS.index(rating)) <= 1  # type: ignore[arg-type]
    ):
        rating = raw_rating  # type: ignore[assignment]
    if rating in ("good", "easy") and score_to_rating(score) in ("again", "hard"):
        rating = "hard"  # a failing answer isn't put off as if it were known
    if kind == "misconception_trap" and score < TRAP_PASS_SCORE:
        rating = "again"

    feedback = str(parsed.get("feedback") or "").strip()[:800] or "Graded by model."
    raw_gaps = parsed.get("gaps") or []
    gaps = [
        str(g).strip()[:300]
        for g in (raw_gaps if isinstance(raw_gaps, list) else [])
        if str(g).strip()
    ][:6]
    return score, rating, feedback, gaps


async def grade_recall_answer(
    card: Mapping[str, Any],
    concept: Mapping[str, Any],
    note_body: str,
    answer: str,
    *,
    provider_id: str | None = None,
) -> tuple[float, RecallRating, str, list[str], str]:
    """Grade a recall card answer.

    Returns (score, suggested_rating, feedback, gaps, grader["model"|"offline"]).
    Never silently swaps in mock when a real provider fails.
    """
    provider = require_provider(get_task_provider_id("tutor", provider_id))
    if provider.id == "mock":
        return _heuristic_grade_recall(card, concept, note_body, answer)

    system, prompt = _recall_grading_prompt(card, concept, note_body, answer)
    parsed: tuple[float, RecallRating, str, list[str]] | None = None
    kind = str(card.get("kind") or "explain")
    for _ in range(2):  # retry once on unreadable JSON
        raw = await complete_task(provider, system, prompt, "recall_grade")
        parsed = _parse_recall_grade(raw, kind=kind)
        if parsed is not None:
            break
    if parsed is None:
        raise HTTPException(
            status_code=502,
            detail=f"{provider.name} returned a recall grade the app couldn't read. Nothing was recorded; try again.",
        )
    score, suggested_rating, feedback, gaps = parsed
    return score, suggested_rating, feedback, gaps, "model"
