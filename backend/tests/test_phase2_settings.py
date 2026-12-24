from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import reset_runtime_paths, set_runtime_paths
from app.main import app
from app.providers.base import TurnContext
from app.providers.openai_compat import (
    OpenAICompatibleProvider,
    normalize_openai_base_url,
    set_http_transport,
)
from app.providers.registry import get_provider, get_task_provider_id
from app.providers.ssh_tunnels import (
    SSHTunnelManager,
    build_ssh_tunnel_argv,
    ssh_tunnel_manager,
)


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_path = tmp_path / "test_settings.db"
    ws_dir = tmp_path / "workspaces"
    exp_dir = tmp_path / "exports"
    monkeypatch.setenv("HARNESS_REMINDER_POLL_SECONDS", "300")
    monkeypatch.setenv("HARNESS_DEFAULT_PROVIDER", "mock")
    set_runtime_paths(db_path=db_path, workspaces_dir=ws_dir, exports_dir=exp_dir)
    try:
        with TestClient(app) as tc:
            yield tc
    finally:
        set_http_transport(None)
        reset_runtime_paths()


# ---------------------------------------------------------------------------
# 1. App Settings Persistence (Theme & Routing)
# ---------------------------------------------------------------------------


def test_app_settings_get_and_patch_persistence(client: TestClient) -> None:
    resp = client.get("/api/settings")
    assert resp.status_code == 200
    data = resp.json()
    assert data["theme"] is None
    assert data["routing"]["default_provider"] == "mock"
    assert data["routing"]["roadmap_provider"] is None
    assert data["db_path"].endswith("test_settings.db")
    assert data["version"] == "0.1.0"

    theme_payload = {
        "mode": "light",
        "preset": "claude-editorial",
        "font": "editorial-serif",
        "colors": {"bgCanvas": "#FAF9F5", "accent": "#C96442"},
    }
    patch_resp = client.patch(
        "/api/settings",
        json={
            "theme": theme_payload,
            "routing": {
                "default_provider": "mock",
                "roadmap_provider": "mock",
                "tutor_provider": "mock",
                "review_provider": None,
                "voice_provider": "mock",
            },
        },
    )
    assert patch_resp.status_code == 200
    updated = patch_resp.json()
    assert updated["theme"] == theme_payload
    assert updated["routing"]["roadmap_provider"] == "mock"
    assert updated["routing"]["voice_provider"] == "mock"
    assert updated["routing"]["review_provider"] is None

    # Verify persistence on subsequent GET
    reloaded = client.get("/api/settings").json()
    assert reloaded["theme"] == theme_payload
    assert reloaded["routing"]["tutor_provider"] == "mock"
    assert get_task_provider_id("tutor") == "mock"
    assert get_task_provider_id("tutor", explicit_provider="claude") == "claude"


# ---------------------------------------------------------------------------
# 2. Model Endpoints CRUD, Masked Keys & Dynamic Provider Registry
# ---------------------------------------------------------------------------


