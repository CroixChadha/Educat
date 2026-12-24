from __future__ import annotations

import json
from typing import Any, Mapping

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException, status

from app.config import (
    VERSION,
    get_db_path,
    get_default_provider_name,
    get_exports_dir,
    get_workspaces_dir,
)
from app import keychain
from app.db.database import get_db
from app.db.helpers import new_id, utc_now_iso
from app.models.schemas import (
    AppSettingsResponse,
    AppSettingsUpdate,
    DeleteResponse,
    ModelEndpoint,
    ModelEndpointCreate,
    ModelEndpointTestRequest,
    ModelEndpointTestResponse,
    ModelEndpointUpdate,
    ModelRoutingSettings,
    SSHTunnel,
    SSHTunnelCreate,
    SSHTunnelUpdate,
)
from app.providers.openai_compat import test_openai_endpoint
from app.providers.registry import set_routing_settings, sync_dynamic_providers
from app.providers.ssh_tunnels import ssh_tunnel_manager, validate_ssh_tunnel_config

router = APIRouter(prefix="/api/settings", tags=["settings"])

_ROUTING_FIELDS = (
    "default_provider",
    "roadmap_provider",
    "tutor_provider",
    "review_provider",
    "voice_provider",
    "lab_provider",
)


def mask_api_key(raw: str | None) -> tuple[bool, str]:
    """Never expose raw API keys in API responses; return (has_key, masked_preview)."""
    cleaned = (raw or "").strip()
    if not cleaned:
        return False, ""
    return True, keychain.preview(cleaned)


def _store_api_key(endpoint_id: str, key: str) -> str:
    try:
        return keychain.store(endpoint_id, key)
    except keychain.KeychainError as exc:
        raise HTTPException(503, str(exc)) from exc


def _row_to_model_endpoint(row: Mapping[str, Any]) -> ModelEndpoint:
    has_key, preview = mask_api_key(row.get("api_key"))
    endpoint_id = str(row["id"])
    return ModelEndpoint(
        id=endpoint_id,
        provider_id=f"endpoint:{endpoint_id}",
        name=str(row["name"]),
        base_url=str(row["base_url"]),
        has_api_key=has_key,
        api_key_preview=preview,
        model_id=str(row["model_id"]),
        provider_type=str(row.get("provider_type") or "openai_compat"),
        tunnel_id=str(row["tunnel_id"]) if row.get("tunnel_id") else None,
        temperature=float(row.get("temperature", 0.4)),
        max_tokens=int(row.get("max_tokens", 2048)),
        enabled=bool(row.get("enabled", 1)),
        supports_vision=bool(row.get("supports_vision", 0)),
        history_depth=int(row.get("history_depth") or 6),
        created_at=str(row["created_at"]),
        updated_at=str(row["updated_at"]),
    )


def _row_to_ssh_tunnel(row: Mapping[str, Any]) -> SSHTunnel:
    tunnel_id = str(row["id"])
    local_port = int(row["local_port"])
    runtime = ssh_tunnel_manager.get_runtime_state(tunnel_id)
    return SSHTunnel(
        id=tunnel_id,
        name=str(row["name"]),
        ssh_host=str(row["ssh_host"]),
        ssh_port=int(row["ssh_port"]),
        ssh_user=str(row.get("ssh_user") or ""),
        identity_file=str(row.get("identity_file") or ""),
        proxy_jump=str(row.get("proxy_jump") or ""),
        remote_host=str(row.get("remote_host") or "127.0.0.1"),
        remote_port=int(row["remote_port"]),
        local_port=local_port,
        auto_connect=bool(row.get("auto_connect", 0)),
        status=str(runtime["status"]),
        pid=runtime["pid"],
        last_error=runtime["last_error"],
        local_url=f"http://127.0.0.1:{local_port}/v1",
        created_at=str(row["created_at"]),
        updated_at=str(row["updated_at"]),
    )


