from __future__ import annotations

import asyncio
from typing import AsyncIterator

from app.providers.base import (
    AgentProvider,
    ProviderError,
    StreamEvent,
    TurnContext,
    detect_rate_limit,
    subprocess_extra_kwargs,
)


class CodexCLIProvider(AgentProvider):
    id = "codex"
    name = "OpenAI Codex CLI"
    binary = "codex"
    notes = "Uses your ChatGPT Plus/Pro subscription via official `codex` CLI."

    async def stream_turn(self, ctx: TurnContext) -> AsyncIterator[StreamEvent]:
        binary_path = self.resolved_path()
        if not binary_path:
            raise ProviderError("Codex CLI (`codex`) is not installed or not on PATH.")

        argv = [binary_path, "exec"]
        if ctx.workspace_path:
            argv.extend(["-C", ctx.workspace_path])
        if ctx.read_only:
            argv.extend(["--sandbox", "read-only"])
        argv.append(ctx.combined_prompt())

        yield StreamEvent(type="status", detail="Running OpenAI Codex CLI...")

        proc = await asyncio.create_subprocess_exec(
            *argv,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            **subprocess_extra_kwargs(),
        )

        stdout_chunks: list[str] = []

        try:
            assert proc.stdout is not None
            assert proc.stderr is not None

            while True:
                chunk = await proc.stdout.read(256)
                if not chunk:
                    break
                text = chunk.decode("utf-8", errors="replace")
                if text:
                    stdout_chunks.append(text)
                    yield StreamEvent(type="delta", content=text)

            stderr_bytes = await proc.stderr.read()
            stderr_text = stderr_bytes.decode("utf-8", errors="replace").strip()
            rc = await proc.wait()

            if rc != 0:
                combined = f"{stderr_text}\n{''.join(stdout_chunks[-10:])}".strip()
                raise ProviderError(
                    combined or f"Codex CLI exited with code {rc}",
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
