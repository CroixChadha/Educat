"""Private, WAL-aware profile snapshots. Restore never overwrites an existing directory."""

import argparse
import hashlib
import json
import shutil
import sqlite3
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from pathlib import Path

from app import config

DB = "data/learning_harness.db"
MANIFEST = "manifest.json"


def _tree(root: Path) -> dict:
    """Inventory files and empty directories without following links."""
    if root.is_symlink() or root.is_junction():
        raise ValueError("Linked directories cannot be backed up safely")
    entries = {}
    if not root.exists():
        return entries
    for item in sorted(root.iterdir()):
        if item.is_symlink() or item.is_junction():
            raise ValueError("Linked files cannot be backed up safely")
        if item.is_dir():
            entries[item.name] = _tree(item)
        elif item.is_file():
            with item.open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            entries[item.name] = [item.stat().st_size, digest]
        else:
            raise ValueError("Unexpected special file in profile")
    return entries


@contextmanager
def _new_directory(path: Path):
    path.mkdir(mode=0o700, parents=True, exist_ok=False)
    try:
        yield
    except BaseException:
        shutil.rmtree(path)
        raise


def _connect(path: Path, *, snapshot=False):
    suffix = "?mode=ro&immutable=1" if snapshot else "?mode=ro"
    return closing(sqlite3.connect(path.resolve().as_uri() + suffix, uri=True))


def _check(conn):
    if conn.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
        raise ValueError("SQLite integrity check failed")
    if conn.execute("PRAGMA foreign_key_check").fetchone():
        raise ValueError("Broken foreign key")
    tables = conn.execute("SELECT name FROM sqlite_schema WHERE type='table'").fetchall()
    counts = {}
    for (name,) in tables:
        quoted = name.replace('"', '""')
        counts[name] = conn.execute(f'SELECT count(*) FROM "{quoted}"').fetchone()[0]
    schema = conn.execute("SELECT sql FROM sqlite_schema ORDER BY name").fetchall()
    return {
        "counts": counts,
        "schema_sha256": hashlib.sha256(repr(schema).encode()).hexdigest(),
        "user_version": conn.execute("PRAGMA user_version").fetchone()[0],
    }


def _workspace_paths(conn, root: Path):
    if not conn.execute(
        "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='exercises'"
    ).fetchone():
        return
    for key, raw in conn.execute("SELECT id, workspace_path FROM exercises"):
        path = Path(raw)
        if (
            not path.is_absolute()
            or ".." in path.parts
            or not path.is_relative_to(root)
            or path == root
        ):
            raise ValueError(
                "Exercise path outside the configured workspace. Inspect before restore."
            )
        yield key, path.relative_to(root)


def _check_attachments(conn, profile: Path) -> None:
    if not conn.execute(
        "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='message_attachments'"
    ).fetchone():
        return
    root = profile / "data/attachments"
    extensions = {"image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp"}
    for sid, aid, mime, size in conn.execute(
        "SELECT session_id, id, mime, size_bytes FROM message_attachments"
    ):
        path = root / sid / f"{aid}.{extensions.get(mime, 'bin')}"
        if (
            not path.resolve().is_relative_to(root.resolve())
            or not path.is_file()
            or path.stat().st_size != size
        ):
            raise ValueError("Missing or incomplete attachment in snapshot")


def _check_labs(conn, original: Path, copied: Path):
    for _, relative in _workspace_paths(conn, original):
        if not (copied / relative).is_dir():
            raise ValueError("Missing exercise directory in snapshot")


def _copy(source: Path, dest: Path):
    if source.exists():
        shutil.copytree(source, dest, symlinks=True, copy_function=shutil.copyfile)
    else:
        dest.mkdir(parents=True)


def create_backup(db: Path, data: Path, workspaces: Path, dest: Path):
    workspaces = workspaces.resolve()
    sources = {
        "workspaces": workspaces,
        "data/attachments": data / "attachments",
        "data/drafts": data / "drafts",
    }
    if any(dest.resolve().is_relative_to(path.resolve()) for path in sources.values()):
        raise ValueError("Backup must be outside source trees")
    with _connect(db) as source, _new_directory(dest):
        # Never snapshot an empty or mistaken SQLite path as a learner profile.
        if not source.execute("SELECT 1 FROM sqlite_schema WHERE type='table'").fetchone():
            raise ValueError("Empty source database")
        version = source.execute("PRAGMA data_version").fetchone()
        before = {key: _tree(path) for key, path in sources.items()}
        (dest / "data").mkdir()
        with closing(sqlite3.connect(dest / DB)) as output:
            source.backup(output)
            output.execute("PRAGMA journal_mode=DELETE")
            stats = _check(output)
        for key, path in sources.items():
            _copy(path, dest / key)
            if before[key] != _tree(dest / key) or before[key] != _tree(path):
                raise ValueError("Profile files changed during backup. Pause writers and retry.")
        if version != source.execute("PRAGMA data_version").fetchone():
            raise ValueError("Database changed during backup. Pause writers and retry.")
        (dest / DB).chmod(0o600)
        manifest = {
            "format": 1,
            "app_version": config.VERSION,
            "created": datetime.now(timezone.utc).isoformat(),
            "workspace_root": str(workspaces),
            "sqlite": stats,
            "files": _tree(dest),
        }
        (dest / MANIFEST).write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        verify_backup(dest)


def verify_backup(snapshot: Path):
    files = _tree(snapshot)
    files.pop(MANIFEST, None)
    manifest = json.loads((snapshot / MANIFEST).read_text(encoding="utf-8"))
    if manifest["format"] != 1 or files != manifest["files"]:
        raise ValueError("Snapshot inventory or checksum mismatch")
    with _connect(snapshot / DB, snapshot=True) as db:
        if _check(db) != manifest["sqlite"]:
            raise ValueError("Snapshot schema or row counts changed")
        _check_attachments(db, snapshot)
        _check_labs(db, Path(manifest["workspace_root"]), snapshot / "workspaces")
    return manifest


def restore_backup(snapshot: Path, dest: Path):
    manifest = verify_backup(snapshot)
    dest = dest.resolve()
    if dest.is_relative_to(snapshot.resolve()):
        raise ValueError("Restore must be outside snapshot")
    with _new_directory(dest):
        for item in ("data", "workspaces"):
            _copy(snapshot / item, dest / item)
        if _tree(dest) != manifest["files"]:
            raise ValueError("Restored files differ from snapshot")
        (dest / DB).chmod(0o600)
        with closing(sqlite3.connect(dest / DB)) as conn:
            old = Path(manifest["workspace_root"])
            rows = [
                (str(dest / "workspaces" / rel), key) for key, rel in _workspace_paths(conn, old)
            ]
            with conn:
                conn.executemany("UPDATE exercises SET workspace_path=? WHERE id=?", rows)
            _check_attachments(conn, dest)
            _check_labs(conn, dest / "workspaces", dest / "workspaces")
            if _check(conn) != manifest["sqlite"]:
                raise ValueError("Restored database failed verification")
        (dest / "exports").mkdir()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    for name in ("create", "verify", "restore"):
        command = commands.add_parser(name)
        command.add_argument("snapshot", type=Path)
        if name == "restore":
            command.add_argument("destination", type=Path)
    args = parser.parse_args()
    if args.action == "create":
        create_backup(config.DB_PATH, config.DATA_DIR, config.WORKSPACES_DIR, args.snapshot)
    elif args.action == "restore":
        restore_backup(args.snapshot, args.destination)
    else:
        verify_backup(args.snapshot)
    print("Profile " + args.action + " completed and verified.")


if __name__ == "__main__":
    main()