async def _get_setting_json(db: aiosqlite.Connection, key: str) -> Any:
    cur = await db.execute("SELECT value_json FROM app_settings WHERE key = ?", (key,))
    row = await cur.fetchone()
    if row is None or not row["value_json"]:
        return None
    try:
        return json.loads(row["value_json"])
    except ValueError:
        return None


async def _upsert_setting_json(
    db: aiosqlite.Connection,
    key: str,
    value: Any,
    now: str,
) -> None:
    await db.execute(
        """
        INSERT INTO app_settings (key, value_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
            value_json = excluded.value_json,
            updated_at = excluded.updated_at
        """,
        (key, json.dumps(value), now),
    )


async def _load_app_settings(db: aiosqlite.Connection) -> AppSettingsResponse:
    raw_theme = await _get_setting_json(db, "theme")
    theme = raw_theme if isinstance(raw_theme, dict) else None

    raw_routing = await _get_setting_json(db, "routing")
    routing_data: dict[str, Any] = {
        "default_provider": get_default_provider_name(),
        "roadmap_provider": None,
        "tutor_provider": None,
        "review_provider": None,
        "voice_provider": None,
        "lab_provider": None,
    }
    if isinstance(raw_routing, dict):
        for field in _ROUTING_FIELDS:
            if field in raw_routing:
                val = raw_routing[field]
                if field == "default_provider":
                    cleaned = str(val or "").strip().lower()
                    routing_data[field] = cleaned or get_default_provider_name()
                else:
                    cleaned = str(val).strip().lower() if val is not None else ""
                    routing_data[field] = cleaned or None

    routing = ModelRoutingSettings(**routing_data)
    return AppSettingsResponse(
        theme=theme,
        routing=routing,
        db_path=str(get_db_path()),
        workspaces_dir=str(get_workspaces_dir()),
        exports_dir=str(get_exports_dir()),
        version=VERSION,
        key_storage="keychain" if keychain.uses_keychain() else "database",
    )


# --------------------- App Settings ---------------------


@router.get("", response_model=AppSettingsResponse)
async def get_settings(db: aiosqlite.Connection = Depends(get_db)) -> AppSettingsResponse:
    return await _load_app_settings(db)


@router.patch("", response_model=AppSettingsResponse)
async def update_settings(
    payload: AppSettingsUpdate,
    db: aiosqlite.Connection = Depends(get_db),
) -> AppSettingsResponse:
    now = utc_now_iso()

    if payload.theme is not None:
        await _upsert_setting_json(db, "theme", payload.theme, now)

    if payload.routing is not None:
        current = await _load_app_settings(db)
        merged = current.routing.model_dump()
        for field in _ROUTING_FIELDS:
            if field in payload.routing:
                raw_val = payload.routing[field]
                if field == "default_provider":
                    cleaned = str(raw_val or "").strip().lower()
                    if not cleaned:
                        raise HTTPException(422, "Choose a default provider explicitly.")
                    merged[field] = cleaned
                else:
                    cleaned = str(raw_val).strip().lower() if raw_val is not None else ""
                    merged[field] = cleaned or None
        validated = ModelRoutingSettings(**merged)
        await _upsert_setting_json(db, "routing", validated.model_dump(), now)

    await db.commit()
    if payload.routing is not None:
        set_routing_settings(validated.model_dump())
    return await _load_app_settings(db)


# --------------------- Custom Model Endpoints ---------------------


@router.get("/endpoints", response_model=list[ModelEndpoint])
async def list_model_endpoints(
    db: aiosqlite.Connection = Depends(get_db),
) -> list[ModelEndpoint]:
    cur = await db.execute("SELECT * FROM model_endpoints ORDER BY created_at ASC")
    rows = await cur.fetchall()
    return [_row_to_model_endpoint(dict(r)) for r in rows]


