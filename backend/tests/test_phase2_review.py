from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import reset_runtime_paths, set_runtime_paths
from app.main import app
from app.review.bank import CHALLENGE_BANK
from app.review.engine import (
    AXES,
    SUPPORTED_LANGUAGES,
    compute_elo_update,
    tier_for_rating,
    update_axis_score,
)


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_path = tmp_path / "test_phase2_review.db"
    ws_dir = tmp_path / "workspaces"
    exp_dir = tmp_path / "exports"
    monkeypatch.setenv("HARNESS_REMINDER_POLL_SECONDS", "300")
    monkeypatch.setenv("HARNESS_DEFAULT_PROVIDER", "mock")
    set_runtime_paths(db_path=db_path, workspaces_dir=ws_dir, exports_dir=exp_dir)
    try:
        with TestClient(app) as tc:
            yield tc
    finally:
        reset_runtime_paths()


# ---------------------------------------------------------------------------
# 1. Bank Integrity & ELO Math
# ---------------------------------------------------------------------------


def test_curated_bank_integrity_all_languages_and_line_bounds() -> None:
    covered_pairs: set[tuple[str, str]] = set()
    for entry in CHALLENGE_BANK:
        covered_pairs.add((entry["language"], entry["difficulty"]))
        lines = entry["code"].strip("\n").splitlines()
        num_lines = len(lines)
        assert 12 <= num_lines <= 45, f"{entry['title']} has {num_lines} lines"

        rubric_ids = set()
        for item in entry["rubric"]:
            rubric_ids.add(item["id"])
            assert 1 <= item["start_line"] <= item["end_line"] <= num_lines, (
                f"{entry['title']} rubric {item['id']} line range {item['start_line']}-{item['end_line']} > {num_lines}"
            )
            assert item["axis"] in AXES

        q_axes = set()
        for q in entry["questions"]:
            q_axes.add(q["axis"])
            if q.get("rubric_item_id"):
                assert q["rubric_item_id"] in rubric_ids
            if q["question_type"] == "line_select":
                assert 1 <= q["target_start_line"] <= q["target_end_line"] <= num_lines
            elif q["question_type"] == "multiple_choice":
                assert 0 <= q["correct_option_index"] < len(q["options"])
            elif q["question_type"] == "short_answer":
                assert len(q["keywords"]) >= 2
        assert q_axes == set(AXES), f"{entry['title']} missing axes: {set(AXES) - q_axes}"

    for lang in SUPPORTED_LANGUAGES:
        for diff in ("beginner", "intermediate", "advanced"):
            assert (lang, diff) in covered_pairs, f"Missing bank entry for {(lang, diff)}"


def test_elo_and_tier_calculations() -> None:
    assert tier_for_rating(950) == "Apprentice Reviewer"
    assert tier_for_rating(1099) == "Apprentice Reviewer"
    assert tier_for_rating(1100) == "Junior Reviewer"
    assert tier_for_rating(1299) == "Junior Reviewer"
    assert tier_for_rating(1300) == "Senior Reviewer"
    assert tier_for_rating(1500) == "Staff Reviewer"
    assert tier_for_rating(1700) == "Principal Auditor"

    new_r, delta, tier = compute_elo_update(1000, "intermediate", 100.0)
    assert new_r > 1000
    assert delta == new_r - 1000
    assert tier == "Apprentice Reviewer"

    low_r, low_delta, _ = compute_elo_update(1000, "beginner", 0.0)
    assert low_r < 1000
    assert low_delta < 0

    assert update_axis_score(50.0, 100.0) == 65.0
    assert update_axis_score(50.0, 0.0) == 35.0


# ---------------------------------------------------------------------------
# 2. Default Reviewer Skill Profile
# ---------------------------------------------------------------------------


def test_default_review_profile(client: TestClient) -> None:
    resp = client.get("/api/review/profile")
    assert resp.status_code == 200
    data = resp.json()
    assert data["id"] == "default"
    assert data["overall_rating"] == 1000
    assert data["tier"] == "Apprentice Reviewer"
    assert data["tracing_score"] == 50.0
    assert data["bug_spotting_score"] == 50.0
    assert data["edge_cases_score"] == 50.0
    assert data["performance_design_score"] == 50.0
    assert data["clarity_security_score"] == 50.0
    assert data["challenges_completed"] == 0
    assert data["rating_history"] == []


# ---------------------------------------------------------------------------
# 3. Challenge Generation Across Languages & Modes (Hidden Rubric)
# ---------------------------------------------------------------------------