def test_model_endpoints_crud_masking_and_dynamic_providers(client: TestClient) -> None:
    secret_key = "sk-spark-super-secret-token-987654"
    create_resp = client.post(
        "/api/settings/endpoints",
        json={
            "name": "DGX Spark 1 — Qwen 2.5 Coder 32B",
            "base_url": "http://192.168.1.50:8000/v1",
            "api_key": secret_key,
            "model_id": "Qwen/Qwen2.5-Coder-32B-Instruct",
            "provider_type": "openai_compat",
            "temperature": 0.3,
            "max_tokens": 4096,
            "enabled": True,
        },
    )
    assert create_resp.status_code == 201
    ep = create_resp.json()
    endpoint_id = ep["id"]
    provider_id = ep["provider_id"]
    assert provider_id == f"endpoint:{endpoint_id}"
    assert ep["has_api_key"] is True
    assert secret_key not in json.dumps(ep)
    assert ep["api_key_preview"].startswith("sk-")
    assert ep["api_key_preview"].endswith("7654")
    assert "api_key" not in ep

    # Appears dynamically in /api/providers
    providers_resp = client.get("/api/providers")
    assert providers_resp.status_code == 200
    providers_data = providers_resp.json()
    dyn_entry = next((p for p in providers_data["providers"] if p["id"] == provider_id), None)
    assert dyn_entry is not None
    assert dyn_entry["name"] == "DGX Spark 1 — Qwen 2.5 Coder 32B"
    assert dyn_entry["available"] is True

    # Route default_provider to this dynamic endpoint
    route_resp = client.patch(
        "/api/settings",
        json={"routing": {"default_provider": provider_id, "roadmap_provider": provider_id}},
    )
    assert route_resp.status_code == 200
    assert client.get("/api/providers").json()["default_provider"] == provider_id
    assert get_task_provider_id("roadmap") == provider_id

    # PATCH without api_key preserves the stored secret
    patch_resp = client.patch(
        f"/api/settings/endpoints/{endpoint_id}",
        json={"name": "DGX Spark 1 — Updated", "temperature": 0.2},
    )
    assert patch_resp.status_code == 200
    patched = patch_resp.json()
    assert patched["name"] == "DGX Spark 1 — Updated"
    assert patched["temperature"] == 0.2
    assert patched["has_api_key"] is True
    assert patched["api_key_preview"] == ep["api_key_preview"]
    assert getattr(get_provider(provider_id), "api_key") == secret_key

    # PATCH disabling endpoint hides it from /api/providers but preserves the chosen ID
    disable_resp = client.patch(
        f"/api/settings/endpoints/{endpoint_id}",
        json={"enabled": False},
    )
    assert disable_resp.status_code == 200
    assert disable_resp.json()["enabled"] is False
    prov_after_disable = client.get("/api/providers").json()
    assert all(p["id"] != provider_id for p in prov_after_disable["providers"])
    assert prov_after_disable["default_provider"] == provider_id
    assert client.post("/api/topics", json={"title": "Test", "goal": "Learn"}).status_code == 503

    # Re-enable and verify list endpoint returns it cleanly without leaking key
    client.patch(f"/api/settings/endpoints/{endpoint_id}", json={"enabled": True})
    listed = client.get("/api/settings/endpoints").json()
    assert len(listed) == 1
    assert secret_key not in json.dumps(listed)

    # DELETE removes from DB and /api/providers
    del_resp = client.delete(f"/api/settings/endpoints/{endpoint_id}")
    assert del_resp.status_code == 200
    assert del_resp.json() == {"deleted": True}
    assert client.get("/api/settings/endpoints").json() == []
    assert all(p["id"] != provider_id for p in client.get("/api/providers").json()["providers"])


# ---------------------------------------------------------------------------
# 3. OpenAI-Compatible Provider SSE Streaming, /test & Real Tutor Turn
# ---------------------------------------------------------------------------


def test_normalize_openai_base_url() -> None:
    assert normalize_openai_base_url("http://192.168.1.50:8000") == "http://192.168.1.50:8000/v1"
    assert normalize_openai_base_url("http://192.168.1.50:8000/") == "http://192.168.1.50:8000/v1"
    assert normalize_openai_base_url("http://127.0.0.1:11434/v1/") == "http://127.0.0.1:11434/v1"
    assert (
        normalize_openai_base_url("https://spark.tailnet.ts.net/v1/chat/completions")
        == "https://spark.tailnet.ts.net/v1"
    )
    assert (
        normalize_openai_base_url("https://generativelanguage.googleapis.com/v1beta/openai/")
        == "https://generativelanguage.googleapis.com/v1beta/openai"
    )


