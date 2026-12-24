"""Regression tests for the bugs found in the Stage D review (2026-12-21)."""

from __future__ import annotations

import asyncio
import json
import re
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import reset_runtime_paths, set_runtime_paths
from app.db.database import init_db, open_db
from app.engine import memory
from app.engine.mastery import compute_concept_freshness_from_cards, compute_evidence_level, record_event
from app.main import app
from app.models import schemas
from app.providers.openai_compat import set_http_transport

RECALL = "/api/review/recall"
KEY = "Backpressure signals upstream producers to slow down when downstream buffers fill."
WRONG = "banana banana banana"


class Clock:
    def __init__(self) -> None:
        self.now = datetime(2026, 10, 1, 10, 0, tzinfo=timezone.utc)

    def forward(self, **kw: float) -> None:
        self.now += timedelta(**kw)


@pytest.fixture()
def clock():
    c = Clock()
    memory.set_clock(lambda: c.now)
    yield c
    memory.set_clock(None)


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, clock: Clock):
    monkeypatch.setenv("HARNESS_REMINDER_POLL_SECONDS", "300")
    monkeypatch.setenv("HARNESS_DEFAULT_PROVIDER", "mock")
    monkeypatch.setenv("HARNESS_DATA_DIR", str(tmp_path / "data"))
    set_runtime_paths(
        db_path=tmp_path / "d.db", workspaces_dir=tmp_path / "w", exports_dir=tmp_path / "e"
    )
    try:
        with TestClient(app) as tc:
            yield tc
    finally:
        set_http_transport(None)
        reset_runtime_paths()


@pytest.fixture()
def topic(client: TestClient) -> dict[str, Any]:
    return client.post(
        "/api/topics",
        json={"title": "Streams", "goal": "Learn", "provider": "mock", "generate_roadmap": True},
    ).json()


