"""Phase 3 Stage C: write labs in the background, boss fights, and hidden solutions.

Writing and checking a lab can take minutes on a local model, longer than a browser keeps
a request open, so a POST starts a job and the UI polls it. Jobs live in memory: a restart
drops unfinished ones, and nothing is saved until a lab has passed its checks.
"""

from __future__ import annotations

import asyncio
import json
import logging
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any

import aiosqlite
from fastapi import APIRouter, Body, Depends, HTTPException, status

from app.db.database import get_db, open_db
from app.db.helpers import new_id, row_to_exercise, touch_topic_last_studied, utc_now_iso
from app.engine.labgen import (
    LANGUAGES,
    MAX_ATTEMPTS,
    LabKind,
    LabPackage,
    PackageError,
    build_lab_prompt,
    offline_package,
    parse_package,
    verify_package,
    write_files,
)
from app.engine.mastery import boss_fight_status
from app.models.schemas import (
    BossFightOut,
    BossFightRequest,
    ExerciseOut,
    LabGenerateRequest,
    LabJobOut,
    LabSolutionOut,
)
from app.providers.base import AgentProvider, ProviderError, TurnContext
from app.providers.registry import get_provider, get_task_provider_id
from app.workspaces.manager import workspace_manager
from app.workspaces.sandbox import require_sandbox, SandboxUnavailable

router = APIRouter(prefix="/api", tags=["labs"])
logger = logging.getLogger(__name__)

_MAX_RUNNING = 2
_MAX_REMEMBERED = 50

_GUARDRAILS = """## How this lab works
- Run the tests as often as you like. The test file and these instructions are locked.
- Labs run without internet access and can use only the language's standard library."""


@dataclass
class _Job:
    out: LabJobOut
    concepts: list[dict[str, Any]]
    topic: dict[str, Any]
    language: str
    provider: AgentProvider
    task: asyncio.Task[None] | None = field(default=None, repr=False)

    @property
    def running(self) -> bool:
        return self.out.status in ("writing", "checking")


_jobs: OrderedDict[str, _Job] = OrderedDict()


def topic_has_running_job(topic_id: str) -> bool:
    return any(job.running and job.topic["id"] == topic_id for job in _jobs.values())


async def cancel_all() -> None:
    """Stop every running job (app shutdown)."""
    tasks = [j.task for j in _jobs.values() if j.task and not j.task.done()]
    for task in tasks:
        task.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)
    _jobs.clear()


async def _save_lab(job: _Job, package: LabPackage, detail: dict[str, Any]) -> ExerciseOut:
    """Store a verified lab. The anchor concept is the last one a boss fight combines."""
    kind = job.out.kind
    anchor = job.concepts[-1] if kind == "boss" else job.concepts[0]
    exercise_id = new_id()
    prefix = {"concept": "Lab", "debug": "Break my code", "boss": "Boss fight"}[kind]
    title = package.title
    if not title.lower().startswith((prefix.lower(), "practice lab")):
        title = f"{prefix}: {title}"
    path = workspace_manager.create_generated_lab(
        topic_id=job.topic["id"],
        exercise_id=exercise_id,
        title=title,
        readme=f"{package.task}\n\n{_GUARDRAILS}",
        write_files=lambda folder: write_files(package, package.starter, folder),
    )
    now = utc_now_iso()
    async with open_db() as db:
        # The concept may have been deleted while the model was writing.
        cur = await db.execute("SELECT 1 FROM concepts WHERE id = ?", (anchor["id"],))
        if await cur.fetchone() is None:
            raise RuntimeError("This concept was removed while the lab was being written.")
        await db.execute(
            """
            INSERT INTO exercises (
                id, topic_id, concept_id, title, prompt, language, workspace_path, test_command,
                status, hints_used, last_run_output, created_at, updated_at,
                kind, module_id, provider, solution_json
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'not_started', 0, NULL, ?, ?, ?, ?, ?, ?)
            """,
            (
                exercise_id,
                job.topic["id"],
                anchor["id"],
                title,
                package.task,
                package.language,
                path,
                f"run {LANGUAGES[package.language].test_file} in the lab sandbox",
                now,
                now,
                kind,
                job.out.module_id,
                job.provider.id,
                json.dumps(
                    {
                        "files": package.solution,
                        "explanation": package.explanation,
                        "verification": detail,
                    }
                ),
            ),
        )
        await touch_topic_last_studied(db, job.topic["id"])
        await db.commit()
        cur = await db.execute("SELECT * FROM exercises WHERE id = ?", (exercise_id,))
        return ExerciseOut(**row_to_exercise(await cur.fetchone()))


