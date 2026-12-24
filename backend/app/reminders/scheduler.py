from __future__ import annotations

import asyncio
import json
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Mapping, Sequence

import aiosqlite
from fastapi import WebSocket

from app.config import get_reminder_poll_seconds
from app.db.database import open_db
from app.db.helpers import format_iso_utc, parse_iso_dt, row_to_reminder, utc_now

# CRITICAL: JavaScript/cron weekday convention everywhere:
# 0 = Sun, 1 = Mon, 2 = Tue, 3 = Wed, 4 = Thu, 5 = Fri, 6 = Sat
DEFAULT_WEEKLY_DAYS: list[int] = [1, 3, 5]
REVIEW_DUE_COOLDOWN_HOURS: int = 6


def py_weekday_to_js(dt: date) -> int:
    """Convert Python dt.weekday() (Mon=0..Sun=6) to JS/cron (Sun=0..Sat=6)."""
    return (dt.weekday() + 1) % 7


def normalize_days_of_week(days: Sequence[int] | None, *, default_if_empty: bool = False) -> list[int]:
    if not days:
        return list(DEFAULT_WEEKLY_DAYS) if default_if_empty else []
    cleaned = sorted({int(d) for d in days if 0 <= int(d) <= 6})
    if not cleaned and default_if_empty:
        return list(DEFAULT_WEEKLY_DAYS)
    return cleaned


def parse_time_of_day(time_of_day: str | None) -> tuple[int, int]:
    if not time_of_day:
        return 9, 0
    raw = time_of_day.strip()
    parts = raw.split(":")
    if len(parts) < 2:
        return 9, 0
    try:
        hour = max(0, min(23, int(parts[0])))
        minute = max(0, min(59, int(parts[1])))
        return hour, minute
    except ValueError:
        return 9, 0


def _local_time(day: date, hour: int, minute: int) -> datetime:
    """That time on this computer's clock, in UTC. Works out the offset for that day."""
    return datetime.combine(day, time(hour, minute)).astimezone(timezone.utc)


def compute_next_run_at(
    schedule_type: str,
    *,
    time_of_day: str | None = None,
    days_of_week: Sequence[int] | None = None,
    inactivity_hours: int | None = None,
    explicit_next_run_at: str | None = None,
    topic_last_studied_at: str | None = None,
    now: datetime | None = None,
) -> str | None:
    """Compute the next UTC ISO run timestamp for a reminder schedule.

    Times and weekdays are the learner's own: "19:00" means 19:00 on this computer's clock,
    also after the clocks change.
    """
    current = (now or utc_now()).astimezone(timezone.utc)
    today = current.astimezone().date()
    hour, minute = parse_time_of_day(time_of_day)

    if schedule_type == "once":
        if explicit_next_run_at:
            parsed = parse_iso_dt(explicit_next_run_at)
            if parsed is not None:
                return format_iso_utc(parsed)

    if schedule_type in ("once", "daily"):
        candidate = _local_time(today, hour, minute)
        if candidate <= current:
            candidate = _local_time(today + timedelta(days=1), hour, minute)
        return format_iso_utc(candidate)

    if schedule_type == "weekly":
        valid_days = set(normalize_days_of_week(days_of_week, default_if_empty=True))
        for offset in range(0, 8):
            day = today + timedelta(days=offset)
            if py_weekday_to_js(day) not in valid_days:
                continue
            candidate = _local_time(day, hour, minute)
            if candidate > current:
                return format_iso_utc(candidate)
        # Safety fallback
        return format_iso_utc(current + timedelta(days=7))

    if schedule_type == "inactivity":
        hours = int(inactivity_hours or 48)
        base = parse_iso_dt(topic_last_studied_at) or current
        return format_iso_utc(base + timedelta(hours=hours))

    if schedule_type == "review_due":
        return None

    return None


