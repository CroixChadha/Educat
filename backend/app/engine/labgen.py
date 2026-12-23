"""Phase 3 Stage C (3.1, 3.2, 3.4, 3.5): labs written by a model, checked before use.

A model writes a package: the task, starter files, a hidden reference solution and
locked tests. `verify_package` proves the lab is fair before a learner sees it: the
solution must pass every test and the starter must fail, for the right reason. Both
runs happen in the Stage C sandbox.
"""

from __future__ import annotations

import re
import shutil
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal, Mapping, Sequence

from app.workspaces.manager import count_test_results, is_read_only_path, workspace_manager

LabKind = Literal["concept", "debug", "boss"]
MAX_ATTEMPTS = 3
MIN_TESTS = 3
VERIFY_TIMEOUT_S = 20.0
_MAX_SOURCE_FILES = 4
_MAX_PACKAGE_CHARS = 80_000


@dataclass(frozen=True)
class _Language:
    label: str
    extension: str
    test_file: str
    main_file: str
    rules: str
    unfinished: str  # how a starter marks code the learner still has to write
    test_skeleton: str = ""


LANGUAGES: dict[str, _Language] = {
    "python": _Language(
        "Python 3",
        ".py",
        "test_lab.py",
        "solution.py",
        "Tests use `unittest` (a TestCase class) and import the source files by module name, "
        "e.g. `from solution import Thing`.",
        '`raise NotImplementedError("...")`',
    ),
    "javascript": _Language(
        "JavaScript (Node, ES modules)",
        ".mjs",
        "lab.test.mjs",
        "solution.mjs",
        'Tests use `import test from "node:test"` and `import assert from "node:assert/strict"`, '
        'and import sources like `from "./solution.mjs"`.',
        '`throw new Error("Not implemented")`',
    ),
    "typescript": _Language(
        "TypeScript (run directly by Node, types stripped)",
        ".ts",
        "lab.test.mjs",
        "solution.ts",
        'Tests are plain JavaScript: `import test from "node:test"`, '
        '`import assert from "node:assert/strict"`, and import sources like `from "./solution.ts"`. '
        "Sources import each other with the .ts extension. Only erasable syntax: no enums, "
        "namespaces or constructor parameter properties.",
        '`throw new Error("Not implemented")`',
    ),
    "gdscript": _Language(
        "GDScript (Godot 4, headless)",
        ".gd",
        "test_solution.gd",
        "solution.gd",
        "Sources extend RefCounted (or Node when the concept needs it) and have no class_name. "
        'Files load each other with `preload("res://other.gd")`. There are no scene files, no '
        "window, no input and no running physics: simulate frames by calling a method with a "
        "delta, and never use await. Godot never calls _ready(), _process() or "
        "_physics_process() here, so set everything up in _init() or a method the tests call. Use "
        "tabs for indentation.",
        '`push_error("Not implemented")` and return a harmless default of the right type',
        "extends SceneTree\n"
        'const Solution = preload("res://solution.gd")\n'
        "var passed := 0\n"
        "var failed := 0\n\n"
        "func check(name: String, ok: bool, detail := \"\") -> void:\n"
        "\tif ok:\n"
        "\t\tpassed += 1\n"
        '\t\tprint("PASS: %s" % name)\n'
        "\telse:\n"
        "\t\tfailed += 1\n"
        '\t\tprinterr("FAIL: %s %s" % [name, detail])\n\n'
        "func _initialize() -> void:\n"
        "\tvar thing = Solution.new()\n"
        '\tcheck("starts at zero", thing.value == 0, "got %s" % thing.value)\n'
        "\tif failed == 0:\n"
        '\t\tprint("GDSCRIPT_TESTS_OK (%d passed)" % passed)\n'
        "\t\tquit(0)\n"
        "\telse:\n"
        "\t\tquit(1)",
    ),
}


class PackageError(ValueError):
    """The model's reply isn't a usable lab package. The message is sent back to it."""


