from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import reset_runtime_paths, set_runtime_paths
from app.main import app


@pytest.fixture()
def env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_path = tmp_path / "test_topic_cleanup.db"
    ws_dir = tmp_path / "workspaces"
    exp_dir = tmp_path / "exports"
    monkeypatch.setenv("HARNESS_REMINDER_POLL_SECONDS", "300")
    monkeypatch.setenv("HARNESS_DEFAULT_PROVIDER", "mock")
    set_runtime_paths(db_path=db_path, workspaces_dir=ws_dir, exports_dir=exp_dir)
    try:
        with TestClient(app) as tc:
            yield {
                "client": tc,
                "tmp_path": tmp_path,
                "db_path": db_path,
                "ws_dir": ws_dir,
            }
    finally:
        reset_runtime_paths()


def test_delete_topic_cascades_db_fts_comments_reminders_and_disk_workspaces(env: dict) -> None:
    client: TestClient = env["client"]
    db_path: Path = env["db_path"]
    ws_dir: Path = env["ws_dir"]

    # 1. Create target topic with generated roadmap
    target = client.post(
        "/api/topics",
        json={
            "title": "CUDA Kernel Optimization",
            "goal": "Write coalesced shared-memory GPU kernels",
            "provider": "mock",
            "generate_roadmap": True,
        },
    )
    assert target.status_code == 201
    topic = target.json()
    topic_id = topic["id"]
    topic_slug = topic["slug"]
    concept_id = topic["concepts"][0]["id"]

    # Create a sibling topic to guarantee cascade deletion is strictly scoped
    sibling = client.post(
        "/api/topics",
        json={
            "title": "Sibling Control Topic",
            "goal": "Must survive target topic deletion untouched",
            "provider": "mock",
            "generate_roadmap": True,
        },
    ).json()
    sibling_id = sibling["id"]
    sibling_concept_id = sibling["concepts"][0]["id"]
    sibling_ex = client.post(
        f"/api/concepts/{sibling_concept_id}/exercises/scaffold",
        json={"language": "python"},
    ).json()
    sibling_ws = Path(sibling_ex["workspace_path"])
    assert sibling_ws.is_dir()

    client.put(
        f"/api/concepts/{sibling_concept_id}/note",
        json={
            "title": "Sibling Note",
            "markdown_body": "SiblingUniqueToken should stay indexed in FTS5.",
        },
    )
    sibling_comment = client.post(
        "/api/comments",
        json={
            "context_type": "lab",
            "context_id": sibling_ex["id"],
            "file_path": "solution.py",
            "start_line": 1,
            "end_line": 1,
            "body": "Sibling lab comment must remain.",
        },
    )
    assert sibling_comment.status_code == 201
    sibling_rem = client.post(
        "/api/reminders",
        json={
            "topic_id": sibling_id,
            "title": "Sibling Study Reminder",
            "schedule_type": "daily",
            "time_of_day": "09:00",
        },
    )
    assert sibling_rem.status_code == 201

    # 2. Populate all entities tied to target topic
    ex_resp = client.post(
        f"/api/concepts/{concept_id}/exercises/scaffold",
        json={"language": "python"},
    )
    assert ex_resp.status_code == 200
    exercise = ex_resp.json()
    exercise_id = exercise["id"]
    exercise_ws = Path(exercise["workspace_path"])
    topic_ws_dir = (ws_dir / topic_slug).resolve()
    assert exercise_ws.is_dir()
    assert (exercise_ws / "solution.py").is_file()
    assert topic_ws_dir.is_dir()

    # Note (indexed in FTS5)
    note_resp = client.put(
        f"/api/concepts/{concept_id}/note",
        json={
            "title": "Warp Divergence Notes",
            "markdown_body": "UniqueCascadeToken9912 warp divergence stalls SIMD lanes.",
        },
    )
    assert note_resp.status_code == 200
    assert len(client.get("/api/notes/search", params={"q": "UniqueCascadeToken9912"}).json()) == 1

    # Misconception
    misc_resp = client.post(
        f"/api/concepts/{concept_id}/misconceptions",
        json={"description": "Thinking global memory is as fast as shared memory"},
    )
    assert misc_resp.status_code == 200

    # Resource
    res_resp = client.post(
        f"/api/topics/{topic_id}/resources",
        json={
            "title": "CUDA C++ Programming Guide",
            "url": "https://docs.nvidia.com/cuda/cuda-c-programming-guide/",
            "resource_type": "doc",
            "status": "in_progress",
        },
    )
    assert res_resp.status_code == 200

    # Session + message
    sess_resp = client.post(
        "/api/sessions",
        json={
            "topic_id": topic_id,
            "concept_id": concept_id,
            "provider": "mock",
            "mode": "explain",
        },
    )
    assert sess_resp.status_code == 200
    session_id = sess_resp.json()["id"]

    msg_resp = client.post(
        f"/api/sessions/{session_id}/messages",
        json={"content": "Explain shared memory bank conflicts.", "provider": "mock"},
    )
    assert msg_resp.status_code == 200

    # Lab inline comment (user + agent reply) in polymorphic editor_comments
    comment_resp = client.post(
        "/api/comments",
        json={
            "context_type": "lab",
            "context_id": exercise_id,
            "file_path": "solution.py",
            "start_line": 4,
            "end_line": 6,
            "body": "Is this loop coalesced?",
            "ask_agent": True,
            "provider": "mock",
        },
    )
    assert comment_resp.status_code == 201
    assert len(
        client.get("/api/comments", params={"context_type": "lab", "context_id": exercise_id}).json()
    ) == 2

    # Topic reminder
    rem_resp = client.post(
        "/api/reminders",
        json={
            "topic_id": topic_id,
            "title": "CUDA Drill",
            "message": "Practice kernel profiling",
            "schedule_type": "daily",
            "time_of_day": "10:00",
        },
    )
    assert rem_resp.status_code == 201
    reminder_id = rem_resp.json()["id"]

    # 3. Delete the target topic
    del_resp = client.delete(f"/api/topics/{topic_id}")
    assert del_resp.status_code == 200
    body = del_resp.json()
    assert body["deleted"] is True
    assert isinstance(body["removed_workspace_dirs"], list)
    assert str(topic_ws_dir) in body["removed_workspace_dirs"]

    # 4. Verify disk cleanup
    assert not topic_ws_dir.exists()
    assert not exercise_ws.exists()
    assert sibling_ws.is_dir()

    # 5. Verify API state
    assert client.get(f"/api/topics/{topic_id}").status_code == 404
    assert client.delete(f"/api/topics/{topic_id}").status_code == 404
    assert client.get("/api/notes/search", params={"q": "UniqueCascadeToken9912"}).json() == []
    assert len(client.get("/api/notes/search", params={"q": "SiblingUniqueToken"}).json()) == 1
    assert (
        client.get("/api/comments", params={"context_type": "lab", "context_id": exercise_id}).json()
        == []
    )
    assert (
        len(
            client.get(
                "/api/comments",
                params={"context_type": "lab", "context_id": sibling_ex["id"]},
            ).json()
        )
        == 1
    )
    assert client.get("/api/reminders", params={"topic_id": topic_id}).json() == []
    all_rem_ids = [r["id"] for r in client.get("/api/reminders").json()]
    assert reminder_id not in all_rem_ids
    assert sibling_rem.json()["id"] in all_rem_ids

    # 6. Direct SQLite verification that all child tables cascaded cleanly
    with sqlite3.connect(str(db_path)) as conn:
        for table in (
            "modules",
            "concepts",
            "exercises",
            "misconceptions",
            "notes",
            "resources",
            "sessions",
            "reminders",
        ):
            count = conn.execute(
                f"SELECT COUNT(*) FROM {table} WHERE topic_id = ?",
                (topic_id,),
            ).fetchone()[0]
            assert count == 0, f"Expected 0 remaining rows in {table} for deleted topic"

        msg_count = conn.execute(
            "SELECT COUNT(*) FROM messages WHERE session_id = ?",
            (session_id,),
        ).fetchone()[0]
        assert msg_count == 0

        fts_count = conn.execute(
            "SELECT COUNT(*) FROM notes_fts WHERE topic_id = ?",
            (topic_id,),
        ).fetchone()[0]
        assert fts_count == 0

        comment_count = conn.execute(
            "SELECT COUNT(*) FROM editor_comments WHERE context_type = 'lab' AND context_id = ?",
            (exercise_id,),
        ).fetchone()[0]
        assert comment_count == 0


