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

READ_ONLY_GUARDRAIL = (
    "[HARNESS READ-ONLY GUARDRAIL]: You are operating in strict READ-ONLY pedagogical mode. "
    "Do NOT modify, create, or delete any files, do NOT run destructive shell commands, "
    "and do NOT paste a complete drop-in solution. Coach the learner instead."
)


class GeminiCLIProvider(AgentProvider):
    id = "gemini"
    name = "Gemini CLI"
    binary = "gemini"
    notes = "Uses your Google account via official `gemini` CLI."

    async def stream_turn(self, ctx: TurnContext) -> AsyncIterator[StreamEvent]:
        binary_path = self.resolved_path()
        if not binary_path:
            raise ProviderError("Gemini CLI (`gemini`) is not installed or not on PATH.")

        prompt = ctx.combined_prompt()
        if ctx.read_only:
            prompt = f"{READ_ONLY_GUARDRAIL}\n\n{prompt}"

        argv = [binary_path, "-p", prompt]

        yield StreamEvent(type="status", detail="Running Gemini CLI...")

        proc = await asyncio.create_subprocess_exec(
            *argv,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=ctx.workspace_path or None,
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
                    combined or f"Gemini CLI exited with code {rc}",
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