def _card(client: TestClient, cid: str, **extra: Any) -> dict[str, Any]:
    resp = client.post(
        f"/api/concepts/{cid}/cards",
        json={"kind": "explain", "prompt": "Explain backpressure.", "answer_key": KEY, **extra},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _answer(client: TestClient, card_id: str, text: str, provider: str = "mock") -> dict[str, Any]:
    resp = client.post(f"{RECALL}/{card_id}/answer", json={"answer": text, "provider": provider})
    assert resp.status_code == 200, resp.text
    return resp.json()


def _override(client: TestClient, review_id: str, rating: str) -> httpx.Response:
    return client.patch(f"{RECALL}/reviews/{review_id}/override", json={"rating": rating})


def _concept(client: TestClient, topic: dict[str, Any], cid: str) -> dict[str, Any]:
    detail = client.get(f"/api/topics/{topic['id']}").json()
    return next(c for c in detail["concepts"] if c["id"] == cid)


def _record(cid: str, source: str, outcome: str, at: datetime, **detail: Any) -> None:
    async def run() -> None:
        async with open_db() as db:
            await record_event(
                db, concept_id=cid, source=source, outcome=outcome, detail=detail,
                created_at=at.isoformat(),
            )
            await db.commit()

    asyncio.run(run())


def _trap(client: TestClient, cid: str) -> tuple[dict[str, Any], dict[str, Any]]:
    """A resolved misconception and its scheduled trap card."""
    mis = client.post(
        f"/api/concepts/{cid}/misconceptions",
        json={"description": "Buffers grow forever", "resolution_note": KEY},
    ).json()
    mis = client.patch(f"/api/misconceptions/{mis['id']}", json={"resolved": True}).json()
    return mis, _trap_card(client, cid)


def _trap_card(client: TestClient, cid: str) -> dict[str, Any]:
    cards = client.get(f"{RECALL}/cards?concept_id={cid}").json()
    return next(c for c in cards if c["kind"] == "misconception_trap")


def _misconception(client: TestClient, topic: dict[str, Any], mid: str) -> dict[str, Any]:
    rows = client.get(f"/api/topics/{topic['id']}/misconceptions").json()
    return next(m for m in rows if m["id"] == mid)


# --------------------------------------------------------------------------- honest evidence


def test_rating_a_wrong_answer_easy_never_earns_mastery(client, topic, clock) -> None:
    cid = topic["concepts"][0]["id"]
    _record(cid, "lab_pass", "positive", clock.now, hints_used=0)
    card = _card(client, cid)
    for _ in range(2):
        review = _answer(client, card["id"], WRONG)
        changed = _override(client, review["review_id"], "easy").json()
        assert changed["applied_rating"] == "easy"  # the schedule follows the learner
        assert changed["mastery_level"] == "practicing"  # the evidence doesn't
        clock.forward(days=30)
    events = client.get(f"/api/concepts/{cid}/evidence").json()
    assert [e["outcome"] for e in events if e["source"] == "recall"] == ["negative", "negative"]


def test_partial_recall_is_neutral_and_admitting_failure_counts(client, topic) -> None:
    cid = topic["concepts"][0]["id"]
    partial = _answer(client, _card(client, cid)["id"], "It is about upstream producers and things")
    assert 0.45 <= partial["score"] < 0.7
    good = _answer(client, _card(client, cid)["id"], KEY)
    _override(client, good["review_id"], "again")
    outcomes = [e["outcome"] for e in client.get(f"/api/concepts/{cid}/evidence").json()]
    assert outcomes == ["negative", "neutral"]


def test_two_passes_in_one_local_evening_are_one_day(monkeypatch: pytest.MonkeyPatch) -> None:
    def event(source: str, at: str) -> dict[str, Any]:
        return {"source": source, "outcome": "positive", "created_at": at, "detail_json": "{}"}

    events = [
        event("lab_pass", "2026-12-01T20:00:00Z"),
        event("recall", "2026-12-01T23:50:00Z"),  # 5:50 pm in Chicago
        event("recall", "2026-12-02T00:10:00Z"),  # 6:10 pm, but already tomorrow in UTC
    ]
    monkeypatch.setenv("TZ", "America/Chicago")
    time.tzset()
    try:
        level = compute_evidence_level(events, unresolved_misconceptions=0, has_tutor_messages=False)
    finally:
        monkeypatch.undo()
        time.tzset()
    assert level == "practicing"


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ('{"score": 0.1, "rating": "easy"}', "again"),  # contradicts its own score
        ('{"score": 0.65, "rating": "good"}', "hard"),  # a failing answer is never "good"
        ('{"score": 0.95, "rating": "good"}', "good"),  # close enough: the model's call
        ('{"score": 85, "rating": "good"}', None),  # out of 100, not a perfect 1.0
        ('{"score": NaN}', None),
    ],
)
def test_model_grades_must_make_sense(raw: str, expected: str | None) -> None:
    grade = memory._parse_recall_grade(raw, kind="explain")
    assert (grade and grade[1]) == expected


# --------------------------------------------------------------------------- overrides


def test_only_the_latest_review_can_be_overridden(client, topic, clock) -> None:
    card = _card(client, topic["concepts"][0]["id"])
    first = _answer(client, card["id"], KEY)
    clock.forward(days=30)
    second = _answer(client, card["id"], KEY)
    assert _override(client, first["review_id"], "again").status_code == 409
    after = client.get(f"{RECALL}/cards").json()[0]
    assert after["due_at"] == second["next_due_at"]
    assert _override(client, second["review_id"], "hard").status_code == 200


def test_answer_graded_after_the_card_changed_records_nothing(client, topic) -> None:
    cid = topic["concepts"][0]["id"]
    card = _card(client, cid)
    endpoint = client.post(
        "/api/settings/endpoints",
        json={"name": "Slow", "base_url": "http://127.0.0.1:19999/v1", "model_id": "m"},
    ).json()

    async def answered_meanwhile(_request: httpx.Request) -> httpx.Response:
        async with open_db() as db:  # the same card is answered in another window
            await db.execute("UPDATE review_cards SET fsrs_state_json = '{}'")
            await db.commit()
        grade = {"score": 1.0, "rating": "good", "feedback": "ok", "gaps": []}
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(grade)}}]})

    set_http_transport(httpx.MockTransport(answered_meanwhile))
    resp = client.post(
        f"{RECALL}/{card['id']}/answer", json={"answer": KEY, "provider": endpoint["provider_id"]}
    )
    assert resp.status_code == 409
    assert client.get(f"/api/concepts/{cid}/evidence").json() == []


