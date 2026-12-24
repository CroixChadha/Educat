from __future__ import annotations

import asyncio
import fnmatch
import os
import re
import shutil
import signal
import subprocess
import sys
import time
from functools import lru_cache
from pathlib import Path
from typing import Any, Callable
from uuid import UUID

from app.config import get_workspaces_dir
from app.db.helpers import new_id
from app.providers.base import subprocess_extra_kwargs
from app.workspaces.sandbox import SandboxUnavailable, sandboxed

# Per-stream cap on test output kept in memory and stored in the database.
MAX_TEST_OUTPUT_BYTES = 256 * 1024

_UNITTEST_RAN = re.compile(r"^Ran [1-9]\d* tests? in ", re.MULTILINE)
_UNITTEST_OK = re.compile(r"^OK\b", re.MULTILINE)
_GODOT_CERT_NOISE = re.compile(
    r"^ERROR: [^\n]*\n\s+at: get_system_ca_certificates [^\n]*\n?", re.MULTILINE
)
_GDSCRIPT_OK = re.compile(r"^GDSCRIPT_TESTS_OK\b", re.MULTILINE)


_UNITTEST_COUNT = re.compile(r"^Ran (\d+) tests? in ", re.MULTILINE)
_UNITTEST_BAD = re.compile(r"\b(?:failures|errors|skipped|expected failures)=(\d+)")
_NODE_COUNT = re.compile(r"^(?:#|\u2139) (pass|fail|cancelled) (\d+)\s*$", re.MULTILINE)


def count_test_results(language: str, stdout: str, stderr: str) -> tuple[int, int]:
    """(passed, not passed) from a runner's own summary; (0, 0) when there is none."""
    if language == "python":
        ran = _UNITTEST_COUNT.findall(stderr)
        if not ran:
            return 0, 0
        summary = stderr.strip().splitlines()[-1]
        bad = sum(int(n) for n in _UNITTEST_BAD.findall(summary))
        return int(ran[-1]) - bad, bad
    if language == "gdscript":
        passed = len(re.findall(r"^PASS: ", stdout, re.MULTILINE))
        return passed, len(re.findall(r"^FAIL: ", stdout + "\n" + stderr, re.MULTILINE))
    counts = {"pass": 0, "fail": 0, "cancelled": 0}
    for name, n in _NODE_COUNT.findall(stdout):
        counts[name] = int(n)
    return counts["pass"], counts["fail"] + counts["cancelled"]


def runner_problem(result: dict[str, Any]) -> str | None:
    """Startup failures are neither learner mistakes nor defective generated exercises."""
    if result["exit_code"] in (126, 127) or result["stderr"].lstrip().startswith("sandbox-exec:"):
        return result["stderr"].strip()[:500] or "Lab runner unavailable."
    return None


def resolve_godot_binary() -> str | None:
    """Locate a Godot 4 executable on macOS, Linux, or Windows."""
    env_bin = (os.getenv("HARNESS_GODOT_BIN") or "").strip()
    if env_bin and Path(env_bin).is_file():
        return env_bin
    for name in ("godot", "godot4"):
        found = shutil.which(name)
        if found:
            return found
    mac_candidates = (
        "/Applications/Godot.app/Contents/MacOS/Godot",
        "/Applications/Godot_mono.app/Contents/MacOS/Godot",
        "/Applications/Godot_4.app/Contents/MacOS/Godot",
        str(Path.home() / "Applications" / "Godot.app" / "Contents" / "MacOS" / "Godot"),
    )
    for candidate in mac_candidates:
        if Path(candidate).is_file():
            return candidate
    return None


@lru_cache(maxsize=4)
def _node_runs_tests_in_process(node_bin: str) -> bool:
    """Node 22.8+ can run tests without starting child processes, so the sandbox can
    forbid them. Older versions need a child process per test file."""
    try:
        out = subprocess.run([node_bin, "--version"], capture_output=True, text=True, timeout=10)
        major, minor = (int(x) for x in out.stdout.strip().lstrip("v").split(".")[:2])
    except (OSError, ValueError, subprocess.SubprocessError):
        return False
    return (major, minor) >= (22, 8)


