"""What first-time setup relies on: keys in the Keychain, sign-in checks, a real model test,
and reminders on the learner's own clock."""
from __future__ import annotations

import asyncio
import os
import subprocess
import time
from datetime import datetime, timezone
from typing import Iterator

import httpx
import pytest
from fastapi.testclient import TestClient

from app import keychain
from app.db.database import open_db
from app.main import app
from app.providers import checks, registry
from app.providers.base import AgentProvider, ProviderError, StreamEvent
from app.providers.openai_compat import set_http_transport
from app.reminders.scheduler import compute_next_run_at, correct_saved_run_times

KEY = "sk-test-secret-abcdef-7654"


@pytest.fixture()
def client(tmp_path, monkeypatch) -> Iterator[TestClient]:
    monkeypatch.setenv("HARNESS_DB_PATH", str(tmp_path / "setup.db"))
    with TestClient(app) as test_client:
        yield test_client
    set_http_transport(None)


@pytest.fixture()
def fake_keychain(monkeypatch) -> dict[str, str]:
    """Stands in for the `security` tool, and fails if a key is ever put in its arguments."""
    items: dict[str, str] = {}

    def run(args, input=None, **_):
        assert KEY not in " ".join(args) and KEY.encode().hex() not in " ".join(args)
        out, code = "", 0
        if args[1] == "-i":
            words = input.split('"')
            items[words[1]] = bytes.fromhex(input.split("-X ")[1].strip()).decode()
        else:
            account = args[args.index("-a") + 1]
            if account not in items:
                code = 44
            elif args[1] == "find-generic-password":
                out = items[account] + "\n"
            else:
                del items[account]
        return subprocess.CompletedProcess(args, code, out, "")

    monkeypatch.setattr(keychain, "uses_keychain", lambda: True)
    monkeypatch.setattr(keychain.subprocess, "run", run)
    monkeypatch.setattr(keychain, "_cache", {})
    return items


def _endpoint(client: TestClient, **extra) -> dict:
    body = {"name": "Cloud", "base_url": "https://models.example/v1", "model_id": "m", **extra}
    return client.post("/api/settings/endpoints", json=body).json()


async def _stored_key(endpoint_id: str) -> str:
    async with open_db() as db:
        cur = await db.execute("SELECT api_key FROM model_endpoints WHERE id = ?", (endpoint_id,))
        return (await cur.fetchone())["api_key"]


# ------------------------------------------------------------------ API keys


def test_key_lives_in_the_keychain_not_the_database(client, fake_keychain, tmp_path) -> None:
    seen: list[str] = []

    def answer(request: httpx.Request) -> httpx.Response:
        seen.append(request.headers.get("authorization", ""))
        return httpx.Response(200, json={"choices": [{"message": {"content": "Hello!"}}]})

    set_http_transport(httpx.MockTransport(answer))
    ep = _endpoint(client, api_key=KEY)
    assert ep["has_api_key"] and ep["api_key_preview"] == "sk-••••7654"
    assert fake_keychain == {ep["id"]: KEY}
    assert KEY not in asyncio.run(_stored_key(ep["id"]))
    assert not any(KEY.encode() in f.read_bytes() for f in tmp_path.iterdir() if f.is_file())
    assert client.get("/api/settings").json()["key_storage"] == "keychain"

    # The real key still reaches the service, and nothing that comes back contains it
    result = client.post(f"/api/providers/{ep['provider_id']}/test")
    assert result.json()["ok"] is True and result.json()["reply"] == "Hello!"
    assert seen == [f"Bearer {KEY}"]
    assert KEY not in result.text + client.get("/api/settings/endpoints").text

    client.patch(f"/api/settings/endpoints/{ep['id']}", json={"name": "Renamed"})
    assert fake_keychain == {ep["id"]: KEY}
    client.delete(f"/api/settings/endpoints/{ep['id']}")
    assert fake_keychain == {}


def test_a_missing_keychain_item_says_what_to_do(client, fake_keychain) -> None:
    ep = _endpoint(client, api_key=KEY)
    fake_keychain.clear()
    keychain._cache.clear()
    result = client.post(f"/api/providers/{ep['provider_id']}/test").json()
    assert result["ok"] is False
    assert "Add the key again in Settings" in result["detail"]


