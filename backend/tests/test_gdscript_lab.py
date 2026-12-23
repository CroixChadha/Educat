from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.workspaces.manager import is_read_only_path, resolve_godot_binary


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("HARNESS_DB_PATH", str(tmp_path / "gd_lab.db"))
    monkeypatch.setenv("HARNESS_WORKSPACES_DIR", str(tmp_path / "workspaces"))
    monkeypatch.setenv("HARNESS_EXPORTS_DIR", str(tmp_path / "exports"))
    monkeypatch.setenv("HARNESS_DEFAULT_PROVIDER", "mock")
    monkeypatch.setenv("HARNESS_REMINDER_POLL_SECONDS", "3600")
    monkeypatch.setenv("HARNESS_SKIP_AUTOCONNECT", "1")
    with TestClient(app) as tc:
        yield tc


def test_gdscript_read_only_patterns() -> None:
    assert is_read_only_path("solution.gd") is False
    assert is_read_only_path("test_solution.gd") is True
    assert is_read_only_path("player_test.gd") is True
    assert is_read_only_path("project.godot") is True
    assert is_read_only_path("README.md") is True


def test_gdscript_lab_scaffold_locks_and_runner(client: TestClient) -> None:
    topic = client.post(
        "/api/topics",
        json={
            "title": "Godot 4 GDScript",
            "goal": "Learn typed GDScript patterns and SceneTree scripting.",
            "provider": "mock",
        },
    ).json()
    concept_id = topic["concepts"][0]["id"]

    ex_resp = client.post(
        f"/api/concepts/{concept_id}/exercises/scaffold",
        json={"language": "gdscript"},
    )
    assert ex_resp.status_code == 200
    ex = ex_resp.json()
    assert ex["language"] == "gdscript"

    files_resp = client.get(f"/api/exercises/{ex['id']}/files").json()
    by_path = {f["path"]: f for f in files_resp["files"]}
    assert "solution.gd" in by_path and by_path["solution.gd"]["read_only"] is False
    assert "test_solution.gd" in by_path and by_path["test_solution.gd"]["read_only"] is True
    assert "project.godot" in by_path and by_path["project.godot"]["read_only"] is True
    assert "README.md" in by_path and by_path["README.md"]["read_only"] is True

    # Read-only lock enforced on test_solution.gd and project.godot
    for locked in ("test_solution.gd", "project.godot"):
        r = client.put(
            f"/api/exercises/{ex['id']}/files",
            json={"path": locked, "content": "# tamper"},
        )
        assert r.status_code == 403

    # If Godot 4 is installed locally, also verify headless failure -> passing run!
    if resolve_godot_binary():
        fail_run = client.post(f"/api/exercises/{ex['id']}/run-tests")
        assert fail_run.status_code == 200
        assert fail_run.json()["passed"] is False

        working_gd = """extends RefCounted

static func solve_concept_task(items: Array) -> Array:
\tvar seen := {}
\tvar out: Array = []
\tfor raw in items:
\t\tvar cleaned := str(raw).strip_edges().to_lower()
\t\tif cleaned.is_empty():
\t\t\tcontinue
\t\tif not seen.has(cleaned):
\t\t\tseen[cleaned] = true
\t\t\tout.append(cleaned)
\treturn out
"""
        save_resp = client.put(
            f"/api/exercises/{ex['id']}/files",
            json={"path": "solution.gd", "content": working_gd},
        )
        assert save_resp.status_code == 200

        pass_run = client.post(f"/api/exercises/{ex['id']}/run-tests")
        assert pass_run.status_code == 200
        data = pass_run.json()
        assert data["passed"] is True, (data["stdout"], data["stderr"])
        assert "GDSCRIPT_TESTS_OK" in data["stdout"]
