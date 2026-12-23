from __future__ import annotations

import os
from pathlib import Path

VERSION = "0.1.0"

BACKEND_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = BACKEND_DIR.parent

DATA_DIR = Path(os.getenv("HARNESS_DATA_DIR", str(PROJECT_ROOT / "data"))).resolve()
DB_PATH = Path(os.getenv("HARNESS_DB_PATH", str(DATA_DIR / "learning_harness.db"))).resolve()
WORKSPACES_DIR = Path(
    os.getenv("HARNESS_WORKSPACES_DIR", str(PROJECT_ROOT / "workspaces"))
).resolve()
EXPORTS_DIR = Path(
    os.getenv("HARNESS_EXPORTS_DIR", str(PROJECT_ROOT / "exports"))
).resolve()

HOST = os.getenv("HARNESS_HOST", "127.0.0.1")
PORT = int(os.getenv("HARNESS_PORT", "8420"))
REMINDER_POLL_SECONDS = float(os.getenv("HARNESS_REMINDER_POLL_SECONDS", "15"))

# Runtime overrides (useful for tests or programmatic initialization)
_runtime_db_path: Path | None = None
_runtime_workspaces_dir: Path | None = None
_runtime_exports_dir: Path | None = None


def set_runtime_paths(
    *,
    db_path: Path | str | None = None,
    workspaces_dir: Path | str | None = None,
    exports_dir: Path | str | None = None,
) -> None:
    """Override runtime paths (primarily for isolated test runs)."""
    global _runtime_db_path, _runtime_workspaces_dir, _runtime_exports_dir
    if db_path is not None:
        _runtime_db_path = Path(db_path).resolve()
    if workspaces_dir is not None:
        _runtime_workspaces_dir = Path(workspaces_dir).resolve()
    if exports_dir is not None:
        _runtime_exports_dir = Path(exports_dir).resolve()


def reset_runtime_paths() -> None:
    """Reset runtime overrides back to environment/default paths."""
    global _runtime_db_path, _runtime_workspaces_dir, _runtime_exports_dir
    _runtime_db_path = None
    _runtime_workspaces_dir = None
    _runtime_exports_dir = None


def get_data_dir() -> Path:
    path = Path(os.getenv("HARNESS_DATA_DIR", str(DATA_DIR))).resolve()
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_db_path() -> Path:
    if _runtime_db_path is not None:
        _runtime_db_path.parent.mkdir(parents=True, exist_ok=True)
        return _runtime_db_path
    env_val = os.getenv("HARNESS_DB_PATH")
    path = Path(env_val).resolve() if env_val else DB_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def get_workspaces_dir() -> Path:
    if _runtime_workspaces_dir is not None:
        _runtime_workspaces_dir.mkdir(parents=True, exist_ok=True)
        return _runtime_workspaces_dir
    env_val = os.getenv("HARNESS_WORKSPACES_DIR")
    path = Path(env_val).resolve() if env_val else WORKSPACES_DIR
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_exports_dir() -> Path:
    if _runtime_exports_dir is not None:
        _runtime_exports_dir.mkdir(parents=True, exist_ok=True)
        return _runtime_exports_dir
    env_val = os.getenv("HARNESS_EXPORTS_DIR")
    path = Path(env_val).resolve() if env_val else EXPORTS_DIR
    path.mkdir(parents=True, exist_ok=True)
    return path


def get_reminder_poll_seconds() -> float:
    return float(os.getenv("HARNESS_REMINDER_POLL_SECONDS", str(REMINDER_POLL_SECONDS)))


def get_default_provider_name() -> str:
    return os.getenv("HARNESS_DEFAULT_PROVIDER", "mock").strip().lower() or "mock"


def ensure_directories() -> None:
    """Create data, workspaces, and exports directories if they do not exist."""
    get_data_dir()
    get_db_path().parent.mkdir(parents=True, exist_ok=True)
    get_workspaces_dir()
    get_exports_dir()
