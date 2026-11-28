"""Authentication HTTP endpoints."""

from __future__ import annotations

import sqlite3
from typing import Any

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Response, status

from backend.core.deps import get_current_user, get_db, get_rate_limiter
from backend.core.security import (
    SESSION_COOKIE_NAME,
    LoginRateLimiter,
    get_permissions_for_role,
)
from backend.models.auth import AuthMeResponse, ChangePasswordRequest, LoginRequest
from backend.services.auth_service import (
    SESSION_TTL_DAYS,
    AccountDisabledError,
    InvalidCredentialsError,
    PasswordValidationError,
    RateLimitedError,
    authenticate_user,
    change_own_password,
    logout_session,
    to_public_user,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else None


def _is_https_request(request: Request) -> bool:
    proto = request.headers.get("x-forwarded-proto", "")
    return request.url.scheme == "https" or proto.lower() == "https"


@router.post("/login", response_model=AuthMeResponse)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: sqlite3.Connection = Depends(get_db),
    rate_limiter: LoginRateLimiter = Depends(get_rate_limiter),
) -> dict[str, Any]:
    """Authenticate user credentials and issue an HTTP-only session cookie."""
    try:
        auth_payload, raw_token = authenticate_user(
            db,
            username=payload.username,
            password=payload.password,
            rate_limiter=rate_limiter,
            ip=_client_ip(request),
            ua=request.headers.get("user-agent"),
        )
    except RateLimitedError as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=str(exc),
            headers={"Retry-After": str(exc.retry_after)},
        ) from exc
    except InvalidCredentialsError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc
    except AccountDisabledError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc

    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_token,
        max_age=SESSION_TTL_DAYS * 86400,
        httponly=True,
        samesite="lax",
        secure=_is_https_request(request),
        path="/",
    )
    return auth_payload


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    db: sqlite3.Connection = Depends(get_db),
    portal_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, bool]:
    """Revoke the current session and clear the session cookie."""
    logout_session(
        db,
        token=portal_session,
        actor_id=current_user["id"],
        ip=_client_ip(request),
    )
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")
    return {"ok": True}


@router.get("/me", response_model=AuthMeResponse)
def me(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Return the authenticated user's profile, role, and effective permissions."""
    public_user = to_public_user(current_user)
    return {
        "user": public_user,
        "role": public_user["role"],
        "permissions": get_permissions_for_role(public_user["role"]),
    }


@router.patch("/password")
def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    db: sqlite3.Connection = Depends(get_db),
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, bool]:
    """Allow an authenticated user to change their own password."""
    try:
        change_own_password(
            db,
            user_id=current_user["id"],
            current_password=payload.current_password,
            new_password=payload.new_password,
            ip=_client_ip(request),
        )
    except PasswordValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    return {"ok": True}
