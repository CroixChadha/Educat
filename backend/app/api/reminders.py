from __future__ import annotations

import json
from datetime import timedelta

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.db.database import get_db
from app.db.helpers import format_iso_utc, new_id, row_to_reminder, utc_now, utc_now_iso
from app.models.schemas import (
    DeleteResponse,
    ReminderCreate,
    ReminderOut,
    ReminderSnoozeRequest,
    ReminderTestResponse,
    ReminderUpdate,
)
from app.reminders.scheduler import (
    compute_next_run_at,
    count_due_recall_cards,
    event_broadcaster,
    is_reminder_due,
    normalize_days_of_week,
)

router = APIRouter(prefix="/api/reminders", tags=["reminders"])


# CRITICAL: Register GET /api/reminders/due BEFORE any /{reminder_id} route!
@router.get("/due", response_model=list[ReminderOut])
async def list_due_reminders(
    db: aiosqlite.Connection = Depends(get_db),
) -> list[ReminderOut]:
    now = utc_now()
    cur = await db.execute(
        """
        SELECT r.*, t.last_studied_at AS topic_last_studied_at
        FROM reminders r
        LEFT JOIN topics t ON t.id = r.topic_id
        WHERE r.enabled = 1
        ORDER BY r.next_run_at ASC
        """
    )
    due_list: list[ReminderOut] = []
    for row in await cur.fetchall():
        rem = row_to_reminder(row)
        topic_last = row["topic_last_studied_at"]
        rem.pop("topic_last_studied_at", None)
        due_card_count = 0
        if rem.get("schedule_type") == "review_due":
            due_card_count = await count_due_recall_cards(
                db, topic_id=rem.get("topic_id"), now=now
            )
        if is_reminder_due(
            rem,
            now=now,
            topic_last_studied_at=topic_last,
            due_card_count=due_card_count,
        ):
            due_list.append(ReminderOut(**rem))
    return due_list


@router.get("", response_model=list[ReminderOut])
async def list_reminders(
    topic_id: str | None = Query(default=None),
    db: aiosqlite.Connection = Depends(get_db),
) -> list[ReminderOut]:
    if topic_id:
        cur = await db.execute(
            "SELECT * FROM reminders WHERE topic_id = ? ORDER BY created_at DESC",
            (topic_id,),
        )
    else:
        cur = await db.execute("SELECT * FROM reminders ORDER BY created_at DESC")
    return [ReminderOut(**row_to_reminder(r)) for r in await cur.fetchall()]


@router.post("", response_model=ReminderOut, status_code=status.HTTP_201_CREATED)
async def create_reminder(
    payload: ReminderCreate,
    db: aiosqlite.Connection = Depends(get_db),
) -> ReminderOut:
    topic_last_studied: str | None = None
    if payload.topic_id is not None:
        t_cur = await db.execute(
            "SELECT id, last_studied_at FROM topics WHERE id = ?", (payload.topic_id,)
        )
        topic = await t_cur.fetchone()
        if topic is None:
            raise HTTPException(status_code=404, detail="Topic not found.")
        topic_last_studied = topic["last_studied_at"]

    days = normalize_days_of_week(
        payload.days_of_week,
        default_if_empty=(payload.schedule_type == "weekly"),
    )
    inactivity_hours = (
        payload.inactivity_hours
        if payload.inactivity_hours is not None
        else (48 if payload.schedule_type == "inactivity" else None)
    )
    next_run_at = payload.next_run_at or compute_next_run_at(
        payload.schedule_type,
        time_of_day=payload.time_of_day,
        days_of_week=days,
        inactivity_hours=inactivity_hours,
        explicit_next_run_at=payload.next_run_at,
        topic_last_studied_at=topic_last_studied,
    )

    rid = new_id()
    now_iso = utc_now_iso()
    await db.execute(
        """
        INSERT INTO reminders (
            id, topic_id, title, message, schedule_type, time_of_day,
            days_of_week, inactivity_hours, next_run_at, last_triggered_at,
            enabled, snoozed_until, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, NULL, ?)
        """,
        (
            rid,
            payload.topic_id,
            payload.title.strip(),
            payload.message.strip(),
            payload.schedule_type,
            payload.time_of_day,
            json.dumps(days),
            inactivity_hours,
            next_run_at,
            1 if payload.enabled else 0,
            now_iso,
        ),
    )
    await db.commit()

    cur = await db.execute("SELECT * FROM reminders WHERE id = ?", (rid,))
    return ReminderOut(**row_to_reminder(await cur.fetchone()))


