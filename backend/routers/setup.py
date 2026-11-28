"""Setup wizard HTTP endpoints for bootstrapping the first admin."""

from __future__ import annotations

import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from backend.core.deps import get_db
from backend.core.security import SESSION_COOKIE_NAME
from backend.models.auth import AuthMeResponse
from backend.models.setup import SetupRequest, SetupStatusResponse
from backend.services.auth_service import SESSION_TTL_DAYS
from backend.services.setup_service import (
    SetupAlreadyCompletedError,
    SetupValidationError,
    create_initial_admin,
    is_setup_required,
)

router = APIRouter(prefix="/api/setup", tags=["setup"])


def _client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else None


def _is_https_request(request: Request) -> bool:
    proto = request.headers.get("x-forwarded-proto", "")
    return request.url.scheme == "https" or proto.lower() == "https"


@router.get("", response_model=SetupStatusResponse)
def get_setup_status(db: sqlite3.Connection = Depends(get_db)) -> dict[str, bool]:
    """Report whether initial admin setup is still required."""
    return {"setup_required": is_setup_required(db)}


@router.post("", response_model=AuthMeResponse, status_code=status.HTTP_201_CREATED)
def complete_setup(
    payload: SetupRequest,
    request: Request,
    response: Response,
    db: sqlite3.Connection = Depends(get_db),
) -> dict[str, Any]:
    """Create the very first admin user; permanently disabled once any user exists."""
    try:
        auth_payload, raw_token = create_initial_admin(
            db,
            username=payload.username,
            name=payload.name,
            password=payload.password,
            email=payload.email,
            ip=_client_ip(request),
            ua=request.headers.get("user-agent"),
        )
    except SetupAlreadyCompletedError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    except SetupValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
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