@dataclass
class LabPackage:
    language: str
    title: str
    task: str
    starter: dict[str, str]
    solution: dict[str, str]
    tests: str
    explanation: str = ""


@dataclass
class Verification:
    ok: bool
    problem: str = ""
    detail: dict[str, Any] = field(default_factory=dict)


# --------------------------------------------------------------------------- prompts

_SYSTEM = (
    "You write small, fair coding labs for a self-directed learner. Each lab is checked "
    "automatically before anyone sees it: your reference solution must pass every test and "
    "the starter files must fail. Reply with the package format only, with no commentary."
)

_FORMAT = """Reply in exactly this format. Put raw file contents between the markers: no Markdown code fences and no escaping.

<<<TITLE>>>
A short, specific title
<<<END>>>
<<<TASK>>>
{task_hint}
<<<END>>>
<<<FILE starter/{main}>>>
...
<<<END>>>
<<<FILE solution/{main}>>>
...
<<<END>>>
<<<FILE tests/{test}>>>
...
<<<END>>>
<<<EXPLANATION>>>
{explanation_hint}
<<<END>>>"""


def build_lab_prompt(
    *,
    kind: LabKind,
    language: str,
    topic_title: str,
    topic_goal: str,
    concepts: Sequence[Mapping[str, Any]],
    misconceptions: Sequence[str] = (),
    previous_titles: Sequence[str] = (),
    failed_reply: str | None = None,
    failure: str | None = None,
) -> tuple[str, str]:
    """Return (system, user) prompts. `failure` asks for a corrected package."""
    lang = LANGUAGES[language]
    concept_lines = "\n".join(f"- {c['title']}: {c.get('summary') or ''}" for c in concepts)
    main = concepts[0]["title"]

    if kind == "concept":
        job = (
            f'Write a lab that can only be solved by understanding "{main}". The code to write '
            "must BE the concept in miniature, not a generic string or list exercise with the "
            "concept's name on it. The reference solution is about 15 to 60 lines."
        )
        task_hint = (
            "What to build and why it matters, in Markdown. State every name, signature, rule and "
            "edge case the tests check, so nothing has to be guessed."
        )
        explanation_hint = "How the reference solution works, in 2 to 5 sentences."
    elif kind == "debug":
        job = (
            f'Write a "break my code" debugging lab about "{main}". First write a small, realistic, '
            "WORKING project of 2 to 4 source files (the solution). Then plant 1 or 2 subtle, "
            "realistic bugs tied to the concept (stale state, wrong boundary, wrong order, "
            "frame-rate dependence, shared mutable data, a missed update...). The starter files are "
            "the complete project WITH the bugs: no unfinished functions, no syntax errors, and no "
            "comment or name that gives a bug away. Some tests must still pass on the buggy "
            "version, and at least one must fail."
        )
        task_hint = (
            "What the project is supposed to do, then the SYMPTOM as a user would report it, in "
            "Markdown. Never say which file or line is wrong, or what kind of bug it is."
        )
        explanation_hint = "What each bug was, why it caused the symptom, and the fix."
    else:
        job = (
            "Write a capstone lab: ONE small, cohesive program that needs ALL of the concepts "
            "above working together, not separate exercises. Use 1 to 4 source files. At least one "
            "test must exercise each concept. The reference solution is about 40 to 120 lines."
        )
        task_hint = (
            "The program to build, how each concept fits in, and every name, signature, rule and "
            "edge case the tests check, in Markdown."
        )
        explanation_hint = "How the pieces fit together, in 3 to 6 sentences."

    parts = [
        f"Topic: {topic_title}",
        f"The learner's goal (match their level to it): {topic_goal}",
        f"Concepts:\n{concept_lines}",
    ]
    if misconceptions:
        parts.append(
            "The learner has held these misconceptions; a test that catches one is ideal:\n"
            + "\n".join(f"- {m}" for m in misconceptions[:5])
        )
    if previous_titles:
        parts.append(
            "They already did these labs, so make this one clearly different:\n"
            + "\n".join(f"- {t}" for t in previous_titles[:8])
        )
    parts.append(job)
    rules = [
        f"Language: {lang.label}. {lang.rules}",
        f"Source files are named like {lang.main_file}, in one flat folder, and starter/ and "
        f"solution/ hold the same file names. The one test file is tests/{lang.test_file}.",
        "Standard library only. The code runs with no network, no subprocesses and a read-only "
        "folder, so use a temporary directory if a file is needed.",
        f"{MIN_TESTS + 1} to 8 tests with descriptive names. They must be deterministic and fast: "
        "no real clock, no sleeping, no unseeded randomness.",
        "Tests check only behavior the task describes, and their messages help the learner.",
    ]
    rules.append(
        "TASK is the only part addressed to the learner, who sees the starter files and the tests "
        "but not this request. Speak to them as 'you', and leave out these authoring rules: no "
        "mention of starter or solution versions, markers, formatting, or how the lab was made."
    )
    if kind == "debug":
        rules.append("Test names and messages describe the expected behavior, not the bug.")
    else:
        rules.append(
            "The starter has the full structure, signatures and short comments on what each part "
            f"should do, but never the answer. Unfinished functions {lang.unfinished}."
        )
    parts.append("Rules:\n" + "\n".join(f"- {r}" for r in rules))
    if lang.test_skeleton:
        parts.append(
            f"The test file must follow this skeleton, with your own checks:\n{lang.test_skeleton}"
        )
    parts.append(
        _FORMAT.format(
            task_hint=task_hint,
            explanation_hint=explanation_hint,
            main=lang.main_file,
            test=lang.test_file,
        )
    )
    if failure:
        if failed_reply:
            parts.append(f"Your previous package:\n{failed_reply[:_MAX_PACKAGE_CHARS]}")
        parts.append(
            f"That package failed the automatic check:\n{failure}\n\n"
            "Work out the cause and reply with the complete corrected package, not just the change."
        )
    return _SYSTEM, "\n\n".join(parts)


