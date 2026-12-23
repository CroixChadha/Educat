from __future__ import annotations

import aiosqlite
from fastapi import APIRouter, Body, Depends, HTTPException

from app.db.database import get_db
from app.db.helpers import new_id, row_to_exercise, touch_topic_last_studied, utc_now_iso
from app.engine.mastery import notify_mastery_change, record_event, record_lab_run
from app.engine.pedagogy import build_hint_prompt
from app.models.schemas import (
    ExerciseFile,
    ExerciseFileWrite,
    ExerciseFilesResponse,
    ExerciseOut,
    ExerciseScaffoldRequest,
    HintRequest,
    HintResponse,
    RunTestsResponse,
    SaveFileResponse,
)
from app.providers.base import ProviderError, TurnContext
from app.providers.registry import get_default_provider_id, resolve_effective_provider
from app.workspaces.manager import workspace_manager

router = APIRouter(prefix="/api", tags=["labs"])


@router.get("/concepts/{concept_id}/exercises", response_model=list[ExerciseOut])
async def list_concept_exercises(
    concept_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> list[ExerciseOut]:
    c_cur = await db.execute("SELECT 1 FROM concepts WHERE id = ?", (concept_id,))
    if await c_cur.fetchone() is None:
        raise HTTPException(status_code=404, detail="Concept not found.")
    cur = await db.execute(
        "SELECT * FROM exercises WHERE concept_id = ? ORDER BY created_at DESC",
        (concept_id,),
    )
    return [ExerciseOut(**row_to_exercise(r)) for r in await cur.fetchall()]


@router.post("/concepts/{concept_id}/exercises/scaffold", response_model=ExerciseOut)
async def scaffold_exercise(
    concept_id: str,
    payload: ExerciseScaffoldRequest | None = Body(default=None),
    db: aiosqlite.Connection = Depends(get_db),
) -> ExerciseOut:
    cur = await db.execute(
        """
        SELECT c.*, t.slug AS topic_slug
        FROM concepts c
        JOIN topics t ON t.id = c.topic_id
        WHERE c.id = ?
        """,
        (concept_id,),
    )
    concept = await cur.fetchone()
    if concept is None:
        raise HTTPException(status_code=404, detail="Concept not found.")

    language = payload.language if payload else "python"
    ex_id = new_id()
    scaffolded = workspace_manager.scaffold_exercise(
        topic_slug=concept["topic_slug"],
        concept_title=concept["title"],
        concept_summary=concept["summary"],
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
            concept["topic_id"],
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
    await touch_topic_last_studied(db, concept["topic_id"])
    await db.commit()

    ex_cur = await db.execute("SELECT * FROM exercises WHERE id = ?", (ex_id,))
    return ExerciseOut(**row_to_exercise(await ex_cur.fetchone()))


@router.get("/exercises/{exercise_id}/files", response_model=ExerciseFilesResponse)
async def get_exercise_files(
    exercise_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> ExerciseFilesResponse:
    cur = await db.execute("SELECT * FROM exercises WHERE id = ?", (exercise_id,))
    ex = await cur.fetchone()
    if ex is None:
        raise HTTPException(status_code=404, detail="Exercise not found.")
    files = workspace_manager.list_files(ex["workspace_path"])
    return ExerciseFilesResponse(
        workspace_path=ex["workspace_path"],
        files=[ExerciseFile(**f) for f in files],
    )


@router.put("/exercises/{exercise_id}/files", response_model=SaveFileResponse)
async def save_exercise_file(
    exercise_id: str,
    payload: ExerciseFileWrite,
    db: aiosqlite.Connection = Depends(get_db),
) -> SaveFileResponse:
    cur = await db.execute("SELECT * FROM exercises WHERE id = ?", (exercise_id,))
    ex = await cur.fetchone()
    if ex is None:
        raise HTTPException(status_code=404, detail="Exercise not found.")

    try:
        workspace_manager.write_file(ex["workspace_path"], payload.path, payload.content)
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    now = utc_now_iso()
    new_status = "in_progress" if ex["status"] == "not_started" else ex["status"]
    await db.execute(
        "UPDATE exercises SET status = ?, updated_at = ? WHERE id = ?",
        (new_status, now, exercise_id),
    )
    await touch_topic_last_studied(db, ex["topic_id"])
    await db.commit()
    return SaveFileResponse(saved=True)


@router.post("/exercises/{exercise_id}/run-tests", response_model=RunTestsResponse)
async def run_exercise_tests(
    exercise_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> RunTestsResponse:
    cur = await db.execute("SELECT * FROM exercises WHERE id = ?", (exercise_id,))
    ex = await cur.fetchone()
    if ex is None:
        raise HTTPException(status_code=404, detail="Exercise not found.")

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

    # Phase 3 Stage B: a run is evidence, not a direct promotion.
    mastery_results = await record_lab_run(db, dict(ex), passed=bool(result["passed"]))
    if result["passed"]:
        await db.execute("UPDATE exercises SET solution_unlocked = 1 WHERE id = ?", (exercise_id,))

    await touch_topic_last_studied(db, ex["topic_id"])
    await db.commit()
    for mastery_result in mastery_results:
        await notify_mastery_change(db, mastery_result)

    updated_cur = await db.execute("SELECT * FROM exercises WHERE id = ?", (exercise_id,))
    updated_ex = ExerciseOut(**row_to_exercise(await updated_cur.fetchone()))

    return RunTestsResponse(
        passed=result["passed"],
        exit_code=result["exit_code"],
        stdout=result["stdout"],
        stderr=result["stderr"],
        duration_ms=result["duration_ms"],
        exercise=updated_ex,
    )


@router.post("/exercises/{exercise_id}/hint", response_model=HintResponse)
async def request_exercise_hint(
    exercise_id: str,
    payload: HintRequest,
    db: aiosqlite.Connection = Depends(get_db),
) -> HintResponse:
    cur = await db.execute("SELECT * FROM exercises WHERE id = ?", (exercise_id,))
    ex_row = await cur.fetchone()
    if ex_row is None:
        raise HTTPException(status_code=404, detail="Exercise not found.")
    exercise = dict(ex_row)

    c_cur = await db.execute("SELECT * FROM concepts WHERE id = ?", (exercise["concept_id"],))
    c_row = await c_cur.fetchone()
    concept = dict(c_row) if c_row else {"title": exercise["title"], "summary": ""}

    t_cur = await db.execute("SELECT provider FROM topics WHERE id = ?", (exercise["topic_id"],))
    t_row = await t_cur.fetchone()
    default_topic_provider = t_row["provider"] if t_row else get_default_provider_id()

    files = workspace_manager.list_files(exercise["workspace_path"])
    system_prompt, user_prompt = build_hint_prompt(
        level=payload.level,
        concept=concept,
        exercise=exercise,
        files=files,
        test_output=exercise.get("last_run_output"),
    )

    provider = resolve_effective_provider(
        payload.provider or default_topic_provider,
        fallback_to_mock=True,
    )
    ctx = TurnContext(
        prompt=user_prompt,
        system_prompt=system_prompt,
        mode="lab_coach",
        workspace_path=exercise["workspace_path"],
        read_only=True,
        hint_level=payload.level,
        metadata={
            "task": "hint",
            "hint_level": payload.level,
            "concept_title": concept["title"],
            "exercise_title": exercise["title"],
            "language": exercise["language"],
        },
    )
    try:
        hint_text = await provider.complete_turn(ctx)
    except ProviderError as exc:
        status_code = 429 if exc.rate_limited else 503
        raise HTTPException(status_code=status_code, detail=exc.message) from exc

    new_hints_used = int(exercise["hints_used"]) + 1
    now = utc_now_iso()
    await db.execute(
        """
        UPDATE exercises
        SET hints_used = ?, updated_at = ?, solution_unlocked = MAX(solution_unlocked, ?)
        WHERE id = ?
        """,
        # A level 4 hint walks through the answer anyway, so it opens the solution too.
        (new_hints_used, now, 1 if payload.level == 4 else 0, exercise_id),
    )
    mastery_result = await record_event(
        db,
        concept_id=str(exercise["concept_id"]),
        source="hint_used",
        outcome="neutral",
        detail={"exercise_id": exercise_id, "level": payload.level, "hints_used": new_hints_used},
    )
    await touch_topic_last_studied(db, exercise["topic_id"])
    await db.commit()
    await notify_mastery_change(db, mastery_result)

    return HintResponse(level=payload.level, hint=hint_text, hints_used=new_hints_used)
