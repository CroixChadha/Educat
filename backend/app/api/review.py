from __future__ import annotations

import json
from typing import Any

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException, status

from app.api.topics import _generate_roadmap_dict
from app.db.database import get_db
from app.db.helpers import (
    get_topic_detail,
    new_id,
    replace_topic_roadmap,
    row_to_editor_comment,
    touch_topic_last_studied,
    unique_topic_slug,
    utc_now_iso,
)
from app.editor.live_context import live_editor_store
from app.engine.mastery import record_event
from app.models.schemas import (
    ApplyRecommendationRequest,
    ApplyRecommendationResponse,
    EditorComment,
    RatingHistoryEntry,
    ReviewAttemptResult,
    ReviewChallengeDetail,
    ReviewChallengeGenerateRequest,
    ReviewQuestionResult,
    ReviewRecommendation,
    ReviewRubricResult,
    ReviewSubmitRequest,
    ReviewerSkillProfile,
    TopicDetail,
)
from app.providers.registry import get_task_provider_id
from app.review.engine import (
    extension_for_language,
    generate_challenge,
    grade_review_submission,
    normalize_difficulty,
    normalize_language,
    normalize_mode,
    tier_for_rating,
    to_public_questions,
    to_public_rubric,
    update_axis_score,
)

router = APIRouter(prefix="/api/review", tags=["review"])


async def _ensure_profile(db: aiosqlite.Connection) -> dict[str, Any]:
    cur = await db.execute(
        "SELECT * FROM reviewer_skill_profile WHERE id = 'default'"
    )
    row = await cur.fetchone()
    if row is not None:
        return dict(row)

    now = utc_now_iso()
    await db.execute(
        """
        INSERT INTO reviewer_skill_profile (
            id, overall_rating, tier,
            tracing_score, bug_spotting_score, edge_cases_score,
            performance_design_score, clarity_security_score,
            challenges_completed, updated_at
        )
        VALUES ('default', 1000, 'Apprentice Reviewer', 50.0, 50.0, 50.0, 50.0, 50.0, 0, ?)
        """,
        (now,),
    )
    await db.commit()
    cur = await db.execute(
        "SELECT * FROM reviewer_skill_profile WHERE id = 'default'"
    )
    row = await cur.fetchone()
    assert row is not None
    return dict(row)


def _attempt_row_to_result(row: aiosqlite.Row) -> ReviewAttemptResult:
    answers_blob = json.loads(row["answers_json"] or "{}")
    comments_blob = json.loads(row["inline_comments_json"] or "{}")
    axis_scores = json.loads(row["axis_scores_json"] or "{}")
    recs_raw = json.loads(row["recommendations_json"] or "[]")

    q_results_raw = (
        answers_blob.get("question_results", [])
        if isinstance(answers_blob, dict)
        else []
    )
    r_results_raw = (
        comments_blob.get("rubric_results", [])
        if isinstance(comments_blob, dict)
        else []
    )
    missed_raw = (
        comments_blob.get("missed_line_comments", [])
        if isinstance(comments_blob, dict)
        else []
    )

    rating_before = int(row["rating_before"])
    rating_after = int(row["rating_after"])

    return ReviewAttemptResult(
        id=str(row["id"]),
        challenge_id=str(row["challenge_id"]),
        axis_scores={str(k): float(v) for k, v in axis_scores.items()},
        overall_score=float(row["overall_score"]),
        rating_before=rating_before,
        rating_after=rating_after,
        rating_delta=rating_after - rating_before,
        tier_after=tier_for_rating(rating_after),
        feedback_md=str(row["feedback_md"]),
        question_results=[ReviewQuestionResult(**qr) for qr in q_results_raw],
        rubric_results=[ReviewRubricResult(**rr) for rr in r_results_raw],
        missed_line_comments=[EditorComment(**mc) for mc in missed_raw],
        recommendations=[ReviewRecommendation(**rec) for rec in recs_raw],
        completed_at=str(row["completed_at"]),
    )


