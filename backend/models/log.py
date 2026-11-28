"""Pydantic schemas for centralized log query responses."""

from __future__ import annotations

from pydantic import BaseModel


class LogEntry(BaseModel):
    """Single indexed log entry returned by GET /api/logs."""

    id: int
    app_id: str | None = None
    level: str
    ts: int
    source: str
    msg: str
    file_id: int | None = None
    byte_offset: int


class LogQueryResponse(BaseModel):
    """Cursor-paginated response for GET /api/logs."""

    items: list[LogEntry]
    next_cursor: int | None = None
    has_more: bool
    counts: dict[str, int]
