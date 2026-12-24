import sqlite3
from contextlib import closing
from pathlib import Path

import pytest

from app.recovery import create_backup, restore_backup, verify_backup


def test_restore_includes_wal_files_and_remaps_only_copy(tmp_path):
    source = tmp_path / "source"
    lab = source / "workspaces" / "shared" / "exercise"
    lab.mkdir(parents=True)
    (lab / "solution.py").write_text("saved")
    data = source / "data"
    (data / "attachments").mkdir(parents=True)
    (data / "attachments" / "image.png").write_bytes(b"sample")
    path = data / "learning_harness.db"
    snapshot = tmp_path / "snapshot"
    target = tmp_path / "restored"
    with closing(sqlite3.connect(path)) as db:
        db.executescript(
            "PRAGMA journal_mode=WAL; CREATE TABLE exercises(id TEXT, workspace_path TEXT);"
        )
        db.execute("INSERT INTO exercises VALUES (?,?)", ("lab", str(lab)))
        db.commit()
        create_backup(path, data, source / "workspaces", snapshot)
        verify_backup(snapshot)
        restore_backup(snapshot, target)
        assert db.execute("SELECT workspace_path FROM exercises").fetchone()[0] == str(lab)
    with closing(sqlite3.connect(target / "data" / path.name)) as copy:
        restored = Path(copy.execute("SELECT workspace_path FROM exercises").fetchone()[0])
        assert restored == target / "workspaces" / "shared" / "exercise"
        assert (restored / "solution.py").read_text() == "saved"
    assert (target / "data/attachments/image.png").read_bytes() == b"sample"
    with pytest.raises(FileExistsError):
        restore_backup(snapshot, target)
    (snapshot / "workspaces/shared/exercise/solution.py").write_text("corrupted")
    with pytest.raises(ValueError):
        restore_backup(snapshot, tmp_path / "bad")
    assert not (tmp_path / "bad").exists()


def test_refuses_linked_files(tmp_path):
    root = tmp_path / "workspaces"
    root.mkdir()
    db = tmp_path / "source.db"
    with closing(sqlite3.connect(db)) as conn:
        conn.execute("CREATE TABLE exercises(id TEXT, workspace_path TEXT)")
    (root / "link").symlink_to(db)
    with pytest.raises(ValueError):
        create_backup(db, tmp_path, root, tmp_path / "snapshot")
    assert not (tmp_path / "snapshot").exists()


@pytest.mark.asyncio
async def test_upgrade_requires_backup_and_runs_once(tmp_path, monkeypatch):
    import asyncio
    from app.db.database import init_db
    from app import recovery

    data = tmp_path / "data"
    data.mkdir()
    db = data / "learning_harness.db"
    monkeypatch.setenv("HARNESS_DATA_DIR", str(data))
    monkeypatch.setenv("HARNESS_WORKSPACES_DIR", str(tmp_path / "workspaces"))
    with closing(sqlite3.connect(db)) as conn:
        conn.executescript(
            "CREATE TABLE app_settings(key TEXT PRIMARY KEY, value_json TEXT, updated_at TEXT);"
        )
    with monkeypatch.context() as patch:

        def no_space(*args):
            raise OSError("No space left on device")

        patch.setattr(recovery, "create_backup", no_space)
        with pytest.raises(OSError, match="No space"):
            await init_db(db)
    with closing(sqlite3.connect(db)) as conn:
        assert conn.execute("PRAGMA user_version").fetchone()[0] == 0
        assert not conn.execute("SELECT name FROM sqlite_schema WHERE name='topics'").fetchall()
    await asyncio.gather(init_db(db), init_db(db))
    await init_db(db)
    backups = list((data / "backups").iterdir())
    assert len(backups) == 1
    assert verify_backup(backups[0])["sqlite"]["user_version"] == 0
    with closing(sqlite3.connect(db)) as conn:
        assert conn.execute("SELECT version FROM schema_migrations").fetchall() == [(1,)]
        assert conn.execute("PRAGMA user_version").fetchone()[0] == 1
        conn.execute("PRAGMA user_version=999")
    with pytest.raises(RuntimeError, match="newer"):
        await init_db(db)


@pytest.mark.asyncio
async def test_schema_error_rolls_back_ddl(tmp_path, monkeypatch):
    from app.db import database

    broken = tmp_path / "bad.sql"
    broken.write_text("CREATE TABLE created_first (name TEXT);\nBROKEN STATEMENT;\n")
    monkeypatch.setattr(database, "SCHEMA_PATH", broken)
    db = tmp_path / "interrupted.db"
    with pytest.raises(sqlite3.OperationalError):
        await database.init_db(db)
    with closing(sqlite3.connect(db)) as conn:
        assert not conn.execute(
            "SELECT name FROM sqlite_schema WHERE name='created_first'"
        ).fetchall()