@router.get("/{reminder_id}", response_model=ReminderOut)
async def get_reminder(
    reminder_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> ReminderOut:
    cur = await db.execute("SELECT * FROM reminders WHERE id = ?", (reminder_id,))
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Reminder not found.")
    return ReminderOut(**row_to_reminder(row))


@router.patch("/{reminder_id}", response_model=ReminderOut)
async def update_reminder(
    reminder_id: str,
    payload: ReminderUpdate,
    db: aiosqlite.Connection = Depends(get_db),
) -> ReminderOut:
    cur = await db.execute("SELECT * FROM reminders WHERE id = ?", (reminder_id,))
    existing_row = await cur.fetchone()
    if existing_row is None:
        raise HTTPException(status_code=404, detail="Reminder not found.")
    existing = row_to_reminder(existing_row)

    fields_set = payload.model_fields_set
    topic_id = payload.topic_id if "topic_id" in fields_set else existing["topic_id"]
    topic_last_studied: str | None = None
    if topic_id is not None:
        t_cur = await db.execute("SELECT last_studied_at FROM topics WHERE id = ?", (topic_id,))
        topic = await t_cur.fetchone()
        if topic is None:
            raise HTTPException(status_code=404, detail="Topic not found.")
        topic_last_studied = topic["last_studied_at"]

    title = payload.title.strip() if payload.title is not None else existing["title"]
    message = payload.message.strip() if payload.message is not None else existing["message"]
    schedule_type = payload.schedule_type or existing["schedule_type"]
    time_of_day = payload.time_of_day if "time_of_day" in fields_set else existing["time_of_day"]
    days = (
        normalize_days_of_week(
            payload.days_of_week, default_if_empty=(schedule_type == "weekly")
        )
        if "days_of_week" in fields_set
        else normalize_days_of_week(
            existing["days_of_week"], default_if_empty=(schedule_type == "weekly")
        )
    )
    inactivity_hours = (
        payload.inactivity_hours
        if "inactivity_hours" in fields_set
        else existing["inactivity_hours"]
    )
    enabled = payload.enabled if payload.enabled is not None else existing["enabled"]

    schedule_changed = any(
        f in fields_set
        for f in ("schedule_type", "time_of_day", "days_of_week", "inactivity_hours")
    )
    if "next_run_at" in fields_set and payload.next_run_at is not None:
        next_run_at = payload.next_run_at
    elif schedule_changed:
        next_run_at = compute_next_run_at(
            schedule_type,
            time_of_day=time_of_day,
            days_of_week=days,
            inactivity_hours=inactivity_hours,
            topic_last_studied_at=topic_last_studied,
        )
    else:
        next_run_at = existing["next_run_at"]

    await db.execute(
        """
        UPDATE reminders
        SET topic_id = ?, title = ?, message = ?, schedule_type = ?, time_of_day = ?,
            days_of_week = ?, inactivity_hours = ?, next_run_at = ?, enabled = ?
        WHERE id = ?
        """,
        (
            topic_id,
            title,
            message,
            schedule_type,
            time_of_day,
            json.dumps(days),
            inactivity_hours,
            next_run_at,
            1 if enabled else 0,
            reminder_id,
        ),
    )
    await db.commit()

    updated_cur = await db.execute("SELECT * FROM reminders WHERE id = ?", (reminder_id,))
    return ReminderOut(**row_to_reminder(await updated_cur.fetchone()))


@router.delete("/{reminder_id}", response_model=DeleteResponse)
async def delete_reminder(
    reminder_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> DeleteResponse:
    cur = await db.execute("DELETE FROM reminders WHERE id = ?", (reminder_id,))
    await db.commit()
    if cur.rowcount == 0:
        raise HTTPException(status_code=404, detail="Reminder not found.")
    return DeleteResponse(deleted=True)


@router.post("/{reminder_id}/snooze", response_model=ReminderOut)
async def snooze_reminder(
    reminder_id: str,
    payload: ReminderSnoozeRequest,
    db: aiosqlite.Connection = Depends(get_db),
) -> ReminderOut:
    cur = await db.execute("SELECT * FROM reminders WHERE id = ?", (reminder_id,))
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Reminder not found.")

    snoozed_until = format_iso_utc(utc_now() + timedelta(minutes=payload.minutes))
    await db.execute(
        "UPDATE reminders SET snoozed_until = ? WHERE id = ?",
        (snoozed_until, reminder_id),
    )
    await db.commit()

    updated_cur = await db.execute("SELECT * FROM reminders WHERE id = ?", (reminder_id,))
    return ReminderOut(**row_to_reminder(await updated_cur.fetchone()))


@router.post("/{reminder_id}/dismiss", response_model=ReminderOut)
async def dismiss_reminder(
    reminder_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> ReminderOut:
    cur = await db.execute("SELECT * FROM reminders WHERE id = ?", (reminder_id,))
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Reminder not found.")
    rem = row_to_reminder(row)

    now = utc_now()
    now_iso = format_iso_utc(now)

    if rem["schedule_type"] == "once":
        new_enabled = 0
        new_next_run = rem["next_run_at"]
    elif rem["schedule_type"] == "inactivity":
        new_enabled = 1 if rem["enabled"] else 0
        hours = int(rem["inactivity_hours"] or 48)
        new_next_run = format_iso_utc(now + timedelta(hours=hours))
    elif rem["schedule_type"] == "review_due":
        new_enabled = 1 if rem["enabled"] else 0
        new_next_run = None
    else:
        new_enabled = 1 if rem["enabled"] else 0
        new_next_run = compute_next_run_at(
            rem["schedule_type"],
            time_of_day=rem["time_of_day"],
            days_of_week=rem["days_of_week"],
            now=now,
        )

    await db.execute(
        """
        UPDATE reminders
        SET snoozed_until = NULL,
            last_triggered_at = ?,
            next_run_at = ?,
            enabled = ?
        WHERE id = ?
        """,
        (now_iso, new_next_run, new_enabled, reminder_id),
    )
    await db.commit()

    updated_cur = await db.execute("SELECT * FROM reminders WHERE id = ?", (reminder_id,))
    return ReminderOut(**row_to_reminder(await updated_cur.fetchone()))


@router.post("/{reminder_id}/test", response_model=ReminderTestResponse)
async def test_reminder(
    reminder_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> ReminderTestResponse:
    cur = await db.execute("SELECT * FROM reminders WHERE id = ?", (reminder_id,))
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Reminder not found.")
    rem = row_to_reminder(row)

    await event_broadcaster.broadcast({"type": "reminder.due", "reminder": rem})
    return ReminderTestResponse(sent=True, reminder=ReminderOut(**rem))
