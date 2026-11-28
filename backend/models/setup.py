"""Pydantic schemas for initial setup wizard."""

from __future__ import annotations

from pydantic import BaseModel, Field


class SetupRequest(BaseModel):
    """Payload for POST /api/setup to create the first admin account."""

    username: str = Field(min_length=3, max_length=32, pattern=r"^[a-zA-Z0-9_.-]+$")
    name: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=8, max_length=256)
    email: str | None = Field(default=None, max_length=120)


class SetupStatusResponse(BaseModel):
    """Response payload for GET /api/setup."""

    setup_required: bool
