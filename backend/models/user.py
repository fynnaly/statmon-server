"""Pydantic schemas for user management, sessions, and audit endpoints."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from backend.models.auth import UserPublic

UserRole = Literal["admin", "operator", "viewer"]


class UserCreateRequest(BaseModel):
    """Payload for POST /api/users."""

    username: str = Field(min_length=3, max_length=32, pattern=r"^[a-zA-Z0-9_.-]+$")
    name: str = Field(min_length=1, max_length=80)
    email: str | None = Field(default=None, max_length=120)
    role: UserRole = "viewer"
    password: str = Field(min_length=8, max_length=256)
    must_change_password: bool = True


class UserUpdateRequest(BaseModel):
    """Payload for PATCH /api/users/{id}. Username cannot be changed."""

    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=80)
    email: str | None = Field(default=None, max_length=120)
    role: UserRole | None = None
    is_active: bool | None = None


class ResetPasswordResponse(BaseModel):
    """Response for POST /api/users/{id}/reset-password."""

    user: UserPublic
    temporary_password: str


class SessionItem(BaseModel):
    """Public representation of a user's active session."""

    id: str
    ip: str | None = None
    ua: str | None = None
    created_at: str
    expires_at: str
    is_current: bool = False
