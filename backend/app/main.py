from __future__ import annotations

import asyncio
import os
from contextlib import asynccontextmanager
from typing import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import (
    attachments,
    comments,
    lab_jobs,
    labs,
    mastery,
    notes,
    providers,
    recall,
    reminders,
    review,
    settings,
    topics,
    tutor,
    voice,
    ws,
)
from app.config import VERSION, ensure_directories
from app.db.database import init_db, open_db
from app.keychain import move_keys_out_of_database
from app.providers.registry import sync_dynamic_providers
from app.providers.ssh_tunnels import ssh_tunnel_manager
from app.reminders.scheduler import correct_saved_run_times, reminder_scheduler
from app.security import LocalRequestGuard, cors_allowed_origins


async def _start_autoconnect_tunnels(rows: list[dict]) -> None:
    """Safely launch auto-connect SSH tunnels on startup without blocking boot."""
    for row in rows:
        try:
            await ssh_tunnel_manager.start_tunnel(row)
        except Exception:
            # Errors are recorded on ssh_tunnel_manager runtime state; never crash startup.
            pass


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    ensure_directories()
    await init_db()
    autoconnect_rows: list[dict] = []
    async with open_db() as db:
        await move_keys_out_of_database(db)
        await correct_saved_run_times(db)
        await sync_dynamic_providers(db)
        if os.environ.get("HARNESS_SKIP_AUTOCONNECT") != "1":
            cur = await db.execute(
                "SELECT * FROM ssh_tunnels WHERE auto_connect = 1 ORDER BY created_at ASC"
            )
            autoconnect_rows = [dict(r) for r in await cur.fetchall()]

    autoconnect_task: asyncio.Task | None = None
    if autoconnect_rows:
        autoconnect_task = asyncio.create_task(_start_autoconnect_tunnels(autoconnect_rows))

    await reminder_scheduler.start()
    try:
        yield
    finally:
        if autoconnect_task is not None and not autoconnect_task.done():
            autoconnect_task.cancel()
            try:
                await autoconnect_task
            except asyncio.CancelledError:
                pass
        await lab_jobs.cancel_all()
        await ssh_tunnel_manager.stop_all()
        await reminder_scheduler.stop()


app = FastAPI(
    title="Educat API",
    version=VERSION,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    # Exact origins only. "null"/"file://" are the Electron file:// page;
    # LocalRequestGuard requires the desktop token for those.
    allow_origins=cors_allowed_origins(),
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
# Added last so it runs first: rejects foreign Host/Origin before CORS and routes.
app.add_middleware(LocalRequestGuard)

app.include_router(providers.router)
app.include_router(settings.router)
app.include_router(topics.router)
app.include_router(tutor.router)
app.include_router(attachments.router)
app.include_router(labs.router)
app.include_router(lab_jobs.router)
app.include_router(mastery.router)
app.include_router(notes.router)
app.include_router(reminders.router)
app.include_router(comments.router)
app.include_router(recall.router)
app.include_router(review.router)
app.include_router(voice.router)
app.include_router(ws.router)
