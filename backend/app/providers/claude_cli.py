from __future__ import annotations

import asyncio
import json
from typing import Any, AsyncIterator

from app.providers.base import (
    AgentProvider,
    ProviderError,
    StreamEvent,
    TurnContext,
    detect_rate_limit,
    subprocess_extra_kwargs,
)

STREAM_LINE_LIMIT_BYTES = 16 * 1024 * 1024


def _extract_claude_text(payload: dict[str, Any], *, streamed_deltas: bool) -> str:
    """Extract text delta or fallback assistant text from a Claude stream-json event."""
    event_type = payload.get("type")

    # Direct content_block_delta
    if event_type == "content_block_delta":
        delta = payload.get("delta") or {}
        if isinstance(delta, dict) and delta.get("type") == "text_delta":
            return str(delta.get("text") or "")

    # Wrapped stream_event
    if event_type == "stream_event":
        inner = payload.get("event") or {}
        if isinstance(inner, dict) and inner.get("type") == "content_block_delta":
            delta = inner.get("delta") or {}
            if isinstance(delta, dict):
                return str(delta.get("text") or "")

    # Assistant message block (fallback when partial deltas weren't emitted)
    if event_type == "assistant" and not streamed_deltas:
        msg = payload.get("message") or {}
        content = msg.get("content") or []
        if isinstance(content, list):
            parts = [
                str(block.get("text") or "")
                for block in content
                if isinstance(block, dict) and block.get("type") == "text"
            ]
            return "".join(parts)

    # Final result fallback if nothing streamed yet
    if event_type == "result" and not streamed_deltas:
        res = payload.get("result")
        if isinstance(res, str):
            return res

    return ""


class ClaudeCLIProvider(AgentProvider):
    id = "claude"
    name = "Claude Code CLI"
    binary = "claude"
    notes = "Uses your local Claude Pro/Max subscription via official `claude` CLI."

    async def stream_turn(self, ctx: TurnContext) -> AsyncIterator[StreamEvent]:
        binary_path = self.resolved_path()
        if not binary_path:
            raise ProviderError("Claude CLI (`claude`) is not installed or not on PATH.")

        prompt = ctx.combined_prompt()
        argv = [
            binary_path,
            "-p",
            prompt,
            "--output-format",
            "stream-json",
            "--verbose",
        ]
        if ctx.read_only:
            argv.extend(["--disallowedTools", "Edit,Write,Bash,NotebookEdit"])

        yield StreamEvent(type="status", detail="Running Claude Code CLI...")

        proc = await asyncio.create_subprocess_exec(
            *argv,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=ctx.workspace_path or None,
            # stream-json puts whole tool results on one line; asyncio's default
            # 64 KiB readline limit would raise ValueError on large ones.
            limit=STREAM_LINE_LIMIT_BYTES,
            **subprocess_extra_kwargs(),
        )

        emitted_any = False
        raw_stdout_lines: list[str] = []

        try:
            assert proc.stdout is not None
            assert proc.stderr is not None

            while True:
                try:
                    line_bytes = await proc.stdout.readline()
                except ValueError as exc:
                    raise ProviderError(
                        f"Claude CLI produced an output line larger than "
                        f"{STREAM_LINE_LIMIT_BYTES // (1024 * 1024)} MiB."
                    ) from exc
                if not line_bytes:
                    break
                line = line_bytes.decode("utf-8", errors="replace").strip()
                if not line:
                    continue
                raw_stdout_lines.append(line)
                try:
                    payload = json.loads(line)
                except json.JSONDecodeError:
                    emitted_any = True
                    yield StreamEvent(type="delta", content=line + "\n")
                    continue

                if isinstance(payload, dict):
                    if payload.get("is_error") or payload.get("type") == "error":
                        err_text = str(
                            payload.get("error")
                            or payload.get("result")
                            or payload.get("message")
                            or line
                        )
                        raise ProviderError(
                            err_text, rate_limited=detect_rate_limit(err_text)
                        )
                    text = _extract_claude_text(payload, streamed_deltas=emitted_any)
                    if text:
                        emitted_any = True
                        yield StreamEvent(type="delta", content=text)

            stderr_bytes = await proc.stderr.read()
            stderr_text = stderr_bytes.decode("utf-8", errors="replace").strip()
            rc = await proc.wait()

            if rc != 0:
                combined = f"{stderr_text}\n{''.join(raw_stdout_lines[-5:])}".strip()
                raise ProviderError(
                    combined or f"Claude CLI exited with code {rc}",
                    rate_limited=detect_rate_limit(combined),
                )

            yield StreamEvent(type="complete")
        except asyncio.CancelledError:
            if proc.returncode is None:
                proc.terminate()
            raise
        finally:
            if proc.returncode is None:
                try:
                    proc.terminate()
                except ProcessLookupError:
                    pass
