"""User management and own-session HTTP endpoints."""

from __future__ import annotations

import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from backend.core.deps import get_current_user, get_db, require_roles
from backend.models.auth import UserPublic
from backend.models.user import (
    ResetPasswordResponse,
    SessionItem,
    UserCreateRequest,
    UserUpdateRequest,
)
from backend.services.user_service import (
    DuplicateUsernameError,
    SessionNotFoundError,
    UserGuardError,
    UserNotFoundError,
    UserValidationError,
    activate_user,
    create_user,
    deactivate_user,
    list_own_sessions,
    list_users,
    reset_user_password,
    revoke_own_session,
    update_user,
)

router = APIRouter(prefix="/api/users", tags=["users"])


def _client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else None


@router.get("/me/sessions", response_model=list[SessionItem])
def get_my_sessions(
    db: sqlite3.Connection = Depends(get_db),
    current_user: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, Any]]:
    """List active sessions for the currently authenticated user."""
    return list_own_sessions(
        db,
        user_id=current_user["id"],
        current_session_id=current_user.get("session_id"),
    )


@router.delete("/me/sessions/{sid}")
def delete_my_session(
    sid: str,
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, bool]:
    """Revoke one active session belonging to the current user."""
    try:
        revoke_own_session(
            db,
            user_id=current_user["id"],
            session_id=sid,
            ip=_client_ip(request),
        )
    except SessionNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return {"ok": True}


@router.get("", response_model=list[UserPublic])
def get_users(
    role: str | None = Query(default=None),
    q: str | None = Query(default=None),
    user_status: str | None = Query(default=None, alias="status"),
    db: sqlite3.Connection = Depends(get_db),
    _admin: dict[str, Any] = Depends(require_roles("admin")),
) -> list[dict[str, Any]]:
    """List user accounts with optional role, query, and status filters (admin only)."""
    try:
        return list_users(db, role=role, q=q, status=user_status)
    except UserValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("", response_model=UserPublic, status_code=status.HTTP_201_CREATED)
def post_user(
    payload: UserCreateRequest,
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
    admin: dict[str, Any] = Depends(require_roles("admin")),
) -> dict[str, Any]:
    """Create a new user account (admin only)."""
    try:
        return create_user(
            db,
            actor_id=admin["id"],
            username=payload.username,
            name=payload.name,
            password=payload.password,
            role=payload.role,
            email=payload.email,
            must_change_password=payload.must_change_password,
            ip=_client_ip(request),
        )
    except DuplicateUsernameError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except UserValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.patch("/{user_id}", response_model=UserPublic)
def patch_user(
    user_id: int,
    payload: UserUpdateRequest,
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
    admin: dict[str, Any] = Depends(require_roles("admin")),
) -> dict[str, Any]:
    """Update a user's name, email, role, or active status (admin only)."""
    fields_set = payload.model_fields_set
    try:
        return update_user(
            db,
            actor_id=admin["id"],
            target_user_id=user_id,
            name=payload.name,
            email=payload.email,
            email_provided="email" in fields_set,
            role=payload.role,
            is_active=payload.is_active,
            ip=_client_ip(request),
        )
    except UserNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except (UserValidationError, UserGuardError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/{user_id}/deactivate", response_model=UserPublic)
def post_deactivate_user(
    user_id: int,
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
    admin: dict[str, Any] = Depends(require_roles("admin")),
) -> dict[str, Any]:
    """Deactivate a user and revoke all active sessions (admin only)."""
    try:
        return deactivate_user(
            db,
            actor_id=admin["id"],
            target_user_id=user_id,
            ip=_client_ip(request),
        )
    except UserNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except UserGuardError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc


@router.post("/{user_id}/activate", response_model=UserPublic)
def post_activate_user(
    user_id: int,
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
    admin: dict[str, Any] = Depends(require_roles("admin")),
) -> dict[str, Any]:
    """Re-activate a deactivated user (admin only)."""
    try:
        return activate_user(
            db,
            actor_id=admin["id"],
            target_user_id=user_id,
            ip=_client_ip(request),
        )
    except UserNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.post("/{user_id}/reset-password", response_model=ResetPasswordResponse)
def post_reset_password(
    user_id: int,
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
    admin: dict[str, Any] = Depends(require_roles("admin")),
) -> dict[str, Any]:
    """Generate a temporary password for a user and require change on login (admin only)."""
    try:
        user, temp_password = reset_user_password(
            db,
            actor_id=admin["id"],
            target_user_id=user_id,
            ip=_client_ip(request),
        )
    except UserNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return {"user": user, "temporary_password": temp_password}
