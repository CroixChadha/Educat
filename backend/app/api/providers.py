from __future__ import annotations

import aiosqlite
from fastapi import APIRouter, Depends, HTTPException

from app.config import VERSION, get_db_path
from app.db.database import get_db
from app.models.schemas import (
    HealthResponse,
    ProviderSignIn,
    ProvidersResponse,
    ProviderTestResponse,
)
from app.providers.checks import CLI_APPS, check_sign_in, say_hello
from app.providers.registry import get_provider, list_providers_payload, sync_dynamic_providers

router = APIRouter(prefix="/api", tags=["system"])


@router.get("/health", response_model=HealthResponse)
async def health_check() -> HealthResponse:
    return HealthResponse(
        status="ok",
        version=VERSION,
        db_path=str(get_db_path()),
    )


@router.get("/providers", response_model=ProvidersResponse)
async def list_providers(
    db: aiosqlite.Connection = Depends(get_db),
) -> ProvidersResponse:
    await sync_dynamic_providers(db)
    return ProvidersResponse(**list_providers_payload())


@router.get("/providers/{provider_id}/sign-in", response_model=ProviderSignIn)
async def provider_sign_in(provider_id: str) -> ProviderSignIn:
    if provider_id not in CLI_APPS:
        raise HTTPException(status_code=404, detail="Only command-line apps have a sign-in.")
    return await check_sign_in(provider_id)


@router.post("/providers/{provider_id}/test", response_model=ProviderTestResponse)
async def test_provider(
    provider_id: str,
    db: aiosqlite.Connection = Depends(get_db),
) -> ProviderTestResponse:
    """Have the model say hello. This is a real message, so it uses a little of a paid plan."""
    await sync_dynamic_providers(db)
    return await say_hello(get_provider(provider_id))
