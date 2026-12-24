"""Classify and store a learner's attempt identically for REST and MCP."""

from pathlib import Path

import aiosqlite
from fastapi import HTTPException

from app.db.helpers import row_to_exercise, touch_topic_last_studied, utc_now_iso
from app.engine.mastery import notify_mastery_change, record_lab_run
from app.workspaces.manager import count_test_results, runner_problem, workspace_manager


async def run_attempt(db: aiosqlite.Connection, exercise_id: str) -> dict:
    cursor = await db.execute("SELECT * FROM exercises WHERE id = ?", (exercise_id,))
    original = await cursor.fetchone()
    if original is None:
        raise HTTPException(404, "Exercise not found.")
    path = Path(original["workspace_path"])
    language = original["language"]
    result = await workspace_manager.run_tests(path, language)
    problem = runner_problem(result)
    if problem:
        raise HTTPException(503, problem + " No grade was recorded.")
    if not result["passed"]:
        _, failed = count_test_results(language, result["stdout"], result["stderr"])
        if not failed or result["exit_code"] < 0:
            # Keep diagnostic output (including truncation markers) visible, with no writes.
            return {**result, "outcome": "inconclusive", "exercise": row_to_exercise(original)}

    # Never hold the SQLite write lock while waiting for the test process.
    await db.execute("BEGIN IMMEDIATE")
    cursor = await db.execute("SELECT * FROM exercises WHERE id = ?", (exercise_id,))
    current = await cursor.fetchone()
    if current is None or dict(current) != dict(original):
        raise HTTPException(409, "Exercise changed while testing. Run the tests again.")

    passed = bool(result["passed"])
    output = "\n".join(s.strip() for s in (result["stdout"], result["stderr"]) if s.strip())
    await db.execute(
        """UPDATE exercises SET status = ?, last_run_output = ?, updated_at = ?,
           solution_unlocked = MAX(solution_unlocked, ?) WHERE id = ?""",
        ("passed" if passed else "in_progress", output, utc_now_iso(), int(passed), exercise_id),
    )
    changes = await record_lab_run(db, dict(original), passed=passed)
    await touch_topic_last_studied(db, original["topic_id"])
    cursor = await db.execute("SELECT * FROM exercises WHERE id = ?", (exercise_id,))
    exercise = row_to_exercise(await cursor.fetchone())
    await db.commit()
    for change in changes:
        await notify_mastery_change(db, change)
    return {**result, "outcome": "passed" if passed else "failed", "exercise": exercise}
