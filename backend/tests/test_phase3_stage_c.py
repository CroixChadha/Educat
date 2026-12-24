"""Phase 3, Stage C: labs written by a model, checked before use, and boss fights."""

from __future__ import annotations

import asyncio
import json
import shutil
import time
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import reset_runtime_paths, set_runtime_paths
from app.engine.labgen import (
    LabPackage,
    PackageError,
    build_lab_prompt,
    offline_package,
    parse_package,
    verify_package,
)
from app.engine.mastery import compute_evidence_level
from app.main import app
from app.mcp_server.server import get_learner_context
from app.providers.openai_compat import set_http_transport
from app.workspaces.manager import resolve_godot_binary


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("HARNESS_REMINDER_POLL_SECONDS", "300")
    monkeypatch.setenv("HARNESS_DEFAULT_PROVIDER", "mock")
    monkeypatch.setenv("HARNESS_DATA_DIR", str(tmp_path / "data"))
    set_runtime_paths(
        db_path=tmp_path / "stage_c.db",
        workspaces_dir=tmp_path / "workspaces",
        exports_dir=tmp_path / "exports",
    )
    try:
        with TestClient(app) as tc:
            yield tc
    finally:
        set_http_transport(None)
        reset_runtime_paths()


def _topic(client: TestClient) -> dict:
    return client.post(
        "/api/topics",
        json={"title": "Raft", "goal": "Consensus", "provider": "mock", "generate_roadmap": True},
    ).json()


def _wait(client: TestClient, job: dict, timeout: float = 30) -> dict:
    deadline = time.monotonic() + timeout
    while job["status"] in ("writing", "checking"):
        assert time.monotonic() < deadline, job
        time.sleep(0.05)
        job = client.get(f"/api/lab-jobs/{job['id']}").json()
    return job


def _generate(client: TestClient, concept_id: str, **body) -> dict:
    resp = client.post(f"/api/concepts/{concept_id}/exercises/generate", json=body)
    assert resp.status_code == 202, resp.text
    return _wait(client, resp.json())


def _solve(client: TestClient, exercise: dict, package: LabPackage) -> dict:
    for path, content in package.solution.items():
        r = client.put(f"/api/exercises/{exercise['id']}/files", json={"path": path, "content": content})
        assert r.status_code == 200, r.text
    return client.post(f"/api/exercises/{exercise['id']}/run-tests").json()


def _concept(client: TestClient, topic_id: str, concept_id: str) -> dict:
    detail = client.get(f"/api/topics/{topic_id}").json()
    return next(c for c in detail["concepts"] if c["id"] == concept_id)


# --------------------------------------------------------------------------- package format

GOOD = {
    "solution": "def quorum(n):\n    return n // 2 + 1\n",
    "starter": 'def quorum(n):\n    """Votes needed."""\n    raise NotImplementedError("todo")\n',
    "tests": (
        "import unittest\nfrom solution import quorum\n\n\nclass T(unittest.TestCase):\n"
        "    def test_three(self):\n        self.assertEqual(quorum(3), 2)\n"
        "    def test_four(self):\n        self.assertEqual(quorum(4), 3)\n"
        "    def test_one(self):\n        self.assertEqual(quorum(1), 1)\n"
    ),
}


def _reply(title: str = "Quorum", name: str = "solution.py", **over: str) -> str:
    f = {**GOOD, **over}
    return (
        f"<<<TITLE>>>\n{title}\n<<<END>>>\n<<<TASK>>>\nWrite `quorum(n)`.\n<<<END>>>\n"
        f"<<<FILE starter/{name}>>>\n{f['starter']}<<<END>>>\n"
        f"<<<FILE solution/{name}>>>\n{f['solution']}<<<END>>>\n"
        f"<<<FILE tests/test_lab.py>>>\n{f['tests']}<<<END>>>\n"
        "<<<EXPLANATION>>>\nMore than half.\n<<<END>>>\n"
    )


def test_parse_accepts_fences_and_chatter() -> None:
    raw = "Sure, here it is:\n" + _reply(solution=f"```python\n{GOOD['solution']}```\n") + "Enjoy!"
    package = parse_package(raw, "python", "concept")
    assert package.solution == {"solution.py": GOOD["solution"]}
    assert package.title == "Quorum" and package.explanation == "More than half."


