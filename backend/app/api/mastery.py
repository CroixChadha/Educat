"""Phase 3 Stage B: evidence log, checks ("Test me"), Blind Spots and prerequisite status."""

from __future__ import annotations

import json
from typing import Any, Mapping, Sequence

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException, status

from app.db.database import get_db
from app.db.helpers import new_id, touch_topic_last_studied, utc_now_iso
from app.engine.mastery import (
    BLIND_SPOT_CONFIDENCE,
    CHECK_PASS_SCORE,
    blind_spot_reasons,
    concept_signals,
    notify_mastery_change,
    prerequisite_weakness,
    record_event,
)
from app.engine.model_tasks import (
    BARE_TERMS_RULE,
    complete_task,
    keywords,
    parse_unit_score,
    require_provider,
)
from app.engine.pedagogy import _extract_json_object
from app.models.schemas import (
    BlindSpotOut,
    CheckCreate,
    CheckOut,
    CheckQuestionOut,
    CheckResultOut,
    CheckSubmit,
    MasteryEventOut,
    PrerequisiteOut,
    PrerequisiteStatusOut,
)
from app.providers.registry import get_task_provider_id

router = APIRouter(prefix="/api", tags=["mastery"])

CHECK_QUESTION_COUNT = 3
_MAX_ANSWER_CHARS = 4000


# --------------------------------------------------------------------------- helpers


async def _get_concept(db: aiosqlite.Connection, concept_id: str) -> dict[str, Any]:
    cur = await db.execute("SELECT * FROM concepts WHERE id = ?", (concept_id,))
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Concept not found.")
    return dict(row)


def deterministic_questions(concept: Mapping[str, Any]) -> list[dict[str, Any]]:
    """Offline questions (mock provider, or when a model returns unusable JSON)."""
    title = str(concept.get("title") or "this concept")
    summary = str(concept.get("summary") or "")
    points = keywords(title, summary, limit=6) or [title.lower()]
    return [
        {
            "question": f"In two or three sentences, explain {title} in your own words.",
            "expected_points": points,
        },
        {
            "question": f"Give one concrete example where {title} matters, and say what would go wrong without it.",
            "expected_points": points[:4],
        },
        {
            "question": f"What is one common mistake people make with {title}, and how would you avoid it?",
            "expected_points": points[:3],
        },
    ]


def heuristic_grade(
    concept: Mapping[str, Any],
    questions: Sequence[Mapping[str, Any]],
    answers: Sequence[str],
) -> tuple[list[dict[str, Any]], list[str]]:
    """Deterministic keyword-overlap grader, used only with the offline mock provider."""
    results: list[dict[str, Any]] = []
    suggestions: list[str] = []
    title = str(concept.get("title") or "this concept")
    for idx, q in enumerate(questions):
        answer = (answers[idx] if idx < len(answers) else "").strip()
        expected = [str(p) for p in q.get("expected_points", [])]
        expected_words = keywords(" ".join(expected), str(concept.get("title") or ""), limit=8)
        if len(answer) < 15:
            score = 0.0
            feedback = "Too short to grade. Try answering in full sentences."
        else:
            lowered = answer.lower()
            hits = [k for k in expected_words if k in lowered]
            target = max(2, min(len(expected_words), 4))
            score = round(min(1.0, 0.4 + 0.6 * (len(hits) / target)), 2)
            missing = [k for k in expected_words if k not in hits][:4]
            feedback = (
                "Covers the key ideas."
                if not missing or score >= 0.9
                else f"Good start. Consider also covering: {', '.join(missing)}."
            )
        # A blank or tiny answer isn't a misconception; an attempted one that missed may be.
        if len(answer) >= 15 and score < CHECK_PASS_SCORE:
            suggestions.append(f"Unclear on {title}: {str(q.get('question', ''))[:120]}")
        results.append(
            {"index": idx, "score": score, "feedback": feedback, "expected_points": expected}
        )
    return results, suggestions


def _check_generation_prompt(concept: Mapping[str, Any], topic_title: str) -> tuple[str, str]:
    system = (
        "You write short-answer comprehension checks for a self-directed learner. "
        "Questions must require recall and reasoning in the learner's own words, not "
        "recognition (no multiple choice, no yes/no). Respond with strict JSON only."
    )
    user = (
        f"Topic: {topic_title}\n"
        f"Concept: {concept.get('title', '')}\n"
        f"Concept summary: {concept.get('summary', '')}\n\n"
        f"Write exactly {CHECK_QUESTION_COUNT} questions of rising difficulty: "
        "1) explain the core idea, 2) apply it to a concrete case, 3) a 'what breaks if...' "
        "or common-mistake question. For each, list 2 to 5 short expected_points a good "
        "answer covers.\n"
        'Return: {"questions": [{"question": "...", "expected_points": ["...", "..."]}]}'
    )
    return system, user