def test_generate_challenges_across_languages_hides_rubric(client: TestClient) -> None:
    combos = [
        ("python", "intermediate", "quiz"),
        ("python", "intermediate", "quiz"),
        ("typescript", "intermediate", "pr_review"),
        ("sql", "beginner", "quiz"),
    ]
    generated = []
    for language, difficulty, mode in combos:
        r = client.post(
            "/api/review/challenges/generate",
            json={
                "language": language,
                "difficulty": difficulty,
                "mode": mode,
                "provider": "mock",
            },
        )
        assert r.status_code == 201, r.text
        ch = r.json()
        assert ch["language"] == language
        assert ch["difficulty"] == difficulty
        assert ch["mode"] == mode
        assert ch["status"] == "in_progress"
        assert ch["rubric"] == []
        assert ch["latest_attempt"] is None
        assert len(ch["questions"]) == 5
        # Ensure internal grading keys are never leaked
        for q in ch["questions"]:
            assert "correct_option_index" not in q
            assert "target_start_line" not in q
            assert "keywords" not in q
        generated.append(ch)

    # Repeated python intermediate generations rotate to distinct snippets
    assert generated[0]["title"] != generated[1]["title"]

    # Listing returns newest first and keeps rubric hidden while in_progress
    list_resp = client.get("/api/review/challenges")
    assert list_resp.status_code == 200
    items = list_resp.json()
    assert len(items) == 4
    assert all(item["rubric"] == [] for item in items)


# ---------------------------------------------------------------------------
# 4. Guided Quiz Submit: Partial & Full Answers, Profile & Inline Comments
# ---------------------------------------------------------------------------


def test_guided_quiz_submit_partial_and_full_updates_profile_and_comments(
    client: TestClient,
) -> None:
    # Generate first python intermediate challenge ("API Rate Limiter & User Lookup")
    gen = client.post(
        "/api/review/challenges/generate",
        json={"language": "python", "difficulty": "intermediate", "mode": "quiz"},
    )
    assert gen.status_code == 201
    ch = gen.json()
    cid = ch["id"]
    assert ch["title"] == "API Rate Limiter & User Lookup"

    # Connect live editor WebSocket to verify missed rubric items push comments & highlights
    ws_events = []
    with client.websocket_connect(f"/ws/editor/{cid}") as ws:
        # Submit partial answers: q1 correct, q2 correct (line 21), q3 wrong, q4 wrong, q5 wrong
        sub = client.post(
            f"/api/review/challenges/{cid}/submit",
            json={
                "answers": {
                    "q1": 1,
                    "q2": 21,
                    "q3": 0,
                    "q4": 0,
                    "q5": "looks fine to me",
                }
            },
        )
        assert sub.status_code == 200, sub.text
        result = sub.json()

        # Drain pushed events (3 missed rubric items * 2 events each = 6 events)
        for _ in range(len(result["missed_line_comments"]) * 2):
            ws_events.append(ws.receive_json())

    assert result["challenge_id"] == cid
    assert len(result["question_results"]) == 5
    q_by_id = {q["question_id"]: q for q in result["question_results"]}
    assert q_by_id["q1"]["correct"] is True
    assert q_by_id["q2"]["correct"] is True
    assert q_by_id["q3"]["correct"] is False
    assert q_by_id["q4"]["correct"] is False
    assert q_by_id["q5"]["correct"] is False

    # r1 was caught via q2; r2, r3, r4 were missed -> 3 inline agent comments created
    rubric_by_id = {rr["rubric_item"]["id"]: rr for rr in result["rubric_results"]}
    assert rubric_by_id["r1"]["caught"] is True
    assert rubric_by_id["r2"]["caught"] is False
    assert rubric_by_id["r3"]["caught"] is False
    assert rubric_by_id["r4"]["caught"] is False

    assert len(result["missed_line_comments"]) == 3
    for mc in result["missed_line_comments"]:
        assert mc["author"] == "agent"
        assert mc["context_type"] == "review"
        assert mc["context_id"] == cid
        assert mc["file_path"] == "review.py"

    # Verify WS events pushed both inline comments and highlights
    event_types = [e["type"] for e in ws_events]
    assert event_types.count("editor.add_inline_comment") == 3
    assert event_types.count("editor.highlight_range") == 3

    # Verify persisted in /api/comments
    comments_resp = client.get("/api/comments", params={"context_type": "review", "context_id": cid})
    assert comments_resp.status_code == 200
    saved_comments = comments_resp.json()
    assert len(saved_comments) == 3
    assert all(c["author"] == "agent" for c in saved_comments)

    # Verify recommendations exist (1..3)
    assert 1 <= len(result["recommendations"]) <= 3

    # Verify rubric & latest_attempt are now revealed on GET
    detail_resp = client.get(f"/api/review/challenges/{cid}")
    assert detail_resp.status_code == 200
    detail = detail_resp.json()
    assert detail["status"] == "completed"
    assert len(detail["rubric"]) == 4
    assert detail["latest_attempt"] is not None
    assert detail["latest_attempt"]["id"] == result["id"]

    # Verify profile updated
    prof = client.get("/api/review/profile").json()
    assert prof["challenges_completed"] == 1
    assert prof["overall_rating"] == result["rating_after"]
    assert prof["tracing_score"] == 65.0  # 50 * 0.7 + 100 * 0.3
    assert prof["bug_spotting_score"] == 65.0
    assert prof["edge_cases_score"] == 35.0  # 50 * 0.7 + 0 * 0.3
    assert len(prof["rating_history"]) == 1
    assert prof["rating_history"][0]["challenge_id"] == cid

    # Now generate second python intermediate challenge and score 100%
    gen2 = client.post(
        "/api/review/challenges/generate",
        json={"language": "python", "difficulty": "intermediate", "mode": "quiz"},
    )
    assert gen2.status_code == 201
    ch2 = gen2.json()
    assert ch2["title"] == "Async Profile Cache & Batch Loader"

    sub2 = client.post(
        f"/api/review/challenges/{ch2['id']}/submit",
        json={
            "answers": {
                "q1": 1,
                "q2": {"start_line": 15, "end_line": 15},
                "q3": 1,
                "q4": 1,
                "q5": "Line 20 leaks the sensitive API token secret into the error log; remove/redact the token.",
            }
        },
    )
    assert sub2.status_code == 200
    res2 = sub2.json()
    assert res2["overall_score"] == 100.0
    assert res2["rating_delta"] > 0
    assert res2["rating_after"] > res2["rating_before"]
    assert res2["missed_line_comments"] == []
    # Even on a 100% score, at least 1 actionable recommendation is returned
    assert len(res2["recommendations"]) >= 1

    prof2 = client.get("/api/review/profile").json()
    assert prof2["challenges_completed"] == 2
    assert len(prof2["rating_history"]) == 2