def test_openai_endpoint_test_and_tutor_turn_streaming_with_mock_transport(
    client: TestClient,
) -> None:
    captured_requests: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        auth = request.headers.get("authorization", "")
        if request.method == "GET" and request.url.path == "/v1/models":
            captured_requests.append({"path": request.url.path, "auth": auth})
            return httpx.Response(
                200,
                json={
                    "object": "list",
                    "data": [
                        {"id": "qwen2.5-coder:32b"},
                        {"id": "llama3.3:70b"},
                    ],
                },
            )
        if request.method == "POST" and request.url.path == "/v1/chat/completions":
            body = json.loads(request.content.decode("utf-8"))
            captured_requests.append({"path": request.url.path, "auth": auth, "body": body})
            sse_payload = (
                'data: {"id":"cmpl-1","choices":[{"delta":{"role":"assistant","content":"Coalesced "}}]}\n\n'
                'data: {"id":"cmpl-1","choices":[{"delta":{"content":"memory access aligns warp loads."}}]}\n\n'
                "data: [DONE]\n\n"
            )
            return httpx.Response(
                200,
                headers={"content-type": "text/event-stream"},
                content=sse_payload.encode("utf-8"),
            )
        return httpx.Response(404, json={"error": "not found"})

    set_http_transport(httpx.MockTransport(handler))

    # 1. Ad-hoc test endpoint (/api/settings/endpoints/test BEFORE /{endpoint_id})
    adhoc_resp = client.post(
        "/api/settings/endpoints/test",
        json={
            "base_url": "http://spark.local:8000",
            "api_key": "sk-test-token-123456",
        },
    )
    assert adhoc_resp.status_code == 200
    adhoc_data = adhoc_resp.json()
    assert adhoc_data["ok"] is True
    assert adhoc_data["models"] == ["qwen2.5-coder:32b", "llama3.3:70b"]
    assert adhoc_data["latency_ms"] >= 0
    assert captured_requests[-1]["auth"] == "Bearer sk-test-token-123456"

    # 2. Save endpoint and test by ID
    ep = client.post(
        "/api/settings/endpoints",
        json={
            "name": "Local Spark vLLM",
            "base_url": "http://spark.local:8000/v1",
            "api_key": "sk-spark-key-555555",
            "model_id": "qwen2.5-coder:32b",
            "temperature": 0.3,
            "max_tokens": 512,
        },
    ).json()
    provider_id = ep["provider_id"]

    saved_test = client.post(f"/api/settings/endpoints/{ep['id']}/test")
    assert saved_test.status_code == 200
    assert saved_test.json()["ok"] is True
    assert "qwen2.5-coder:32b" in saved_test.json()["models"]

    # 3. Stream a real tutor turn through POST /api/sessions/{id}/messages
    topic = client.post(
        "/api/topics",
        json={
            "title": "GPU Memory Hierarchy",
            "goal": "Understand global vs shared memory coalescing",
            "provider": "mock",
            "generate_roadmap": True,
        },
    ).json()
    session = client.post(
        "/api/sessions",
        json={
            "topic_id": topic["id"],
            "concept_id": topic["concepts"][0]["id"],
            "provider": "mock",
            "mode": "explain",
        },
    ).json()

    turn_resp = client.post(
        f"/api/sessions/{session['id']}/messages",
        json={
            "content": "Why does warp memory coalescing matter?",
            "provider": provider_id,
            "mode": "explain",
        },
    )
    assert turn_resp.status_code == 200
    turn = turn_resp.json()
    assert turn["handoff_occurred"] is True
    assert turn["from_provider"] == "mock"
    assert turn["to_provider"] == provider_id
    assert turn["assistant_message"]["provider"] == provider_id
    assert (
        turn["assistant_message"]["content"]
        == "Coalesced memory access aligns warp loads."
    )

    chat_req = next(r for r in captured_requests if r["path"] == "/v1/chat/completions")
    assert chat_req["auth"] == "Bearer sk-spark-key-555555"
    assert chat_req["body"]["model"] == "qwen2.5-coder:32b"
    assert chat_req["body"]["stream"] is True
    assert chat_req["body"]["messages"][0]["role"] == "system"
    assert chat_req["body"]["messages"][-1]["role"] == "user"


@pytest.mark.asyncio
async def test_openai_provider_non_streaming_json_ollama_fallback_and_rate_limit() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/v1/models":
            return httpx.Response(404, text="not found")
        if request.url.path == "/api/tags":
            return httpx.Response(
                200,
                json={"models": [{"name": "deepseek-r1:32b"}, {"name": "qwen2.5:14b"}]},
            )
        if request.url.path == "/v1/chat/completions":
            body = json.loads(request.content.decode("utf-8"))
            if "trigger-429" in body["messages"][-1]["content"]:
                return httpx.Response(429, json={"error": {"message": "Rate limit exceeded"}})
            return httpx.Response(
                200,
                headers={"content-type": "application/json"},
                json={
                    "choices": [
                        {"message": {"role": "assistant", "content": "Non-streamed answer."}}
                    ]
                },
            )
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    from app.providers.openai_compat import test_openai_endpoint

    probe = await test_openai_endpoint("http://localhost:11434/v1", transport=transport)
    assert probe.ok is True
    assert probe.models == ["deepseek-r1:32b", "qwen2.5:14b"]

    provider = OpenAICompatibleProvider(
        endpoint_id="ep-nonstream",
        name="Ollama Test",
        base_url="http://localhost:11434/v1",
        model_id="deepseek-r1:32b",
        transport=transport,
    )
    reply = await provider.complete_turn(
        TurnContext(prompt="Explain locks", system_prompt="Be concise.", read_only=True)
    )
    assert reply == "Non-streamed answer."

    events = [
        ev
        async for ev in provider.stream_turn(
            TurnContext(prompt="trigger-429", system_prompt="Be concise.")
        )
    ]
    err_ev = next(ev for ev in events if ev.type == "error")
    assert err_ev.rate_limited is True


