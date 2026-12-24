"""Phase 3, Stage C (3.3): lab code runs locked down."""

from __future__ import annotations

import asyncio
import os
import shutil
import sys
import time
from pathlib import Path

import pytest

from app.workspaces import sandbox
from app.workspaces.manager import WorkspaceManager, resolve_godot_binary

macos_only = pytest.mark.skipif(sys.platform != "darwin", reason="macOS sandbox")


def _run_python(root: Path, body: str, timeout: float = 30.0) -> dict:
    """Run `body` as the code of one lab test."""
    indented = "".join(f"        {line}\n" for line in body.strip().splitlines())
    (root / "test_lab.py").write_text(
        "import os, socket, subprocess, tempfile, threading, unittest\n"
        "from pathlib import Path\n\n\n"
        f"class T(unittest.TestCase):\n    def test_it(self):\n{indented}",
        encoding="utf-8",
    )
    return asyncio.run(WorkspaceManager().run_tests(root, "python", timeout_seconds=timeout))


def test_ordinary_lab_code_still_works(tmp_path: Path) -> None:
    result = _run_python(
        tmp_path,
        """
import asyncio, json, sqlite3, random, datetime
with tempfile.TemporaryDirectory() as d:
    Path(d, "a.txt").write_text("hi")
    self.assertEqual(Path(d, "a.txt").read_text(), "hi")
done = []
t = threading.Thread(target=lambda: done.append(1)); t.start(); t.join()
self.assertEqual(done, [1])
self.assertEqual(asyncio.run(asyncio.sleep(0, "ok")), "ok")
self.assertTrue(Path("test_lab.py").read_text())
""",
    )
    assert result["passed"] is True, result


def test_secrets_in_the_environment_are_hidden(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("HARNESS_API_TOKEN", "s3cret")
    monkeypatch.setenv("SOME_API_KEY", "s3cret")
    result = _run_python(
        tmp_path,
        "self.assertNotIn('s3cret', str(dict(os.environ)))\n"
        f"self.assertNotEqual(os.environ['HOME'], {os.environ.get('HOME')!r})",
    )
    assert result["passed"] is True, result


@macos_only
@pytest.mark.parametrize(
    "attempt",
    [
        "socket.create_connection(('127.0.0.1', 9), 2)",
        "socket.socket().bind(('127.0.0.1', 0))",
        "os.listdir({home!r})",
        "open({secret!r}).read()",
        "open({outside!r}, 'w')",
        "open('/tmp/harness_lab_escape', 'w')",
        "open('test_lab.py', 'a')",
        "open('unittest.py', 'w')",
        "subprocess.run(['/bin/sh', '-c', 'id'])",
        "subprocess.run(['/usr/bin/open', '-a', 'Calculator'])",
        "os.fork()",
        "os.kill(os.getppid(), 0)",
    ],
)
def test_escape_attempts_are_blocked(tmp_path: Path, attempt: str) -> None:
    lab = tmp_path / "lab"
    lab.mkdir()
    secret = tmp_path / "secret.txt"
    secret.write_text("private")
    code = attempt.format(
        home=str(Path.home()), secret=str(secret), outside=str(tmp_path / "outside.txt")
    )
    # PermissionError exactly: "connection refused" would mean the network was reachable.
    result = _run_python(lab, f"with self.assertRaises(PermissionError):\n    {code}")
    assert result["passed"] is True, result["stderr"]
    assert not (tmp_path / "outside.txt").exists()
    assert not Path("/tmp/harness_lab_escape").exists()
    assert os.listdir(lab) == ["test_lab.py"]


@macos_only
def test_symlink_out_of_the_lab_is_not_followed(tmp_path: Path) -> None:
    lab = tmp_path / "lab"
    lab.mkdir()
    (tmp_path / "secret.txt").write_text("private")
    (lab / "link.txt").symlink_to(tmp_path / "secret.txt")
    result = _run_python(lab, "with self.assertRaises(PermissionError):\n    open('link.txt').read()")
    assert result["passed"] is True, result["stderr"]


@macos_only
def test_refuses_to_run_without_the_sandbox(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(sandbox, "SANDBOX_EXEC", "/nonexistent")
    result = _run_python(tmp_path, "pass")
    assert result["passed"] is False and result["exit_code"] == 126
    assert "was not run" in result["stderr"]


def test_endless_loop_is_stopped(tmp_path: Path) -> None:
    start = time.monotonic()
    result = _run_python(tmp_path, "while True: pass", timeout=1.0)
    assert result["passed"] is False and "timed out" in result["stderr"]
    assert time.monotonic() - start < 10


def test_scratch_folder_is_removed(tmp_path: Path) -> None:
    result = _run_python(tmp_path, "print('SCRATCH=' + os.environ['TMPDIR'])")
    scratch = result["stdout"].split("SCRATCH=")[1].splitlines()[0]
    assert not Path(scratch).exists()


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
@pytest.mark.parametrize("language", ["javascript", "typescript"])
def test_node_labs_run(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, language: str) -> None:
    monkeypatch.setenv("HARNESS_WORKSPACES_DIR", str(tmp_path))
    m = WorkspaceManager()
    lab = Path(
        m.scaffold_exercise(topic_id="00000000-0000-4000-8000-000000000001", concept_title="c", concept_summary="", language=language)[
            "workspace_path"
        ]
    )
    assert asyncio.run(m.run_tests(lab, language))["passed"] is False
    name = "solution.mjs" if language == "javascript" else "solution.ts"
    args = "items" if language == "javascript" else "items: string[]"
    (lab / name).write_text(
        f"export function solveConceptTask({args}) {{\n"
        "  return [...new Set(items.map((i) => i.trim().toLowerCase()).filter(Boolean))];\n}\n"
    )
    result = asyncio.run(m.run_tests(lab, language))
    assert result["passed"] is True, result


@pytest.mark.skipif(resolve_godot_binary() is None, reason="Godot not installed")
def test_godot_lab_runs(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HARNESS_WORKSPACES_DIR", str(tmp_path))
    m = WorkspaceManager()
    lab = Path(
        m.scaffold_exercise(topic_id="00000000-0000-4000-8000-000000000001", concept_title="c", concept_summary="", language="gdscript")[
            "workspace_path"
        ]
    )
    (lab / "solution.gd").write_text(
        "extends RefCounted\n\nstatic func solve_concept_task(items: Array) -> Array:\n"
        "\tvar out := []\n\tfor i in items:\n\t\tvar c = str(i).strip_edges().to_lower()\n"
        "\t\tif c != \"\" and not out.has(c):\n\t\t\tout.append(c)\n\treturn out\n"
    )
    result = asyncio.run(m.run_tests(lab, "gdscript"))
    assert result["passed"] is True, result
    assert "certificates" not in result["stderr"]

    (lab / "solution.gd").write_text("extends RefCounted\n\nfunc oops(\n")
    start = time.monotonic()
    result = asyncio.run(m.run_tests(lab, "gdscript"))
    assert result["passed"] is False and time.monotonic() - start < 10  # a typo must not hang