def test_a_failed_save_is_an_error_and_saves_nothing(client, fake_keychain, monkeypatch) -> None:
    def refuse(args, **_):
        return subprocess.CompletedProcess(args, 1, "", "denied")

    monkeypatch.setattr(keychain.subprocess, "run", refuse)
    body = {"name": "Cloud", "base_url": "https://models.example/v1", "model_id": "m", "api_key": KEY}
    assert client.post("/api/settings/endpoints", json=body).status_code == 503
    assert client.get("/api/settings/endpoints").json() == []


def test_old_keys_move_only_after_reading_back(client, fake_keychain, monkeypatch) -> None:
    ep = _endpoint(client)

    async def put_old_key() -> int:
        async with open_db() as db:
            await db.execute("UPDATE model_endpoints SET api_key = ? WHERE id = ?", (KEY, ep["id"]))
            await db.commit()
            return await keychain.move_keys_out_of_database(db)

    # The Keychain refuses: the key must stay where it is
    working = keychain.subprocess.run
    monkeypatch.setattr(
        keychain.subprocess, "run", lambda args, **_: subprocess.CompletedProcess(args, 1, "", "")
    )
    assert asyncio.run(put_old_key()) == 0
    assert asyncio.run(_stored_key(ep["id"])) == KEY

    monkeypatch.setattr(keychain.subprocess, "run", working)
    assert asyncio.run(put_old_key()) == 1
    assert fake_keychain == {ep["id"]: KEY}
    assert keychain.is_reference(asyncio.run(_stored_key(ep["id"])))

    async def again() -> int:
        async with open_db() as db:
            return await keychain.move_keys_out_of_database(db)

    assert asyncio.run(again()) == 0


@pytest.mark.skipif(os.environ.get("EDUCAT_TEST_REAL_KEYCHAIN") != "1", reason="uses the real Keychain")
def test_the_real_keychain(monkeypatch) -> None:
    monkeypatch.setenv("HARNESS_KEYCHAIN", "1")
    account = "educat-test-item"
    try:
        for key in (KEY, 'odd "quoted" $key\\ 1'):
            stored = keychain.store(account, key)
            keychain._cache.clear()
            assert key not in stored and keychain.reveal(account, stored) == key
    finally:
        keychain.forget(account)
    with pytest.raises(keychain.KeychainError):
        keychain.reveal(account, "keychain:x")


# ------------------------------------------------------- sign-in and hello


@pytest.mark.parametrize(("exit_code", "signed_in"), [(0, True), (1, False)])
def test_sign_in_check(client, tmp_path, monkeypatch, exit_code, signed_in) -> None:
    fake = tmp_path / "claude"
    fake.write_text(f"#!/bin/sh\necho someone@example.com\nexit {exit_code}\n")
    fake.chmod(0o755)
    monkeypatch.setattr(checks, "resolve_binary", lambda name: str(fake))
    result = client.get("/api/providers/claude/sign-in")
    assert result.json()["installed"] is True and result.json()["signed_in"] is signed_in
    assert "someone@example.com" not in result.text


def test_sign_in_when_not_installed_or_unknown(client, monkeypatch) -> None:
    monkeypatch.setattr(checks, "resolve_binary", lambda name: None)
    result = client.get("/api/providers/codex/sign-in").json()
    assert result["installed"] is False and result["signed_in"] is None
    assert result["install_command"] and result["sign_in_command"] == "codex login"
    assert client.get("/api/providers/mock/sign-in").status_code == 404


class _Broken(AgentProvider):
    id = "claude"
    name = "Broken"

    def __init__(self, message: str, rate_limited: bool = False) -> None:
        self.error = ProviderError(message, rate_limited=rate_limited)

    async def stream_turn(self, ctx):
        raise self.error
        yield StreamEvent(type="complete")