def test_delete_topic_never_removes_paths_outside_workspaces_dir(env: dict) -> None:
    client: TestClient = env["client"]
    tmp_path: Path = env["tmp_path"]
    db_path: Path = env["db_path"]
    ws_dir: Path = env["ws_dir"]

    topic = client.post(
        "/api/topics",
        json={
            "title": "Path Safety Check",
            "goal": "Ensure deletion containment rejects external paths",
            "provider": "mock",
            "generate_roadmap": True,
        },
    ).json()
    topic_id = topic["id"]
    topic_slug = topic["slug"]
    concept_a = topic["concepts"][0]["id"]
    concept_b = topic["concepts"][1]["id"]
    concept_c = topic["concepts"][2]["id"]

    # Scaffold three exercises so we can tamper their workspace_path values
    ex_outside = client.post(
        f"/api/concepts/{concept_a}/exercises/scaffold",
        json={"language": "python"},
    ).json()
    ex_root = client.post(
        f"/api/concepts/{concept_b}/exercises/scaffold",
        json={"language": "python"},
    ).json()
    ex_symlink = client.post(
        f"/api/concepts/{concept_c}/exercises/scaffold",
        json={"language": "python"},
    ).json()

    # Create protected directories outside WORKSPACES_DIR
    outside_dir = tmp_path / "protected_outside_dir"
    outside_dir.mkdir(parents=True, exist_ok=True)
    sentinel_file = outside_dir / "do_not_delete.txt"
    sentinel_file.write_text("precious user data", encoding="utf-8")

    symlink_target = tmp_path / "symlink_outside_target"
    symlink_target.mkdir(parents=True, exist_ok=True)
    symlink_sentinel = symlink_target / "also_keep.txt"
    symlink_sentinel.write_text("do not traverse symlinks", encoding="utf-8")

    symlink_inside_ws = ws_dir / "sneaky-escape-link"
    symlink_inside_ws.symlink_to(symlink_target, target_is_directory=True)

    # Point exercise rows at: (1) outside dir, (2) WORKSPACES_DIR root itself, (3) symlink escaping WORKSPACES_DIR
    with sqlite3.connect(str(db_path)) as conn:
        conn.execute(
            "UPDATE exercises SET workspace_path = ? WHERE id = ?",
            (str(outside_dir.resolve()), ex_outside["id"]),
        )
        conn.execute(
            "UPDATE exercises SET workspace_path = ? WHERE id = ?",
            (str(ws_dir.resolve()), ex_root["id"]),
        )
        conn.execute(
            "UPDATE exercises SET workspace_path = ? WHERE id = ?",
            (str(symlink_inside_ws), ex_symlink["id"]),
        )
        conn.commit()

    del_resp = client.delete(f"/api/topics/{topic_id}")
    assert del_resp.status_code == 200
    body = del_resp.json()
    assert body["deleted"] is True

    # Legitimate topic workspace directory inside WORKSPACES_DIR IS removed
    topic_ws_dir = (ws_dir / topic_slug).resolve()
    assert not topic_ws_dir.exists()
    assert str(topic_ws_dir) in body["removed_workspace_dirs"]

    # Protected external paths and WORKSPACES_DIR root MUST remain untouched
    assert outside_dir.is_dir()
    assert sentinel_file.read_text(encoding="utf-8") == "precious user data"
    assert symlink_target.is_dir()
    assert symlink_sentinel.read_text(encoding="utf-8") == "do not traverse symlinks"
    assert ws_dir.is_dir()
    assert str(outside_dir.resolve()) not in body["removed_workspace_dirs"]
    assert str(symlink_target.resolve()) not in body["removed_workspace_dirs"]
    assert str(ws_dir.resolve()) not in body["removed_workspace_dirs"]


