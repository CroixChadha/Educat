from __future__ import annotations

import asyncio
import os
import sqlite3
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncIterator

import aiosqlite

from app import recovery
from app.config import get_data_dir, get_db_path, get_workspaces_dir, set_runtime_paths

SCHEMA_VERSION = 1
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


async def _apply_schema(conn: aiosqlite.Connection, sql: str) -> None:
    # executescript commits an existing transaction before running DDL. Split only
    # complete statements so triggers keep their bodies and the write lock survives.
    pending = ""
    for line in sql.splitlines(keepends=True):
        pending += line
        if sqlite3.complete_statement(pending):
            await conn.execute(pending)
            pending = ""
    if pending.strip():
        await conn.execute(pending)


async def _upgrade(conn: aiosqlite.Connection, target: Path, sql: str) -> None:
    # SQLite serializes FastAPI and external MCP startup across processes.
    await conn.execute("PRAGMA busy_timeout = 60000")
    await conn.execute("BEGIN IMMEDIATE")
    version = (await (await conn.execute("PRAGMA user_version")).fetchone())[0]
    if version > SCHEMA_VERSION:
        raise RuntimeError("This profile requires a newer version of Educat.")
    tables = {
        r[0]
        for r in await (
            await conn.execute("SELECT name FROM sqlite_schema WHERE type='table'")
        ).fetchall()
    }
    if version:
        if "schema_migrations" not in tables:
            raise RuntimeError("Migration history is missing. Restore a verified profile.")
        rows = await (
            await conn.execute("SELECT version FROM schema_migrations ORDER BY version")
        ).fetchall()
        if [r[0] for r in rows] != list(range(1, version + 1)):
            raise RuntimeError("Inconsistent migration history. Restore a verified profile.")
    if version == SCHEMA_VERSION:
        await conn.commit()
        return

    if tables:
        # Separate read-only connection sees the previous committed state.
        dest = target.parent / "backups" / f"before-v{SCHEMA_VERSION}-{uuid.uuid4().hex}"
        await asyncio.to_thread(
            recovery.create_backup,
            target,
            get_data_dir(),
            get_workspaces_dir(),
            dest,
        )
    await _apply_schema(conn, sql)
    added = await apply_column_migrations(conn)
    if ("concepts", "evidence_level") in added:
        from app.engine.mastery import backfill_legacy_mastery

        await backfill_legacy_mastery(conn)
    for table, column, _ in _COLUMN_MIGRATIONS:
        info = await (await conn.execute(f"PRAGMA table_info({table})")).fetchall()
        if column not in {r[1] for r in info}:
            raise RuntimeError(f"Missing required column {table}.{column}")
    if await (await conn.execute("PRAGMA foreign_key_check")).fetchone():
        raise RuntimeError("Upgrade left broken references")
    await conn.execute("INSERT INTO schema_migrations (version) VALUES (?)", (SCHEMA_VERSION,))
    await conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
    await conn.commit()


async def init_db(db_path: Path | str | None = None) -> Path:
    """Upgrade in one transaction. Closing an uncommitted connection rolls it back."""
    target = Path(db_path).resolve() if db_path is not None else get_db_path()
    schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
    async with open_db(target) as conn:
        await _upgrade(conn, target, schema_sql)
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
