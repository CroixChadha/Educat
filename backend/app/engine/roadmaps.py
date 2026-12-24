"""Generation is separate from persistence so failures cannot mutate a topic."""

from fastapi import HTTPException

from app.engine.pedagogy import build_roadmap_prompt, parse_and_validate_roadmap
from app.providers.base import ProviderError, TurnContext
from app.providers.registry import get_provider


async def generate_roadmap(
    *,
    title: str,
    goal: str,
    provider_id: str | None,
) -> dict:
    provider = get_provider(provider_id)
    system_prompt, user_prompt = build_roadmap_prompt(title, goal)
    ctx = TurnContext(
        prompt=user_prompt,
        system_prompt=system_prompt,
        mode="explain",
        read_only=True,
        metadata={
            "task": "roadmap",
            "needs_whole_reply": True,
            "topic_title": title,
            "topic_goal": goal,
        },
    )
    try:
        raw = await provider.complete_turn(ctx)
        return parse_and_validate_roadmap(raw, title, goal)
    except ProviderError as exc:
        raise HTTPException(429 if exc.rate_limited else 503, exc.message) from exc
    except ValueError as exc:
        raise HTTPException(502, f"Invalid roadmap. {exc} Nothing was saved.") from exc
