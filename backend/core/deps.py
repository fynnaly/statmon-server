"""FastAPI request dependency helpers for app state and authentication."""

from __future__ import annotations

import sqlite3
from collections.abc import Callable
from typing import Any, cast

from fastapi import Cookie, Depends, Header, HTTPException, Request, status

from backend.core.config import Settings
from backend.core.events import EventBus
from backend.core.security import (
    SESSION_COOKIE_NAME,
    LoginRateLimiter,
    lookup_active_session_user,
)
from backend.infra.tmux import TmuxClient, default_tmux
from backend.services.metrics_service import MetricsCollector


def get_settings(request: Request) -> Settings:
    """Return the active Settings instance from application state."""
    return cast(Settings, request.app.state.settings)


def get_db(request: Request) -> sqlite3.Connection:
    """Return the SQLite connection from application state."""
    return cast(sqlite3.Connection, request.app.state.db)


def get_event_bus(request: Request) -> EventBus:
    """Return the EventBus instance from application state."""
    return cast(EventBus, request.app.state.events)


def get_rate_limiter(request: Request) -> LoginRateLimiter:
    """Return the LoginRateLimiter instance from application state."""
    return cast(LoginRateLimiter, request.app.state.rate_limiter)


def get_tmux(request: Request) -> TmuxClient:
    """Return the TmuxClient instance from application state."""
    return cast(TmuxClient, getattr(request.app.state, "tmux", default_tmux))


def get_metrics_collector(request: Request) -> MetricsCollector:
    """Return the MetricsCollector instance from application state."""
    return cast(MetricsCollector, request.app.state.metrics)


def _extract_token(cookie_token: str | None, authorization: str | None) -> str | None:
    if cookie_token:
        return cookie_token
    if authorization and authorization.lower().startswith("bearer "):
        bearer = authorization[7:].strip()
        return bearer or None
    return None


def get_current_user(
    db: sqlite3.Connection = Depends(get_db),
    portal_session: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    """FastAPI dependency returning the authenticated active user or raising 401."""
    token = _extract_token(portal_session, authorization)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Autentikasi diperlukan.",
        )

    user = lookup_active_session_user(db, token)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sesi tidak valid atau sudah berakhir.",
        )
    return user


def require_roles(*allowed_roles: str) -> Callable[..., dict[str, Any]]:
    """Return a FastAPI dependency enforcing that the current user has an allowed role."""

    def _guard(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
        if user["role"] not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Anda tidak memiliki izin untuk aksi ini.",
            )
        return user

    return _guard