# ---------------------------------------------------------------------------
# 5. Freeform PR Review Mode with User Inline Comments
# ---------------------------------------------------------------------------


def test_pr_review_mode_matches_user_inline_comments_vs_missed(client: TestClient) -> None:
    gen = client.post(
        "/api/review/challenges/generate",
        json={"language": "sql", "difficulty": "beginner", "mode": "pr_review"},
    )
    assert gen.status_code == 201
    ch = gen.json()
    cid = ch["id"]
    assert ch["mode"] == "pr_review"
    assert ch["rubric"] == []

    # Post 2 accurate inline comments (matching r1 on line 10 and r2 on line 6)
    c1 = client.post(
        "/api/comments",
        json={
            "context_type": "review",
            "context_id": cid,
            "file_path": "review.sql",
            "start_line": 10,
            "end_line": 10,
            "category": "bug",
            "body": "WHERE o.status = 'paid' turns the LEFT JOIN into an INNER JOIN and drops zero-order customers.",
        },
    )
    assert c1.status_code == 201
    c1_id = c1.json()["comment"]["id"]

    c2 = client.post(
        "/api/comments",
        json={
            "context_type": "review",
            "context_id": cid,
            "file_path": "review.sql",
            "start_line": 6,
            "end_line": 6,
            "category": "edge_case",
            "body": "If o.discount is NULL, amount - discount becomes NULL; wrap with COALESCE(o.discount, 0).",
        },
    )
    assert c2.status_code == 201
    c2_id = c2.json()["comment"]["id"]

    # Submit PR review (leaving r3 on line 11 and r4 on line 12 uncaught)
    sub = client.post(
        f"/api/review/challenges/{cid}/submit",
        json={"answers": {}, "inline_comment_ids": [c1_id, c2_id]},
    )
    assert sub.status_code == 200, sub.text
    res = sub.json()

    assert res["question_results"] == []
    by_id = {rr["rubric_item"]["id"]: rr for rr in res["rubric_results"]}
    assert by_id["r1"]["caught"] is True
    assert by_id["r1"]["matched_comment_id"] == c1_id
    assert by_id["r2"]["caught"] is True
    assert by_id["r2"]["matched_comment_id"] == c2_id
    assert by_id["r3"]["caught"] is False
    assert by_id["r3"]["matched_comment_id"] is None
    assert by_id["r4"]["caught"] is False
    assert by_id["r4"]["matched_comment_id"] is None

    # 2 out of 4 caught -> 50.0 overall score (no false positives)
    assert res["overall_score"] == 50.0
    assert len(res["missed_line_comments"]) == 2
    assert all(c["file_path"] == "review.sql" and c["author"] == "agent" for c in res["missed_line_comments"])