@router.post("/endpoints", response_model=ModelEndpoint, status_code=status.HTTP_201_CREATED)
async def create_model_endpoint(
    payload: ModelEndpointCreate,
    db: aiosqlite.Connection = Depends(get_db),
) -> ModelEndpoint:
    tunnel_id = (payload.tunnel_id or "").strip() or None
    if tunnel_id is not None:
        t_cur = await db.execute("SELECT 1 FROM ssh_tunnels WHERE id = ?", (tunnel_id,))
        if await t_cur.fetchone() is None:
            raise HTTPException(status_code=404, detail="Referenced SSH tunnel not found.")

    endpoint_id = new_id()
    now = utc_now_iso()
    await db.execute(
        """
        INSERT INTO model_endpoints (
            id, name, base_url, api_key, model_id, provider_type,
            tunnel_id, temperature, max_tokens, enabled, supports_vision, history_depth,
            created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            endpoint_id,
            payload.name.strip(),
            payload.base_url.strip(),
            _store_api_key(endpoint_id, payload.api_key),
            payload.model_id.strip(),
            payload.provider_type.strip() or "openai_compat",
            tunnel_id,
            float(payload.temperature),
            int(payload.max_tokens),
            1 if payload.enabled else 0,
            1 if payload.supports_vision else 0,
            int(payload.history_depth),
            now,
            now,
        ),
    )
    await db.commit()
    await sync_dynamic_providers(db)

    cur = await db.execute("SELECT * FROM model_endpoints WHERE id = ?", (endpoint_id,))
    return _row_to_model_endpoint(dict(await cur.fetchone()))


# IMPORTANT: Registered BEFORE /endpoints/{endpoint_id} so "test" is never captured as an ID.
@router.post("/endpoints/test", response_model=ModelEndpointTestResponse)
async def test_adhoc_model_endpoint(
    payload: ModelEndpointTestRequest,
) -> ModelEndpointTestResponse:
    return await test_openai_endpoint(payload.base_url, payload.api_key)


@router.patch("/endpoints/{endpoint_id}", response_model=ModelEndpoint)
async def update_model_endpoint(
    endpoint_id: str,
    payload: ModelEndpointUpdate,
    db: aiosqlite.Connection = Depends(get_db),
) -> ModelEndpoint:
    cur = await db.execute("SELECT * FROM model_endpoints WHERE id = ?", (endpoint_id,))
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Model endpoint not found.")
    existing = dict(row)

    fields_set = payload.model_fields_set
    name = payload.name.strip() if payload.name is not None else existing["name"]
    base_url = payload.base_url.strip() if payload.base_url is not None else existing["base_url"]
    # Only overwrite stored API key if explicitly provided (non-None)
    api_key = (
        _store_api_key(endpoint_id, payload.api_key)
        if payload.api_key is not None
        else existing["api_key"]
    )
    model_id = payload.model_id.strip() if payload.model_id is not None else existing["model_id"]
    provider_type = (
        payload.provider_type.strip() or "openai_compat"
        if payload.provider_type is not None
        else existing["provider_type"]
    )

    if "tunnel_id" in fields_set:
        tunnel_id = (payload.tunnel_id or "").strip() or None
        if tunnel_id is not None:
            t_cur = await db.execute("SELECT 1 FROM ssh_tunnels WHERE id = ?", (tunnel_id,))
            if await t_cur.fetchone() is None:
                raise HTTPException(status_code=404, detail="Referenced SSH tunnel not found.")
    else:
        tunnel_id = existing["tunnel_id"]

    temperature = (
        float(payload.temperature)
        if payload.temperature is not None
        else float(existing["temperature"])
    )
    max_tokens = (
        int(payload.max_tokens)
        if payload.max_tokens is not None
        else int(existing["max_tokens"])
    )
    enabled = (
        (1 if payload.enabled else 0)
        if payload.enabled is not None
        else int(existing["enabled"])
    )
    supports_vision = (
        (1 if payload.supports_vision else 0)
        if payload.supports_vision is not None
        else int(existing.get("supports_vision") or 0)
    )
    history_depth = (
        int(payload.history_depth)
        if payload.history_depth is not None
        else int(existing.get("history_depth") or 6)
    )
    now = utc_now_iso()

    await db.execute(
        """
        UPDATE model_endpoints
        SET name = ?, base_url = ?, api_key = ?, model_id = ?, provider_type = ?,
            tunnel_id = ?, temperature = ?, max_tokens = ?, enabled = ?,
            supports_vision = ?, history_depth = ?, updated_at = ?
        WHERE id = ?
        """,
        (
            name,
            base_url,
            api_key,
            model_id,
            provider_type,
            tunnel_id,
            temperature,
            max_tokens,
            enabled,
            supports_vision,
            history_depth,
            now,
            endpoint_id,
        ),
    )
    await db.commit()
    await sync_dynamic_providers(db)

    updated_cur = await db.execute("SELECT * FROM model_endpoints WHERE id = ?", (endpoint_id,))
    return _row_to_model_endpoint(dict(await updated_cur.fetchone()))


@router.delete("/endpoints/{endpoint_id}", response_model=DeleteResponse)
async def delete_model_endpoint(
    endpoint_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> DeleteResponse:
    cur = await db.execute("SELECT 1 FROM model_endpoints WHERE id = ?", (endpoint_id,))
    if await cur.fetchone() is None:
        raise HTTPException(status_code=404, detail="Model endpoint not found.")

    await db.execute("DELETE FROM model_endpoints WHERE id = ?", (endpoint_id,))
    await db.commit()
    keychain.forget(endpoint_id)
    await sync_dynamic_providers(db)
    return DeleteResponse(deleted=True)


@router.post("/endpoints/{endpoint_id}/test", response_model=ModelEndpointTestResponse)
async def test_saved_model_endpoint(
    endpoint_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> ModelEndpointTestResponse:
    cur = await db.execute("SELECT * FROM model_endpoints WHERE id = ?", (endpoint_id,))
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Model endpoint not found.")
    try:
        api_key = keychain.reveal(endpoint_id, str(row["api_key"] or ""))
    except keychain.KeychainError as exc:
        return ModelEndpointTestResponse(ok=False, latency_ms=0, error=str(exc))
    return await test_openai_endpoint(str(row["base_url"]), api_key)


# --------------------- SSH Tunnels ---------------------


@router.get("/tunnels", response_model=list[SSHTunnel])
async def list_ssh_tunnels(
    db: aiosqlite.Connection = Depends(get_db),
) -> list[SSHTunnel]:
    cur = await db.execute("SELECT * FROM ssh_tunnels ORDER BY created_at ASC")
    rows = await cur.fetchall()
    return [_row_to_ssh_tunnel(dict(r)) for r in rows]


@router.post("/tunnels", response_model=SSHTunnel, status_code=status.HTTP_201_CREATED)
async def create_ssh_tunnel(
    payload: SSHTunnelCreate,
    db: aiosqlite.Connection = Depends(get_db),
) -> SSHTunnel:
    try:
        validated = validate_ssh_tunnel_config(payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    tunnel_id = new_id()
    now = utc_now_iso()
    await db.execute(
        """
        INSERT INTO ssh_tunnels (
            id, name, ssh_host, ssh_port, ssh_user, identity_file, proxy_jump,
            remote_host, remote_port, local_port, auto_connect, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            tunnel_id,
            payload.name.strip(),
            validated["ssh_host"],
            validated["ssh_port"],
            validated["ssh_user"],
            validated["identity_file"],
            validated["proxy_jump"],
            validated["remote_host"],
            validated["remote_port"],
            validated["local_port"],
            1 if payload.auto_connect else 0,
            now,
            now,
        ),
    )
    await db.commit()

    cur = await db.execute("SELECT * FROM ssh_tunnels WHERE id = ?", (tunnel_id,))
    return _row_to_ssh_tunnel(dict(await cur.fetchone()))