# --------------------------------------------------------------------------- misconception traps


def test_trap_is_disguised_until_answered(client, topic, clock) -> None:
    cid = topic["concepts"][0]["id"]
    mis, _ = _trap(client, cid)
    clock.forward(days=7)
    resp = client.get(f"{RECALL}/due")
    assert "trap" not in resp.text.replace("trap_stage", "") and mis["id"] not in resp.text
    (shown,) = resp.json()["cards"]
    assert (shown["kind"], shown["trap_stage"], shown["misconception_id"]) == ("contrast", None, None)
    assert _answer(client, shown["id"], KEY)["card"]["kind"] == "misconception_trap"


def test_traps_return_1_3_and_8_weeks_after_resolving(client, topic, clock) -> None:
    start, cid = clock.now, topic["concepts"][0]["id"]
    _, card = _trap(client, cid)
    weeks = []
    for _ in range(3):
        due = datetime.fromisoformat(card["due_at"].replace("Z", "+00:00"))
        weeks.append((due - start).days / 7)
        clock.now = due
        card = _answer(client, card["id"], KEY)["card"]
    assert weeks == [1, 3, 8]


def test_overriding_a_failed_trap_undoes_the_reopen(client, topic, clock) -> None:
    cid = topic["concepts"][0]["id"]
    mis, card = _trap(client, cid)
    clock.forward(days=7)
    failed = _answer(client, card["id"], "Yes, that sounds right to me")
    assert failed["misconception_reopened"] is True
    assert _misconception(client, topic, mis["id"])["resolved"] is False

    fixed = _override(client, failed["review_id"], "good").json()
    assert fixed["misconception_reopened"] is False and fixed["card"]["trap_stage"] == 2
    restored = _misconception(client, topic, mis["id"])
    assert restored["resolved"] is True and restored["resolved_at"] == mis["resolved_at"]
    # ...and back again, once.
    assert _override(client, failed["review_id"], "again").json()["misconception_reopened"] is True
    reopened = [
        e for e in client.get(f"/api/concepts/{cid}/evidence").json()
        if e["detail"].get("reopened_by_trap")
    ]
    assert len(reopened) == 1


def test_failing_the_trap_of_an_open_misconception_logs_nothing_new(client, topic, clock) -> None:
    cid = topic["concepts"][0]["id"]
    mis, card = _trap(client, cid)
    client.patch(f"/api/misconceptions/{mis['id']}", json={"resolved": False})
    clock.forward(days=7)
    before = len(client.get(f"/api/concepts/{cid}/evidence").json())
    assert _answer(client, card["id"], "Yes, that sounds right")["misconception_reopened"] is False
    assert len(client.get(f"/api/concepts/{cid}/evidence").json()) == before + 1  # just the recall


def test_override_after_rearming_uses_the_real_previous_stage(client, topic, clock) -> None:
    cid = topic["concepts"][0]["id"]
    mis, card = _trap(client, cid)
    for days in (7, 14):
        clock.forward(days=days)
        _answer(client, card["id"], KEY)
    for resolved in (False, True):  # reopened by hand, then resolved: back to stage 1
        client.patch(f"/api/misconceptions/{mis['id']}", json={"resolved": resolved})
    clock.forward(days=7)
    review = _answer(client, card["id"], KEY)
    assert review["card"]["trap_stage"] == 2
    assert _override(client, review["review_id"], "hard").json()["card"]["trap_stage"] == 2


def test_trap_follows_edits_to_its_misconception(client, topic) -> None:
    cid = topic["concepts"][0]["id"]
    mis, before = _trap(client, cid)
    client.patch(f"/api/misconceptions/{mis['id']}", json={"resolution_note": "Edited note"})
    after = _trap_card(client, cid)
    assert "Edited note" in after["answer_key"] and after["due_at"] == before["due_at"]
    client.patch(f"/api/misconceptions/{mis['id']}", json={"resolved": False})
    client.patch(
        f"/api/misconceptions/{mis['id']}", json={"resolved": True, "resolution_note": "Second note"}
    )
    assert "Second note" in _trap_card(client, cid)["answer_key"]


