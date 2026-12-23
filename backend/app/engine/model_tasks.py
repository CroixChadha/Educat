"""Helpers shared by the one-shot model tasks (checks, recall cards): picking a provider
without silent fallback, running a turn, reading a score, and offline keyword matching."""

from __future__ import annotations

import math
import re
from typing import Any

from fastapi import HTTPException

from app.providers.base import AgentProvider, ProviderError, TurnContext
from app.providers.registry import get_provider

STOPWORDS = frozenset(
    """about above after again against also among because been before being below between
    both cannot could does doing down during each from further have having here into itself
    just more most must only other over same should some such than that their them then there
    these they this those through under until very what when where which while will with would
    your using used uses make makes made like into onto upon within without""".split()
)


# Part of every grading prompt: naming the right words isn't knowing what they mean.
BARE_TERMS_RULE = (
    "Short notes are fine if they say what is true of what; a bare list of terms that never "
    "says how they relate scores at most 0.4. "
)


def require_provider(provider_id: str) -> AgentProvider:
    """Return the provider, or 503. Never swaps in the mock silently: a keyword grade
    recorded as if a real model gave it would be false evidence (Guardrail 13)."""
    provider = get_provider(provider_id)
    if not provider.is_available():
        raise HTTPException(
            status_code=503,
            detail=f"{provider.name} isn't available right now. Pick another model and try again.",
        )
    return provider


async def complete_task(provider: AgentProvider, system: str, prompt: str, task: str) -> str:
    ctx = TurnContext(
        prompt=prompt,
        system_prompt=system,
        mode="explain",
        metadata={"task": task, "needs_whole_reply": True},
    )
    try:
        return await provider.complete_turn(ctx)
    except ProviderError as exc:
        raise HTTPException(
            status_code=429 if exc.rate_limited else 503,
            detail=f"{provider.name}: {exc.message}",
        ) from exc


def parse_unit_score(value: Any) -> float | None:
    """A model's 0..1 score, or None if it isn't one.

    Out-of-range values are rejected, not clamped: a model answering on a 0-10 or 0-100
    scale would otherwise turn "30 out of 100" into a perfect score.
    """
    try:
        score = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(score) or not 0.0 <= score <= 1.0:
        return None
    return round(score, 2)


def keywords(*texts: str, limit: int, ignore: frozenset[str] = frozenset()) -> list[str]:
    """Distinct meaningful words, in order of appearance (offline question and grade use)."""
    seen: dict[str, None] = {}
    for text in texts:
        for word in re.findall(r"[A-Za-z][A-Za-z0-9_+#-]{3,}", text or ""):
            w = word.lower()
            if w not in STOPWORDS and w not in ignore:
                seen.setdefault(w, None)
    return list(seen)[:limit]