async def correct_saved_run_times(db: aiosqlite.Connection, now: datetime | None = None) -> int:
    """Work out upcoming daily and weekly reminders again when the app starts.

    Older versions read the chosen time as UTC, and the computer may have changed time zone
    since. A reminder that is already due is left alone, so it still goes off.
    """
    current = (now or utc_now()).astimezone(timezone.utc)
    cur = await db.execute(
        "SELECT * FROM reminders WHERE enabled = 1 AND schedule_type IN ('daily', 'weekly')"
    )
    corrected = 0
    for row in await cur.fetchall():
        rem = row_to_reminder(row)
        saved = parse_iso_dt(rem.get("next_run_at"))
        if saved is None or saved <= current:
            continue
        right = compute_next_run_at(
            rem["schedule_type"],
            time_of_day=rem.get("time_of_day"),
            days_of_week=rem.get("days_of_week"),
            now=current,
        )
        if parse_iso_dt(right) != saved:
            await db.execute("UPDATE reminders SET next_run_at = ? WHERE id = ?", (right, rem["id"]))
            corrected += 1
    if corrected:
        await db.commit()
    return corrected


async def count_due_recall_cards(
    db: aiosqlite.Connection,
    topic_id: str | None = None,
    now: datetime | None = None,
) -> int:
    """Count active (non-suspended) FSRS recall cards due at or before `now`."""
    current = (now or utc_now()).astimezone(timezone.utc)
    now_iso = format_iso_utc(current)
    if topic_id:
        cur = await db.execute(
            """
            SELECT COUNT(*) AS n
            FROM review_cards
            WHERE suspended = 0 AND topic_id = ? AND due_at <= ?
            """,
            (topic_id, now_iso),
        )
    else:
        cur = await db.execute(
            """
            SELECT COUNT(*) AS n
            FROM review_cards
            WHERE suspended = 0 AND due_at <= ?
            """,
            (now_iso,),
        )
    row = await cur.fetchone()
    return int(row["n"]) if row is not None else 0


def effective_due_datetime(
    reminder: Mapping[str, Any],
    *,
    topic_last_studied_at: str | None = None,
) -> datetime | None:
    schedule_type = str(reminder.get("schedule_type") or "daily")
    next_run_dt = parse_iso_dt(reminder.get("next_run_at"))
    snoozed_dt = parse_iso_dt(reminder.get("snoozed_until"))

    if schedule_type == "inactivity":
        hours = int(reminder.get("inactivity_hours") or 48)
        base = parse_iso_dt(topic_last_studied_at) or parse_iso_dt(reminder.get("created_at"))
        inactivity_due = (base + timedelta(hours=hours)) if base else None
        if inactivity_due and next_run_dt:
            base_due = max(inactivity_due, next_run_dt)
        else:
            base_due = inactivity_due or next_run_dt
    else:
        base_due = next_run_dt

    # A snooze that has not fired yet is its own due time ("remind me again at X").
    # It cannot be max(base, snooze): once a recurring reminder fires, next_run_at
    # moves to the next slot, so max() would push a 10-minute snooze to tomorrow.
    last_triggered_dt = parse_iso_dt(reminder.get("last_triggered_at"))
    if snoozed_dt is not None and (
        last_triggered_dt is None or snoozed_dt > last_triggered_dt
    ):
        return snoozed_dt
    return base_due


def is_reminder_due(
    reminder: Mapping[str, Any],
    *,
    now: datetime | None = None,
    topic_last_studied_at: str | None = None,
    due_card_count: int = 0,
) -> bool:
    """Anti-spam due evaluation: enabled, not snoozed in future, due now, and not already triggered for this due slot."""
    if not bool(reminder.get("enabled", 1)):
        return False

    current = (now or utc_now()).astimezone(timezone.utc)
    snoozed_dt = parse_iso_dt(reminder.get("snoozed_until"))
    if snoozed_dt is not None and snoozed_dt > current:
        return False

    last_triggered_dt = parse_iso_dt(reminder.get("last_triggered_at"))

    if str(reminder.get("schedule_type") or "") == "review_due":
        if due_card_count <= 0:
            return False
        # If an explicit snooze just expired and hasn't been triggered since, fire now.
        if snoozed_dt is not None and snoozed_dt <= current:
            if last_triggered_dt is None or last_triggered_dt < snoozed_dt:
                return True
        # Otherwise enforce anti-spam cooldown between automatic triggers.
        if last_triggered_dt is not None and (
            current - last_triggered_dt
        ) < timedelta(hours=REVIEW_DUE_COOLDOWN_HOURS):
            return False
        return True

    due_dt = effective_due_datetime(reminder, topic_last_studied_at=topic_last_studied_at)
    if due_dt is None:
        return False
    if current < due_dt:
        return False

    if last_triggered_dt is not None and last_triggered_dt >= due_dt:
        return False

    return True


