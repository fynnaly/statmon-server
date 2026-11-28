"""Pydantic schemas for deployment history, deploy, and rollback requests."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

DeployStrategy = Literal["rolling", "stop_start"]


class DeployRequest(BaseModel):
    """Payload for POST /api/apps/{slug}/deploy."""

    branch: str | None = Field(default=None, max_length=64, pattern=r"^[a-zA-Z0-9_./-]+$")
    strategy: DeployStrategy = "rolling"


class RollbackRequest(BaseModel):
    """Payload for POST /api/apps/{slug}/rollback."""

    ref: str | None = Field(default=None, max_length=64, pattern=r"^[a-zA-Z0-9_.-]+$")


class DeploymentItem(BaseModel):
    """Row from deployments table."""

    id: int
    app_id: str
    action: str
    ref: str | None = None
    status: str
    started_at: str
    finished_at: str | None = None
    log_path: str | None = None