# ---------------------------------------------------------------------------
# 4. SSH Tunnel CRUD, POSIX Argv Validation & Safe Cleanup
# ---------------------------------------------------------------------------


def test_build_ssh_tunnel_argv_posix_flags_and_injection_guard() -> None:
    argv = build_ssh_tunnel_argv(
        {
            "ssh_host": "spark1.internal",
            "ssh_port": 2222,
            "ssh_user": "alex",
            "identity_file": "~/.ssh/id_ed25519",
            "proxy_jump": "bastion@jump.example.com",
            "remote_host": "127.0.0.1",
            "remote_port": 8000,
            "local_port": 18001,
        },
        ssh_bin="/usr/bin/ssh",
    )
    assert argv == [
        "/usr/bin/ssh",
        "-N",
        "-T",
        "-o",
        "ExitOnForwardFailure=yes",
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=30",
        "-o",
        "ServerAliveInterval=30",
        "-o",
        "ServerAliveCountMax=3",
        "-o",
        "StrictHostKeyChecking=accept-new",
        "-p",
        "2222",
        "-L",
        "127.0.0.1:18001:127.0.0.1:8000",
        "-i",
        str(Path("~/.ssh/id_ed25519").expanduser()),
        "-J",
        "bastion@jump.example.com",
        "alex@spark1.internal",
    ]

    # ~/.ssh/config alias (no ssh_user, no identity_file, no proxy_jump)
    alias_argv = build_ssh_tunnel_argv(
        {
            "ssh_host": "dgx-spark-1",
            "ssh_port": 22,
            "ssh_user": "",
            "identity_file": "",
            "proxy_jump": "",
            "remote_host": "127.0.0.1",
            "remote_port": 8000,
            "local_port": 18002,
        },
        ssh_bin="/usr/bin/ssh",
    )
    assert alias_argv[-1] == "dgx-spark-1"
    assert "-i" not in alias_argv
    assert "-J" not in alias_argv

    # Argument-injection attempts must be rejected
    with pytest.raises(ValueError, match="ssh_host"):
        build_ssh_tunnel_argv(
            {
                "ssh_host": "-oProxyCommand=id",
                "remote_port": 8000,
                "local_port": 18001,
            }
        )

    with pytest.raises(ValueError, match="proxy_jump"):
        build_ssh_tunnel_argv(
            {
                "ssh_host": "spark1.local",
                "proxy_jump": "-oPermitLocalCommand=yes",
                "remote_port": 8000,
                "local_port": 18001,
            }
        )

    with pytest.raises(ValueError, match="local_port"):
        build_ssh_tunnel_argv(
            {
                "ssh_host": "spark1.local",
                "remote_port": 8000,
                "local_port": 70000,
            }
        )