# --------------------------------------------------------------------------- parsing

_BLOCK = re.compile(
    r"^<<<(TITLE|TASK|EXPLANATION|FILE +(?:starter|solution|tests)/[^\s>]+)>>>[ \t]*\n(.*?)\n?^<<<END>>>",
    re.MULTILINE | re.DOTALL,
)
_FENCE = re.compile(r"\A\s*```[\w+-]*\n(.*?)\n```\s*\Z", re.DOTALL)
_SAFE_NAME = re.compile(r"[a-z][a-z0-9_]{0,40}", re.IGNORECASE)
_GIVEAWAY = re.compile(
    r"(?:#|//|/\*).*\b(bug|buggy|broken|fixme|incorrect|wrong|should (?:be|have)|planted|intentional)",
    re.IGNORECASE,
)


def parse_package(raw: str, language: str, kind: LabKind) -> LabPackage:
    """Parse and validate a model reply. Raises PackageError."""
    if len(raw) > _MAX_PACKAGE_CHARS * 3:
        raise PackageError("The package is far too long.")
    lang = LANGUAGES[language]
    texts: dict[str, str] = {}
    files: dict[str, dict[str, str]] = {"starter": {}, "solution": {}, "tests": {}}
    for header, body in _BLOCK.findall(raw.replace("\r\n", "\n")):
        fenced = _FENCE.match(body)
        if not header.startswith("FILE"):
            texts[header] = body.strip()
            continue
        folder, name = header.split(None, 1)[1].strip().split("/", 1)
        files[folder][name] = (fenced.group(1) if fenced else body).rstrip() + "\n"

    if not texts.get("TITLE") or not texts.get("TASK"):
        raise PackageError("TITLE and TASK blocks are required, each closed with <<<END>>>.")
    if set(files["tests"]) != {lang.test_file}:
        raise PackageError(f"There must be exactly one test file, tests/{lang.test_file}.")
    if not files["solution"] or set(files["starter"]) != set(files["solution"]):
        raise PackageError("starter/ and solution/ must contain the same file names.")
    if len(files["solution"]) > _MAX_SOURCE_FILES:
        raise PackageError(f"Use at most {_MAX_SOURCE_FILES} source files.")
    if sum(len(c) for group in files.values() for c in group.values()) > _MAX_PACKAGE_CHARS:
        raise PackageError("The package is too long. Make the lab smaller.")
    for name in files["solution"]:
        stem = name[: -len(lang.extension)]
        if not name.endswith(lang.extension) or not _SAFE_NAME.fullmatch(stem):
            raise PackageError(f"'{name}' is not a valid file name. Use names like {lang.main_file}.")
        if is_read_only_path(name):
            raise PackageError(f"'{name}' looks like a test file. Name source files differently.")
        if language == "python" and stem in sys.stdlib_module_names:
            raise PackageError(f"'{name}' hides a standard library module. Rename it.")
    if files["starter"] == files["solution"]:
        raise PackageError("The starter files are identical to the solution.")
    if kind == "debug":
        for name, content in files["starter"].items():
            hit = _GIVEAWAY.search(content)
            if hit:
                raise PackageError(
                    f"A comment in starter/{name} gives the bug away: {hit.group(0).strip()[:80]!r}."
                )
    # The app adds its own heading and kind label ("Boss fight: ..."), so drop the model's.
    title = re.sub(
        r"^(?:(?:capstone|coding|debugging|mini)[ -]*)*(?:lab|project|challenge)?\s*[:\-\u2013\u2014]\s*",
        "",
        " ".join(texts["TITLE"].split()).lstrip("# "),
        flags=re.IGNORECASE,
    )
    task = re.sub(r"\A#{1,2} [^\n]*\n+", "", texts["TASK"])
    return LabPackage(
        language=language,
        title=(title or texts["TITLE"])[:140],
        task=task or texts["TASK"],
        starter=files["starter"],
        solution=files["solution"],
        tests=files["tests"][lang.test_file],
        explanation=texts.get("EXPLANATION", ""),
    )


