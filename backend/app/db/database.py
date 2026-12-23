from __future__ import annotations

import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncIterator

import aiosqlite

from app.config import get_db_path, set_runtime_paths

SCHEMA_PATH = Path(__file__).resolve().parent / "schema.sql"


def set_db_path(path: Path | str | None) -> None:
    """Override the active SQLite database path at runtime."""
    if path is not None:
        set_runtime_paths(db_path=path)


async def configure_connection(conn: aiosqlite.Connection) -> None:
    """Apply required SQLite pragmas and row factory on every connection."""
    conn.row_factory = aiosqlite.Row
    await conn.execute("PRAGMA journal_mode = WAL;")
    await conn.execute("PRAGMA synchronous = NORMAL;")
    await conn.execute("PRAGMA foreign_keys = ON;")
    await conn.execute("PRAGMA busy_timeout = 5000;")


@asynccontextmanager
async def open_db(db_path: Path | str | None = None) -> AsyncIterator[aiosqlite.Connection]:
    """Open an async SQLite connection with required pragmas configured."""
    target = Path(db_path).resolve() if db_path is not None else get_db_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = await aiosqlite.connect(str(target))
    try:
        await configure_connection(conn)
        yield conn
    finally:
        await conn.close()


async def get_db() -> AsyncIterator[aiosqlite.Connection]:
    """FastAPI dependency yielding a configured aiosqlite connection."""
    async with open_db() as conn:
        yield conn


# Columns added to tables after their first release. `CREATE TABLE IF NOT EXISTS` in
# schema.sql never alters a table that already exists, so older databases get these
# columns here. Never index one of these columns in schema.sql: the index would be
# created before this migration runs and fail on an older database.
_COLUMN_MIGRATIONS: tuple[tuple[str, str, str], ...] = (
    ("sessions", "high_context", "INTEGER NOT NULL DEFAULT 0"),
    ("model_endpoints", "supports_vision", "INTEGER NOT NULL DEFAULT 0"),
    ("model_endpoints", "history_depth", "INTEGER NOT NULL DEFAULT 6"),
    ("concepts", "evidence_level", "TEXT NOT NULL DEFAULT 'unseen'"),
    ("concepts", "mastery_source", "TEXT NOT NULL DEFAULT 'evidence'"),
    ("concepts", "last_evidence_at", "TEXT"),
    ("exercises", "kind", "TEXT NOT NULL DEFAULT 'template'"),
    ("exercises", "module_id", "TEXT"),
    ("exercises", "provider", "TEXT"),
    ("exercises", "solution_json", "TEXT"),
    ("exercises", "solution_unlocked", "INTEGER NOT NULL DEFAULT 0"),
    ("card_reviews", "prev_trap_stage", "INTEGER"),
)


async def apply_column_migrations(conn: aiosqlite.Connection) -> list[tuple[str, str]]:
    """Add any missing columns listed in _COLUMN_MIGRATIONS (idempotent).

    Returns the (table, column) pairs that were added on this call.
    """
    added: list[tuple[str, str]] = []
    for table, column, ddl in _COLUMN_MIGRATIONS:
        cur = await conn.execute(f"PRAGMA table_info({table})")
        existing = {str(row[1]) for row in await cur.fetchall()}
        if existing and column not in existing:
            await conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}")
            added.append((table, column))
    return added


async def init_db(db_path: Path | str | None = None) -> Path:
    """Initialize SQLite schema (WAL + FTS5 + triggers + indexes)."""
    target = Path(db_path).resolve() if db_path is not None else get_db_path()
    schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
    async with open_db(target) as conn:
        await conn.executescript(schema_sql)
        added = await apply_column_migrations(conn)
        if ("concepts", "evidence_level") in added:
            # Phase 3 Stage B: keep levels earned before evidence tracking existed.
            from app.engine.mastery import backfill_legacy_mastery

            await backfill_legacy_mastery(conn)
        await conn.commit()
    restrict_db_permissions(target)
    return target


def restrict_db_permissions(db_file: Path) -> None:
    """Make the database (which holds API keys) readable by the owner only.

    SQLite creates the -wal/-shm files with the main file's mode, so fixing the
    main file covers files created later; existing ones are fixed here too.
    """
    if os.name == "nt":
        return
    for candidate in (db_file, Path(f"{db_file}-wal"), Path(f"{db_file}-shm")):
        try:
            if candidate.exists():
                os.chmod(candidate, 0o600)
        except OSError:
            pass
