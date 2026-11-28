"""Pydantic schemas for alerts and alert acknowledgment endpoints."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel

AlertAction = Literal["ack", "mute", "snooze", "unack"]


class AlertItem(BaseModel):
    """Single alert row returned by /api/alerts."""

    id: int
    kind: str
    severity: str
    app_id: str | None = None
    msg: str
    first_seen: str
    last_seen: str
    count: int
    acked_at: str | None = None


class AlertListResponse(BaseModel):
    """Response payload for GET /api/alerts."""

    items: list[AlertItem]
    unread_count: int


class AlertPatchRequest(BaseModel):
    """Payload for PATCH /api/alerts/{id}."""

    action: AlertAction = "ack"