def _parse_generated_questions(raw: str) -> list[dict[str, Any]] | None:
    parsed = _extract_json_object(raw)
    if not parsed or not isinstance(parsed.get("questions"), list):
        return None
    questions: list[dict[str, Any]] = []
    for item in parsed["questions"]:
        if not isinstance(item, dict):
            continue
        question = str(item.get("question") or "").strip()
        points = item.get("expected_points") or []
        if not question:
            continue
        questions.append(
            {
                "question": question[:600],
                "expected_points": [str(p).strip()[:200] for p in points if str(p).strip()][:6],
            }
        )
    return questions[:CHECK_QUESTION_COUNT] if len(questions) >= CHECK_QUESTION_COUNT else None


def _grading_prompt(
    concept: Mapping[str, Any], questions: Sequence[Mapping[str, Any]], answers: Sequence[str]
) -> tuple[str, str]:
    system = (
        "You grade a learner's short answers fairly and briefly. Score each answer from 0.0 "
        "to 1.0 on correctness and coverage of the expected points (wording doesn't matter). "
        f"{BARE_TERMS_RULE}"
        "Feedback is one or two sentences: what was right, what was missing. Never rewrite "
        "the full answer. Respond with strict JSON only."
    )
    blocks = []
    for idx, q in enumerate(questions):
        answer = answers[idx] if idx < len(answers) else ""
        blocks.append(
            f"Q{idx}: {q.get('question', '')}\n"
            f"Expected points: {json.dumps(q.get('expected_points', []))}\n"
            f"Learner answer: {answer}"
        )
    user = (
        f"Concept: {concept.get('title', '')}\nSummary: {concept.get('summary', '')}\n\n"
        + "\n\n".join(blocks)
        + "\n\nAlso list misconceptions: wrong beliefs an answer actually states, each as one "
        "short sentence. Leaving something out, saying 'I don't know' or being vague is not a "
        "misconception. Use an empty list if there are none.\n"
        'Return: {"results": [{"index": 0, "score": 0.0, "feedback": "..."}], '
        '"misconceptions": ["..."]}'
    )
    return system, user


def _parse_grades(
    raw: str, questions: Sequence[Mapping[str, Any]]
) -> tuple[list[dict[str, Any]], list[str]] | None:
    parsed = _extract_json_object(raw)
    if not parsed or not isinstance(parsed.get("results"), list):
        return None
    by_index: dict[int, dict[str, Any]] = {}
    for item in parsed["results"]:
        if not isinstance(item, dict):
            continue
        try:
            idx = int(item.get("index", -1))
        except (TypeError, ValueError):
            continue
        score = parse_unit_score(item.get("score"))
        if score is not None and 0 <= idx < len(questions):
            by_index[idx] = {
                "index": idx,
                "score": score,
                "feedback": str(item.get("feedback") or "")[:600],
                "expected_points": list(questions[idx].get("expected_points", [])),
            }
    if len(by_index) != len(questions):
        return None
    raw_mis = parsed.get("misconceptions") or []
    misconceptions = [
        str(m).strip()[:300]
        for m in (raw_mis if isinstance(raw_mis, list) else [])
        if str(m).strip() and str(m).strip().lower() not in ("none", "n/a")
    ][:3]
    return [by_index[i] for i in range(len(questions))], misconceptions


def _row_to_check(row: Mapping[str, Any], **extra: Any) -> CheckOut:
    questions = json.loads(row["questions_json"] or "[]")
    results = json.loads(row["results_json"] or "[]")
    graded = row["status"] == "graded"
    return CheckOut(
        id=str(row["id"]),
        concept_id=str(row["concept_id"]),
        topic_id=str(row["topic_id"]),
        kind=row["kind"],
        provider=str(row["provider"]),
        status=row["status"],
        question_source=row["question_source"],
        grader=row["grader"],
        questions=[
            CheckQuestionOut(index=i, question=str(q.get("question", "")))
            for i, q in enumerate(questions)
        ],
        answers=json.loads(row["answers_json"] or "[]"),
        # Expected points are only revealed after grading.
        results=[CheckResultOut(**r) for r in results] if graded else [],
        score=row["score"],
        passed=None if row["passed"] is None else bool(row["passed"]),
        pass_score=CHECK_PASS_SCORE,
        created_at=str(row["created_at"]),
        graded_at=row["graded_at"],
        **extra,
    )


