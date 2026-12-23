from __future__ import annotations

import json
from typing import Any, Mapping, Sequence

import aiosqlite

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
    try:
        cur = await db.execute("SELECT * FROM model_endpoints ORDER BY created_at ASC")
        rows = [dict(r) for r in await cur.fetchall()]
        sync_dynamic_providers_from_rows(rows)
    except aiosqlite.Error:
        _DYNAMIC_PROVIDERS.clear()

    try:
        r_cur = await db.execute(
            "SELECT value_json FROM app_settings WHERE key = 'routing'"
        )
        r_row = await r_cur.fetchone()
        if r_row is not None and r_row["value_json"]:
            parsed = json.loads(r_row["value_json"])
            if isinstance(parsed, dict):
                set_routing_settings(parsed)
            else:
                set_routing_settings(None)
        else:
            set_routing_settings(None)
    except (aiosqlite.Error, ValueError, TypeError):
        set_routing_settings(None)


def get_default_provider_id() -> str:
    configured = _ROUTING_SETTINGS.get("default_provider")
    if configured:
        provider = _lookup_provider(configured)
        if provider is not None and provider.is_available():
            return provider.id

    env_default = get_default_provider_name()
    env_provider = _lookup_provider(env_default)
    if env_provider is not None and env_provider.is_available():
        return env_provider.id

    return "mock"


def get_task_provider_id(task: str, explicit_provider: str | None = None) -> str:
    """Resolve the provider ID for a given task while always honoring explicit user choice."""
    explicit = _normalize_optional_provider(explicit_provider)
    if explicit:
        return explicit

    task_key = f"{task.strip().lower()}_provider"
    routed = _ROUTING_SETTINGS.get(task_key)
    if routed:
        provider = _lookup_provider(routed)
        if provider is not None and provider.is_available():
            return provider.id

    return get_default_provider_id()


def get_provider(provider_id: str | None = None) -> AgentProvider:
    target = _normalize_optional_provider(provider_id) or get_default_provider_id()
    provider = _lookup_provider(target)
    if provider is not None:
        return provider
    return _PROVIDERS["mock"]


def resolve_effective_provider(
    provider_id: str | None = None,
    *,
    fallback_to_mock: bool = False,
) -> AgentProvider:
    provider = get_provider(provider_id)
    if fallback_to_mock and not provider.is_available():
        return _PROVIDERS["mock"]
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
        "providers": providers,
    }
