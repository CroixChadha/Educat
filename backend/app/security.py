"""Request guard for the local API: Host, Origin, and desktop-token checks.

The backend listens on 127.0.0.1, but any web page the user visits can still
try to reach it. This ASGI middleware runs before CORS and before every
WebSocket handler and rejects:

* requests whose ``Host`` header is not a loopback name (blocks DNS rebinding);
* requests whose ``Origin`` is not one of the app's own origins (blocks other
  websites, including cross-site WebSocket hijacking, which CORS cannot stop);
* requests from an opaque origin (``null`` / ``file://``) that do not carry the
  per-launch token. The Electron app loads ``index.html`` over ``file://``, so
  its requests arrive with an opaque origin; sandboxed iframes on any website
  send ``Origin: null`` too. Electron injects ``X-Harness-Token`` into every
  request it makes to the backend, so only the desktop shell passes.

Requests without an ``Origin`` header (curl, scripts, the health check) are
allowed: browsers attach ``Origin`` to every cross-origin request that could
read a response or change data.
"""

from __future__ import annotations

import hmac
import json
import os
from typing import Any, Awaitable, Callable

TOKEN_HEADER = "x-harness-token"

DEFAULT_ALLOWED_ORIGINS = (
    "http://localhost:5173",
    "http://127.0.0.1:5173",
)
OPAQUE_ORIGINS = ("null", "file://")
DEFAULT_ALLOWED_HOSTS = ("127.0.0.1", "localhost", "[::1]")

Scope = dict[str, Any]
Receive = Callable[[], Awaitable[dict[str, Any]]]
Send = Callable[[dict[str, Any]], Awaitable[None]]
ASGIApp = Callable[[Scope, Receive, Send], Awaitable[None]]


def _split_env(name: str) -> list[str]:
    raw = os.getenv(name, "")
    return [part.strip() for part in raw.split(",") if part.strip()]


def get_allowed_origins() -> list[str]:
    """Web origins allowed to call the API (exact match, no wildcards)."""
    extra = [o.rstrip("/") for o in _split_env("HARNESS_ALLOWED_ORIGINS")]
    return list(dict.fromkeys([*DEFAULT_ALLOWED_ORIGINS, *extra]))


def get_allowed_hosts() -> set[str]:
    return {h.lower() for h in (*DEFAULT_ALLOWED_HOSTS, *_split_env("HARNESS_ALLOWED_HOSTS"))}


def get_api_token() -> str:
    return os.getenv("HARNESS_API_TOKEN", "").strip()


def cors_allowed_origins() -> list[str]:
    """Origins CORS may echo back. Opaque origins are listed so the Electron
    file:// page can read responses; the guard below still requires the token."""
    return [*get_allowed_origins(), *OPAQUE_ORIGINS]


def _host_without_port(host_header: str) -> str:
    host = host_header.strip().lower()
    if host.startswith("["):  # IPv6 literal, e.g. [::1]:8420
        end = host.find("]")
        return host[: end + 1] if end != -1 else host
    return host.rsplit(":", 1)[0] if ":" in host else host


def check_request(headers: dict[str, str], *, is_preflight: bool) -> str | None:
    """Return a rejection reason, or None when the request may proceed."""
    host = headers.get("host")
    if host is None or _host_without_port(host) not in get_allowed_hosts():
        return "Host not allowed."

    origin = headers.get("origin")
    if origin is None:
        return None

    # Opaque origins are checked as sent: rstrip("/") would turn "file://" into "file:".
    if origin in OPAQUE_ORIGINS or origin.startswith("file://"):
        if is_preflight:
            # A preflight cannot carry the page's headers and does nothing by
            # itself; the real request that follows must present the token.
            return None
        expected = get_api_token()
        supplied = headers.get(TOKEN_HEADER, "")
        if expected and hmac.compare_digest(supplied.encode(), expected.encode()):
            return None
        return "Desktop token missing or invalid."

    if origin.rstrip("/") in get_allowed_origins():
        return None
    return "Origin not allowed."


class LocalRequestGuard:
    """Pure ASGI middleware so the same checks cover HTTP and WebSockets."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return

        headers = {
            k.decode("latin-1").lower(): v.decode("latin-1")
            for k, v in scope.get("headers", [])
        }
        is_preflight = (
            scope["type"] == "http"
            and scope.get("method") == "OPTIONS"
            and "access-control-request-method" in headers
        )
        reason = check_request(headers, is_preflight=is_preflight)
        if reason is None:
            await self.app(scope, receive, send)
            return

        if scope["type"] == "websocket":
            # Closing before accept makes the server answer the handshake with 403.
            await send({"type": "websocket.close", "code": 1008, "reason": reason})
            return

        status = 400 if reason == "Host not allowed." else 403
        body = json.dumps({"detail": reason}).encode()
        await send(
            {
                "type": "http.response.start",
                "status": status,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode()),
                ],
            }
        )
        await send({"type": "http.response.body", "body": body})