@router.patch("/tunnels/{tunnel_id}", response_model=SSHTunnel)
async def update_ssh_tunnel(
    tunnel_id: str,
    payload: SSHTunnelUpdate,
    db: aiosqlite.Connection = Depends(get_db),
) -> SSHTunnel:
    cur = await db.execute("SELECT * FROM ssh_tunnels WHERE id = ?", (tunnel_id,))
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="SSH tunnel not found.")
    existing = dict(row)

    merged = {
        "name": payload.name.strip() if payload.name is not None else existing["name"],
        "ssh_host": payload.ssh_host if payload.ssh_host is not None else existing["ssh_host"],
        "ssh_port": payload.ssh_port if payload.ssh_port is not None else existing["ssh_port"],
        "ssh_user": payload.ssh_user if payload.ssh_user is not None else existing["ssh_user"],
        "identity_file": (
            payload.identity_file
            if payload.identity_file is not None
            else existing["identity_file"]
        ),
        "proxy_jump": (
            payload.proxy_jump if payload.proxy_jump is not None else existing["proxy_jump"]
        ),
        "remote_host": (
            payload.remote_host if payload.remote_host is not None else existing["remote_host"]
        ),
        "remote_port": (
            payload.remote_port if payload.remote_port is not None else existing["remote_port"]
        ),
        "local_port": (
            payload.local_port if payload.local_port is not None else existing["local_port"]
        ),
        "auto_connect": (
            payload.auto_connect
            if payload.auto_connect is not None
            else bool(existing["auto_connect"])
        ),
    }

    try:
        validated = validate_ssh_tunnel_config(merged)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    now = utc_now_iso()
    await db.execute(
        """
        UPDATE ssh_tunnels
        SET name = ?, ssh_host = ?, ssh_port = ?, ssh_user = ?, identity_file = ?,
            proxy_jump = ?, remote_host = ?, remote_port = ?, local_port = ?,
            auto_connect = ?, updated_at = ?
        WHERE id = ?
        """,
        (
            merged["name"],
            validated["ssh_host"],
            validated["ssh_port"],
            validated["ssh_user"],
            validated["identity_file"],
            validated["proxy_jump"],
            validated["remote_host"],
            validated["remote_port"],
            validated["local_port"],
            1 if merged["auto_connect"] else 0,
            now,
            tunnel_id,
        ),
    )
    await db.commit()

    updated_cur = await db.execute("SELECT * FROM ssh_tunnels WHERE id = ?", (tunnel_id,))
    return _row_to_ssh_tunnel(dict(await updated_cur.fetchone()))


