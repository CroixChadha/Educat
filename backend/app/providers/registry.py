from __future__ import annotations

import json
from typing import Any, Mapping, Sequence

import aiosqlite
from fastapi import HTTPException

from app.config import get_default_provider_name
from app.providers.base import AgentProvider
from app.providers.claude_cli import ClaudeCLIProvider
from app.providers.codex_cli import CodexCLIProvider
from app.providers.gemini_cli import GeminiCLIProvider
from app.providers.mock_provider import MockProvider
from app.providers.openai_compat import OpenAICompatibleProvider

_PROVIDERS: dict[str, AgentProvider] = {
    "claude": ClaudeCLIProvider(),
    "gemini": GeminiCLIProvider(),
    "codex": CodexCLIProvider(),
    "mock": MockProvider(),
}

_DYNAMIC_PROVIDERS: dict[str, OpenAICompatibleProvider] = {}

_ROUTING_KEYS = (
    "default_provider",
    "roadmap_provider",
    "tutor_provider",
    "review_provider",
    "voice_provider",
    "lab_provider",
)

_ROUTING_SETTINGS: dict[str, str | None] = {key: None for key in _ROUTING_KEYS}

PROVIDER_ORDER = ("claude", "gemini", "codex", "mock")


def _normalize_optional_provider(value: Any) -> str | None:
    if value is None:
        return None
    cleaned = str(value).strip().lower()
    return cleaned or None


def _lookup_provider(provider_id: str) -> AgentProvider | None:
    if provider_id in _PROVIDERS:
        return _PROVIDERS[provider_id]
    if provider_id in _DYNAMIC_PROVIDERS:
        return _DYNAMIC_PROVIDERS[provider_id]
    return None


def set_routing_settings(routing: Mapping[str, Any] | None) -> None:
    """Update in-memory routing preferences synchronized from app_settings."""
    if routing is None:
        for key in _ROUTING_KEYS:
            _ROUTING_SETTINGS[key] = None
        return
    for key in _ROUTING_KEYS:
        if key in routing:
            _ROUTING_SETTINGS[key] = _normalize_optional_provider(routing.get(key))


def get_routing_settings() -> dict[str, str | None]:
    """Return a snapshot of the current routing settings."""
    return dict(_ROUTING_SETTINGS)


def sync_dynamic_providers_from_rows(rows: Sequence[Mapping[str, Any]]) -> None:
    """Rebuild the dynamic OpenAI-compatible provider registry from SQLite rows."""
    _DYNAMIC_PROVIDERS.clear()
    for row in rows:
        endpoint_id = str(row["id"]).strip()
        if not endpoint_id:
            continue
        provider = OpenAICompatibleProvider(
            endpoint_id=endpoint_id,
            name=str(row["name"]),
            base_url=str(row["base_url"]),
            api_key=str(row.get("api_key") or ""),
            model_id=str(row["model_id"]),
            provider_type=str(row.get("provider_type") or "openai_compat"),
            tunnel_id=str(row["tunnel_id"]) if row.get("tunnel_id") else None,
            temperature=float(row.get("temperature", 0.4)),
            max_tokens=int(row.get("max_tokens", 2048)),
            enabled=bool(row.get("enabled", 1)),
            supports_vision=bool(row.get("supports_vision", 0)),
            history_depth=int(row.get("history_depth") or 6),
        )
        _DYNAMIC_PROVIDERS[provider.id.lower()] = provider


async def sync_dynamic_providers(db: aiosqlite.Connection) -> None:
    """Refresh dynamic providers and routing settings from SQLite."""
    cur = await db.execute("SELECT * FROM model_endpoints ORDER BY created_at ASC")
    rows = [dict(r) for r in await cur.fetchall()]
    r_cur = await db.execute("SELECT value_json FROM app_settings WHERE key = 'routing'")
    row = await r_cur.fetchone()
    routing = None
    if row is not None:
        try:
            routing = json.loads(row["value_json"])
        except (ValueError, TypeError) as exc:
            raise RuntimeError("Saved model routing could not be read.") from exc
        if not isinstance(routing, dict):
            raise RuntimeError("Saved model routing is invalid.")
    # Replace both snapshots together. Never keep a previous profile's route.
    sync_dynamic_providers_from_rows(rows)
    set_routing_settings(None)
    set_routing_settings(routing)


def get_default_provider_id() -> str:
    return _ROUTING_SETTINGS.get("default_provider") or get_default_provider_name()


def get_task_provider_id(task: str, explicit_provider: str | None = None) -> str:
    """Choose an ID without substituting another provider if the choice is unavailable."""
    return (
        _normalize_optional_provider(explicit_provider)
        or _ROUTING_SETTINGS.get(f"{task.strip().lower()}_provider")
        or get_default_provider_id()
    )


def get_provider(provider_id: str | None = None) -> AgentProvider:
    target = _normalize_optional_provider(provider_id) or get_default_provider_id()
    provider = _lookup_provider(target)
    if provider is None or not provider.is_available():
        name = provider.name if provider else "The selected model"
        raise HTTPException(503, f"{name} isn't available right now. Pick another model and try again.")
    return provider


def list_providers_payload() -> dict[str, Any]:
    providers = [_PROVIDERS[pid].info() for pid in PROVIDER_ORDER]
    providers.extend(
        provider.info()
        for provider in _DYNAMIC_PROVIDERS.values()
        if provider.enabled
    )
    return {
        "default_provider": get_default_provider_id(),
        "task_providers": {task: get_task_provider_id(task) for task in ("roadmap", "tutor", "voice", "review", "lab")},
        "providers": providers,
    }