def test_traps_cannot_be_written_by_hand(client, topic) -> None:
    resp = client.post(
        f"/api/concepts/{topic['concepts'][0]['id']}/cards",
        json={"kind": "misconception_trap", "prompt": "p", "answer_key": "k"},
    )
    assert resp.status_code == 422


# --------------------------------------------------------------------------- freshness


def test_adding_a_card_does_not_make_a_fresh_concept_due(client, topic, clock) -> None:
    clock.now = datetime.now(timezone.utc)
    cid = topic["concepts"][0]["id"]
    _record(cid, "check", "positive", clock.now)
    client.patch(f"/api/concepts/{cid}", json={"confidence_score": 0.9})
    _card(client, cid)
    assert _concept(client, topic, cid)["freshness"] == "fresh"
    assert client.get(f"/api/topics/{topic['id']}/blind-spots").json() == []


def test_a_waiting_trap_does_not_make_its_concept_due() -> None:
    now = datetime(2026, 10, 1, tzinfo=timezone.utc)
    state, _, _, _ = memory.new_fsrs_card_state(now=now)
    state, _, _, _, _ = memory.review_fsrs_card(state, "good", now=now)
    later = now + timedelta(days=34)
    trap = {
        "kind": "misconception_trap",
        "due_at": (now + timedelta(days=35)).isoformat(),
        "fsrs_state_json": json.dumps(state),
    }
    assert (memory.card_retrievability(state, now=later) or 1) < 0.70
    recent = (later - timedelta(days=1)).isoformat()
    assert compute_concept_freshness_from_cards([trap], recent, now=later) == "fresh"


def test_stats_count_concepts_and_the_local_day(client, topic) -> None:
    cid = topic["concepts"][0]["id"]
    _answer(client, _card(client, cid)["id"], KEY)
    _card(client, cid)
    _trap(client, topic["concepts"][1]["id"])
    stats = client.get(f"{RECALL}/stats").json()
    assert (stats["total_cards"], stats["due_count"], stats["active_traps"]) == (3, 1, 1)
    assert stats["reviewed_today"] == 1 and stats["fresh_concepts"] >= 1
    assert client.get(f"{RECALL}/stats?topic_id=nope").json()["total_cards"] == 0


# --------------------------------------------------------------------------- suggestions


def test_suggestions_skip_cards_already_in_the_deck(client, topic) -> None:
    url = f"/api/concepts/{topic['concepts'][0]['id']}/cards/suggest"
    first = client.post(url, json={"provider": "mock", "count": 3}).json()["suggestions"]
    for card in first:
        client.post(url.removesuffix("/suggest"), json=card)
    second = client.post(url, json={"provider": "mock", "count": 3}).json()["suggestions"]
    assert len(second) == 2 and not {c["prompt"] for c in first} & {c["prompt"] for c in second}


def test_suggestions_are_based_on_the_tutor_conversation(client, topic) -> None:
    cid = topic["concepts"][0]["id"]
    session = client.post(
        "/api/sessions", json={"topic_id": topic["id"], "concept_id": cid, "provider": "mock"}
    ).json()
    client.post(f"/api/sessions/{session['id']}/messages", json={"content": "Why do zebras queue?"})
    endpoint = client.post(
        "/api/settings/endpoints",
        json={"name": "M", "base_url": "http://127.0.0.1:19999/v1", "model_id": "m"},
    ).json()
    sent: list[str] = []

    def reply(request: httpx.Request) -> httpx.Response:
        sent.append(request.content.decode())
        cards = {"cards": [{"kind": "explain", "prompt": "Q?", "answer_key": "A."}, {"prompt": "no key"}]}
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(cards)}}]})

    set_http_transport(httpx.MockTransport(reply))
    body = client.post(
        f"/api/concepts/{cid}/cards/suggest",
        json={"provider": endpoint["provider_id"], "source": "tutor"},
    ).json()
    assert "Why do zebras queue?" in sent[0]
    assert [c["prompt"] for c in body["suggestions"]] == ["Q?"]