async def _read_capped(stream: asyncio.StreamReader, limit: int = MAX_TEST_OUTPUT_BYTES) -> str:
    """Read a stream to EOF, keeping only the first `limit` bytes."""
    kept = bytearray()
    dropped = 0
    while True:
        chunk = await stream.read(65536)
        if not chunk:
            break
        room = limit - len(kept)
        if room > 0:
            kept.extend(chunk[:room])
        dropped += max(0, len(chunk) - max(room, 0))
    text = kept.decode("utf-8", errors="replace")
    if dropped:
        text += f"\n... [output truncated: {dropped} more bytes]"
    return text


def _kill_process_tree(proc: asyncio.subprocess.Process) -> None:
    """Kill the test runner and everything in its process group."""
    if os.name == "nt":
        if proc.returncode is None:
            try:
                proc.kill()
            except ProcessLookupError:
                pass
        return
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass

READ_ONLY_PATTERNS = (
    "readme.md",
    "test_*.py",
    "*_test.py",
    "*.test.js",
    "*.test.mjs",
    "*.test.ts",
    "test_*.gd",
    "*_test.gd",
    "project.godot",
)


def is_read_only_path(rel_path: str) -> bool:
    """Return True if a workspace-relative path is locked read-only by the harness."""
    name = Path(rel_path).name.lower()
    return any(fnmatch.fnmatch(name, pattern) for pattern in READ_ONLY_PATTERNS)


def resolve_safe_path(workspace_path: str | Path, rel_path: str) -> Path:
    """Resolve a relative path within workspace_path, rejecting path traversal attempts."""
    if not rel_path or rel_path.strip() == "":
        raise ValueError("File path must not be empty.")
    candidate_rel = Path(rel_path)
    if candidate_rel.is_absolute():
        raise ValueError("Absolute file paths are not allowed.")
    root = Path(workspace_path).resolve()
    resolved = (root / candidate_rel).resolve()
    try:
        resolved.relative_to(root)
    except ValueError as exc:
        raise ValueError("Path escapes the exercise workspace root.") from exc
    if resolved == root:
        raise ValueError("Target path must point to a file inside the workspace.")
    return resolved


def allocate_workspace(topic_id: str, exercise_id: str) -> Path:
    """Stable identifiers are the only directory names. Never reuse a lab."""
    root = get_workspaces_dir().resolve()
    parent = root / str(UUID(topic_id))
    parent.mkdir(exist_ok=True)
    if parent.is_symlink() or parent.is_junction() or parent.resolve() != parent:
        raise ValueError("Linked topic folder refused")
    path = parent / str(UUID(exercise_id))
    path.mkdir()
    return path