async def _learner_history(job: _Job) -> tuple[list[str], list[str]]:
    """(misconceptions, earlier lab titles) for the job's concepts."""
    ids = [c["id"] for c in job.concepts]
    marks = ",".join("?" for _ in ids)
    async with open_db() as db:
        m_cur = await db.execute(
            f"SELECT description FROM misconceptions WHERE concept_id IN ({marks}) "
            "ORDER BY resolved ASC, created_at DESC LIMIT 5",
            ids,
        )
        misconceptions = [str(r["description"]) for r in await m_cur.fetchall()]
        t_cur = await db.execute(
            f"SELECT title FROM exercises WHERE concept_id IN ({marks}) AND kind != 'template' "
            "ORDER BY created_at DESC LIMIT 8",
            ids,
        )
        return misconceptions, [str(r["title"]) for r in await t_cur.fetchall()]


async def _write_lab(job: _Job) -> None:
    kind: LabKind = job.out.kind
    misconceptions, titles = await _learner_history(job)
    reply: str | None = None
    for attempt in range(1, MAX_ATTEMPTS + 1):
        job.out.attempt = attempt
        job.out.status = "writing"
        try:
            if job.provider.id == "mock":
                package = offline_package(kind, job.concepts[0]["title"])
            else:
                system, prompt = build_lab_prompt(
                    kind=kind,
                    language=job.language,
                    topic_title=job.topic["title"],
                    topic_goal=job.topic["goal"],
                    concepts=job.concepts,
                    misconceptions=misconceptions,
                    previous_titles=titles,
                    failed_reply=reply,
                    failure=job.out.problem,
                )
                reply = await job.provider.complete_turn(
                    TurnContext(
                        prompt=prompt,
                        system_prompt=system,
                        metadata={"task": "lab_generate", "needs_whole_reply": True},
                    )
                )
                package = parse_package(reply, job.language, kind)
            job.out.status = "checking"
            verdict = await verify_package(package, kind)
        except PackageError as exc:
            job.out.problem = str(exc)
            continue
        if verdict.ok:
            job.out.exercise = await _save_lab(job, package, verdict.detail)
            job.out.status = "done"
            return
        job.out.problem = verdict.problem
        logger.info("Lab attempt %d rejected: %s", attempt, verdict.problem[:300])
    job.out.status = "failed"
    job.out.error = (
        f"{job.provider.name} wrote {MAX_ATTEMPTS} versions, and none passed the fairness check, "
        "so none was kept. Try again, or pick another model."
    )


async def _run_job(job: _Job) -> None:
    try:
        await _write_lab(job)
    except asyncio.CancelledError:
        job.out.status = "cancelled"
        raise
    except ProviderError as exc:
        job.out.status, job.out.error = "failed", f"{job.provider.name}: {exc.message}"
    except RuntimeError as exc:
        job.out.status, job.out.error = "failed", str(exc)
    except Exception:
        logger.exception("Lab job %s failed", job.out.id)
        job.out.status, job.out.error = "failed", "Writing the lab failed unexpectedly."


def _start_job(
    *,
    kind: LabKind,
    concepts: list[dict[str, Any]],
    topic: dict[str, Any],
    language: str,
    provider_id: str | None,
    module_id: str | None = None,
) -> LabJobOut:
    provider = get_provider(get_task_provider_id("lab", provider_id))
    try:
        require_sandbox()
    except SandboxUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    if provider.id == "mock" and language != "python":
        raise HTTPException(
            status_code=400, detail="The offline tutor only has Python labs. Pick another model."
        )
    running = [j for j in _jobs.values() if j.running]
    concept_id = concepts[-1]["id"] if kind == "boss" else concepts[0]["id"]
    if any(j.out.concept_id == concept_id and j.out.kind == kind for j in running):
        raise HTTPException(status_code=409, detail="A lab like this is already being written.")
    if len(running) >= _MAX_RUNNING:
        raise HTTPException(
            status_code=429, detail="Two labs are already being written. Wait for one to finish."
        )
    job = _Job(
        out=LabJobOut(
            id=new_id(),
            kind=kind,
            concept_id=concept_id,
            module_id=module_id,
            provider=provider.id,
            provider_name=provider.name,
            status="writing",
            max_attempts=MAX_ATTEMPTS,
        ),
        concepts=concepts,
        topic=topic,
        language=language,
        provider=provider,
    )
    _jobs[job.out.id] = job
    for old_id in [k for k, j in _jobs.items() if not j.running][: max(0, len(_jobs) - _MAX_REMEMBERED)]:
        del _jobs[old_id]
    job.task = asyncio.create_task(_run_job(job))
    return job.out


