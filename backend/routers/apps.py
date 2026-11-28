"""App registry HTTP endpoints (/api/apps)."""

from __future__ import annotations

import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from backend.core.config import Settings
from backend.core.deps import (
    get_current_user,
    get_db,
    get_event_bus,
    get_settings,
    get_tmux,
    require_roles,
)
from backend.core.events import EventBus
from backend.infra.tmux import TmuxClient
from backend.models.app import AppManifest, AppSummary, UnregisteredFolder
from backend.services.process_service import (
    ProcessConflictError,
    ProcessExecutionError,
    restart_app,
    start_app,
    stop_app,
)
from backend.services.registry_service import (
    AppAlreadyExistsError,
    AppConflictError,
    AppNotFoundError,
    ManifestValidationError,
    archive_app,
    create_app,
    get_app,
    list_apps,
    list_unregistered_folders,
    update_app_manifest,
)

router = APIRouter(prefix="/api/apps", tags=["apps"])


def _client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else None


@router.get("/unregistered", response_model=list[UnregisteredFolder])
def get_unregistered(
    settings: Settings = Depends(get_settings),
    _admin: dict[str, Any] = Depends(require_roles("admin")),
) -> list[dict[str, str]]:
    """List directories in APPS_ROOT without a manifest.json file (admin only)."""
    return list_unregistered_folders(settings.apps_root)


@router.get("", response_model=list[AppSummary])
def get_apps(
    app_status: str | None = Query(default=None, alias="status"),
    q: str | None = Query(default=None),
    db: sqlite3.Connection = Depends(get_db),
    _user: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, Any]]:
    """List registered applications with optional status and search filters."""
    return list_apps(db, status=app_status, q=q)


@router.post("", response_model=AppSummary, status_code=status.HTTP_201_CREATED)
async def post_app(
    payload: AppManifest,
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
    settings: Settings = Depends(get_settings),
    event_bus: EventBus = Depends(get_event_bus),
    admin: dict[str, Any] = Depends(require_roles("admin")),
) -> dict[str, Any]:
    """Create a new app folder + manifest.json and register it (admin only)."""
    try:
        app_data = create_app(
            db,
            actor_id=admin["id"],
            apps_root=settings.apps_root,
            manifest_data=payload.model_dump(by_alias=True),
            ip=_client_ip(request),
        )
    except AppAlreadyExistsError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except ManifestValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    await event_bus.publish("app.status", slug=app_data["slug"], status=app_data["status"])
    return app_data


@router.get("/{slug}", response_model=AppSummary)
def get_app_detail(
    slug: str,
    db: sqlite3.Connection = Depends(get_db),
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Return details for a single registered application."""
    try:
        return get_app(db, slug)
    except AppNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.patch("/{slug}/manifest", response_model=AppSummary)
async def patch_app_manifest(
    slug: str,
    payload: AppManifest,
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
    settings: Settings = Depends(get_settings),
    event_bus: EventBus = Depends(get_event_bus),
    admin: dict[str, Any] = Depends(require_roles("admin")),
) -> dict[str, Any]:
    """Validate and update an app's manifest.json on disk and in DB (admin only)."""
    try:
        app_data = update_app_manifest(
            db,
            actor_id=admin["id"],
            apps_root=settings.apps_root,
            slug=slug,
            manifest_data=payload.model_dump(by_alias=True),
            ip=_client_ip(request),
        )
    except AppNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ManifestValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    await event_bus.publish("app.status", slug=app_data["slug"], status=app_data["status"])
    return app_data


@router.delete("/{slug}")
async def delete_app(
    slug: str,
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
    settings: Settings = Depends(get_settings),
    event_bus: EventBus = Depends(get_event_bus),
    admin: dict[str, Any] = Depends(require_roles("admin")),
) -> dict[str, str]:
    """Archive an app folder to APPS_ROOT/trash/ instead of deleting permanently (admin only)."""
    try:
        result = archive_app(
            db,
            actor_id=admin["id"],
            apps_root=settings.apps_root,
            slug=slug,
            ip=_client_ip(request),
        )
    except AppNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except AppConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc

    await event_bus.publish("app.status", slug=slug, status="archived")
    return result


@router.post("/{slug}/start")
async def post_start_app(
    slug: str,
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
    tmux: TmuxClient = Depends(get_tmux),
    event_bus: EventBus = Depends(get_event_bus),
    user: dict[str, Any] = Depends(require_roles("admin", "operator")),
) -> dict[str, Any]:
    """Start an application in a detached tmux session (admin or operator)."""
    try:
        res = start_app(db, slug=slug, actor_id=user["id"], tmux=tmux, ip=_client_ip(request))
    except AppNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ProcessConflictError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except ProcessExecutionError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc)) from exc

    await event_bus.publish("app.status", slug=slug, status=res["status"])
    return res


@router.post("/{slug}/stop")
async def post_stop_app(
    slug: str,
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
    tmux: TmuxClient = Depends(get_tmux),
    event_bus: EventBus = Depends(get_event_bus),
    user: dict[str, Any] = Depends(require_roles("admin", "operator")),
) -> dict[str, Any]:
    """Stop an application's detached tmux session (admin or operator)."""
    try:
        res = stop_app(db, slug=slug, actor_id=user["id"], tmux=tmux, ip=_client_ip(request))
    except AppNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ProcessExecutionError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc)) from exc

    await event_bus.publish("app.status", slug=slug, status=res["status"])
    return res


@router.post("/{slug}/restart")
async def post_restart_app(
    slug: str,
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
    tmux: TmuxClient = Depends(get_tmux),
    event_bus: EventBus = Depends(get_event_bus),
    user: dict[str, Any] = Depends(require_roles("admin", "operator")),
) -> dict[str, Any]:
    """Restart an application's detached tmux session (admin or operator)."""
    try:
        res = restart_app(db, slug=slug, actor_id=user["id"], tmux=tmux, ip=_client_ip(request))
    except AppNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ProcessConflictError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except ProcessExecutionError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc)) from exc

    await event_bus.publish("app.status", slug=slug, status=res["status"])
    return res