def test_ssh_tunnel_crud_and_api_injection_rejection(client: TestClient) -> None:
    # Reject flag-injected ssh_host via API
    bad_resp = client.post(
        "/api/settings/tunnels",
        json={
            "name": "Malicious Tunnel",
            "ssh_host": "-oProxyCommand=touch /tmp/pwn",
            "remote_port": 8000,
            "local_port": 18001,
        },
    )
    assert bad_resp.status_code == 400

    # Create valid tunnel
    create_resp = client.post(
        "/api/settings/tunnels",
        json={
            "name": "DGX Spark 1 Tunnel",
            "ssh_host": "spark1.tailnet.ts.net",
            "ssh_port": 22,
            "ssh_user": "nvidia",
            "identity_file": "~/.ssh/id_ed25519",
            "proxy_jump": "",
            "remote_host": "127.0.0.1",
            "remote_port": 8000,
            "local_port": 18001,
            "auto_connect": False,
        },
    )
    assert create_resp.status_code == 201
    tunnel = create_resp.json()
    tunnel_id = tunnel["id"]
    assert tunnel["status"] == "disconnected"
    assert tunnel["pid"] is None
    assert tunnel["local_url"] == "http://127.0.0.1:18001/v1"

    # Link a model endpoint to this disconnected tunnel -> unavailable until connected
    ep = client.post(
        "/api/settings/endpoints",
        json={
            "name": "Spark Tunneled Model",
            "base_url": tunnel["local_url"],
            "model_id": "Qwen/Qwen2.5-Coder-32B",
            "tunnel_id": tunnel_id,
        },
    ).json()
    providers = client.get("/api/providers").json()["providers"]
    ep_info = next(p for p in providers if p["id"] == ep["provider_id"])
    assert ep_info["available"] is False
    assert "disconnected" in ep_info["notes"].lower()

    # Update tunnel
    patch_resp = client.patch(
        f"/api/settings/tunnels/{tunnel_id}",
        json={"name": "DGX Spark 1 — Updated", "local_port": 18011, "auto_connect": True},
    )
    assert patch_resp.status_code == 200
    patched = patch_resp.json()
    assert patched["name"] == "DGX Spark 1 — Updated"
    assert patched["local_port"] == 18011
    assert patched["local_url"] == "http://127.0.0.1:18011/v1"
    assert patched["auto_connect"] is True

    # Stop on disconnected tunnel is safe and idempotent
    stop_resp = client.post(f"/api/settings/tunnels/{tunnel_id}/stop")
    assert stop_resp.status_code == 200
    assert stop_resp.json()["status"] == "disconnected"

    # Delete tunnel cleans up and sets model_endpoints.tunnel_id -> NULL
    del_resp = client.delete(f"/api/settings/tunnels/{tunnel_id}")
    assert del_resp.status_code == 200
    assert del_resp.json() == {"deleted": True}
    assert client.get("/api/settings/tunnels").json() == []

    endpoints_after = client.get("/api/settings/endpoints").json()
    assert endpoints_after[0]["tunnel_id"] is None


@pytest.mark.asyncio
async def test_ssh_tunnel_manager_stop_all_safe() -> None:
    mgr = SSHTunnelManager()
    assert mgr.get_runtime_state("nonexistent") == {
        "status": "disconnected",
        "pid": None,
        "last_error": None,
    }
    await mgr.stop_all()
    await ssh_tunnel_manager.stop_all()


def test_task_model_routing_applied_for_topics_and_sessions(client: TestClient) -> None:
    ep_roadmap = client.post(
        "/api/settings/endpoints",
        json={
            "name": "Spark Roadmap Model",
            "base_url": "http://127.0.0.1:18101/v1",
            "model_id": "qwen2.5-coder:32b",
            "provider_type": "vllm",
        },
    ).json()
    ep_tutor = client.post(
        "/api/settings/endpoints",
        json={
            "name": "Spark Tutor Model",
            "base_url": "http://127.0.0.1:18102/v1",
            "model_id": "llama3.3:70b",
            "provider_type": "ollama",
        },
    ).json()

    # Configure per-task routing overrides
    patch = client.patch(
        "/api/settings",
        json={
            "routing": {
                "default_provider": "mock",
                "roadmap_provider": ep_roadmap["provider_id"],
                "tutor_provider": ep_tutor["provider_id"],
            }
        },
    )
    assert patch.status_code == 200

    # Creating a topic without explicit provider inherits roadmap_provider
    topic_resp = client.post(
        "/api/topics",
        json={
            "title": "CUDA Memory Hierarchy",
            "goal": "Understand shared memory bank conflicts and warp coalescing.",
            "generate_roadmap": False,
        },
    )
    assert topic_resp.status_code == 201
    topic = topic_resp.json()
    assert topic["provider"] == ep_roadmap["provider_id"]

    # Creating a session without explicit provider inherits tutor_provider
    sess_resp = client.post("/api/sessions", json={"topic_id": topic["id"]})
    assert sess_resp.status_code == 200
    assert sess_resp.json()["provider"] == ep_tutor["provider_id"]
