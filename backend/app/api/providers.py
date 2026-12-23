from __future__ import annotations

import aiosqlite
from fastapi import APIRouter, Depends

from app.config import VERSION, get_db_path
from app.db.database import get_db
from app.models.schemas import HealthResponse, ProvidersResponse
from app.providers.registry import list_providers_payload, sync_dynamic_providers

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