@pytest.mark.parametrize(
    ("title", "expected"),
    [
        ("Capstone Lab: Game World", "Game World"),
        ("Lab - Quorums", "Quorums"),
        ("# Vote counter", "Vote counter"),
        ("Labels and nodes: a tour", "Labels and nodes: a tour"),
        ("Project settings in Godot", "Project settings in Godot"),
    ],
)
def test_titles_lose_redundant_labels(title: str, expected: str) -> None:
    raw = _reply(title=title).replace("Write `quorum(n)`.", "# Big heading\n\nWrite `quorum(n)`.")
    package = parse_package(raw, "python", "concept")
    assert package.title == expected and package.task == "Write `quorum(n)`."


@pytest.mark.parametrize(
    ("raw", "message"),
    [
        ("I can't do that.", "TITLE and TASK"),
        (_reply(name="../evil.py"), "valid file name"),
        (_reply(name="random.py"), "standard library"),
        (_reply(name="test_helper.py"), "looks like a test"),
        (_reply(name="solution.sh"), "valid file name"),
        (_reply(starter=GOOD["solution"]), "identical"),
        (_reply().replace("starter/solution.py", "starter/other.py"), "same file names"),
        (_reply().replace("tests/test_lab.py", "tests/run.py"), "exactly one test file"),
        (_reply(solution="x = 1\n" * 20000), "too long"),
    ],
)
def test_parse_rejects_unusable_packages(raw: str, message: str) -> None:
    with pytest.raises(PackageError, match=message):
        parse_package(raw, "python", "concept")


def test_debug_starter_must_not_give_the_bug_away() -> None:
    raw = _reply(starter="def quorum(n):\n    return n // 2  # BUG: should be + 1\n")
    with pytest.raises(PackageError, match="gives the bug away"):
        parse_package(raw, "python", "debug")


def test_prompts_cover_every_kind_and_language() -> None:
    for kind in ("concept", "debug", "boss"):
        for language in ("python", "javascript", "typescript", "gdscript"):
            _, prompt = build_lab_prompt(
                kind=kind, language=language, topic_title="T", topic_goal="G",
                concepts=[{"title": "Quorums", "summary": "Majorities"}],
                misconceptions=["Half is enough"], previous_titles=["Old lab"],
            )
            assert "Quorums" in prompt and "Half is enough" in prompt and "Old lab" in prompt
            assert "<<<FILE starter/" in prompt
            assert ("extends SceneTree" in prompt) == (language == "gdscript")
            assert ("Unfinished" in prompt) == (kind != "debug")


# --------------------------------------------------------------------------- verification


def _verify(kind: str = "concept", **over: str):
    return asyncio.run(verify_package(parse_package(_reply(**over), "python", kind), kind))


def test_verify_accepts_a_fair_lab() -> None:
    verdict = _verify()
    assert verdict.ok, verdict.problem
    assert verdict.detail["tests"] == 3 and verdict.detail["starter_failed"] == 3