# ---------------------------------------------------------------------------
# 6. Apply Recommendation (new_topic AND add_to_topic)
# ---------------------------------------------------------------------------


def test_apply_recommendation_new_topic_and_add_to_topic(client: TestClient) -> None:
    # Create an existing topic to test add_to_topic against
    existing_topic = client.post(
        "/api/topics",
        json={
            "title": "Production TypeScript Hardening",
            "goal": "Eliminate async, typing, and security bugs in TypeScript services",
            "provider": "mock",
            "generate_roadmap": True,
        },
    )
    assert existing_topic.status_code == 201
    target_topic = existing_topic.json()
    target_topic_id = target_topic["id"]
    initial_concept_count = len(target_topic["concepts"])

    # Generate & submit a TypeScript challenge with missed items
    gen = client.post(
        "/api/review/challenges/generate",
        json={
            "language": "typescript",
            "difficulty": "intermediate",
            "mode": "quiz",
            "topic_id": target_topic_id,
        },
    )
    assert gen.status_code == 201
    cid = gen.json()["id"]

    sub = client.post(
        f"/api/review/challenges/{cid}/submit",
        json={"answers": {"q1": 0}},
    )
    assert sub.status_code == 200
    recs = sub.json()["recommendations"]
    assert len(recs) >= 2

    # Action 1: new_topic
    rec1 = recs[0]
    before = client.get("/api/topics").json()
    refused = client.post(
        f"/api/review/challenges/{cid}/apply-recommendation",
        json={"recommendation_id": rec1["id"], "action": "new_topic", "provider": "deleted-id"},
    )
    assert refused.status_code == 503
    assert client.get("/api/topics").json() == before
    apply_new = client.post(
        f"/api/review/challenges/{cid}/apply-recommendation",
        json={
            "recommendation_id": rec1["id"],
            "action": "new_topic",
            "provider": "mock",
        },
    )
    assert apply_new.status_code == 200, apply_new.text
    new_data = apply_new.json()
    assert new_data["action"] == "new_topic"
    assert new_data["topic"]["title"] == rec1["title"]
    assert len(new_data["topic"]["modules"]) >= 1
    assert len(new_data["topic"]["concepts"]) >= 1
    assert new_data["added_concept_id"] == new_data["topic"]["concepts"][0]["id"]
    assert new_data["added_misconception_id"] is not None

    # Verify misconception was persisted on the new topic
    new_misc = client.get(f"/api/topics/{new_data['topic']['id']}/misconceptions").json()
    assert len(new_misc) == 1
    assert new_misc[0]["id"] == new_data["added_misconception_id"]
    assert new_misc[0]["description"] == rec1["misconception_description"]

    # Action 2: add_to_topic
    rec2 = recs[1]
    apply_add = client.post(
        f"/api/review/challenges/{cid}/apply-recommendation",
        json={
            "recommendation_id": rec2["id"],
            "action": "add_to_topic",
            "target_topic_id": target_topic_id,
        },
    )
    assert apply_add.status_code == 200, apply_add.text
    add_data = apply_add.json()
    assert add_data["action"] == "add_to_topic"
    assert add_data["topic"]["id"] == target_topic_id
    assert len(add_data["topic"]["concepts"]) == initial_concept_count + 1
    assert add_data["added_concept_id"] is not None
    assert add_data["added_misconception_id"] is not None

    added_concept = next(
        c for c in add_data["topic"]["concepts"] if c["id"] == add_data["added_concept_id"]
    )
    assert added_concept["title"] == rec2["concept_title"]
    assert added_concept["summary"] == rec2["concept_summary"]

    # Verify misconception persisted on existing topic
    existing_misc = client.get(f"/api/topics/{target_topic_id}/misconceptions").json()
    assert any(m["id"] == add_data["added_misconception_id"] for m in existing_misc)
