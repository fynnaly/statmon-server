"""Alert listing and acknowledgment HTTP endpoints (/api/alerts)."""

from __future__ import annotations

import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from backend.core.deps import get_current_user, get_db, require_roles
from backend.models.alert import AlertItem, AlertListResponse, AlertPatchRequest
from backend.services.alert_service import (
    AlertNotFoundError,
    ack_all_alerts,
    list_alerts,
    update_alert_state,
)

router = APIRouter(prefix="/api/alerts", tags=["alerts"])


def _client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else None


@router.get("", response_model=AlertListResponse)
def get_alerts(
    severity: str | None = Query(default=None),
    acked: str | None = Query(default=None),
    db: sqlite3.Connection = Depends(get_db),
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """List alerts with optional severity and acked filters."""
    try:
        return list_alerts(db, severity=severity, acked=acked)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/ack-all")
def post_ack_all_alerts(
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
    user: dict[str, Any] = Depends(require_roles("admin", "operator")),
) -> dict[str, int]:
    """Mark all unread alerts as acknowledged (admin or operator)."""
    count = ack_all_alerts(db, actor_id=user["id"], ip=_client_ip(request))
    return {"acked": count}


@router.patch("/{alert_id}", response_model=AlertItem)
def patch_alert(
    alert_id: int,
    payload: AlertPatchRequest,
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
    user: dict[str, Any] = Depends(require_roles("admin", "operator")),
) -> dict[str, Any]:
    """Acknowledge, mute, snooze, or unacknowledge a single alert (admin or operator)."""
    try:
        return update_alert_state(
            db,
            alert_id=alert_id,
            actor_id=user["id"],
            action=payload.action,
            ip=_client_ip(request),
        )
    except AlertNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
