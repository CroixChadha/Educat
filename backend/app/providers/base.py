from __future__ import annotations

import os
import shutil
import subprocess
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, AsyncIterator, Literal

MACOS_EXTRA_BIN_DIRS = (
    "/opt/homebrew/bin",
    "/opt/homebrew/sbin",
    "/usr/local/bin",
    "~/.local/bin",
    "~/.cargo/bin",
)

RATE_LIMIT_PATTERNS = (
    "rate limit",
    "rate_limit",
    "usage limit",
    "too many requests",
    "429",
    "quota exceeded",
    "overloaded",
    "capacity",
)


def subprocess_extra_kwargs() -> dict[str, Any]:
    """Return platform-safe extra kwargs for asyncio.create_subprocess_exec."""
    if os.name == "nt":
        return {"creationflags": subprocess.CREATE_NO_WINDOW}
    return {}


def detect_rate_limit(text: str | None) -> bool:
    """Return True if output text indicates a provider rate/quota limit."""
    if not text:
        return False
    lowered = text.lower()
    return any(pattern in lowered for pattern in RATE_LIMIT_PATTERNS)


def resolve_binary(name: str | None) -> str | None:
    """Locate a CLI binary on PATH or standard macOS Homebrew/user bin directories."""
    if not name:
        return None
    found = shutil.which(name)
    if found:
        return found
    for raw_dir in MACOS_EXTRA_BIN_DIRS:
        candidate = Path(raw_dir).expanduser() / name
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    return None


class ProviderError(Exception):
    """Error raised by an LLM CLI provider."""

    def __init__(self, message: str, *, rate_limited: bool = False) -> None:
        super().__init__(message)
        self.message = message
        self.rate_limited = rate_limited


@dataclass
class TurnContext:
    prompt: str
    system_prompt: str = ""
    mode: str = "explain"
    workspace_path: str | None = None
    read_only: bool = False
    hint_level: int | None = None
    metadata: dict[str, Any] = field(default_factory=dict)
    # Images for this turn only: [{"mime": "image/png", "data_base64": "...", "file_name": "..."}].
    # Sent only to providers whose supports_vision is True.
    images: list[dict[str, str]] = field(default_factory=list)

    def combined_prompt(self) -> str:
        sections: list[str] = []
        if self.system_prompt.strip():
            sections.append(self.system_prompt.strip())
        if self.prompt.strip():
            sections.append(self.prompt.strip())
        return "\n\n---\n\n".join(sections)


@dataclass
class StreamEvent:
    type: Literal["status", "delta", "error", "complete"]
    content: str = ""
    detail: str = ""
    rate_limited: bool = False


DEFAULT_HISTORY_DEPTH = 6


class AgentProvider(ABC):
    id: str
    name: str
    binary: str | None = None
    notes: str = ""
    # Phase 3 (1.1): can this provider read images attached to a turn?
    supports_vision: bool = False
    # Phase 3 (1.3): how many past messages to send per turn (None = default).
    history_depth: int | None = None
    # True when the provider takes prior turns as structured chat messages
    # (TurnContext.metadata["history"]) instead of as text inside the prompt.
    structured_history: bool = False

    def resolved_path(self) -> str | None:
        return resolve_binary(self.binary)

    def is_available(self) -> bool:
        return self.resolved_path() is not None

    def info(self) -> dict[str, Any]:
        path = self.resolved_path()
        return {
            "id": self.id,
            "name": self.name,
            "binary": self.binary,
            "available": self.is_available(),
            "path": path,
            "notes": self.notes,
            "supports_vision": self.supports_vision,
            "history_depth": self.history_depth,
        }

    @abstractmethod
    async def stream_turn(self, ctx: TurnContext) -> AsyncIterator[StreamEvent]:
        raise NotImplementedError
        yield  # pragma: no cover

    async def complete_turn(self, ctx: TurnContext) -> str:
        """Collect all streamed delta chunks into a single response string."""
        chunks: list[str] = []
        async for event in self.stream_turn(ctx):
            if event.type == "delta" and event.content:
                chunks.append(event.content)
            elif event.type == "error":
                raise ProviderError(
                    event.detail or "Provider returned an error",
                    rate_limited=event.rate_limited,
                )
        return "".join(chunks).strip()