# --------------------------------------------------------------------------- contracts


def test_older_stage_d_database_gains_the_new_column(tmp_path: Path) -> None:
    async def run() -> set[str]:
        db_file = tmp_path / "old.db"
        await init_db(db_file)
        async with open_db(db_file) as db:
            await db.executescript("DROP TABLE schema_migrations; PRAGMA user_version=0;")
            await db.execute("ALTER TABLE card_reviews DROP COLUMN prev_trap_stage")
            await db.commit()
        await init_db(db_file)
        async with open_db(db_file) as db:
            cur = await db.execute("PRAGMA table_info(card_reviews)")
            return {str(r["name"]) for r in await cur.fetchall()}

    assert "prev_trap_stage" in asyncio.run(run())


@pytest.mark.parametrize(
    ("interface", "model"),
    [
        ("RecallCard", schemas.RecallCardOut),
        ("RecallSuggestion", schemas.RecallSuggestion),
        ("RecallSuggestResponse", schemas.RecallSuggestResponse),
        ("RecallDueSession", schemas.RecallDueSessionOut),
        ("RecallAnswerResponse", schemas.RecallAnswerResponse),
        ("RecallSummaryStats", schemas.RecallSummaryStats),
    ],
)
def test_frontend_types_match_the_api(interface: str, model: Any) -> None:
    """`tsc` can't see the backend: fields the API never sends type-check, then show blank."""
    source = Path(__file__).parents[2] / "frontend" / "src" / "types" / "api.ts"
    body = re.search(rf"export interface {interface} {{\n(.*?)\n}}", source.read_text(), re.S)
    assert body, f"{interface} not found in api.ts"
    fields = set(re.findall(r"^  (\w+)\??:", body.group(1), re.M))
    assert fields == set(model.model_fields)


# ------------------------------------------------ found in the live Qwen4 run (2026-12-21)


def _cut_off_endpoint(client: TestClient, text: str, calls: list[int]) -> str:
    """A model that stops at its token limit after writing `text` (reasoning isn't sent as text)."""

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(1)
        chunks = [
            {"choices": [{"delta": {"reasoning_content": "hmm"}, "finish_reason": None}]},
            {"choices": [{"delta": {"content": text}, "finish_reason": None}]},
            {"choices": [{"delta": {}, "finish_reason": "length"}]},
        ]
        body = "".join(f"data: {json.dumps(c)}\n\n" for c in chunks) + "data: [DONE]\n\n"
        return httpx.Response(200, content=body, headers={"content-type": "text/event-stream"})

    set_http_transport(httpx.MockTransport(handler))
    return client.post(
        "/api/settings/endpoints",
        json={"name": "Thinker", "base_url": "http://127.0.0.1:9/v1", "model_id": "t", "max_tokens": 2048},
    ).json()["provider_id"]


@pytest.mark.parametrize("text", ["", '{"cards": [{"kind": "expl'])
def test_cut_off_reply_is_reported_once_not_retried(client, topic, text) -> None:
    calls: list[int] = []
    provider = _cut_off_endpoint(client, text, calls)
    cid = topic["concepts"][0]["id"]
    for path, body in (("cards/suggest", {"count": 3}), ("checks", {"kind": "quick"})):
        calls.clear()
        resp = client.post(f"/api/concepts/{cid}/{path}", json={**body, "provider": provider})
        assert resp.status_code == 503
        assert "cut off" in resp.json()["detail"] and "2,048" in resp.json()["detail"]
        assert len(calls) == 1


def test_cut_off_chat_reply_keeps_its_text(client, topic) -> None:
    provider = _cut_off_endpoint(client, "Half an answer", [])
    sid = client.post("/api/sessions", json={"topic_id": topic["id"], "provider": provider}).json()["id"]
    resp = client.post(f"/api/sessions/{sid}/messages", json={"content": "hi", "provider": provider})
    assert resp.status_code == 200
    assert "Half an answer" in resp.json()["assistant_message"]["content"]
