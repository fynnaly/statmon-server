"""System metrics, battery, stats history, and Android bridge endpoints."""

from __future__ import annotations

import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from backend.core.config import Settings
from backend.core.deps import (
    get_current_user,
    get_db,
    get_metrics_collector,
    get_settings,
    require_roles,
)
from backend.infra.android_ssh import AndroidBridgeError
from backend.models.metrics import AndroidActionRequest, MetricsHistoryResponse
from backend.services.metrics_service import (
    InvalidStatsQueryError,
    MetricsCollector,
    query_metrics_history,
)
from backend.services.registry_service import AppNotFoundError

router = APIRouter(tags=["system"])


def _client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else None


@router.get("/api/system")
def get_system_snapshot(
    settings: Settings = Depends(get_settings),
    collector: MetricsCollector = Depends(get_metrics_collector),
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Return latest system resource snapshot (non-blocking, uses background sampler)."""
    return collector.get_snapshot(settings.apps_root)


@router.get("/api/system/battery")
def get_system_battery(
    refresh: bool = Query(default=False),
    collector: MetricsCollector = Depends(get_metrics_collector),
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Return battery status from TTL cache or SSH 8024."""
    battery = collector.get_battery_cached(force_refresh=refresh)
    if battery is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Data baterai belum tersedia (jembatan SSH 8024 tidak terjangkau).",
        )
    return battery


@router.get("/api/system/stats", response_model=MetricsHistoryResponse)
def get_system_stats(
    range_key: str = Query(default="1h", alias="range"),
    bucket: str = Query(default="auto"),
    db: sqlite3.Connection = Depends(get_db),
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Return historical host metrics for #stats and overview charts."""
    try:
        return query_metrics_history(db, app_id=None, range_key=range_key, bucket=bucket)
    except InvalidStatsQueryError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.get("/api/apps/{slug}/stats", response_model=MetricsHistoryResponse)
def get_app_stats(
    slug: str,
    range_key: str = Query(default="1h", alias="range"),
    bucket: str = Query(default="auto"),
    db: sqlite3.Connection = Depends(get_db),
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Return historical metrics for a single application (#app-stats)."""
    try:
        return query_metrics_history(db, app_id=slug, range_key=range_key, bucket=bucket)
    except AppNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except InvalidStatsQueryError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/api/system/android-action")
def post_android_action(
    payload: AndroidActionRequest,
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
    collector: MetricsCollector = Depends(get_metrics_collector),
    user: dict[str, Any] = Depends(require_roles("admin", "operator")),
) -> dict[str, Any]:
    """Execute a whitelisted Android hardware/system action via SSH 8024."""
    try:
        return collector.execute_android_action(
            db,
            actor_id=user["id"],
            action=payload.action,
            arg=payload.arg,
            ip=_client_ip(request),
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except AndroidBridgeError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