@pytest.mark.parametrize(
    ("over", "message"),
    [
        ({"solution": "def quorum(n):\n    return n\n"}, "reference solution fails"),
        ({"starter": "def quorum(n):\n    return n // 2 + 1  # same\n"}, "already pass"),
        ({"starter": "def quorum(n:\n"}, "must load and run"),
        ({"starter": "def other():\n    pass\n"}, "must load and run"),
        ({"starter": "def quorum(n):\n    while True: pass\n"}, "hang"),
        (
            {"tests": "import unittest\nfrom solution import quorum\nclass T(unittest.TestCase):\n"
                      "    def test_a(self):\n        self.assertEqual(quorum(3), 2)\n"},
            "Only 1 tests",
        ),
    ],
)
def test_verify_rejects_unfair_labs(over: dict, message: str, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.engine.labgen.VERIFY_TIMEOUT_S", 2.0)
    verdict = _verify(**over)
    assert not verdict.ok and message in verdict.problem


def test_verify_debug_needs_some_passing_tests() -> None:
    assert "Every test fails" in _verify("debug", starter="def quorum(n):\n    return 0\n").problem
    assert _verify("debug", starter="def quorum(n):\n    return (n + 1) // 2\n").ok


@pytest.mark.parametrize("kind", ["concept", "debug", "boss"])
def test_offline_labs_are_fair(kind: str) -> None:
    verdict = asyncio.run(verify_package(offline_package(kind, "X"), kind))
    assert verdict.ok, verdict.problem


JS_PACKAGE = dict(
    title="t", task="t",
    starter={"solution.mjs": 'export function quorum(n) { throw new Error("Not implemented"); }\n'},
    solution={"solution.mjs": "export function quorum(n) { return Math.floor(n / 2) + 1; }\n"},
    tests=(
        'import test from "node:test";\nimport assert from "node:assert/strict";\n'
        'import { quorum } from "./solution.mjs";\n'
        + "".join(f'test("n={n}", () => assert.equal(quorum({n}), {q}));\n' for n, q in ((1, 1), (3, 2), (4, 3)))
    ),
)  # fmt: skip


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_verify_javascript() -> None:
    verdict = asyncio.run(verify_package(LabPackage(language="javascript", **JS_PACKAGE), "concept"))
    assert verdict.ok and verdict.detail["tests"] == 3, verdict.problem
    broken = {**JS_PACKAGE, "starter": {"solution.mjs": "export const nope = 1;\n"}}
    verdict = asyncio.run(verify_package(LabPackage(language="javascript", **broken), "concept"))
    assert "must load and run" in verdict.problem


@pytest.mark.skipif(resolve_godot_binary() is None, reason="Godot not installed")
def test_verify_gdscript() -> None:
    _, prompt = build_lab_prompt(
        kind="concept", language="gdscript", topic_title="T", topic_goal="G",
        concepts=[{"title": "C", "summary": ""}],
    )
    # The skeleton the model is told to follow must itself work.
    skeleton = prompt.split("with your own checks:\n")[1].split("\n\nReply in exactly")[0]
    tests = skeleton.replace(
        '\tcheck("starts at zero", thing.value == 0, "got %s" % thing.value)\n',
        '\tcheck("zero", thing.value == 0)\n\tcheck("one", thing.next() == 1)\n'
        '\tcheck("two", thing.next() == 2)\n',
    )
    head = "extends RefCounted\n\nvar value := 0\n\nfunc next() -> int:\n"
    package = LabPackage(
        language="gdscript", title="t", task="t",
        starter={"solution.gd": head + '\tpush_error("Not implemented")\n\treturn 0\n'},
        solution={"solution.gd": head + "\tvalue += 1\n\treturn value\n"},
        tests=tests,
    )
    verdict = asyncio.run(verify_package(package, "concept"))
    assert verdict.ok and verdict.detail["starter_failed"] == 2, verdict.problem
    uses_ready = (
        "extends Node\n\nvar box\n\nvar value := 0\n\nfunc _ready() -> void:\n\tbox = [0]\n\n"
        "func next() -> int:\n\tbox.append(1)\n\tvalue += 1\n\treturn value\n"
    )
    broken = LabPackage(
        language="gdscript", title="t", task="t", tests=tests,
        starter=package.starter, solution={"solution.gd": uses_ready},
    )
    assert "into _init()" in asyncio.run(verify_package(broken, "concept")).problem

    package.starter = {"solution.gd": head + "\tthis is not code\n"}
    assert "must load and run" in asyncio.run(verify_package(package, "concept")).problem


# --------------------------------------------------------------------------- jobs


def _endpoint(client: TestClient, replies: list[str], prompts: list[str] | None = None) -> str:
    def handler(request: httpx.Request) -> httpx.Response:
        if prompts is not None:
            prompts.append(json.loads(request.content)["messages"][-1]["content"])
        text = replies.pop(0) if len(replies) > 1 else replies[0]
        return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": text}}]})

    set_http_transport(httpx.MockTransport(handler))
    return client.post(
        "/api/settings/endpoints",
        json={"name": "Spark", "base_url": "http://spark.local/v1", "model_id": "m"},
    ).json()["provider_id"]


def test_model_gets_its_mistake_back_and_fixes_it(client: TestClient) -> None:
    topic = _topic(client)
    cid = topic["concepts"][0]["id"]
    prompts: list[str] = []
    provider = _endpoint(
        client, ["no package", _reply(solution="def quorum(n):\n    return n\n"), _reply()], prompts
    )
    job = _generate(client, cid, provider=provider)
    assert job["status"] == "done" and job["attempt"] == 3, job
    assert "TITLE and TASK" in prompts[1]
    assert "reference solution fails" in prompts[2] and "return n\n" in prompts[2]

    ex = job["exercise"]
    assert ex["kind"] == "concept" and ex["title"] == "Lab: Quorum" and ex["provider"] == provider
    files = client.get(f"/api/exercises/{ex['id']}/files").json()["files"]
    assert {f["path"]: f["read_only"] for f in files} == {
        "solution.py": False, "test_lab.py": True, "README.md": True,
    }
    assert "n // 2" not in json.dumps([files, job])  # the answer never reaches the UI

    assert _solve(client, ex, parse_package(_reply(), "python", "concept"))["passed"] is True
    event = client.get(f"/api/concepts/{cid}/evidence").json()[0]
    assert event["detail"]["concept_specific"] is True and event["detail"]["solution_seen"] is False


def test_unfair_labs_are_never_saved(client: TestClient) -> None:
    cid = _topic(client)["concepts"][0]["id"]
    provider = _endpoint(client, [_reply(solution="def quorum(n):\n    return n\n")])
    job = _generate(client, cid, provider=provider)
    assert job["status"] == "failed" and "none passed" in job["error"]
    assert client.get(f"/api/concepts/{cid}/exercises").json() == []


def test_offline_lab_solution_stays_hidden_until_earned(client: TestClient) -> None:
    topic = _topic(client)
    cid = topic["concepts"][0]["id"]
    ex = _generate(client, cid, kind="debug")["exercise"]
    assert ex["solution_available"] is False
    url = f"/api/exercises/{ex['id']}/solution"
    assert client.get(url).status_code == 403
    context = asyncio.run(get_learner_context(topic["id"]))  # what an AI agent can see
    assert "solution_json" not in json.dumps(context)

    run = _solve(client, ex, offline_package("debug", "X"))
    assert run["passed"] is True and run["exercise"]["solution_available"] is True
    body = client.get(url).json()
    assert "move_to_end(key)" in body["files"][0]["content"] and body["explanation"]


def test_level_four_hint_opens_the_solution_but_costs_mastery_credit(client: TestClient) -> None:
    cid = _topic(client)["concepts"][0]["id"]
    ex = _generate(client, cid)["exercise"]
    client.post(f"/api/exercises/{ex['id']}/hint", json={"level": 3, "provider": "mock"})
    assert client.get(f"/api/exercises/{ex['id']}/solution").status_code == 403
    client.post(f"/api/exercises/{ex['id']}/hint", json={"level": 4, "provider": "mock"})
    assert client.get(f"/api/exercises/{ex['id']}/solution").status_code == 200
    _solve(client, ex, offline_package("concept", "X"))
    event = client.get(f"/api/concepts/{cid}/evidence").json()[0]
    assert event["source"] == "lab_pass" and event["detail"]["solution_seen"] is True


@pytest.mark.parametrize(
    ("detail", "expected"),
    [
        ({"hints_used": 0, "concept_specific": True}, "mastered"),
        ({"hints_used": 0, "concept_specific": False}, "practicing"),
        ({"hints_used": 1, "concept_specific": True, "solution_seen": True}, "practicing"),
    ],
)
def test_which_labs_count_toward_mastery(detail: dict, expected: str) -> None:
    def ev(source: str, day: int, **d) -> dict:
        return {"source": source, "outcome": "positive", "created_at": f"2026-01-0{day}T00:00:00Z",
                "detail_json": json.dumps(d)}  # fmt: skip

    events = [ev("lab_pass", 1, **detail), ev("check", 1), ev("check", 2)]
    assert (
        compute_evidence_level(events, unresolved_misconceptions=0, has_tutor_messages=False)
        == expected
    )


def test_job_errors(client: TestClient) -> None:
    cid = _topic(client)["concepts"][0]["id"]
    url = f"/api/concepts/{cid}/exercises/generate"
    assert client.post("/api/concepts/missing/exercises/generate", json={}).status_code == 404
    assert client.post(url, json={"kind": "boss"}).status_code == 422
    assert client.post(url, json={"language": "gdscript"}).status_code == 400  # mock: Python only
    assert client.get("/api/lab-jobs/missing").status_code == 404


def test_cancel_and_duplicate_jobs(client: TestClient) -> None:
    cid = _topic(client)["concepts"][0]["id"]
    release = asyncio.Event()

    async def handler(request: httpx.Request) -> httpx.Response:
        await release.wait()
        return httpx.Response(500)

    set_http_transport(httpx.MockTransport(handler))
    provider = client.post(
        "/api/settings/endpoints",
        json={"name": "Slow", "base_url": "http://slow.local/v1", "model_id": "m"},
    ).json()["provider_id"]
    url = f"/api/concepts/{cid}/exercises/generate"
    job = client.post(url, json={"provider": provider}).json()
    assert client.post(url, json={"provider": provider}).status_code == 409
    assert client.delete(f"/api/lab-jobs/{job['id']}").json()["status"] == "cancelled"
    assert client.get(f"/api/lab-jobs/{job['id']}").json()["status"] == "cancelled"
    assert client.get(f"/api/concepts/{cid}/exercises").json() == []


def test_lab_routing_setting(client: TestClient) -> None:
    cid = _topic(client)["concepts"][0]["id"]
    provider = _endpoint(client, [_reply()])
    client.patch("/api/settings", json={"routing": {"lab_provider": provider}})
    assert client.get("/api/settings").json()["routing"]["lab_provider"] == provider
    job = client.post(f"/api/concepts/{cid}/exercises/generate", json={}).json()
    assert job["provider_name"] == "Spark"
    assert _wait(client, job)["status"] == "done"


# --------------------------------------------------------------------------- boss fights


def test_boss_fight_unlocks_and_proves_the_whole_module(client: TestClient) -> None:
    topic = _topic(client)
    fights = client.get(f"/api/topics/{topic['id']}/boss-fights").json()
    fight = fights[0]
    module, ids = fight["module_id"], fight["concept_ids"]
    assert fight["unlocked"] is False and len(fight["remaining"]) == len(ids)
    url = f"/api/modules/{module}/boss-fight"
    locked = client.post(url, json={})
    assert locked.status_code == 409 and fight["remaining"][0] in locked.json()["detail"]

    for cid in ids:
        _solve(client, _generate(client, cid)["exercise"], offline_package("concept", "X"))
    assert client.get(f"/api/topics/{topic['id']}/boss-fights").json()[0]["unlocked"] is True

    started = client.post(url, json={})
    assert started.status_code == 202, started.text
    ex = _wait(client, started.json())["exercise"]
    assert ex["kind"] == "boss" and ex["module_id"] == module and ex["concept_id"] == ids[-1]

    client.post(f"/api/exercises/{ex['id']}/run-tests")  # failing says nothing about any concept
    assert all(
        e["source"] != "lab_fail"
        for cid in ids
        for e in client.get(f"/api/concepts/{cid}/evidence").json()
    )
    assert _solve(client, ex, offline_package("boss", "X"))["passed"] is True
    for cid in ids:
        newest = client.get(f"/api/concepts/{cid}/evidence").json()[0]
        assert newest["source"] == "lab_pass" and newest["detail"]["kind"] == "boss"
    assert client.get(f"/api/topics/{topic['id']}/boss-fights").json()[0]["won"] is True
    assert client.post("/api/modules/missing/boss-fight", json={}).status_code == 404


def test_topic_exercises_cover_every_concept_and_hide_solutions(client: TestClient) -> None:
    topic = _topic(client)
    other = _topic(client)
    first, second = topic["concepts"][:2]
    warm_up = client.post(f"/api/concepts/{first['id']}/exercises/scaffold", json={"language": "python"}).json()
    lab = _generate(client, second["id"], kind="concept", language="python")["exercise"]

    listed = client.get(f"/api/topics/{topic['id']}/exercises")
    assert listed.status_code == 200
    assert {e["id"] for e in listed.json()} == {warm_up["id"], lab["id"]}
    assert "solution_json" not in listed.text
    assert client.get(f"/api/topics/{other['id']}/exercises").json() == []
    assert client.get("/api/topics/missing/exercises").status_code == 404