class WorkspaceManager:
    """Manages local coding lab workspaces, read-only locks, and safe test execution."""

    def scaffold_exercise(
        self,
        *,
        topic_id: str,
        concept_title: str,
        concept_summary: str,
        language: str = "python",
        exercise_id: str | None = None,
    ) -> dict[str, Any]:
        lang = language.lower().strip()
        if lang not in ("python", "javascript", "typescript", "gdscript"):
            lang = "python"

        ws_dir = allocate_workspace(topic_id, exercise_id or new_id())

        title = "Warm-up: tidy a list of text"
        prompt = (
            "A short, general exercise to get your hands moving. It isn't about "
            f"**{concept_title}**, so it counts as practice but not toward mastering it.\n\n"
            "Requirements:\n"
            "1. Trim surrounding whitespace and lowercase every non-empty string item.\n"
            "2. Ignore empty or whitespace-only entries.\n"
            "3. Deduplicate normalized entries while preserving first-seen order.\n"
            "4. Return the cleaned list cleanly for empty inputs as well."
        )

        readme_content = (
            f"# {title}\n\n"
            f"{prompt}\n\n"
            "## How this lab works\n"
            "- Edit the solution file and run the tests as often as you like. "
            "The test file and these instructions are locked.\n"
        )
        (ws_dir / "README.md").write_text(readme_content, encoding="utf-8")

        if lang == "python":
            starter_code = (
                f'"""Hands-on Lab: {concept_title}."""\n\n'
                "from __future__ import annotations\n\n\n"
                "def solve_concept_task(items: list[str]) -> list[str]:\n"
                '    """Normalize, filter blanks, and deduplicate items preserving first-seen order.\n\n'
                "    Example:\n"
                '        [" Alpha ", "beta", "ALPHA", "   ", "Beta", "gamma"]\n'
                '        -> ["alpha", "beta", "gamma"]\n'
                '    """\n'
                '    raise NotImplementedError("Implement solve_concept_task to satisfy the lab tests.")\n'
            )
            test_code = (
                "import unittest\n"
                "from solution import solve_concept_task\n\n\n"
                "class TestConceptLab(unittest.TestCase):\n"
                "    def test_normalizes_and_preserves_order(self) -> None:\n"
                '        raw = [" Alpha ", "beta", "ALPHA", "Beta", "gamma"]\n'
                '        self.assertEqual(solve_concept_task(raw), ["alpha", "beta", "gamma"])\n\n'
                "    def test_filters_blank_and_whitespace_items(self) -> None:\n"
                '        raw = ["", "   ", "  Core  ", "\\t\\n", "core"]\n'
                '        self.assertEqual(solve_concept_task(raw), ["core"])\n\n'
                "    def test_handles_empty_input(self) -> None:\n"
                "        self.assertEqual(solve_concept_task([]), [])\n\n\n"
                'if __name__ == "__main__":\n'
                "    unittest.main()\n"
            )
            (ws_dir / "solution.py").write_text(starter_code, encoding="utf-8")
            (ws_dir / "test_solution.py").write_text(test_code, encoding="utf-8")
            test_command = f"{sys.executable} -m unittest discover -s . -p test_*.py -v"
        elif lang == "typescript":
            starter_code = (
                f"// Hands-on Lab: {concept_title}\n\n"
                "export function solveConceptTask(items: string[]): string[] {\n"
                "  // Normalize (trim + lowercase), drop blanks, and deduplicate preserving first-seen order.\n"
                '  throw new Error("Not implemented: finish solveConceptTask to pass the lab tests.");\n'
                "}\n"
            )
            test_code = (
                'import test from "node:test";\n'
                'import assert from "node:assert/strict";\n'
                'import { solveConceptTask } from "./solution.ts";\n\n'
                'test("normalizes and preserves first-seen order", () => {\n'
                '  assert.deepEqual(\n'
                '    solveConceptTask([" Alpha ", "beta", "ALPHA", "Beta", "gamma"]),\n'
                '    ["alpha", "beta", "gamma"]\n'
                "  );\n"
                "});\n\n"
                'test("filters blank strings and handles empty input", () => {\n'
                '  assert.deepEqual(solveConceptTask(["", "   ", " Core ", "core"]), ["core"]);\n'
                "  assert.deepEqual(solveConceptTask([]), []);\n"
                "});\n"
            )
            (ws_dir / "solution.ts").write_text(starter_code, encoding="utf-8")
            (ws_dir / "solution.test.mjs").write_text(test_code, encoding="utf-8")
            test_command = "node --test"
        elif lang == "gdscript":
            project_godot = (
                "config_version=5\n\n"
                "[application]\n"
                f'config/name="Lab - {concept_title}"\n\n'
                "[debug]\n"
                "file_logging/enable_file_logging=false\n"
            )
            starter_code = (
                f"# Hands-on Lab: {concept_title}\n"
                "extends RefCounted\n\n"
                "# Normalize (strip whitespace + lowercase), drop blanks, and deduplicate\n"
                "# while preserving first-seen order.\n"
                "# Example:\n"
                '#   [" Alpha ", "beta", "ALPHA", "   ", "Beta", "gamma"]\n'
                '#   -> ["alpha", "beta", "gamma"]\n'
                "static func solve_concept_task(items: Array) -> Array:\n"
                '\tpush_error("Not implemented: finish solve_concept_task to pass the lab tests.")\n'
                "\treturn []\n"
            )
            test_code = (
                "extends SceneTree\n\n"
                'const Solution = preload("res://solution.gd")\n\n'
                "func _initialize() -> void:\n"
                "\tvar failures: Array[String] = []\n"
                "\tvar cases := [\n"
                "\t\t{\n"
                '\t\t\t"name": "normalizes and preserves first-seen order",\n'
                '\t\t\t"input": [" Alpha ", "beta", "ALPHA", "Beta", "gamma"],\n'
                '\t\t\t"expected": ["alpha", "beta", "gamma"],\n'
                "\t\t},\n"
                "\t\t{\n"
                '\t\t\t"name": "filters blank and whitespace items",\n'
                '\t\t\t"input": ["", "   ", "  Core  ", "\\t\\n", "core"],\n'
                '\t\t\t"expected": ["core"],\n'
                "\t\t},\n"
                "\t\t{\n"
                '\t\t\t"name": "handles empty input",\n'
                '\t\t\t"input": [],\n'
                '\t\t\t"expected": [],\n'
                "\t\t},\n"
                "\t]\n\n"
                "\tfor c in cases:\n"
                '\t\tvar actual: Array = Solution.solve_concept_task(c["input"])\n'
                '\t\tif actual == c["expected"]:\n'
                '\t\t\tprint("PASS: %s" % c["name"])\n'
                "\t\telse:\n"
                '\t\t\tvar msg := "FAIL: %s — expected %s, got %s" % [c["name"], str(c["expected"]), str(actual)]\n'
                '\t\t\tprinterr(msg)\n'
                '\t\t\tfailures.append(msg)\n\n'
                "\tif failures.is_empty():\n"
                '\t\tprint("GDSCRIPT_TESTS_OK (%d/%d passed)" % [cases.size(), cases.size()])\n'
                "\t\tquit(0)\n"
                "\telse:\n"
                '\t\tprinterr("GDSCRIPT_TESTS_FAILED (%d/%d failed)" % [failures.size(), cases.size()])\n'
                "\t\tquit(1)\n"
            )
            (ws_dir / "project.godot").write_text(project_godot, encoding="utf-8")
            (ws_dir / "solution.gd").write_text(starter_code, encoding="utf-8")
            (ws_dir / "test_solution.gd").write_text(test_code, encoding="utf-8")
            godot_bin = resolve_godot_binary() or "godot"
            test_command = f'"{godot_bin}" --headless --path . --script res://test_solution.gd'
        else:
            starter_code = (
                f"// Hands-on Lab: {concept_title}\n\n"
                "export function solveConceptTask(items) {\n"
                "  // Normalize (trim + lowercase), drop blanks, and deduplicate preserving first-seen order.\n"
                '  throw new Error("Not implemented: finish solveConceptTask to pass the lab tests.");\n'
                "}\n"
            )
            test_code = (
                'import test from "node:test";\n'
                'import assert from "node:assert/strict";\n'
                'import { solveConceptTask } from "./solution.mjs";\n\n'
                'test("normalizes and preserves first-seen order", () => {\n'
                '  assert.deepEqual(\n'
                '    solveConceptTask([" Alpha ", "beta", "ALPHA", "Beta", "gamma"]),\n'
                '    ["alpha", "beta", "gamma"]\n'
                "  );\n"
                "});\n\n"
                'test("filters blank strings and handles empty input", () => {\n'
                '  assert.deepEqual(solveConceptTask(["", "   ", " Core ", "core"]), ["core"]);\n'
                "  assert.deepEqual(solveConceptTask([]), []);\n"
                "});\n"
            )
            (ws_dir / "solution.mjs").write_text(starter_code, encoding="utf-8")
            (ws_dir / "solution.test.mjs").write_text(test_code, encoding="utf-8")
            test_command = "node --test"

        return {
            "title": title,
            "prompt": prompt,
            "language": lang,
            "workspace_path": str(ws_dir.resolve()),
            "test_command": test_command,
        }

    def create_generated_lab(
        self,
        *,
        topic_id: str,
        exercise_id: str,
        title: str,
        readme: str,
        write_files: Callable[[Path], None],
    ) -> str:
        """Create the folder for a verified model-written lab; returns its path."""
        ws_dir = allocate_workspace(topic_id, exercise_id)
        write_files(ws_dir)
        (ws_dir / "README.md").write_text(f"# {title}\n\n{readme}\n", encoding="utf-8")
        return str(ws_dir.resolve())

    def list_files(self, workspace_path: str | Path) -> list[dict[str, Any]]:
        root = Path(workspace_path).resolve()
        if not root.exists():
            return []
        files: list[dict[str, Any]] = []
        for path in sorted(root.rglob("*")):
            if not path.is_file():
                continue
            rel = path.relative_to(root).as_posix()
            if any(part.startswith(".") or part == "__pycache__" for part in Path(rel).parts):
                continue
            try:
                content = path.read_text(encoding="utf-8")
            except UnicodeDecodeError:
                continue
            files.append(
                {
                    "path": rel,
                    "content": content,
                    "read_only": is_read_only_path(rel),
                }
            )
        # Editable files first, then read-only files
        files.sort(key=lambda item: (item["read_only"], item["path"]))
        return files

    def write_file(self, workspace_path: str | Path, rel_path: str, content: str) -> None:
        target = resolve_safe_path(workspace_path, rel_path)
        if is_read_only_path(rel_path):
            raise PermissionError(f"File '{rel_path}' is read-only and cannot be modified.")
        # Only files the lab already shows as editable may change. Creating new
        # files would let a lab shadow modules the test runner imports
        # (e.g. a workspace `unittest.py`) and fake a passing run.
        rel_norm = target.relative_to(Path(workspace_path).resolve()).as_posix()
        editable = {f["path"] for f in self.list_files(workspace_path) if not f["read_only"]}
        if rel_norm not in editable:
            raise PermissionError(
                f"File '{rel_path}' is not an editable file in this lab."
            )
        target.write_text(content, encoding="utf-8")

    async def run_tests(
        self,
        workspace_path: str | Path,
        language: str = "python",
        *,
        timeout_seconds: float = 30.0,
    ) -> dict[str, Any]:
        root = Path(workspace_path).resolve()
        if not root.is_dir():
            return {
                "passed": False,
                "exit_code": 127,
                "stdout": "",
                "stderr": f"Workspace directory does not exist: {root}",
                "duration_ms": 0,
            }

        lang = (language or "python").lower().strip()
        allow_fork = False
        if lang == "python":
            argv = [
                sys.executable,
                # Isolated mode: the lab folder is not put ahead of the stdlib
                # before unittest itself is imported.
                "-I",
                "-B",
                "-m",
                "unittest",
                "discover",
                "-s",
                ".",
                "-p",
                "test_*.py",
                "-v",
            ]
        elif lang == "gdscript":
            godot_bin = resolve_godot_binary()
            if not godot_bin:
                return {
                    "passed": False,
                    "exit_code": 127,
                    "stdout": "",
                    "stderr": (
                        "Godot 4 executable not found. Install Godot 4 "
                        "(e.g. /Applications/Godot.app or `brew install --cask godot`) "
                        "or set HARNESS_GODOT_BIN to run GDScript lab tests."
                    ),
                    "duration_ms": 0,
                }
            argv = [
                godot_bin,
                "--headless",
                # A script error aborts the test script before its quit(); without this,
                # every typo would hang until the time limit.
                "--quit-after",
                "120",
                "--path",
                ".",
                "--script",
                "res://test_solution.gd",
            ]
        else:
            argv = ["node", "--test"]
            node_bin = shutil.which("node")
            if node_bin and await asyncio.to_thread(_node_runs_tests_in_process, node_bin):
                argv = [
                    "node",
                    # Named --experimental-test-isolation before Node 23.6; both still work.
                    "--experimental-test-isolation=none",
                    "--test",
                ]
            else:
                allow_fork = True

        try:
            with sandboxed(argv, root, allow_fork=allow_fork) as run:
                return await self._execute(run.argv, run.env, root, lang, timeout_seconds)
        except SandboxUnavailable as exc:
            return {
                "passed": False,
                "exit_code": 126,
                "stdout": "",
                "stderr": str(exc),
                "duration_ms": 0,
            }

    async def _execute(
        self, argv: list[str], env: dict[str, str], root: Path, lang: str, timeout_seconds: float
    ) -> dict[str, Any]:
        start = time.perf_counter()
        # POSIX: own process group, so a timeout kills everything the tests
        # spawned (node --test workers, subprocesses), not just the runner.
        group_kwargs: dict[str, Any] = {} if os.name == "nt" else {"start_new_session": True}
        try:
            proc = await asyncio.create_subprocess_exec(
                *argv,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                cwd=str(root),
                env=env,
                **subprocess_extra_kwargs(),
                **group_kwargs,
            )
        except OSError as exc:
            return {
                "passed": False,
                "exit_code": 127,
                "stdout": "",
                "stderr": f"Test runner executable not found: {exc}",
                "duration_ms": int((time.perf_counter() - start) * 1000),
            }

        assert proc.stdout is not None and proc.stderr is not None
        stdout_task = asyncio.create_task(_read_capped(proc.stdout))
        stderr_task = asyncio.create_task(_read_capped(proc.stderr))
        timed_out = False
        try:
            await asyncio.wait_for(proc.wait(), timeout=timeout_seconds)
        except asyncio.TimeoutError:
            timed_out = True
        finally:
            # Also clears anything the tests left running in the background,
            # which would otherwise hold the pipes open.
            _kill_process_tree(proc)
            await proc.wait()

        stdout = await stdout_task
        stderr = await stderr_task
        if lang == "gdscript":
            # Godot looks up the system certificates at startup. The sandbox hides them,
            # and the error it prints has nothing to do with the learner's code.
            stderr = _GODOT_CERT_NOISE.sub("", stderr)
        if timed_out:
            exit_code = -1
            stderr = (stderr + "\n" if stderr else "") + (
                f"Test execution timed out after {timeout_seconds:.0f}s."
            )
        else:
            exit_code = proc.returncode if proc.returncode is not None else -1

        passed = exit_code == 0
        if passed and lang == "python":
            # Exit code 0 alone can be faked (e.g. os._exit(0) on import);
            # require unittest's own summary of at least one passing test.
            passed = bool(_UNITTEST_RAN.search(stderr)) and bool(_UNITTEST_OK.search(stderr))
        elif passed and lang == "gdscript":
            passed = bool(_GDSCRIPT_OK.search(stdout))
        elif passed:
            # Same idea for Node: `process.exit(0)` in a lab must not count as a pass.
            ok, bad = count_test_results(lang, stdout, stderr)
            passed = ok > 0 and bad == 0

        duration_ms = int((time.perf_counter() - start) * 1000)
        return {
            "passed": passed,
            "exit_code": exit_code,
            "stdout": stdout,
            "stderr": stderr,
            "duration_ms": duration_ms,
        }


workspace_manager = WorkspaceManager()