async def _build_challenge_detail(
    db: aiosqlite.Connection,
    row: aiosqlite.Row,
) -> ReviewChallengeDetail:
    raw_rubric = json.loads(row["rubric_json"] or "[]")
    raw_questions = json.loads(row["questions_json"] or "[]")
    is_completed = str(row["status"]) == "completed"

    latest_attempt: ReviewAttemptResult | None = None
    if is_completed:
        a_cur = await db.execute(
            """
            SELECT * FROM review_attempts
            WHERE challenge_id = ?
            ORDER BY completed_at DESC, rowid DESC
            LIMIT 1
            """,
            (row["id"],),
        )
        attempt_row = await a_cur.fetchone()
        if attempt_row is not None:
            latest_attempt = _attempt_row_to_result(attempt_row)

    return ReviewChallengeDetail(
        id=str(row["id"]),
        topic_id=row["topic_id"],
        language=str(row["language"]),
        difficulty=str(row["difficulty"]),
        mode=row["mode"],
        title=str(row["title"]),
        summary=str(row["summary"]),
        code=str(row["code"]),
        questions=to_public_questions(raw_questions),
        rubric=to_public_rubric(raw_rubric) if is_completed else [],
        status=str(row["status"]),
        created_at=str(row["created_at"]),
        latest_attempt=latest_attempt,
    )


@router.get("/profile", response_model=ReviewerSkillProfile)
async def get_review_profile(
    db: aiosqlite.Connection = Depends(get_db),
) -> ReviewerSkillProfile:
    profile = await _ensure_profile(db)

    h_cur = await db.execute(
        """
        SELECT
            ra.challenge_id,
            rc.title,
            ra.rating_before,
            ra.rating_after,
            ra.overall_score,
            ra.completed_at
        FROM review_attempts ra
        JOIN review_challenges rc ON rc.id = ra.challenge_id
        ORDER BY ra.completed_at ASC, ra.rowid ASC
        """
    )
    history_rows = await h_cur.fetchall()
    history = [
        RatingHistoryEntry(
            challenge_id=str(r["challenge_id"]),
            title=str(r["title"]),
            rating_before=int(r["rating_before"]),
            rating_after=int(r["rating_after"]),
            overall_score=float(r["overall_score"]),
            completed_at=str(r["completed_at"]),
        )
        for r in history_rows
    ]

    return ReviewerSkillProfile(
        id=str(profile["id"]),
        overall_rating=int(profile["overall_rating"]),
        tier=str(profile["tier"]),
        tracing_score=float(profile["tracing_score"]),
        bug_spotting_score=float(profile["bug_spotting_score"]),
        edge_cases_score=float(profile["edge_cases_score"]),
        performance_design_score=float(profile["performance_design_score"]),
        clarity_security_score=float(profile["clarity_security_score"]),
        challenges_completed=int(profile["challenges_completed"]),
        updated_at=str(profile["updated_at"]),
        rating_history=history,
    )


@router.get("/challenges", response_model=list[ReviewChallengeDetail])
async def list_challenges(
    db: aiosqlite.Connection = Depends(get_db),
) -> list[ReviewChallengeDetail]:
    cur = await db.execute(
        "SELECT * FROM review_challenges ORDER BY created_at DESC, rowid DESC"
    )
    rows = await cur.fetchall()
    return [await _build_challenge_detail(db, r) for r in rows]


@router.post(
    "/challenges/generate",
    response_model=ReviewChallengeDetail,
    status_code=status.HTTP_201_CREATED,
)
async def generate_review_challenge(
    payload: ReviewChallengeGenerateRequest,
    db: aiosqlite.Connection = Depends(get_db),
) -> ReviewChallengeDetail:
    try:
        language = normalize_language(payload.language)
        difficulty = normalize_difficulty(payload.difficulty)
        mode = normalize_mode(payload.mode)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    topic_context: str | None = None
    if payload.topic_id is not None:
        t_cur = await db.execute(
            "SELECT id, title, goal FROM topics WHERE id = ?", (payload.topic_id,)
        )
        topic_row = await t_cur.fetchone()
        if topic_row is None:
            raise HTTPException(status_code=404, detail="Topic not found.")
        topic_context = f"{topic_row['title']} — {topic_row['goal']}"

    prev_cur = await db.execute(
        "SELECT title FROM review_challenges WHERE language = ? ORDER BY created_at DESC, rowid DESC",
        (language,),
    )
    existing_titles = [str(r["title"]) for r in await prev_cur.fetchall()]

    generated = await generate_challenge(
        language=language,
        difficulty=difficulty,
        mode=mode,
        provider_id=get_task_provider_id("review", payload.provider),
        existing_titles=existing_titles,
        topic_context=topic_context,
    )

    challenge_id = new_id()
    now = utc_now_iso()
    await db.execute(
        """
        INSERT INTO review_challenges (
            id, topic_id, language, difficulty, mode,
            title, summary, code, rubric_json, questions_json,
            status, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'in_progress', ?)
        """,
        (
            challenge_id,
            payload.topic_id,
            generated["language"],
            generated["difficulty"],
            generated["mode"],
            generated["title"],
            generated["summary"],
            generated["code"],
            json.dumps(generated["rubric"]),
            json.dumps(generated["questions"]),
            now,
        ),
    )
    await db.commit()

    cur = await db.execute(
        "SELECT * FROM review_challenges WHERE id = ?", (challenge_id,)
    )
    row = await cur.fetchone()
    assert row is not None
    return await _build_challenge_detail(db, row)


