"""Pydantic schemas for authentication endpoints."""

from __future__ import annotations

from pydantic import BaseModel, Field


class LoginRequest(BaseModel):
    """Credentials payload for POST /api/auth/login."""

    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)


class ChangePasswordRequest(BaseModel):
    """Payload for PATCH /api/auth/password."""

    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=8, max_length=256)


class UserPublic(BaseModel):
    """Public user representation without password hash."""

    id: int
    username: str
    name: str
    email: str | None = None
    role: str
    is_active: bool
    must_change_password: bool
    created_at: str
    last_login_at: str | None = None


class AuthMeResponse(BaseModel):
    """Response payload for /api/auth/login and /api/auth/me."""

    user: UserPublic
    role: str
    permissions: list[str]
