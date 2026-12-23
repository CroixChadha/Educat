"""Phase 3, Stage D: FSRS spaced repetition, self-writing cards, blank-page recall,
misconception trick questions, daily mixed recall session, and review_due reminders."""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import reset_runtime_paths, set_runtime_paths
from app.db.database import open_db
from app.engine import memory as memory_engine
from app.engine.mastery import (
    compute_concept_freshness_from_cards,
    compute_evidence_level,
    record_event,
)
from app.engine.memory import (
    TRAP_INTERVAL_DAYS,
    card_retrievability,
    new_fsrs_card_state,
    review_fsrs_card,
)
from app.main import app
from app.providers.openai_compat import set_http_transport
from app.reminders.scheduler import (
    EventBroadcaster,
    ReminderScheduler,
    count_due_recall_cards,
    is_reminder_due,
)


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("HARNESS_REMINDER_POLL_SECONDS", "300")
    monkeypatch.setenv("HARNESS_DEFAULT_PROVIDER", "mock")
    monkeypatch.setenv("HARNESS_DATA_DIR", str(tmp_path / "data"))
    set_runtime_paths(
        db_path=tmp_path / "stage_d.db",
        workspaces_dir=tmp_path / "workspaces",
        exports_dir=tmp_path / "exports",
    )
    memory_engine.set_clock(None)
    try:
        with TestClient(app) as tc:
            yield tc
    finally:
        memory_engine.set_clock(None)
        set_http_transport(None)
        reset_runtime_paths()