# --------------------------------------------------------------------------- verification

# The code never got as far as running the tests, so a failure proves nothing.
_DID_NOT_LOAD = re.compile(
    r"unittest\.loader\._FailedTest|^(?:SyntaxError|IndentationError|ImportError|ModuleNotFoundError)\b"
    r"|ERR_MODULE_NOT_FOUND|does not provide an export|SyntaxError:|Parse Error|Failed to load script",
    re.MULTILINE,
)


def write_files(package: LabPackage, sources: Mapping[str, str], folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    for name, content in sources.items():
        (folder / name).write_text(content, encoding="utf-8")
    (folder / LANGUAGES[package.language].test_file).write_text(package.tests, encoding="utf-8")
    if package.language == "gdscript":
        (folder / "project.godot").write_text(
            'config_version=5\n\n[application]\nconfig/name="Lab"\n\n'
            "[debug]\nfile_logging/enable_file_logging=false\n",
            encoding="utf-8",
        )


def _tail(result: Mapping[str, Any], limit: int = 3500) -> str:
    text = "\n".join(p for p in (result["stdout"].strip(), result["stderr"].strip()) if p)
    return text[-limit:]


def _diagnosis(package: LabPackage, output: str) -> str:
    """Name a known cause a model tends not to work out from the raw errors."""
    sources = "\n".join(package.solution.values())
    if package.language == "gdscript" and "base 'Nil'" in output:
        if re.search(r"^func _ready\(|^@onready", sources, re.MULTILINE):
            return (
                " Likely cause: setup is in _ready() or @onready, which Godot never runs here "
                "because the node isn't in a running scene. Move that setup into _init()."
            )
    return ""


async def _run(package: LabPackage, sources: Mapping[str, str]) -> dict[str, Any]:
    folder = Path(tempfile.mkdtemp(prefix="harness-verify-"))
    try:
        write_files(package, sources, folder)
        result = await workspace_manager.run_tests(
            folder, package.language, timeout_seconds=VERIFY_TIMEOUT_S
        )
        if result["exit_code"] in (126, 127):  # no sandbox / no Godot or Node: not the lab's fault
            raise RuntimeError(result["stderr"])
        return result
    finally:
        shutil.rmtree(folder, ignore_errors=True)


async def verify_package(package: LabPackage, kind: LabKind) -> Verification:
    """Prove the lab is solvable and not already solved. Raises RuntimeError if the
    tests can't be run on this computer at all."""
    for attempt in (1, 2):  # twice, to catch tests that only sometimes pass
        solved = await _run(package, package.solution)
        passed, failed = count_test_results(package.language, solved["stdout"], solved["stderr"])
        if not solved["passed"]:
            lead = "The reference solution fails its own tests" + (
                " on a second run, so a test is not deterministic." if attempt == 2 else "."
            )
            output = _tail(solved)
            return Verification(
                False, f"{lead}{_diagnosis(package, output)} Test output:\n{output}"
            )
    if passed < MIN_TESTS:
        return Verification(
            False, f"Only {passed} tests ran. Write at least {MIN_TESTS + 1} separate tests."
        )

    start = await _run(package, package.starter)
    s_passed, s_failed = count_test_results(package.language, start["stdout"], start["stderr"])
    output = _tail(start)
    if start["passed"]:
        return Verification(
            False, "The starter files already pass every test, so there is nothing left to do."
        )
    if start["exit_code"] == -1 and not _DID_NOT_LOAD.search(output):
        return Verification(False, "The starter files hang until the time limit instead of failing.")
    if _DID_NOT_LOAD.search(output) or s_failed == 0:
        return Verification(
            False,
            "The starter files must load and run so each test fails on its own, but they "
            f"broke before that. Test output:\n{output}",
        )
    if kind == "debug" and s_passed == 0:
        return Verification(
            False,
            "Every test fails on the buggy version. Plant a subtler bug, so some behavior "
            f"still works. Test output:\n{output}",
        )
    return Verification(
        True,
        detail={
            "tests": passed,
            "starter_passed": s_passed,
            "starter_failed": s_failed,
            "solution_ms": solved["duration_ms"],
        },
    )


# --------------------------------------------------------------------------- offline labs

_MOCK_STATS = '''"""Keep running statistics without storing every value."""


class RunningStats:
    def __init__(self) -> None:
        {init}

    def add(self, value: float) -> None:
        """Take one more value into account."""
        {add}

    @property
    def mean(self) -> float:
        """Average of the values so far, or 0.0 when there are none."""
        {mean}

    @property
    def largest(self) -> float | None:
        """Largest value so far, or None when there are none."""
        {largest}
'''

_TODO = 'raise NotImplementedError("Write this part")'

_MOCK_CACHE = '''"""A cache that forgets the least recently used entry when it is full."""

from collections import OrderedDict


class LRUCache:
    def __init__(self, capacity: int) -> None:
        self.capacity = capacity
        self._items: OrderedDict[str, int] = OrderedDict()

    def get(self, key: str) -> int | None:
        if key not in self._items:
            return None
{touch}        return self._items[key]

    def put(self, key: str, value: int) -> None:
        self._items[key] = value
        self._items.move_to_end(key)
        if len(self._items) > self.capacity:
            self._items.popitem(last=False)
'''

_MOCK_BUS = '''"""Deliver named events to the functions that asked for them."""

from collections.abc import Callable


class EventBus:
    def __init__(self) -> None:
        self._handlers: dict[str, list[Callable[[object], None]]] = {{}}

    def subscribe(self, name: str, handler: Callable[[object], None]) -> None:
        """Call `handler(data)` whenever `name` is published."""
        {sub}

    def publish(self, name: str, data: object = None) -> int:
        """Call the handlers for `name` in order; return how many were called."""
        {pub}
'''


def offline_package(kind: LabKind, concept_title: str) -> LabPackage:
    """Fixed, pre-checked Python labs for the offline mock provider."""
    if kind == "debug":
        return LabPackage(
            language="python",
            title="Break my code: the forgetful cache",
            task=(
                "`LRUCache` keeps at most `capacity` entries. When it is full, adding a new entry "
                "drops the one that was **used** least recently. Both reading and writing count as "
                "using an entry.\n\n**Symptom:** users report that entries they read all the time "
                "sometimes disappear, while ones nobody has looked at stay."
            ),
            starter={"cache.py": _MOCK_CACHE.format(touch="")},
            solution={
                "cache.py": _MOCK_CACHE.format(touch="        self._items.move_to_end(key)\n")
            },
            tests=(
                "import unittest\n\nfrom cache import LRUCache\n\n\n"
                "class TestLRUCache(unittest.TestCase):\n"
                "    def test_returns_stored_values(self):\n"
                '        c = LRUCache(2)\n        c.put("a", 1)\n'
                '        self.assertEqual(c.get("a"), 1)\n\n'
                "    def test_missing_key_is_none(self):\n"
                '        self.assertIsNone(LRUCache(1).get("x"))\n\n'
                "    def test_drops_the_oldest_entry_when_full(self):\n"
                '        c = LRUCache(2)\n        c.put("a", 1)\n        c.put("b", 2)\n'
                '        c.put("c", 3)\n        self.assertIsNone(c.get("a"))\n\n'
                "    def test_an_entry_that_was_just_read_is_kept(self):\n"
                '        c = LRUCache(2)\n        c.put("a", 1)\n        c.put("b", 2)\n'
                '        c.get("a")\n        c.put("c", 3)\n'
                '        self.assertEqual(c.get("a"), 1, "a was read last, so b should go")\n'
            ),
            explanation=(
                "`get` returned the value without marking the entry as recently used, so reads "
                "didn't protect it. The fix is `self._items.move_to_end(key)` in `get`."
            ),
        )
    if kind == "boss":
        return LabPackage(
            language="python",
            title="Boss fight: a tiny event system",
            task=(
                "Build two pieces that work together.\n\n"
                "**`bus.py`**: `EventBus.subscribe(name, handler)` registers a function, and "
                "`publish(name, data)` calls every handler for that name in the order they "
                "subscribed, returning how many were called (0 if none).\n\n"
                "**`scoreboard.py`**: `Scoreboard(bus)` listens for `\"scored\"` events whose data is "
                "`(player, points)`, and `leader()` returns the player with the most points, or "
                "`None`."
            ),
            starter={
                "bus.py": _MOCK_BUS.format(sub=_TODO, pub=_TODO),
                "scoreboard.py": (
                    '"""Keep score by listening to events."""\n\nfrom bus import EventBus\n\n\n'
                    "class Scoreboard:\n    def __init__(self, bus: EventBus) -> None:\n"
                    "        self.points: dict[str, int] = {}\n"
                    '        # Listen for "scored" events here.\n\n'
                    "    def leader(self) -> str | None:\n"
                    f'        """Player with the most points, or None."""\n        {_TODO}\n'
                ),
            },
            solution={
                "bus.py": _MOCK_BUS.format(
                    sub="self._handlers.setdefault(name, []).append(handler)",
                    pub=(
                        "handlers = list(self._handlers.get(name, []))\n"
                        "        for handler in handlers:\n            handler(data)\n"
                        "        return len(handlers)"
                    ),
                ),
                "scoreboard.py": (
                    '"""Keep score by listening to events."""\n\nfrom bus import EventBus\n\n\n'
                    "class Scoreboard:\n    def __init__(self, bus: EventBus) -> None:\n"
                    "        self.points: dict[str, int] = {}\n"
                    '        bus.subscribe("scored", self._on_scored)\n\n'
                    "    def _on_scored(self, data: object) -> None:\n"
                    "        player, points = data\n"
                    "        self.points[player] = self.points.get(player, 0) + points\n\n"
                    "    def leader(self) -> str | None:\n"
                    '        """Player with the most points, or None."""\n'
                    "        return max(self.points, key=self.points.get, default=None)\n"
                ),
            },
            tests=(
                "import unittest\n\nfrom bus import EventBus\nfrom scoreboard import Scoreboard\n\n\n"
                "class TestEvents(unittest.TestCase):\n"
                "    def test_handlers_run_in_order(self):\n"
                '        bus, seen = EventBus(), []\n'
                '        bus.subscribe("x", lambda d: seen.append(("first", d)))\n'
                '        bus.subscribe("x", lambda d: seen.append(("second", d)))\n'
                '        self.assertEqual(bus.publish("x", 7), 2)\n'
                '        self.assertEqual(seen, [("first", 7), ("second", 7)])\n\n'
                "    def test_publish_with_no_handlers(self):\n"
                '        self.assertEqual(EventBus().publish("nobody"), 0)\n\n'
                "    def test_scoreboard_adds_up_points(self):\n"
                "        bus = EventBus()\n        board = Scoreboard(bus)\n"
                '        for data in (("ana", 2), ("bo", 3), ("ana", 2)):\n'
                '            bus.publish("scored", data)\n'
                '        self.assertEqual(board.leader(), "ana")\n\n'
                "    def test_empty_scoreboard_has_no_leader(self):\n"
                "        self.assertIsNone(Scoreboard(EventBus()).leader())\n"
            ),
            explanation=(
                "The bus maps each event name to a list of handlers. The scoreboard never asks for "
                "scores; it subscribes and reacts, so the two parts don't depend on each other."
            ),
        )
    return LabPackage(
        language="python",
        title=f"Practice lab for {concept_title}: running statistics",
        task=(
            "*The offline tutor can't write a lab about a specific concept, so this is a general "
            "one. Pick a real model to get a lab made for your concept.*\n\n"
            "Finish `RunningStats`. `add(value)` takes in a number, `mean` is the average so far "
            "(`0.0` with no values) and `largest` is the biggest so far (`None` with no values). "
            "Don't keep a list of every value."
        ),
        starter={
            "solution.py": _MOCK_STATS.format(
                init="# What is the least you need to remember?\n        pass",
                add=_TODO,
                mean=_TODO,
                largest=_TODO,
            )
        },
        solution={
            "solution.py": _MOCK_STATS.format(
                init="self._count = 0\n        self._total = 0.0\n        self._largest = None",
                add=(
                    "self._count += 1\n        self._total += value\n"
                    "        if self._largest is None or value > self._largest:\n"
                    "            self._largest = value"
                ),
                mean="return self._total / self._count if self._count else 0.0",
                largest="return self._largest",
            )
        },
        tests=(
            "import unittest\n\nfrom solution import RunningStats\n\n\n"
            "class TestRunningStats(unittest.TestCase):\n"
            "    def make(self, *values):\n        s = RunningStats()\n"
            "        for v in values:\n            s.add(v)\n        return s\n\n"
            "    def test_mean(self):\n        self.assertEqual(self.make(2, 4, 9).mean, 5.0)\n\n"
            "    def test_empty(self):\n        s = self.make()\n"
            "        self.assertEqual(s.mean, 0.0)\n        self.assertIsNone(s.largest)\n\n"
            "    def test_largest(self):\n        self.assertEqual(self.make(3, 8, 1).largest, 8)\n\n"
            "    def test_largest_when_all_negative(self):\n"
            "        self.assertEqual(self.make(-5, -2, -9).largest, -2)\n"
        ),
        explanation=(
            "A count and a total are enough for the mean. The largest starts as None, not 0, "
            "so lists of only negative numbers work."
        ),
    )
