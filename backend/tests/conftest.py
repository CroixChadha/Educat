"""Isolate even tests that import app.config before creating a client fixture."""
import os
import time
from pathlib import Path
from tempfile import TemporaryDirectory

import pytest

# Override inherited development settings before any app module is imported.
_profile = TemporaryDirectory(prefix="educat-tests-")
_root = Path(_profile.name).resolve()
_project = Path(__file__).resolve().parents[2]
if any(_root.is_relative_to(_project / name) for name in ("data", "workspaces", "exports")):
    raise RuntimeError("Choose a test temporary directory outside the learner profile")

# Reminder times follow the computer's clock; keep that the same on every machine
os.environ["TZ"] = "UTC"
if hasattr(time, "tzset"):
    time.tzset()

os.environ.update(
    HARNESS_DATA_DIR=str(_root / "data"),
    HARNESS_DB_PATH=str(_root / "data" / "test.db"),
    HARNESS_WORKSPACES_DIR=str(_root / "workspaces"),
    HARNESS_EXPORTS_DIR=str(_root / "exports"),
    HARNESS_DEFAULT_PROVIDER="mock",
    HARNESS_SKIP_AUTOCONNECT="1",
    HARNESS_ALLOWED_HOSTS="testserver",
    # Never touch the real Keychain; its own tests turn this on with a stand-in
    HARNESS_KEYCHAIN="0",
)


@pytest.fixture(scope="session", autouse=True)
def isolated_profile():
    yield
    _profile.cleanup()
