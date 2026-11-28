"""Health check endpoint."""

from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends

from backend.core.deps import get_db

router = APIRouter(prefix="/api", tags=["health"])


@router.get("/health")
def health_check(db: sqlite3.Connection = Depends(get_db)) -> dict[str, object]:
    """Verify server and SQLite readiness."""
    db.execute("SELECT 1").fetchone()
    return {"status": "ok", "ok": True, "version": "0.1.0"}
