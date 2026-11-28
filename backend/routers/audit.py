"""Audit trail query endpoint (admin only)."""

from __future__ import annotations

import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, Query

from backend.core.audit import query_audit
from backend.core.deps import get_db, require_roles

router = APIRouter(prefix="/api/audit", tags=["audit"])


@router.get("")
def get_audit_trail(
    actor: str | None = Query(default=None),
    since: str | None = Query(default=None, alias="from"),
    action: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: sqlite3.Connection = Depends(get_db),
    _admin: dict[str, Any] = Depends(require_roles("admin")),
) -> list[dict[str, Any]]:
    """Return chronological audit entries filtered by actor, timestamp, or action."""
    return query_audit(
        db,
        actor=actor,
        since=since,
        action=action,
        limit=limit,
        offset=offset,
    )
