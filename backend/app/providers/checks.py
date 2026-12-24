"""Is this model really usable? Sign-in checks for the command-line apps, and a test that has
any model say hello. "Installed" or "tunnel up" isn't enough to promise a learner it works."""

from __future__ import annotations

import asyncio
import re
import time

from app.models.schemas import ProviderSignIn, ProviderTestResponse
from app.providers.base import (
    AgentProvider,
    ProviderError,
    TurnContext,
    resolve_binary,
    subprocess_extra_kwargs,
)

HELLO_PROMPT = "Say hello to a new learner in one short, friendly sentence. Reply with only that sentence."
TEST_TIMEOUT_S = 90.0
_STATUS_TIMEOUT_S = 15.0

# From each app's own documentation. `status` exits with 0 only when signed in; Gemini has none.
CLI_APPS: dict[str, dict[str, list[str] | str]] = {
    "claude": {
        "status": ["auth", "status"],
        "install": "curl -fsSL https://claude.ai/install.sh | bash",
        "sign_in": "claude auth login",
    },
    "codex": {
        "status": ["login", "status"],
        "install": "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
        "sign_in": "codex login",
    },
    "gemini": {
        "install": "brew install gemini-cli",
        "sign_in": "gemini",
    },
}


async def check_sign_in(provider_id: str) -> ProviderSignIn:
    app = CLI_APPS[provider_id]
    binary = resolve_binary(provider_id)
    signed_in: bool | None = None
    if binary and "status" in app:
        proc = await asyncio.create_subprocess_exec(
            binary,
            *app["status"],
            stdin=asyncio.subprocess.DEVNULL,
            # The output names the account, so it is never read
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
            **subprocess_extra_kwargs(),
        )
        try:
            signed_in = await asyncio.wait_for(proc.wait(), _STATUS_TIMEOUT_S) == 0
        except asyncio.TimeoutError:
            proc.kill()
            await proc.wait()
    return ProviderSignIn(
        installed=binary is not None,
        signed_in=signed_in,
        install_command=str(app["install"]),
        sign_in_command=str(app["sign_in"]),
    )


_CAUSES: tuple[tuple[str, str], ...] = (
    ("no_model", r"model.{0,60}(not found|does not exist|not exist|unknown|invalid)|(unknown|invalid) model|HTTP 404"),
    ("limit", r"rate.?limit|usage limit|quota|insufficient|credit|billing|HTTP 402|HTTP 429|too many requests"),
    ("sign_in", r"not logged in|log ?in|sign ?in|logged out|unauthori[sz]ed|authenticat|api key|HTTP 40[13]|expired"),
    ("unreachable", r"connect|refused|unreachable|resolve|tunnel|network|timed? ?out|timeout"),
)


def find_cause(message: str, provider_id: str, *, rate_limited: bool = False) -> str:
    """Sort a provider's error text into something a learner can act on."""
    if rate_limited:
        return "limit"
    for cause, pattern in _CAUSES:
        if re.search(pattern, message, re.IGNORECASE):
            if cause == "sign_in" and provider_id.startswith("endpoint:"):
                return "bad_key"
            return cause
    return "other"


async def say_hello(provider: AgentProvider, timeout_s: float = TEST_TIMEOUT_S) -> ProviderTestResponse:
    started = time.perf_counter()

    def took() -> int:
        return int((time.perf_counter() - started) * 1000)

    ctx = TurnContext(prompt=HELLO_PROMPT, read_only=True, metadata={"task": "hello"})
    try:
        reply = (await asyncio.wait_for(provider.complete_turn(ctx), timeout_s)).strip()
    except asyncio.TimeoutError:
        return ProviderTestResponse(
            ok=False, latency_ms=took(), cause="slow", detail=f"No answer after {timeout_s:g} seconds."
        )
    except ProviderError as exc:
        return ProviderTestResponse(
            ok=False,
            latency_ms=took(),
            cause=find_cause(exc.message, provider.id, rate_limited=exc.rate_limited),
            detail=exc.message[:600],
        )
    if not reply:
        return ProviderTestResponse(
            ok=False, latency_ms=took(), cause="other", detail="The model sent back an empty reply."
        )
    return ProviderTestResponse(ok=True, reply=reply[:400], latency_ms=took())