def _create_topic(client: TestClient, title: str = "Distributed Systems", goal: str = "Consensus") -> dict[str, Any]:
    resp = client.post(
        "/api/topics",
        json={"title": title, "goal": goal, "provider": "mock", "generate_roadmap": True},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


def _get_concept(client: TestClient, topic_id: str, concept_id: str) -> dict[str, Any]:
    detail = client.get(f"/api/topics/{topic_id}").json()
    return next(c for c in detail["concepts"] if c["id"] == concept_id)


def _create_custom_endpoint(client: TestClient, *, name: str = "FakeModel", enabled: bool = True) -> dict[str, Any]:
    resp = client.post(
        "/api/settings/endpoints",
        json={
            "name": name,
            "base_url": "http://127.0.0.1:19999/v1",
            "api_key": "test-key",
            "model_id": "test-model",
            "enabled": enabled,
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


# --------------------------------------------------------------------------- 1. FSRS + Fake Clock


def test_fsrs_fake_clock_intervals_retrievability_and_freshness() -> None:
    t0 = datetime(2026, 6, 1, 9, 0, tzinfo=timezone.utc)
    state0, due0, stab0, diff0 = new_fsrs_card_state(now=t0)
    assert stab0 is None and diff0 is None
    assert due0 == "2026-06-01T09:00:00Z"
    assert card_retrievability(state0, now=t0) is None

    # 'again' schedules a short interval (minutes, not days).
    state_again, due_again, stab_again, _, elapsed_again = review_fsrs_card(state0, "again", now=t0)
    assert elapsed_again == 0.0
    due_again_dt = datetime.fromisoformat(due_again.replace("Z", "+00:00"))
    assert timedelta(minutes=1) <= (due_again_dt - t0) <= timedelta(hours=1)
    assert stab_again is not None and stab_again < 1.0

    # 'good' graduates to multi-day spacing; repeating 'good' grows stability & interval.
    state_g1, due_g1, stab_g1, _, _ = review_fsrs_card(state0, "good", now=t0)
    due_g1_dt = datetime.fromisoformat(due_g1.replace("Z", "+00:00"))
    interval_1 = (due_g1_dt - t0).total_seconds() / 86400.0
    assert interval_1 >= 2.0
    assert stab_g1 is not None and stab_g1 > stab_again

    # 'easy' starts even stronger than 'good'.
    _, due_easy, stab_easy, _, _ = review_fsrs_card(state0, "easy", now=t0)
    due_easy_dt = datetime.fromisoformat(due_easy.replace("Z", "+00:00"))
    assert (due_easy_dt - t0) > (due_g1_dt - t0)
    assert stab_easy is not None and stab_easy > stab_g1

    # Second 'good' review at due_g1_dt grows stability and interval significantly.
    state_g2, due_g2, stab_g2, _, elapsed_2 = review_fsrs_card(state_g1, "good", now=due_g1_dt)
    assert elapsed_2 == pytest.approx(interval_1, rel=1e-2)
    due_g2_dt = datetime.fromisoformat(due_g2.replace("Z", "+00:00"))
    interval_2 = (due_g2_dt - due_g1_dt).total_seconds() / 86400.0
    assert interval_2 > interval_1 * 2
    assert stab_g2 is not None and stab_g2 > stab_g1 * 2

    # Retrievability decays monotonically across days: Fresh -> Fading -> Due.
    card_row = {
        "suspended": 0,
        "due_at": due_g2,
        "fsrs_state_json": json.dumps(state_g2),
    }
    r_fresh = card_retrievability(state_g2, now=due_g1_dt + timedelta(days=2))
    r_fading = card_retrievability(state_g2, now=due_g1_dt + timedelta(days=25))
    r_due = card_retrievability(state_g2, now=due_g2_dt + timedelta(days=2))
    assert r_fresh is not None and r_fading is not None and r_due is not None
    assert r_fresh > r_fading > r_due
    assert r_fresh >= 0.88
    assert 0.70 <= r_fading < 0.88

    assert compute_concept_freshness_from_cards([card_row], None, now=due_g1_dt + timedelta(days=2)) == "fresh"
    assert compute_concept_freshness_from_cards([card_row], None, now=due_g1_dt + timedelta(days=25)) == "fading"
    assert compute_concept_freshness_from_cards([card_row], None, now=due_g2_dt + timedelta(hours=1)) == "due"

    # Without cards, freshness falls back to last_evidence_at.
    assert compute_concept_freshness_from_cards([], None, now=due_g1_dt) is None
    assert (
        compute_concept_freshness_from_cards(
            [], (due_g1_dt - timedelta(days=3)).isoformat(), now=due_g1_dt
        )
        == "fresh"
    )
    assert (
        compute_concept_freshness_from_cards(
            [], (due_g1_dt - timedelta(days=30)).isoformat(), now=due_g1_dt
        )
        == "due"
    )


def test_concept_freshness_in_topic_detail_tracks_fsrs_cards(client: TestClient) -> None:
    clock = [datetime(2026, 7, 1, 10, 0, tzinfo=timezone.utc)]
    memory_engine.set_clock(lambda: clock[0])

    topic = _create_topic(client, "FSRS Topic", "Remember deeply")
    cid_with_card = topic["concepts"][0]["id"]
    cid_no_card = topic["concepts"][1]["id"]

    # Initially no cards and no evidence -> freshness is None.
    assert _get_concept(client, topic["id"], cid_with_card)["freshness"] is None
    assert _get_concept(client, topic["id"], cid_no_card)["freshness"] is None

    # A card that was never answered says nothing about memory -> freshness is unchanged.
    card = client.post(
        f"/api/concepts/{cid_with_card}/cards",
        json={
            "kind": "explain",
            "prompt": "Explain Raft quorum intersection.",
            "answer_key": "Any two majorities share at least one node so committed entries survive leader election.",
            "source": "manual",
        },
    ).json()
    assert _get_concept(client, topic["id"], cid_with_card)["freshness"] is None
    assert _get_concept(client, topic["id"], cid_no_card)["freshness"] is None

    # Answer Good -> card scheduled days out -> concept becomes 'fresh'.
    ans1 = client.post(
        f"/api/review/recall/{card['id']}/answer",
        json={
            "answer": "Any two majorities share at least one node so committed entries survive leader election.",
            "rating_override": "good",
            "provider": "mock",
        },
    ).json()
    assert ans1["applied_rating"] == "good"
    assert _get_concept(client, topic["id"], cid_with_card)["freshness"] == "fresh"

    # Advance to next due date and answer Good again (stability ~16d, due ~31d).
    due1 = datetime.fromisoformat(ans1["next_due_at"].replace("Z", "+00:00"))
    clock[0] = due1 + timedelta(minutes=5)
    assert _get_concept(client, topic["id"], cid_with_card)["freshness"] == "due"

    ans2 = client.post(
        f"/api/review/recall/{card['id']}/answer",
        json={
            "answer": "Majorities intersect so committed entries survive leader election.",
            "rating_override": "good",
            "provider": "mock",
        },
    ).json()
    assert _get_concept(client, topic["id"], cid_with_card)["freshness"] == "fresh"

    # Advance 25 days -> retrievability drops below 0.88 before due_at -> 'fading'.
    clock[0] = clock[0] + timedelta(days=25)
    assert _get_concept(client, topic["id"], cid_with_card)["freshness"] == "fading"

    # Advance past due_at -> 'due'.
    due2 = datetime.fromisoformat(ans2["next_due_at"].replace("Z", "+00:00"))
    clock[0] = due2 + timedelta(hours=1)
    assert _get_concept(client, topic["id"], cid_with_card)["freshness"] == "due"


# --------------------------------------------------------------------------- 2. Rating Override


def test_rating_override_reschedules_cleanly_from_prior_state(client: TestClient) -> None:
    clock = [datetime(2026, 8, 1, 12, 0, tzinfo=timezone.utc)]
    memory_engine.set_clock(lambda: clock[0])

    topic = _create_topic(client, "Override Topic", "Test overrides")
    cid = topic["concepts"][0]["id"]
    card = client.post(
        f"/api/concepts/{cid}/cards",
        json={
            "kind": "explain",
            "prompt": "Explain idempotency keys.",
            "answer_key": "Idempotency keys deduplicate retried writes on the server using a stored response.",
            "source": "manual",
        },
    ).json()

    ans = client.post(
        f"/api/review/recall/{card['id']}/answer",
        json={
            "answer": "Idempotency keys deduplicate retried writes on the server using a stored response.",
            "provider": "mock",
        },
    ).json()
    review_id = ans["review_id"]
    assert ans["applied_rating"] in ("good", "easy")
    orig_due = datetime.fromisoformat(ans["next_due_at"].replace("Z", "+00:00"))
    assert (orig_due - clock[0]) >= timedelta(days=2)

    # Override to 'again' -> reschedules from prev_state to short interval (~10 min) and lowers stability.
    ov_again = client.patch(
        f"/api/review/recall/reviews/{review_id}/override",
        json={"rating": "again"},
    )
    assert ov_again.status_code == 200, ov_again.text
    ov_again_data = ov_again.json()
    assert ov_again_data["applied_rating"] == "again"
    again_due = datetime.fromisoformat(ov_again_data["next_due_at"].replace("Z", "+00:00"))
    assert (again_due - clock[0]) <= timedelta(minutes=30)
    assert ov_again_data["card"]["stability"] < ans["card"]["stability"]

    # Override the same review to 'easy' -> reschedules from original prev_state cleanly to long interval.
    ov_easy = client.patch(
        f"/api/review/recall/reviews/{review_id}/override",
        json={"rating": "easy"},
    )
    assert ov_easy.status_code == 200, ov_easy.text
    ov_easy_data = ov_easy.json()
    assert ov_easy_data["applied_rating"] == "easy"
    easy_due = datetime.fromisoformat(ov_easy_data["next_due_at"].replace("Z", "+00:00"))
    assert (easy_due - clock[0]) >= timedelta(days=7)

    # Evidence event was updated in-place (not duplicated).
    events = client.get(f"/api/concepts/{cid}/evidence").json()
    recall_events = [e for e in events if e["source"] == "recall"]
    assert len(recall_events) == 1
    assert recall_events[0]["outcome"] == "positive"
    assert recall_events[0]["detail"]["rating"] == "easy"
    assert recall_events[0]["detail"]["overridden"] is True


# --------------------------------------------------------------------------- 3. Suggest, Accept, Blank-Page, Mastery & No Silent Fallback


def test_suggest_cards_offline_and_no_silent_fallback_on_real_model(client: TestClient) -> None:
    topic = _create_topic(client, "SQLite Internals", "WAL and B-trees")
    cid = topic["concepts"][0]["id"]

    # Add a personal note so suggestions and blank-page grading incorporate it.
    client.put(
        f"/api/concepts/{cid}/note",
        json={
            "title": "WAL Notes",
            "markdown_body": (
                "- Write-ahead logging appends pages to the WAL file before checkpointing.\n"
                "- Readers do not block writers because snapshots pin a WAL frame watermark.\n"
                "- Checkpoints copy committed frames back into the main database file."
            ),
        },
    )

    # 1. Mock provider returns 3 deterministic suggestions offline.
    sug_resp = client.post(
        f"/api/concepts/{cid}/cards/suggest",
        json={"source": "tutor", "provider": "mock", "count": 3},
    )
    assert sug_resp.status_code == 200, sug_resp.text
    sug_data = sug_resp.json()
    assert sug_data["generator"] == "offline"
    assert len(sug_data["suggestions"]) == 3
    kinds = {s["kind"] for s in sug_data["suggestions"]}
    assert "explain" in kinds and "blank_page" in kinds

    # 2. 1-click accept creates the card.
    blank_sug = next(s for s in sug_data["suggestions"] if s["kind"] == "blank_page")
    created = client.post(f"/api/concepts/{cid}/cards", json=blank_sug)
    assert created.status_code == 201, created.text
    card = created.json()
    assert card["kind"] == "blank_page"
    assert card["answer_key"] == blank_sug["answer_key"]

    # 3. Blank-page recall with partial answer returns concrete gaps from notes/summary.
    ans = client.post(
        f"/api/review/recall/{card['id']}/answer",
        json={
            "answer": "Write-ahead logging appends pages to the WAL file.",
            "provider": "mock",
        },
    )
    assert ans.status_code == 200, ans.text
    ans_data = ans.json()
    assert ans_data["grader"] == "offline"
    assert len(ans_data["gaps"]) >= 1
    assert any("watermark" in g.lower() or "checkpoint" in g.lower() for g in ans_data["gaps"])

    # 4. Non-mock unavailable endpoint -> 503 (NEVER silently falls back to mock!).
    ep = _create_custom_endpoint(client, name="OfflineModel", enabled=False)
    pid = ep["provider_id"]
    unavail = client.post(
        f"/api/concepts/{cid}/cards/suggest",
        json={"provider": pid, "count": 2},
    )
    assert unavail.status_code == 503

    # 5. Enabled custom model returning unreadable JSON -> 502 and records NOTHING.
    ep2 = _create_custom_endpoint(client, name="BadJsonModel", enabled=True)
    pid2 = ep2["provider_id"]

    def bad_json_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": "sorry I forgot JSON format"}}]},
        )

    set_http_transport(httpx.MockTransport(bad_json_handler))
    bad_sug = client.post(f"/api/concepts/{cid}/cards/suggest", json={"provider": pid2})
    assert bad_sug.status_code == 502

    events_before = client.get(f"/api/concepts/{cid}/evidence").json()
    bad_grade = client.post(
        f"/api/review/recall/{card['id']}/answer",
        json={"answer": "Some thoughtful answer about WAL frames.", "provider": pid2},
    )
    assert bad_grade.status_code == 502
    # Nothing recorded on 502!
    assert len(client.get(f"/api/concepts/{cid}/evidence").json()) == len(events_before)

    # 6. Enabled custom model returning valid JSON works cleanly with generator/grader="model".
    def good_json_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        user_msg = body["messages"][-1]["content"]
        if '"cards"' in user_msg:
            payload = {
                "cards": [
                    {
                        "kind": "predict",
                        "prompt": "What happens if a long-running reader pins an old WAL frame?",
                        "answer_key": "Checkpointing cannot truncate past the reader's pinned watermark, so the WAL file grows.",
                    }
                ]
            }
        else:
            payload = {
                "score": 0.92,
                "rating": "easy",
                "feedback": "Accurate explanation of WAL snapshotting and checkpointing.",
                "gaps": [],
            }
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": json.dumps(payload)}}]},
        )

    set_http_transport(httpx.MockTransport(good_json_handler))
    ok_sug = client.post(
        f"/api/concepts/{cid}/cards/suggest",
        json={"provider": pid2, "count": 1},
    )
    assert ok_sug.status_code == 200
    assert ok_sug.json()["generator"] == "model"
    assert ok_sug.json()["suggestions"][0]["kind"] == "predict"

    ok_grade = client.post(
        f"/api/review/recall/{card['id']}/answer",
        json={"answer": "WAL appends frames, readers pin watermarks, checkpoints merge frames.", "provider": pid2},
    )
    assert ok_grade.status_code == 200
    assert ok_grade.json()["grader"] == "model"
    assert ok_grade.json()["applied_rating"] == "easy"


def test_recall_events_count_toward_mastered_across_different_days(client: TestClient) -> None:
    # Unit-level check of compute_evidence_level with recall events:
    lab = {"source": "lab_pass", "outcome": "positive", "created_at": "2026-09-01T10:00:00Z", "detail_json": '{"hints_used": 1}'}
    rec1 = {"source": "recall", "outcome": "positive", "created_at": "2026-09-01T11:00:00Z", "detail_json": "{}"}
    rec2 = {"source": "recall", "outcome": "positive", "created_at": "2026-09-02T11:00:00Z", "detail_json": "{}"}
    rec_fail = {"source": "recall", "outcome": "negative", "created_at": "2026-09-03T11:00:00Z", "detail_json": "{}"}

    assert compute_evidence_level([lab, rec1], unresolved_misconceptions=0, has_tutor_messages=False) == "practicing"
    assert compute_evidence_level([lab, rec1, rec2], unresolved_misconceptions=0, has_tutor_messages=False) == "mastered"
    assert compute_evidence_level([lab, rec1, rec2, rec_fail], unresolved_misconceptions=0, has_tutor_messages=False) == "practicing"

    # End-to-end API flow across 2 different days with fake clock:
    clock = [datetime(2026, 9, 1, 9, 0, tzinfo=timezone.utc)]
    memory_engine.set_clock(lambda: clock[0])

    topic = _create_topic(client, "Mastery Via Recall", "Earn mastery")
    cid = topic["concepts"][0]["id"]

    async def seed_lab_pass() -> None:
        async with open_db() as db:
            await record_event(
                db,
                concept_id=cid,
                source="lab_pass",
                outcome="positive",
                detail={"hints_used": 0, "concept_specific": True},
                created_at="2026-09-01T08:00:00Z",
            )
            await db.commit()

    asyncio.run(seed_lab_pass())

    card = client.post(
        f"/api/concepts/{cid}/cards",
        json={
            "kind": "explain",
            "prompt": "Explain backpressure.",
            "answer_key": "Backpressure signals upstream producers to slow down when downstream buffers fill.",
        },
    ).json()

    # Day 1 recall pass -> practicing (only 1 distinct day so far).
    r1 = client.post(
        f"/api/review/recall/{card['id']}/answer",
        json={
            "answer": "Backpressure signals upstream producers to slow down when downstream buffers fill.",
            "provider": "mock",
        },
    ).json()
    assert r1["mastery_level"] == "practicing"

    # Day 5 recall pass -> 2nd distinct day -> mastered!
    clock[0] = clock[0] + timedelta(days=5)
    r2 = client.post(
        f"/api/review/recall/{card['id']}/answer",
        json={
            "answer": "Backpressure signals upstream producers to slow down when downstream buffers fill.",
            "provider": "mock",
        },
    ).json()
    assert r2["mastery_level"] == "mastered"
    assert _get_concept(client, topic["id"], cid)["mastery_level"] == "mastered"


# --------------------------------------------------------------------------- 4. Misconception Trick Questions


def test_misconception_trap_lifecycle_advance_and_auto_reopen(client: TestClient) -> None:
    clock = [datetime(2026, 10, 1, 10, 0, tzinfo=timezone.utc)]
    memory_engine.set_clock(lambda: clock[0])

    topic = _create_topic(client, "Concurrency", "Async vs Threads")
    cid = topic["concepts"][0]["id"]

    # Log a misconception, then resolve it -> auto-schedules a stage 1 trap card due in 7 days.
    misc = client.post(
        f"/api/concepts/{cid}/misconceptions",
        json={
            "description": "Python asyncio automatically runs CPU-bound functions in parallel across CPU cores",
            "resolution_note": "Asyncio is single-threaded cooperative concurrency; CPU-bound tasks block the event loop and need multiprocessing or threads without GIL.",
        },
    ).json()
    assert misc["resolved"] is False

    res = client.patch(f"/api/misconceptions/{misc['id']}", json={"resolved": True})
    assert res.status_code == 200
    assert res.json()["resolved"] is True

    cards = client.get(f"/api/review/recall/cards?concept_id={cid}").json()
    traps = [c for c in cards if c["kind"] == "misconception_trap"]
    assert len(traps) == 1
    trap = traps[0]
    assert trap["misconception_id"] == misc["id"]
    assert trap["trap_stage"] == 1
    # Disguised prompt does NOT give away the resolution note!
    assert "multiprocessing" not in trap["prompt"].lower()
    expected_due_1 = clock[0] + timedelta(days=TRAP_INTERVAL_DAYS[1])
    assert datetime.fromisoformat(trap["due_at"].replace("Z", "+00:00")) == expected_due_1

    # Pass stage 1 at day 7 -> advances to stage 2 (day 21).
    clock[0] = expected_due_1
    pass_1 = client.post(
        f"/api/review/recall/{trap['id']}/answer",
        json={
            "answer": "Wrong! Asyncio is single-threaded cooperative concurrency so CPU-bound tasks block the event loop and need multiprocessing.",
            "provider": "mock",
        },
    ).json()
    assert pass_1["misconception_reopened"] is False
    assert pass_1["card"]["trap_stage"] == 2
    expected_due_2 = clock[0] + timedelta(days=TRAP_INTERVAL_DAYS[2])
    assert datetime.fromisoformat(pass_1["next_due_at"].replace("Z", "+00:00")) == expected_due_2

    # Pass stage 2 at day 21 -> advances to stage 3 (day 56).
    clock[0] = expected_due_2
    pass_2 = client.post(
        f"/api/review/recall/{trap['id']}/answer",
        json={
            "answer": "False: asyncio is single-threaded cooperative concurrency and CPU-bound code blocks the event loop; use multiprocessing.",
            "provider": "mock",
        },
    ).json()
    assert pass_2["misconception_reopened"] is False
    assert pass_2["card"]["trap_stage"] == 3
    expected_due_3 = clock[0] + timedelta(days=TRAP_INTERVAL_DAYS[3])
    assert datetime.fromisoformat(pass_2["next_due_at"].replace("Z", "+00:00")) == expected_due_3

    # Fail stage 3 at day 56 -> automatically REOPENS the misconception and resets trap_stage = 1!
    clock[0] = expected_due_3
    fail_3 = client.post(
        f"/api/review/recall/{trap['id']}/answer",
        json={
            "answer": "Yes that sounds right.",
            "provider": "mock",
        },
    ).json()
    assert fail_3["applied_rating"] == "again"
    assert fail_3["misconception_reopened"] is True
    assert fail_3["card"]["trap_stage"] == 1

    # Verify misconception is now unresolved in DB!
    misc_list = client.get(f"/api/topics/{topic['id']}/misconceptions").json()
    updated_misc = next(m for m in misc_list if m["id"] == misc["id"])
    assert updated_misc["resolved"] is False
    assert updated_misc["resolved_at"] is None

    # Re-resolve -> re-arms stage 1 trap, pass it, then override to 'again' -> reopens again!
    client.patch(f"/api/misconceptions/{misc['id']}", json={"resolved": True})
    clock[0] = clock[0] + timedelta(days=TRAP_INTERVAL_DAYS[1])
    pass_again = client.post(
        f"/api/review/recall/{trap['id']}/answer",
        json={
            "answer": "Asyncio is single-threaded cooperative concurrency; CPU-bound tasks block the event loop and need multiprocessing.",
            "provider": "mock",
        },
    ).json()
    assert pass_again["misconception_reopened"] is False
    assert pass_again["card"]["trap_stage"] == 2

    ov = client.patch(
        f"/api/review/recall/reviews/{pass_again['review_id']}/override",
        json={"rating": "again"},
    )
    assert ov.status_code == 200
    assert ov.json()["misconception_reopened"] is True
    assert ov.json()["card"]["trap_stage"] == 1
    misc_list_after = client.get(f"/api/topics/{topic['id']}/misconceptions").json()
    assert next(m for m in misc_list_after if m["id"] == misc["id"])["resolved"] is False


# --------------------------------------------------------------------------- 5. Daily Mixed Session, Stats & Delete


def test_daily_recall_session_mixes_topics_hides_answer_key_and_stats(client: TestClient) -> None:
    clock = [datetime(2026, 11, 1, 8, 0, tzinfo=timezone.utc)]
    memory_engine.set_clock(lambda: clock[0])

    t1 = _create_topic(client, "Topic Alpha", "Alpha goal")
    t2 = _create_topic(client, "Topic Beta", "Beta goal")
    c1 = t1["concepts"][0]["id"]
    c2 = t2["concepts"][0]["id"]

    created_ids: list[str] = []
    for i in range(3):
        card = client.post(
            f"/api/concepts/{c1}/cards",
            json={"kind": "explain", "prompt": f"Alpha Q{i}", "answer_key": f"Alpha secret {i}"},
        ).json()
        created_ids.append(card["id"])
        clock[0] = clock[0] + timedelta(seconds=1)
    for i in range(3):
        card = client.post(
            f"/api/concepts/{c2}/cards",
            json={"kind": "contrast", "prompt": f"Beta Q{i}", "answer_key": f"Beta secret {i}"},
        ).json()
        created_ids.append(card["id"])
        clock[0] = clock[0] + timedelta(seconds=1)

    clock[0] = clock[0] + timedelta(minutes=1)

    # Mixed session across topics with limit=4 interleaves Alpha and Beta round-robin and hides answer_key!
    due_resp = client.get("/api/review/recall/due?limit=4")
    assert due_resp.status_code == 200
    due_data = due_resp.json()
    assert due_data["due_total"] == 6
    assert due_data["topic_count"] == 2
    assert due_data["estimated_minutes"] == 2
    assert len(due_data["cards"]) == 4
    topic_order = [c["topic_id"] for c in due_data["cards"]]
    assert topic_order == [t1["id"], t2["id"], t1["id"], t2["id"]]
    assert all(c["answer_key"] is None for c in due_data["cards"])

    # /cards endpoint includes answer_key.
    listed = client.get(f"/api/review/recall/cards?topic_id={t1['id']}").json()
    assert len(listed) == 3
    assert all(c["answer_key"] and "Alpha secret" in c["answer_key"] for c in listed)

    # Stats endpoint works and isn't swallowed by /{card_id}.
    stats = client.get("/api/review/recall/stats").json()
    assert stats["total_cards"] == 6
    assert stats["due_count"] == 6
    assert stats["reviewed_today"] == 0
    assert stats["active_traps"] == 0
    assert stats["next_due_at"] is not None

    # Delete a card and verify 404 on second delete.
    del_ok = client.delete(f"/api/review/recall/{created_ids[0]}")
    assert del_ok.status_code == 200 and del_ok.json() == {"deleted": True}
    assert client.delete(f"/api/review/recall/{created_ids[0]}").status_code == 404
    assert client.get("/api/review/recall/stats").json()["total_cards"] == 5


# --------------------------------------------------------------------------- 6. review_due Reminders & WS Broadcast


def test_review_due_reminder_triggers_snoozes_cooldown_and_broadcasts(client: TestClient) -> None:
    topic = _create_topic(client, "Reminder Recall Topic", "Daily recall")
    cid = topic["concepts"][0]["id"]

    # Create a review_due reminder.
    rem = client.post(
        "/api/reminders",
        json={
            "topic_id": topic["id"],
            "title": "5-minute daily recall",
            "message": "Your spaced repetition cards are ready.",
            "schedule_type": "review_due",
        },
    )
    assert rem.status_code == 201, rem.text
    rem_data = rem.json()
    assert rem_data["schedule_type"] == "review_due"
    assert rem_data["next_run_at"] is None

    # With 0 cards due, reminder is NOT due.
    assert client.get("/api/reminders/due").json() == []

    # Add 2 cards due now.
    for i in range(2):
        client.post(
            f"/api/concepts/{cid}/cards",
            json={"kind": "explain", "prompt": f"Due card {i}", "answer_key": f"Answer {i}"},
        )

    # Now GET /api/reminders/due includes the review_due reminder!
    due_rems = client.get("/api/reminders/due").json()
    assert len(due_rems) == 1
    assert due_rems[0]["id"] == rem_data["id"]

    # Scheduler triggers and broadcasts BOTH reminder.due AND review.due (with count=2).
    events_sent: list[dict[str, Any]] = []

    class RecordingBroadcaster(EventBroadcaster):
        async def broadcast(self, event: dict[str, Any]) -> None:
            events_sent.append(event)

    sched = ReminderScheduler(RecordingBroadcaster())
    t_fire = datetime.now(timezone.utc) + timedelta(seconds=5)
    triggered = asyncio.run(sched.check_and_trigger_due_reminders(now=t_fire))
    assert len(triggered) == 1
    event_types = [e["type"] for e in events_sent]
    assert "reminder.due" in event_types
    assert "review.due" in event_types
    review_evt = next(e for e in events_sent if e["type"] == "review.due")
    assert review_evt["count"] == 2

    # Anti-spam cooldown: 1 hour later, still within 6-hour cooldown -> does NOT re-trigger.
    events_sent.clear()
    triggered_soon = asyncio.run(
        sched.check_and_trigger_due_reminders(now=t_fire + timedelta(hours=1))
    )
    assert triggered_soon == []
    assert events_sent == []

    # Snooze for 30 minutes -> blocked during snooze, fires once snooze expires!
    snooze_resp = client.post(
        f"/api/reminders/{rem_data['id']}/snooze",
        json={"minutes": 30},
    )
    assert snooze_resp.status_code == 200
    snoozed_until = datetime.fromisoformat(
        snooze_resp.json()["snoozed_until"].replace("Z", "+00:00")
    )
    assert asyncio.run(
        sched.check_and_trigger_due_reminders(now=snoozed_until - timedelta(minutes=5))
    ) == []
    events_sent.clear()
    after_snooze = asyncio.run(
        sched.check_and_trigger_due_reminders(now=snoozed_until + timedelta(minutes=1))
    )
    assert len(after_snooze) == 1
    assert any(e["type"] == "review.due" and e["count"] == 2 for e in events_sent)

    # After 6+ hours cooldown with cards still due -> fires again.
    events_sent.clear()
    after_cooldown = asyncio.run(
        sched.check_and_trigger_due_reminders(now=snoozed_until + timedelta(hours=7))
    )
    assert len(after_cooldown) == 1

    # Dismiss keeps reminder enabled and clears snoozed_until.
    dismissed = client.post(f"/api/reminders/{rem_data['id']}/dismiss")
    assert dismissed.status_code == 200
    assert dismissed.json()["enabled"] is True
    assert dismissed.json()["snoozed_until"] is None
    assert dismissed.json()["last_triggered_at"] is not None

    # Unit checks for count_due_recall_cards & is_reminder_due edge cases.
    async def check_count() -> int:
        async with open_db() as db:
            return await count_due_recall_cards(db, topic_id=topic["id"])

    assert asyncio.run(check_count()) == 2
    assert is_reminder_due(
        {"enabled": 1, "schedule_type": "review_due", "last_triggered_at": None, "snoozed_until": None},
        due_card_count=0,
    ) is False
    assert is_reminder_due(
        {"enabled": 1, "schedule_type": "review_due", "last_triggered_at": None, "snoozed_until": None},
        due_card_count=3,
    ) is True