class EventBroadcaster:
    """Broadcasts global backend events (`reminder.due`, `mastery.updated`) to `/ws/events` clients."""

    def __init__(self) -> None:
        self._clients: set[WebSocket] = set()
        self._lock = asyncio.Lock()

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        async with self._lock:
            self._clients.add(ws)

    async def disconnect(self, ws: WebSocket) -> None:
        async with self._lock:
            self._clients.discard(ws)

    async def broadcast(self, event: dict[str, Any]) -> None:
        async with self._lock:
            clients = list(self._clients)
        if not clients:
            return
        dead: list[WebSocket] = []
        payload = json.dumps(event)
        for ws in clients:
            try:
                await ws.send_text(payload)
            except Exception:
                dead.append(ws)
        if dead:
            async with self._lock:
                for ws in dead:
                    self._clients.discard(ws)


class ReminderScheduler:
    """Background asyncio scheduler polling SQLite for due study reminders."""

    def __init__(self, broadcaster: EventBroadcaster) -> None:
        self._broadcaster = broadcaster
        self._task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()

    async def start(self) -> None:
        if self._task is not None and not self._task.done():
            return
        self._stop_event = asyncio.Event()
        self._task = asyncio.create_task(self._run_loop(), name="reminder-scheduler")

    async def stop(self) -> None:
        if self._task is None:
            return
        self._stop_event.set()
        self._task.cancel()
        try:
            await self._task
        except asyncio.CancelledError:
            pass
        self._task = None

    async def _run_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                await self.check_and_trigger_due_reminders()
            except Exception:
                # Keep scheduler resilient across transient DB locks
                pass
            poll_interval = max(1.0, get_reminder_poll_seconds())
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=poll_interval)
            except asyncio.TimeoutError:
                continue

    async def check_and_trigger_due_reminders(self, now: datetime | None = None) -> list[dict[str, Any]]:
        current = (now or utc_now()).astimezone(timezone.utc)
        now_iso = format_iso_utc(current)
        triggered: list[dict[str, Any]] = []
        review_due_counts: dict[str, int] = {}

        async with open_db() as db:
            cur = await db.execute(
                """
                SELECT r.*, t.last_studied_at AS topic_last_studied_at
                FROM reminders r
                LEFT JOIN topics t ON t.id = r.topic_id
                WHERE r.enabled = 1
                """
            )
            rows = await cur.fetchall()
            for row in rows:
                rem = row_to_reminder(row)
                topic_last = row["topic_last_studied_at"]
                due_card_count = 0
                if rem.get("schedule_type") == "review_due":
                    due_card_count = await count_due_recall_cards(
                        db, topic_id=rem.get("topic_id"), now=current
                    )
                if not is_reminder_due(
                    rem,
                    now=current,
                    topic_last_studied_at=topic_last,
                    due_card_count=due_card_count,
                ):
                    continue
                # Recurring reminders must move to their next slot when they fire,
                # otherwise they stay "already triggered" and never fire again.
                next_run = rem.get("next_run_at")
                if rem.get("schedule_type") in ("daily", "weekly"):
                    next_run = compute_next_run_at(
                        rem["schedule_type"],
                        time_of_day=rem.get("time_of_day"),
                        days_of_week=rem.get("days_of_week"),
                        now=current,
                    )
                await db.execute(
                    "UPDATE reminders SET last_triggered_at = ?, next_run_at = ? WHERE id = ?",
                    (now_iso, next_run, rem["id"]),
                )
                rem["last_triggered_at"] = now_iso
                rem["next_run_at"] = next_run
                rem.pop("topic_last_studied_at", None)
                if rem.get("schedule_type") == "review_due":
                    review_due_counts[str(rem["id"])] = due_card_count
                triggered.append(rem)
            if triggered:
                await db.commit()

        for rem in triggered:
            await self._broadcaster.broadcast({"type": "reminder.due", "reminder": rem})
            if rem.get("schedule_type") == "review_due":
                await self._broadcaster.broadcast(
                    {"type": "review.due", "count": review_due_counts.get(str(rem["id"]), 0)}
                )

        return triggered


event_broadcaster = EventBroadcaster()
reminder_scheduler = ReminderScheduler(event_broadcaster)
