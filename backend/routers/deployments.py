"""Deployment history, git deploy/rollback, and Tailscale status endpoints."""

from __future__ import annotations

import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from backend.core.deps import get_current_user, get_db, get_tmux, require_roles
from backend.infra.tmux import TmuxClient
from backend.models.deploy import DeploymentItem, DeployRequest, RollbackRequest
from backend.services.deploy_service import (
    DeployExecutionError,
    DeployPreconditionError,
    deploy_app,
    get_tailscale_status,
    list_deployments,
    rollback_app,
)
from backend.services.registry_service import AppNotFoundError

router = APIRouter(tags=["deployments"])


def _client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else None


@router.get("/api/deployments", response_model=list[DeploymentItem])
def get_deployments(
    app: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    db: sqlite3.Connection = Depends(get_db),
    _user: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, Any]]:
    """List deployment and process action history."""
    return list_deployments(db, app_id=app, limit=limit)


@router.post("/api/apps/{slug}/deploy", response_model=DeploymentItem)
def post_deploy_app(
    slug: str,
    payload: DeployRequest,
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
    tmux: TmuxClient = Depends(get_tmux),
    user: dict[str, Any] = Depends(require_roles("admin", "operator")),
) -> dict[str, Any]:
    """Pull latest code and restart app with automatic rollback on failure."""
    try:
        return deploy_app(
            db,
            slug=slug,
            actor_id=user["id"],
            branch=payload.branch,
            strategy=payload.strategy,
            tmux=tmux,
            ip=_client_ip(request),
        )
    except AppNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except DeployPreconditionError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except DeployExecutionError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc)) from exc


@router.post("/api/apps/{slug}/rollback", response_model=DeploymentItem)
def post_rollback_app(
    slug: str,
    payload: RollbackRequest,
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
    tmux: TmuxClient = Depends(get_tmux),
    user: dict[str, Any] = Depends(require_roles("admin", "operator")),
) -> dict[str, Any]:
    """Rollback app repository to a previous commit and restart."""
    try:
        return rollback_app(
            db,
            slug=slug,
            actor_id=user["id"],
            ref=payload.ref,
            tmux=tmux,
            ip=_client_ip(request),
        )
    except AppNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except DeployPreconditionError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except DeployExecutionError as exc:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=str(exc)) from exc


@router.get("/api/system/tailscale")
def get_tailscale(
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Return Tailscale tailnet connection and serve URL status."""
    return get_tailscale_status()