@router.delete("/tunnels/{tunnel_id}", response_model=DeleteResponse)
async def delete_ssh_tunnel(
    tunnel_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> DeleteResponse:
    cur = await db.execute("SELECT 1 FROM ssh_tunnels WHERE id = ?", (tunnel_id,))
    if await cur.fetchone() is None:
        raise HTTPException(status_code=404, detail="SSH tunnel not found.")

    await ssh_tunnel_manager.stop_tunnel(tunnel_id)
    await db.execute("DELETE FROM ssh_tunnels WHERE id = ?", (tunnel_id,))
    await db.commit()
    await sync_dynamic_providers(db)
    return DeleteResponse(deleted=True)


@router.post("/tunnels/{tunnel_id}/start", response_model=SSHTunnel)
async def start_ssh_tunnel(
    tunnel_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> SSHTunnel:
    cur = await db.execute("SELECT * FROM ssh_tunnels WHERE id = ?", (tunnel_id,))
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="SSH tunnel not found.")
    row_dict = dict(row)
    try:
        await ssh_tunnel_manager.start_tunnel(row_dict)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return _row_to_ssh_tunnel(row_dict)


@router.post("/tunnels/{tunnel_id}/stop", response_model=SSHTunnel)
async def stop_ssh_tunnel(
    tunnel_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> SSHTunnel:
    cur = await db.execute("SELECT * FROM ssh_tunnels WHERE id = ?", (tunnel_id,))
    row = await cur.fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="SSH tunnel not found.")
    await ssh_tunnel_manager.stop_tunnel(tunnel_id)
    return _row_to_ssh_tunnel(dict(row))
