"""Pydantic schemas for system metrics, battery, stats history, and Android actions."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

StatsRange = Literal["1h", "24h", "30d", "1y"]
StatsBucket = Literal["auto", "raw", "hour", "day"]


class AndroidActionRequest(BaseModel):
    """Payload for POST /api/system/android-action."""

    action: str = Field(min_length=1, max_length=64)
    arg: Any = None


class MetricPoint(BaseModel):
    """Single time-series point from metrics table."""

    ts: int
    cpu_avg: float | None = None
    cpu_max: float | None = None
    mem_avg: float | None = None
    mem_max: float | None = None
    disk: float | None = None
    net_rx: float | None = None
    net_tx: float | None = None


class MetricsHistoryResponse(BaseModel):
    """Historical metrics response for /api/system/stats and /api/apps/{slug}/stats."""

    app_id: str | None = None
    range: str
    bucket: str
    points: list[MetricPoint]
