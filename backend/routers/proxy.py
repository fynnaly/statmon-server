"""Authenticated HTTP reverse-proxy preview (/p/{slug}/...) for running apps."""

from __future__ import annotations

import sqlite3
from typing import Any
from urllib.parse import urlparse

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from backend.core.deps import get_current_user, get_db
from backend.services.registry_service import AppNotFoundError, get_app

router = APIRouter(tags=["preview"])

_HOP_BY_HOP = frozenset(
    {
        "connection",
        "keep-alive",
        "proxy-authenticate",
        "proxy-authorization",
        "te",
        "trailers",
        "transfer-encoding",
        "upgrade",
        "host",
        "content-length",
    }
)


def resolve_preview_base_url(app: dict[str, Any]) -> str:
    """Resolve and validate the local preview base URL for an app."""
    if app["status"] != "running":
        raise ValueError(f"App '{app['slug']}' sedang tidak berjalan (status: {app['status']}).")

    manifest = app.get("manifest") or {}
    preview = manifest.get("preview") or {}
    raw_url = preview.get("url")
    if not raw_url and manifest.get("port"):
        raw_url = f"http://127.0.0.1:{manifest['port']}"

    if not raw_url:
        raise ValueError(f"App '{app['slug']}' tidak memiliki konfigurasi preview URL.")

    parsed = urlparse(raw_url)
    if parsed.scheme not in {"http", "https"} or parsed.hostname not in {"127.0.0.1", "localhost"}:
        raise ValueError("Preview URL hanya diizinkan ke host lokal (127.0.0.1 / localhost).")

    return raw_url.rstrip("/")


@router.api_route(
    "/p/{slug}",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"],
)
@router.api_route(
    "/p/{slug}/{path:path}",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"],
)
async def proxy_app_preview(
    slug: str,
    request: Request,
    path: str = "",
    db: sqlite3.Connection = Depends(get_db),
    _user: dict[str, Any] = Depends(get_current_user),
) -> Response:
    """Forward authenticated HTTP requests to an app's local preview port."""
    try:
        app = get_app(db, slug)
    except AppNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    try:
        base_url = resolve_preview_base_url(app)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc

    target_url = f"{base_url}/{path.lstrip('/')}" if path else f"{base_url}/"
    if request.url.query:
        target_url = f"{target_url}?{request.url.query}"

    fwd_headers = {
        k: v
        for k, v in request.headers.items()
        if k.lower() not in _HOP_BY_HOP and k.lower() != "cookie"
    }
    body = await request.body()

    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as client:
            upstream = await client.request(
                method=request.method,
                url=target_url,
                headers=fwd_headers,
                content=body,
            )
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"App '{slug}' gagal dijangkau lewat preview proxy: {exc}",
        ) from exc

    resp_headers = {
        k: v for k, v in upstream.headers.items() if k.lower() not in _HOP_BY_HOP
    }
    return Response(
        content=upstream.content,
        status_code=upstream.status_code,
        headers=resp_headers,
    )