async def _topic_row(db: aiosqlite.Connection, topic_id: str) -> dict[str, Any]:
    cur = await db.execute("SELECT * FROM topics WHERE id = ?", (topic_id,))
    return dict(await cur.fetchone())


@router.post(
    "/concepts/{concept_id}/exercises/generate",
    response_model=LabJobOut,
    status_code=status.HTTP_202_ACCEPTED,
)
async def generate_lab(
    concept_id: str,
    payload: LabGenerateRequest = Body(default_factory=LabGenerateRequest),
    db: aiosqlite.Connection = Depends(get_db),
) -> LabJobOut:
    cur = await db.execute("SELECT * FROM concepts WHERE id = ?", (concept_id,))
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Concept not found.")
    return _start_job(
        kind=payload.kind,
        concepts=[dict(row)],
        topic=await _topic_row(db, str(row["topic_id"])),
        language=payload.language,
        provider_id=payload.provider,
    )


@router.get("/topics/{topic_id}/boss-fights", response_model=list[BossFightOut])
async def list_boss_fights(
    topic_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> list[BossFightOut]:
    cur = await db.execute("SELECT 1 FROM topics WHERE id = ?", (topic_id,))
    if await cur.fetchone() is None:
        raise HTTPException(status_code=404, detail="Topic not found.")
    return [BossFightOut(**m) for m in await boss_fight_status(db, topic_id)]


@router.post(
    "/modules/{module_id}/boss-fight",
    response_model=LabJobOut,
    status_code=status.HTTP_202_ACCEPTED,
)
async def start_boss_fight(
    module_id: str,
    payload: BossFightRequest = Body(default_factory=BossFightRequest),
    db: aiosqlite.Connection = Depends(get_db),
) -> LabJobOut:
    cur = await db.execute("SELECT topic_id FROM modules WHERE id = ?", (module_id,))
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Module not found.")
    topic_id = str(row["topic_id"])
    fight = next(
        (m for m in await boss_fight_status(db, topic_id) if m["module_id"] == module_id), None
    )
    if fight is None:
        raise HTTPException(status_code=400, detail="A boss fight needs at least two concepts.")
    if not fight["unlocked"]:
        raise HTTPException(
            status_code=409,
            detail="Pass a lab or a check on these first: " + ", ".join(fight["remaining"]) + ".",
        )
    c_cur = await db.execute(
        "SELECT * FROM concepts WHERE module_id = ? ORDER BY order_index ASC", (module_id,)
    )
    return _start_job(
        kind="boss",
        concepts=[dict(r) for r in await c_cur.fetchall()],
        topic=await _topic_row(db, topic_id),
        language=payload.language,
        provider_id=payload.provider,
        module_id=module_id,
    )


@router.get("/lab-jobs/{job_id}", response_model=LabJobOut)
async def get_lab_job(job_id: str) -> LabJobOut:
    job = _jobs.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="This lab job is no longer known.")
    return job.out


@router.delete("/lab-jobs/{job_id}", response_model=LabJobOut)
async def cancel_lab_job(job_id: str) -> LabJobOut:
    job = _jobs.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="This lab job is no longer known.")
    if job.running and job.task is not None:
        job.task.cancel()
        await asyncio.gather(job.task, return_exceptions=True)
        job.out.status = "cancelled"
    return job.out


@router.get("/exercises/{exercise_id}/solution", response_model=LabSolutionOut)
async def get_lab_solution(
    exercise_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> LabSolutionOut:
    cur = await db.execute(
        "SELECT solution_json, solution_unlocked FROM exercises WHERE id = ?", (exercise_id,)
    )
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Exercise not found.")
    if not row["solution_json"]:
        raise HTTPException(status_code=404, detail="This lab has no reference solution.")
    if not row["solution_unlocked"]:
        raise HTTPException(
            status_code=403, detail="The solution opens once you pass the lab or use a level 4 hint."
        )
    solution = json.loads(row["solution_json"])
    return LabSolutionOut(
        files=[{"path": k, "content": v} for k, v in solution.get("files", {}).items()],
        explanation=str(solution.get("explanation") or ""),
    )