@pytest.mark.parametrize(
    ("provider_id", "message", "cause"),
    [
        ("claude", "Invalid API key · Please run /login", "sign_in"),
        ("codex", "Not logged in", "sign_in"),
        ("endpoint:x", "Endpoint HTTP 401: Unauthorized", "bad_key"),
        ("endpoint:x", "Endpoint HTTP 404: model 'nope' not found", "no_model"),
        ("endpoint:x", "The model `nope` does not exist", "no_model"),
        ("endpoint:x", "Endpoint HTTP 402: Insufficient credits", "limit"),
        ("endpoint:x", "ConnectError reaching http://127.0.0.1:9/v1: refused", "unreachable"),
        ("endpoint:x", "SSH tunnel for 'Box' is error. Connect the tunnel in Settings first.", "unreachable"),
        ("claude", "Segmentation fault", "other"),
    ],
)
def test_causes(provider_id, message, cause) -> None:
    provider = _Broken(message)
    provider.id = provider_id
    result = asyncio.run(checks.say_hello(provider))
    assert (result.ok, result.cause, result.detail) == (False, cause, message)


def test_rate_limits_and_slow_models() -> None:
    assert asyncio.run(checks.say_hello(_Broken("overloaded", rate_limited=True))).cause == "limit"

    class Slow(_Broken):
        async def stream_turn(self, ctx):
            await asyncio.sleep(5)
            yield StreamEvent(type="complete")

    assert asyncio.run(checks.say_hello(Slow(""), timeout_s=0.05)).cause == "slow"


def test_an_unavailable_model_is_never_swapped(client, monkeypatch) -> None:
    monkeypatch.setattr(registry._PROVIDERS["claude"], "is_available", lambda: False, raising=False)
    assert client.post("/api/providers/claude/test").status_code == 503


# --------------------------------------------------------------- reminders


@pytest.fixture()
def chicago(monkeypatch) -> Iterator[None]:
    monkeypatch.setenv("TZ", "America/Chicago")
    time.tzset()
    yield
    monkeypatch.undo()
    time.tzset()


def _utc(*args: int) -> datetime:
    return datetime(*args, tzinfo=timezone.utc)


def test_reminders_use_the_learners_clock(chicago) -> None:
    # 18:00 on Wednesday December 23 in Chicago (UTC-6)
    now = _utc(2026, 12, 24, 0, 0)
    assert compute_next_run_at("daily", time_of_day="19:00", now=now) == "2026-12-24T01:00:00Z"
    assert compute_next_run_at("daily", time_of_day="17:00", now=now) == "2026-12-24T23:00:00Z"
    # Still Wednesday there, although it is already Thursday in UTC
    assert compute_next_run_at("weekly", time_of_day="23:30", days_of_week=[3], now=now) == "2026-12-24T05:30:00Z"
    assert compute_next_run_at("weekly", time_of_day="09:00", days_of_week=[3], now=now) == "2026-12-30T15:00:00Z"


def test_reminders_stay_put_when_the_clocks_change(chicago) -> None:
    # Clocks go forward on Sunday March 8 2026, and back on Sunday November 1
    assert compute_next_run_at("daily", time_of_day="19:00", now=_utc(2026, 3, 8, 2, 0)) == "2026-03-09T00:00:00Z"
    assert compute_next_run_at("daily", time_of_day="19:00", now=_utc(2026, 11, 1, 1, 0)) == "2026-11-02T01:00:00Z"


def test_saved_reminders_are_corrected_once(client, chicago) -> None:
    now = _utc(2026, 12, 24, 0, 0)
    ids = [
        client.post("/api/reminders", json={"title": t, "schedule_type": k, "time_of_day": "19:00",
                                            "days_of_week": [1, 3, 5], "next_run_at": at}).json()["id"]
        for t, k, at in (
            ("wrong", "daily", "2026-12-24T19:00:00Z"),
            ("already due", "daily", "2026-12-23T19:00:00Z"),
            ("once", "once", "2026-12-25T19:00:00Z"),
        )
    ]

    async def correct() -> int:
        async with open_db() as db:
            return await correct_saved_run_times(db, now=now)

    assert asyncio.run(correct()) == 1
    times = [client.get(f"/api/reminders/{i}").json()["next_run_at"] for i in ids]
    assert times == ["2026-12-24T01:00:00Z", "2026-12-23T19:00:00Z", "2026-12-25T19:00:00Z"]
    assert asyncio.run(correct()) == 0
