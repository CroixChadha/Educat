from __future__ import annotations

import json
import time
from typing import Any, AsyncIterator
from urllib.parse import urlparse

import httpx

from app import keychain
from app.models.schemas import ModelEndpointTestResponse
from app.providers.base import AgentProvider, StreamEvent, TurnContext, detect_rate_limit
from app.providers.ssh_tunnels import ssh_tunnel_manager

_DEFAULT_TRANSPORT: httpx.AsyncBaseTransport | None = None
_STREAM_READ_TIMEOUT_S = 600.0


def set_http_transport(transport: httpx.AsyncBaseTransport | None) -> None:
    """Override the httpx async transport (primarily for zero-network unit tests)."""
    global _DEFAULT_TRANSPORT
    _DEFAULT_TRANSPORT = transport


def _build_async_client(
    *,
    timeout: httpx.Timeout | float,
    transport: httpx.AsyncBaseTransport | None = None,
) -> httpx.AsyncClient:
    chosen = transport if transport is not None else _DEFAULT_TRANSPORT
    kwargs: dict[str, Any] = {"timeout": timeout}
    if chosen is not None:
        kwargs["transport"] = chosen
    return httpx.AsyncClient(**kwargs)


def normalize_openai_base_url(base_url: str) -> str:
    """Normalize an OpenAI-compatible endpoint base URL cleanly.

    - Strips trailing slashes and any accidental `/chat/completions` suffix.
    - Prepends `http://` if no scheme was provided.
    - Appends `/v1` only when the URL has no path (e.g. `http://host:8000` -> `http://host:8000/v1`),
      preserving explicit paths such as `/v1`, `/v1beta`, `/v1beta/openai`, or custom reverse-proxy paths.
    """
    cleaned = (base_url or "").strip().rstrip("/")
    if not cleaned:
        raise ValueError("base_url must not be empty.")
    if "://" not in cleaned:
        cleaned = f"http://{cleaned}"
    if cleaned.endswith("/chat/completions"):
        cleaned = cleaned[: -len("/chat/completions")].rstrip("/")

    parsed = urlparse(cleaned)
    if not parsed.netloc:
        raise ValueError(f"Invalid base_url: {base_url!r}")

    if parsed.path in ("", "/"):
        return f"{cleaned}/v1"
    return cleaned


def _extract_model_ids(payload: Any) -> list[str]:
    if not isinstance(payload, dict):
        return []
    models: list[str] = []
    if isinstance(payload.get("data"), list):
        for item in payload["data"]:
            if isinstance(item, dict) and item.get("id"):
                models.append(str(item["id"]))
            elif isinstance(item, str) and item.strip():
                models.append(item.strip())
    elif isinstance(payload.get("models"), list):
        for item in payload["models"]:
            if isinstance(item, dict):
                candidate = item.get("name") or item.get("id") or item.get("model")
                if candidate:
                    models.append(str(candidate))
            elif isinstance(item, str) and item.strip():
                models.append(item.strip())
    # Deduplicate while preserving order
    seen: set[str] = set()
    unique: list[str] = []
    for mid in models:
        if mid not in seen:
            seen.add(mid)
            unique.append(mid)
    return unique


def _format_http_error(exc: Exception, url: str, timeout_s: float | None = None) -> str:
    """Build a clear, never-empty diagnostic message for httpx / network exceptions."""
    exc_name = type(exc).__name__
    raw = str(exc).strip()
    cause = str(exc.__cause__).strip() if exc.__cause__ else ""
    detail = raw or cause

    if isinstance(exc, httpx.ConnectTimeout):
        sec = f"{timeout_s:g}s" if timeout_s is not None else "timeout"
        return (
            f"ConnectTimeout ({sec}) reaching {url} — host did not respond. "
            "Check IP/Tailscale address (100.x.y.z), port, firewall, or that the server binds 0.0.0.0."
        )
    if isinstance(exc, httpx.ReadTimeout):
        sec = f"{timeout_s:g}s" if timeout_s is not None else "timeout"
        return (
            f"ReadTimeout ({sec}) waiting for a response from {url} — "
            "TCP connected, but the server did not reply in time (model may still be loading)."
        )
    if isinstance(exc, httpx.ConnectError):
        base = f"ConnectError reaching {url}"
        if detail:
            return f"{base}: {detail}"
        return f"{base} — connection refused or network unreachable."
    if detail:
        return f"{exc_name} ({url}): {detail}"
    return f"{exc_name} reaching {url}"