# --------------------------------------------------------------------------- evidence


@router.get("/concepts/{concept_id}/evidence", response_model=list[MasteryEventOut])
async def list_concept_evidence(
    concept_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> list[MasteryEventOut]:
    await _get_concept(db, concept_id)
    cur = await db.execute(
        "SELECT * FROM mastery_events WHERE concept_id = ? ORDER BY created_at DESC, rowid DESC",
        (concept_id,),
    )
    events: list[MasteryEventOut] = []
    for row in await cur.fetchall():
        try:
            detail = json.loads(row["detail_json"] or "{}")
        except ValueError:
            detail = {}
        events.append(
            MasteryEventOut(
                id=str(row["id"]),
                concept_id=str(row["concept_id"]),
                source=str(row["source"]),
                outcome=row["outcome"],
                score=row["score"],
                detail=detail if isinstance(detail, dict) else {},
                created_at=str(row["created_at"]),
            )
        )
    return events


# --------------------------------------------------------------------------- checks


@router.post(
    "/concepts/{concept_id}/checks",
    response_model=CheckOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_check(
    concept_id: str,
    payload: CheckCreate,
    db: aiosqlite.Connection = Depends(get_db),
) -> CheckOut:
    concept = await _get_concept(db, concept_id)
    t_cur = await db.execute("SELECT title FROM topics WHERE id = ?", (concept["topic_id"],))
    t_row = await t_cur.fetchone()
    topic_title = str(t_row["title"]) if t_row else ""

    provider = require_provider(get_task_provider_id("tutor", payload.provider))
    questions: list[dict[str, Any]] | None = None
    if provider.id != "mock":
        system, prompt = _check_generation_prompt(concept, topic_title)
        questions = _parse_generated_questions(
            await complete_task(provider, system, prompt, "check_generate")
        )
        if questions is None:
            raise HTTPException(502, "The model returned unusable questions. No check was recorded.")
    question_source = "model" if questions is not None else "offline"
    if questions is None:
        questions = deterministic_questions(concept)

    check_id = new_id()
    now = utc_now_iso()
    await db.execute(
        """
        INSERT INTO concept_checks (
            id, topic_id, concept_id, kind, provider, status, question_source, questions_json, created_at
        )
        VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?)
        """,
        (
            check_id,
            concept["topic_id"],
            concept_id,
            payload.kind,
            provider.id,
            question_source,
            json.dumps(questions),
            now,
        ),
    )
    await db.commit()
    cur = await db.execute("SELECT * FROM concept_checks WHERE id = ?", (check_id,))
    return _row_to_check(await cur.fetchone())


@router.get("/checks/{check_id}", response_model=CheckOut)
async def get_check(
    check_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> CheckOut:
    cur = await db.execute("SELECT * FROM concept_checks WHERE id = ?", (check_id,))
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Check not found.")
    return _row_to_check(row)


@router.post("/checks/{check_id}/submit", response_model=CheckOut)
async def submit_check(
    check_id: str,
    payload: CheckSubmit,
    db: aiosqlite.Connection = Depends(get_db),
) -> CheckOut:
    cur = await db.execute("SELECT * FROM concept_checks WHERE id = ?", (check_id,))
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Check not found.")
    if row["status"] == "graded":
        raise HTTPException(status_code=409, detail="This check was already graded.")

    concept = await _get_concept(db, str(row["concept_id"]))
    questions = json.loads(row["questions_json"] or "[]")
    answers = [str(a)[:_MAX_ANSWER_CHARS] for a in payload.answers][: len(questions)]
    if len(answers) < len(questions):
        answers += [""] * (len(questions) - len(answers))

    provider = require_provider(
        (payload.provider or "").strip().lower() or str(row["provider"])
    )
    if provider.id == "mock":
        grader = "offline"
        results, suggestions = heuristic_grade(concept, questions, answers)
    else:
        grader = "model"
        system, prompt = _grading_prompt(concept, questions, answers)
        graded = None
        for _ in range(2):  # one retry if the reply isn't usable JSON
            graded = _parse_grades(
                await complete_task(provider, system, prompt, "check_grade"), questions
            )
            if graded is not None:
                break
        if graded is None:
            # The check stays open, so the learner can resubmit the same answers.
            raise HTTPException(
                status_code=502,
                detail=f"{provider.name} returned a grade the app couldn't read. Nothing was recorded; try again.",
            )
        results, suggestions = graded

    score = round(sum(r["score"] for r in results) / max(1, len(results)), 2)
    passed = score >= CHECK_PASS_SCORE
    now = utc_now_iso()
    # Grading can take minutes; only the first submit to finish may record evidence.
    claimed = await db.execute(
        """
        UPDATE concept_checks
        SET status = 'graded', grader = ?, answers_json = ?, results_json = ?,
            score = ?, passed = ?, graded_at = ?
        WHERE id = ? AND status = 'open'
        """,
        (grader, json.dumps(answers), json.dumps(results), score, 1 if passed else 0, now, check_id),
    )
    if claimed.rowcount != 1:
        await db.rollback()
        raise HTTPException(status_code=409, detail="This check was already graded.")
    mastery_result = await record_event(
        db,
        concept_id=str(row["concept_id"]),
        source="check",
        outcome="positive" if passed else "negative",
        score=score,
        detail={"check_id": check_id, "kind": row["kind"], "grader": grader},
        created_at=now,
    )
    await touch_topic_last_studied(db, str(row["topic_id"]))
    await db.commit()
    await notify_mastery_change(db, mastery_result)

    u_cur = await db.execute("SELECT * FROM concept_checks WHERE id = ?", (check_id,))
    return _row_to_check(
        await u_cur.fetchone(),
        suggested_misconceptions=suggestions,
        mastery_level=(mastery_result or {}).get("mastery_level"),
        evidence_level=(mastery_result or {}).get("evidence_level"),
    )


# --------------------------------------------------------------------------- blind spots & prerequisites


@router.get("/topics/{topic_id}/blind-spots", response_model=list[BlindSpotOut])
async def list_blind_spots(
    topic_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> list[BlindSpotOut]:
    t_cur = await db.execute("SELECT 1 FROM topics WHERE id = ?", (topic_id,))
    if await t_cur.fetchone() is None:
        raise HTTPException(status_code=404, detail="Topic not found.")
    cur = await db.execute(
        """
        SELECT * FROM concepts WHERE topic_id = ? AND confidence_score >= ?
        ORDER BY order_index ASC
        """,
        (topic_id, BLIND_SPOT_CONFIDENCE),
    )
    spots: list[BlindSpotOut] = []
    for row in await cur.fetchall():
        concept = dict(row)
        reasons = blind_spot_reasons(concept, await concept_signals(db, concept))
        if reasons:
            spots.append(
                BlindSpotOut(
                    concept_id=str(concept["id"]),
                    title=str(concept["title"]),
                    confidence_score=float(concept["confidence_score"]),
                    mastery_level=concept["mastery_level"],
                    evidence_level=concept["evidence_level"],
                    mastery_source=concept["mastery_source"],
                    reasons=reasons,
                )
            )
    spots.sort(key=lambda s: (-len(s.reasons), -s.confidence_score))
    return spots


@router.get("/concepts/{concept_id}/prerequisites", response_model=PrerequisiteStatusOut)
async def get_prerequisite_status(
    concept_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> PrerequisiteStatusOut:
    await _get_concept(db, concept_id)
    cur = await db.execute(
        """
        SELECT c.* FROM concept_edges e
        JOIN concepts c ON c.id = e.from_concept_id
        WHERE e.to_concept_id = ?
        ORDER BY c.order_index ASC
        """,
        (concept_id,),
    )
    prereqs: list[PrerequisiteOut] = []
    for row in await cur.fetchall():
        concept = dict(row)
        reason = prerequisite_weakness(concept, await concept_signals(db, concept))
        prereqs.append(
            PrerequisiteOut(
                concept_id=str(concept["id"]),
                title=str(concept["title"]),
                mastery_level=concept["mastery_level"],
                evidence_level=concept["evidence_level"],
                weak=reason is not None,
                reason=reason,
            )
        )
    return PrerequisiteStatusOut(
        concept_id=concept_id,
        prerequisites=prereqs,
        weak_count=sum(1 for p in prereqs if p.weak),
    )