def test_delete_topic_cleans_up_long_slug_workspace(env: dict) -> None:
    client: TestClient = env["client"]

    # Title longer than 48 chars so topics.slug (<=64) differs from WorkspaceManager's 48-char slug folder
    long_title = "Advanced Distributed Consensus Algorithms And Fault Tolerant Systems"
    topic = client.post(
        "/api/topics",
        json={
            "title": long_title,
            "goal": "Master Raft, Paxos, and Byzantine fault tolerance",
            "provider": "mock",
            "generate_roadmap": True,
        },
    ).json()
    assert len(topic["slug"]) > 48
    concept_id = topic["concepts"][0]["id"]

    ex = client.post(
        f"/api/concepts/{concept_id}/exercises/scaffold",
        json={"language": "python"},
    ).json()
    ex_ws = Path(ex["workspace_path"])
    topic_parent_ws = ex_ws.parent
    assert ex_ws.is_dir()
    assert topic_parent_ws.is_dir()

    del_resp = client.delete(f"/api/topics/{topic['id']}")
    assert del_resp.status_code == 200
    body = del_resp.json()
    assert body["deleted"] is True
    assert str(topic_parent_ws.resolve()) in body["removed_workspace_dirs"]
    assert not ex_ws.exists()
    assert not topic_parent_ws.exists()