async def test_openai_endpoint(
    base_url: str,
    api_key: str = "",
    timeout: float = 8.0,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
) -> ModelEndpointTestResponse:
    """Probe an OpenAI-compatible server via GET /models (with Ollama /api/tags fallback)."""
    started = time.perf_counter()
    try:
        normalized = normalize_openai_base_url(base_url)
    except ValueError as exc:
        return ModelEndpointTestResponse(
            ok=False,
            latency_ms=0,
            models=[],
            error=str(exc),
        )

    headers: dict[str, str] = {"Accept": "application/json"}
    token = (api_key or "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"

    models_url = f"{normalized}/models"
    try:
        async with _build_async_client(timeout=timeout, transport=transport) as client:
            resp = await client.get(models_url, headers=headers)
            if resp.status_code == 200:
                latency_ms = max(0, int((time.perf_counter() - started) * 1000))
                try:
                    data = resp.json()
                except ValueError as exc:
                    return ModelEndpointTestResponse(
                        ok=False,
                        latency_ms=latency_ms,
                        models=[],
                        error=f"Invalid JSON from {models_url}: {exc}",
                    )
                return ModelEndpointTestResponse(
                    ok=True,
                    latency_ms=latency_ms,
                    models=_extract_model_ids(data),
                    error=None,
                )

            if resp.status_code == 404:
                parsed = urlparse(normalized)
                ollama_url = f"{parsed.scheme}://{parsed.netloc}/api/tags"
                ollama_resp = await client.get(ollama_url, headers=headers)
                latency_ms = max(0, int((time.perf_counter() - started) * 1000))
                if ollama_resp.status_code == 200:
                    try:
                        ollama_data = ollama_resp.json()
                    except ValueError:
                        ollama_data = {}
                    return ModelEndpointTestResponse(
                        ok=True,
                        latency_ms=latency_ms,
                        models=_extract_model_ids(ollama_data),
                        error=None,
                    )

            latency_ms = max(0, int((time.perf_counter() - started) * 1000))
            snippet = (resp.text or "").strip()[:300]
            return ModelEndpointTestResponse(
                ok=False,
                latency_ms=latency_ms,
                models=[],
                error=f"HTTP {resp.status_code} from {models_url}"
                + (f": {snippet}" if snippet else ""),
            )
    except httpx.HTTPError as exc:
        latency_ms = max(0, int((time.perf_counter() - started) * 1000))
        return ModelEndpointTestResponse(
            ok=False,
            latency_ms=latency_ms,
            models=[],
            error=_format_http_error(exc, models_url, timeout),
        )
    except Exception as exc:
        latency_ms = max(0, int((time.perf_counter() - started) * 1000))
        return ModelEndpointTestResponse(
            ok=False,
            latency_ms=latency_ms,
            models=[],
            error=_format_http_error(exc, models_url, timeout),
        )


def _finish_reason(payload: Any) -> str:
    choices = payload.get("choices") if isinstance(payload, dict) else None
    first = choices[0] if isinstance(choices, list) and choices else None
    return str(first.get("finish_reason") or "") if isinstance(first, dict) else ""


def _extract_non_stream_text(payload: Any) -> str:
    if not isinstance(payload, dict):
        return ""
    choices = payload.get("choices")
    if isinstance(choices, list) and choices:
        first = choices[0]
        if isinstance(first, dict):
            msg = first.get("message")
            if isinstance(msg, dict) and isinstance(msg.get("content"), str):
                return msg["content"]
            delta = first.get("delta")
            if isinstance(delta, dict) and isinstance(delta.get("content"), str):
                return delta["content"]
            if isinstance(first.get("text"), str):
                return first["text"]
    msg = payload.get("message")
    if isinstance(msg, dict) and isinstance(msg.get("content"), str):
        return msg["content"]
    return ""


class OpenAICompatibleProvider(AgentProvider):
    """Streaming AgentProvider backed by any OpenAI-compatible HTTP endpoint."""

    def __init__(
        self,
        *,
        endpoint_id: str,
        name: str,
        base_url: str,
        model_id: str,
        api_key: str = "",
        provider_type: str = "openai_compat",
        tunnel_id: str | None = None,
        temperature: float = 0.4,
        max_tokens: int = 2048,
        enabled: bool = True,
        supports_vision: bool = False,
        history_depth: int = 6,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.endpoint_id = endpoint_id
        self.id = f"endpoint:{endpoint_id}"
        self.name = name
        self.binary = None
        self.base_url = base_url
        self.api_key = api_key  # as stored: the key, or a reference to the Keychain
        self.model_id = model_id
        self.provider_type = provider_type
        self.tunnel_id = tunnel_id
        self.temperature = float(temperature)
        self.max_tokens = int(max_tokens)
        self.enabled = bool(enabled)
        self.supports_vision = bool(supports_vision)
        self.history_depth = max(1, int(history_depth))
        self.structured_history = True
        self._transport = transport

    def resolved_path(self) -> str | None:
        try:
            return normalize_openai_base_url(self.base_url)
        except ValueError:
            return self.base_url

    def is_available(self) -> bool:
        if not self.enabled:
            return False
        if self.tunnel_id:
            return ssh_tunnel_manager.get_status(self.tunnel_id).status == "connected"
        return True

    def info(self) -> dict[str, Any]:
        resolved = self.resolved_path() or self.base_url
        note = f"{self.model_id} @ {resolved}"
        if not self.enabled:
            note = f"Disabled — {note}"
        elif self.tunnel_id:
            tunnel_state = ssh_tunnel_manager.get_status(self.tunnel_id)
            if tunnel_state.status == "connected":
                note = f"{note} (SSH tunnel connected)"
            else:
                note = f"{note} (SSH tunnel {tunnel_state.status} — connect in Settings)"
        return {
            "id": self.id,
            "name": self.name,
            "binary": self.binary,
            "available": self.is_available(),
            "path": resolved,
            "notes": note,
            "supports_vision": self.supports_vision,
            "history_depth": self.history_depth,
        }

    def _build_messages(self, ctx: TurnContext) -> list[dict[str, Any]]:
        messages: list[dict[str, Any]] = []
        system_parts: list[str] = []
        if ctx.system_prompt.strip():
            system_parts.append(ctx.system_prompt.strip())
        if ctx.read_only:
            system_parts.append(
                "GUARDRAIL: Read-only coaching mode. Do NOT modify files or dump full solution code; "
                "guide the learner with targeted explanations, diagnostics, and questions."
            )
        if system_parts:
            messages.append({"role": "system", "content": "\n\n".join(system_parts)})

        raw_history = ctx.metadata.get("history") if isinstance(ctx.metadata, dict) else None
        if isinstance(raw_history, list):
            for entry in raw_history:
                if not isinstance(entry, dict):
                    continue
                role = str(entry.get("role") or "").strip().lower()
                content = str(entry.get("content") or "").strip()
                if role in ("user", "assistant", "system") and content:
                    messages.append({"role": role, "content": content})

        if ctx.images and self.supports_vision:
            # OpenAI-style multimodal content parts (vLLM, llama-server --mmproj, Ollama /v1).
            parts: list[dict[str, Any]] = [{"type": "text", "text": ctx.prompt}]
            for image in ctx.images:
                mime = str(image.get("mime") or "image/png")
                data = str(image.get("data_base64") or "")
                if data:
                    parts.append(
                        {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{data}"}}
                    )
            messages.append({"role": "user", "content": parts})
        else:
            messages.append({"role": "user", "content": ctx.prompt})
        return messages

    def _cut_off_error(self, ctx: TurnContext, finish: str, got_text: bool) -> StreamEvent | None:
        """The reply hit max_tokens. Reasoning models can spend all of it thinking, which
        would otherwise look like an empty reply. A partly written chat reply is still
        worth showing; half a JSON object isn't."""
        if finish != "length" or (got_text and not ctx.metadata.get("needs_whole_reply")):
            return None
        return StreamEvent(
            type="error",
            detail=(
                f"The reply was cut off at this model's limit of {self.max_tokens:,} tokens "
                "(thinking counts toward it). Raise Max Tokens for this model in Settings."
            ),
            rate_limited=False,
        )

    async def stream_turn(self, ctx: TurnContext) -> AsyncIterator[StreamEvent]:
        if not self.enabled:
            yield StreamEvent(
                type="error",
                detail=f"Model endpoint '{self.name}' is disabled.",
                rate_limited=False,
            )
            return

        if self.tunnel_id:
            tunnel_state = ssh_tunnel_manager.get_status(self.tunnel_id)
            if tunnel_state.status != "connected":
                yield StreamEvent(
                    type="error",
                    detail=(
                        f"SSH tunnel for '{self.name}' is {tunnel_state.status}. "
                        "Connect the tunnel in Settings first."
                    ),
                    rate_limited=False,
                )
                return

        try:
            normalized = normalize_openai_base_url(self.base_url)
        except ValueError as exc:
            yield StreamEvent(type="error", detail=str(exc), rate_limited=False)
            return

        url = f"{normalized}/chat/completions"
        headers: dict[str, str] = {
            "Content-Type": "application/json",
            "Accept": "text/event-stream, application/json",
        }
        try:
            token = keychain.reveal(self.endpoint_id, (self.api_key or "").strip())
        except keychain.KeychainError as exc:
            yield StreamEvent(type="error", detail=str(exc), rate_limited=False)
            return
        if token:
            headers["Authorization"] = f"Bearer {token}"

        payload: dict[str, Any] = {
            "model": self.model_id,
            "messages": self._build_messages(ctx),
            "temperature": self.temperature,
            "max_tokens": self.max_tokens,
            "stream": True,
        }

        yield StreamEvent(
            type="status",
            detail=f"Streaming from {self.name} ({self.model_id})...",
        )

        # read= is the longest wait between two streamed chunks. Local models can spend
        # minutes reading a large prompt (Phase 3 high-context mode) before the first token.
        timeout = httpx.Timeout(connect=10.0, read=_STREAM_READ_TIMEOUT_S, write=60.0, pool=10.0)
        try:
            async with _build_async_client(timeout=timeout, transport=self._transport) as client:
                async with client.stream("POST", url, headers=headers, json=payload) as resp:
                    if resp.status_code >= 400:
                        raw_err = (await resp.aread()).decode("utf-8", errors="replace").strip()
                        rate_limited = resp.status_code == 429 or detect_rate_limit(raw_err)
                        detail = f"Endpoint HTTP {resp.status_code}"
                        if raw_err:
                            detail = f"{detail}: {raw_err[:400]}"
                        yield StreamEvent(
                            type="error",
                            detail=detail,
                            rate_limited=rate_limited,
                        )
                        return

                    content_type = (resp.headers.get("content-type") or "").lower()
                    if "application/json" in content_type:
                        raw_body = (await resp.aread()).decode("utf-8", errors="replace")
                        try:
                            parsed = json.loads(raw_body)
                        except json.JSONDecodeError as exc:
                            yield StreamEvent(
                                type="error",
                                detail=f"Invalid JSON response from {self.name}: {exc}",
                                rate_limited=False,
                            )
                            return
                        if isinstance(parsed, dict) and parsed.get("error"):
                            err_obj = parsed["error"]
                            err_msg = (
                                str(err_obj.get("message") or err_obj)
                                if isinstance(err_obj, dict)
                                else str(err_obj)
                            )
                            yield StreamEvent(
                                type="error",
                                detail=err_msg,
                                rate_limited=detect_rate_limit(err_msg),
                            )
                            return
                        text = _extract_non_stream_text(parsed)
                        cut_off = self._cut_off_error(ctx, _finish_reason(parsed), bool(text))
                        if cut_off:
                            yield cut_off
                            return
                        if text:
                            yield StreamEvent(type="delta", content=text)
                        yield StreamEvent(type="complete")
                        return

                    seen_sse = False
                    got_text = False
                    finish = ""
                    non_sse_lines: list[str] = []
                    async for raw_line in resp.aiter_lines():
                        line = raw_line.strip()
                        if not line or line.startswith(":"):
                            continue
                        if line.startswith("data:"):
                            seen_sse = True
                            data_str = line[5:].strip()
                            if not data_str:
                                continue
                            if data_str == "[DONE]":
                                break
                            try:
                                chunk = json.loads(data_str)
                            except json.JSONDecodeError:
                                continue
                            if isinstance(chunk, dict) and chunk.get("error"):
                                err_obj = chunk["error"]
                                err_msg = (
                                    str(err_obj.get("message") or err_obj)
                                    if isinstance(err_obj, dict)
                                    else str(err_obj)
                                )
                                yield StreamEvent(
                                    type="error",
                                    detail=err_msg,
                                    rate_limited=detect_rate_limit(err_msg),
                                )
                                return
                            finish = _finish_reason(chunk) or finish
                            choices = chunk.get("choices") if isinstance(chunk, dict) else None
                            if isinstance(choices, list) and choices:
                                choice0 = choices[0]
                                if isinstance(choice0, dict):
                                    delta = choice0.get("delta")
                                    text: str | None = None
                                    if isinstance(delta, dict) and isinstance(delta.get("content"), str):
                                        text = delta["content"]
                                    elif isinstance(choice0.get("message"), dict) and isinstance(
                                        choice0["message"].get("content"), str
                                    ):
                                        text = choice0["message"]["content"]
                                    elif isinstance(choice0.get("text"), str):
                                        text = choice0["text"]
                                    if text:
                                        got_text = True
                                        yield StreamEvent(type="delta", content=text)
                        elif not seen_sse:
                            non_sse_lines.append(line)

                    if not seen_sse and non_sse_lines:
                        joined = "\n".join(non_sse_lines)
                        try:
                            parsed = json.loads(joined)
                            text = _extract_non_stream_text(parsed)
                            if text:
                                yield StreamEvent(type="delta", content=text)
                        except json.JSONDecodeError:
                            yield StreamEvent(type="delta", content=joined)

                    cut_off = self._cut_off_error(ctx, finish, got_text)
                    if cut_off:
                        yield cut_off
                        return
                    yield StreamEvent(type="complete")
        except httpx.HTTPError as exc:
            err_text = _format_http_error(exc, url, _STREAM_READ_TIMEOUT_S)
            yield StreamEvent(
                type="error",
                detail=f"Failed to stream from {self.name}: {err_text}",
                rate_limited=detect_rate_limit(err_text),
            )
        except Exception as exc:
            err_text = _format_http_error(exc, url)
            yield StreamEvent(
                type="error",
                detail=f"Unexpected error streaming from {self.name}: {err_text}",
                rate_limited=detect_rate_limit(err_text),
            )