@router.get("/challenges/{challenge_id}", response_model=ReviewChallengeDetail)
async def get_challenge(
    challenge_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> ReviewChallengeDetail:
    cur = await db.execute(
        "SELECT * FROM review_challenges WHERE id = ?", (challenge_id,)
    )
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Review challenge not found.")
    return await _build_challenge_detail(db, row)


@router.post("/challenges/{challenge_id}/submit", response_model=ReviewAttemptResult)
async def submit_review_challenge(
    challenge_id: str,
    payload: ReviewSubmitRequest,
    db: aiosqlite.Connection = Depends(get_db),
) -> ReviewAttemptResult:
    cur = await db.execute(
        "SELECT * FROM review_challenges WHERE id = ?", (challenge_id,)
    )
    challenge = await cur.fetchone()
    if challenge is None:
        raise HTTPException(status_code=404, detail="Review challenge not found.")

    raw_rubric = json.loads(challenge["rubric_json"] or "[]")
    raw_questions = json.loads(challenge["questions_json"] or "[]")

    c_cur = await db.execute(
        """
        SELECT * FROM editor_comments
        WHERE context_type = 'review' AND context_id = ? AND author = 'user'
        ORDER BY start_line ASC, created_at ASC, rowid ASC
        """,
        (challenge_id,),
    )
    all_user_comments = [row_to_editor_comment(r) for r in await c_cur.fetchall()]
    if payload.inline_comment_ids:
        wanted = set(payload.inline_comment_ids)
        user_comments = [c for c in all_user_comments if c["id"] in wanted]
    else:
        user_comments = all_user_comments

    profile = await _ensure_profile(db)
    current_rating = int(profile["overall_rating"])

    graded = grade_review_submission(
        mode=str(challenge["mode"]),
        language=str(challenge["language"]),
        difficulty=str(challenge["difficulty"]),
        title=str(challenge["title"]),
        raw_rubric=raw_rubric,
        raw_questions=raw_questions,
        answers=payload.answers or {},
        user_comments=user_comments,
        current_rating=current_rating,
    )

    now = utc_now_iso()
    ext = extension_for_language(str(challenge["language"]))
    file_path = f"review.{ext}"

    # Insert inline agent comments for every missed rubric item & push over live_editor_store
    missed_line_comments: list[EditorComment] = []
    for rr in graded["rubric_results"]:
        if rr.caught:
            continue
        item = rr.rubric_item
        comment_id = new_id()
        body = (
            f"[{item.severity.upper()}] {item.title}: {item.explanation}\n\n"
            f"Suggested fix: {item.suggested_fix}"
        )
        await db.execute(
            """
            INSERT INTO editor_comments (
                id, context_type, context_id, file_path,
                start_line, end_line, author, category, body, resolved, created_at
            )
            VALUES (?, 'review', ?, ?, ?, ?, 'agent', ?, ?, 0, ?)
            """,
            (
                comment_id,
                challenge_id,
                file_path,
                int(item.start_line),
                int(item.end_line),
                item.category,
                body,
                now,
            ),
        )
        comment_dict = {
            "id": comment_id,
            "context_type": "review",
            "context_id": challenge_id,
            "file_path": file_path,
            "start_line": int(item.start_line),
            "end_line": int(item.end_line),
            "author": "agent",
            "category": item.category,
            "body": body,
            "resolved": False,
            "created_at": now,
        }
        missed_line_comments.append(EditorComment(**comment_dict))
        await live_editor_store.push_inline_comment(challenge_id, comment_dict)
        await live_editor_store.push_highlight(
            challenge_id,
            start_line=int(item.start_line),
            end_line=int(item.end_line),
            severity=item.severity,
            label=item.title,
            file_path=file_path,
        )

    attempt_id = new_id()
    answers_blob = {
        "submitted_answers": payload.answers or {},
        "question_results": [qr.model_dump() for qr in graded["question_results"]],
    }
    comments_blob = {
        "submitted_comment_ids": [c["id"] for c in user_comments],
        "rubric_results": [rr.model_dump() for rr in graded["rubric_results"]],
        "missed_line_comments": [mc.model_dump() for mc in missed_line_comments],
    }

    await db.execute(
        "UPDATE review_challenges SET status = 'completed' WHERE id = ?",
        (challenge_id,),
    )
    await db.execute(
        """
        INSERT INTO review_attempts (
            id, challenge_id, answers_json, inline_comments_json,
            axis_scores_json, overall_score, rating_before, rating_after,
            feedback_md, recommendations_json, completed_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            attempt_id,
            challenge_id,
            json.dumps(answers_blob),
            json.dumps(comments_blob),
            json.dumps(graded["axis_scores"]),
            float(graded["overall_score"]),
            int(graded["rating_before"]),
            int(graded["rating_after"]),
            str(graded["feedback_md"]),
            json.dumps([rec.model_dump() for rec in graded["recommendations"]]),
            now,
        ),
    )

    axis_scores = graded["axis_scores"]
    new_tracing = update_axis_score(float(profile["tracing_score"]), axis_scores["tracing"])
    new_bug = update_axis_score(float(profile["bug_spotting_score"]), axis_scores["bug_spotting"])
    new_edge = update_axis_score(float(profile["edge_cases_score"]), axis_scores["edge_cases"])
    new_perf = update_axis_score(
        float(profile["performance_design_score"]), axis_scores["performance_design"]
    )
    new_clarity = update_axis_score(
        float(profile["clarity_security_score"]), axis_scores["clarity_security"]
    )

    await db.execute(
        """
        UPDATE reviewer_skill_profile
        SET overall_rating = ?,
            tier = ?,
            tracing_score = ?,
            bug_spotting_score = ?,
            edge_cases_score = ?,
            performance_design_score = ?,
            clarity_security_score = ?,
            challenges_completed = challenges_completed + 1,
            updated_at = ?
        WHERE id = 'default'
        """,
        (
            int(graded["rating_after"]),
            str(graded["tier_after"]),
            new_tracing,
            new_bug,
            new_edge,
            new_perf,
            new_clarity,
            now,
        ),
    )
    await db.commit()

    return ReviewAttemptResult(
        id=attempt_id,
        challenge_id=challenge_id,
        axis_scores=axis_scores,
        overall_score=float(graded["overall_score"]),
        rating_before=int(graded["rating_before"]),
        rating_after=int(graded["rating_after"]),
        rating_delta=int(graded["rating_delta"]),
        tier_after=str(graded["tier_after"]),
        feedback_md=str(graded["feedback_md"]),
        question_results=graded["question_results"],
        rubric_results=graded["rubric_results"],
        missed_line_comments=missed_line_comments,
        recommendations=graded["recommendations"],
        completed_at=now,
    )


@router.post(
    "/challenges/{challenge_id}/apply-recommendation",
    response_model=ApplyRecommendationResponse,
)
async def apply_review_recommendation(
    challenge_id: str,
    payload: ApplyRecommendationRequest,
    db: aiosqlite.Connection = Depends(get_db),
) -> ApplyRecommendationResponse:
    c_cur = await db.execute(
        "SELECT * FROM review_challenges WHERE id = ?", (challenge_id,)
    )
    challenge = await c_cur.fetchone()
    if challenge is None:
        raise HTTPException(status_code=404, detail="Review challenge not found.")

    a_cur = await db.execute(
        """
        SELECT * FROM review_attempts
        WHERE challenge_id = ?
        ORDER BY completed_at DESC, rowid DESC
        LIMIT 1
        """,
        (challenge_id,),
    )
    attempt = await a_cur.fetchone()
    if attempt is None:
        raise HTTPException(
            status_code=400,
            detail="Challenge has no completed attempt with recommendations yet.",
        )

    recs_raw = json.loads(attempt["recommendations_json"] or "[]")
    rec_dict = next(
        (r for r in recs_raw if str(r.get("id")) == payload.recommendation_id),
        None,
    )
    if rec_dict is None:
        raise HTTPException(status_code=404, detail="Recommendation not found.")
    rec = ReviewRecommendation(**rec_dict)
    now = utc_now_iso()

    if payload.action == "new_topic":
        topic_id = new_id()
        slug = await unique_topic_slug(db, rec.title)
        provider_name = get_task_provider_id("roadmap", payload.provider)
        await db.execute(
            """
            INSERT INTO topics (id, slug, title, goal, status, provider, created_at, last_studied_at)
            VALUES (?, ?, ?, ?, 'active', ?, ?, ?)
            """,
            (topic_id, slug, rec.title, rec.goal, provider_name, now, now),
        )
        await db.commit()

        roadmap = await _generate_roadmap_dict(
            title=rec.title,
            goal=rec.goal,
            provider_id=provider_name,
        )
        detail = await replace_topic_roadmap(db, topic_id, roadmap)

        added_concept_id: str | None = None
        added_misconception_id: str | None = None
        if detail["concepts"]:
            added_concept_id = str(detail["concepts"][0]["id"])
        else:
            mod_id = new_id()
            await db.execute(
                """
                INSERT INTO modules (id, topic_id, title, description, order_index)
                VALUES (?, ?, 'Review Remediation', 'Targeted concept from Code Review Arena.', 0)
                """,
                (mod_id, topic_id),
            )
            added_concept_id = new_id()
            await db.execute(
                """
                INSERT INTO concepts (
                    id, module_id, topic_id, title, summary,
                    mastery_level, confidence_score, order_index, last_reviewed_at
                )
                VALUES (?, ?, ?, ?, ?, 'unseen', 0.0, 0, NULL)
                """,
                (added_concept_id, mod_id, topic_id, rec.concept_title, rec.concept_summary),
            )

        if added_concept_id is not None:
            added_misconception_id = new_id()
            await db.execute(
                """
                INSERT INTO misconceptions (
                    id, topic_id, concept_id, description,
                    resolved, resolution_note, created_at, resolved_at
                )
                VALUES (?, ?, ?, ?, 0, '', ?, NULL)
                """,
                (
                    added_misconception_id,
                    topic_id,
                    added_concept_id,
                    rec.misconception_description,
                    now,
                ),
            )
            await record_event(
                db,
                concept_id=added_concept_id,
                source="misconception_logged",
                outcome="negative",
                detail={"misconception_id": added_misconception_id, "from": "review"},
            )
            await db.commit()

        updated_detail = await get_topic_detail(db, topic_id)
        assert updated_detail is not None
        return ApplyRecommendationResponse(
            action="new_topic",
            topic=TopicDetail(**updated_detail),
            added_concept_id=added_concept_id,
            added_misconception_id=added_misconception_id,
        )

    # action == "add_to_topic"
    target_topic_id = payload.target_topic_id or challenge["topic_id"]
    if not target_topic_id:
        raise HTTPException(
            status_code=400,
            detail="target_topic_id is required when action is 'add_to_topic'.",
        )

    t_cur = await db.execute("SELECT id FROM topics WHERE id = ?", (target_topic_id,))
    if await t_cur.fetchone() is None:
        raise HTTPException(status_code=404, detail="Target topic not found.")

    m_cur = await db.execute(
        """
        SELECT id FROM modules
        WHERE topic_id = ?
        ORDER BY order_index DESC
        LIMIT 1
        """,
        (target_topic_id,),
    )
    mod_row = await m_cur.fetchone()
    if mod_row is not None:
        module_id = str(mod_row["id"])
    else:
        module_id = new_id()
        await db.execute(
            """
            INSERT INTO modules (id, topic_id, title, description, order_index)
            VALUES (?, ?, 'Review Remediation', 'Targeted concepts added from Code Review Arena.', 0)
            """,
            (module_id, target_topic_id),
        )

    o_cur = await db.execute(
        "SELECT COALESCE(MAX(order_index), -1) AS max_order FROM concepts WHERE topic_id = ?",
        (target_topic_id,),
    )
    max_order_row = await o_cur.fetchone()
    next_order = int(max_order_row["max_order"]) + 1 if max_order_row is not None else 0

    new_concept_id = new_id()
    await db.execute(
        """
        INSERT INTO concepts (
            id, module_id, topic_id, title, summary,
            mastery_level, confidence_score, order_index, last_reviewed_at
        )
        VALUES (?, ?, ?, ?, ?, 'unseen', 0.0, ?, NULL)
        """,
        (
            new_concept_id,
            module_id,
            target_topic_id,
            rec.concept_title,
            rec.concept_summary,
            next_order,
        ),
    )

    new_misconception_id = new_id()
    await db.execute(
        """
        INSERT INTO misconceptions (
            id, topic_id, concept_id, description,
            resolved, resolution_note, created_at, resolved_at
        )
        VALUES (?, ?, ?, ?, 0, '', ?, NULL)
        """,
        (
            new_misconception_id,
            target_topic_id,
            new_concept_id,
            rec.misconception_description,
            now,
        ),
    )
    await record_event(
        db,
        concept_id=new_concept_id,
        source="misconception_logged",
        outcome="negative",
        detail={"misconception_id": new_misconception_id, "from": "review"},
    )

    await touch_topic_last_studied(db, target_topic_id)
    await db.commit()

    detail = await get_topic_detail(db, target_topic_id)
    assert detail is not None
    return ApplyRecommendationResponse(
        action="add_to_topic",
        topic=TopicDetail(**detail),
        added_concept_id=new_concept_id,
        added_misconception_id=new_misconception_id,
    )
