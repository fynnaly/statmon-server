"""Centralized log query HTTP endpoint (/api/logs)."""

from __future__ import annotations

import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, status

from backend.core.deps import get_current_user, get_db
from backend.models.log import LogQueryResponse
from backend.services.log_service import query_logs

router = APIRouter(prefix="/api/logs", tags=["logs"])


@router.get("", response_model=LogQueryResponse)
def get_logs(
    app: str | None = Query(default=None),
    level: str | None = Query(default=None),
    from_ts: int | None = Query(default=None, alias="from"),
    to_ts: int | None = Query(default=None, alias="to"),
    q: str | None = Query(default=None),
    cursor: int | None = Query(default=None, ge=1),
    limit: int = Query(default=100, ge=1, le=500),
    db: sqlite3.Connection = Depends(get_db),
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Query aggregated application and panel logs with cursor pagination."""
    try:
        return query_logs(
            db,
            app=app,
            level=level,
            from_ts=from_ts,
            to_ts=to_ts,
            q=q,
            cursor=cursor,
            limit=limit,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
