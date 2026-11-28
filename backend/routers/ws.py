"""WebSocket endpoints (/ws/events and /ws/console/{slug})."""

from __future__ import annotations

import sqlite3
from contextlib import suppress

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from backend.core.events import EventBus
from backend.infra.pty_bridge import PtyConsoleManager
from backend.services.registry_service import AppNotFoundError, get_app
from backend.services.ws_service import (
    CONSOLE_ALLOWED_ROLES,
    authenticate_ws_credentials,
    forward_bus_events,
    serve_console_session,
)

router = APIRouter(tags=["ws"])


@router.websocket("/ws/events")
async def ws_events(websocket: WebSocket) -> None:
    """Broadcast real-time panel events (app.status, metrics.tick, log.line, alert.new)."""
    db: sqlite3.Connection = websocket.app.state.db
    event_bus: EventBus = websocket.app.state.events

    user, close_code, close_reason = authenticate_ws_credentials(
        db,
        cookies=websocket.cookies,
        headers=websocket.headers,
    )
    if user is None:
        await websocket.close(code=close_code or 4401, reason=close_reason or "unauthorized")
        return

    await websocket.accept()
    with suppress(WebSocketDisconnect):
        await forward_bus_events(
            event_bus,
            websocket.send_json,
            websocket.receive_text,
            disconnect_exc=(WebSocketDisconnect,),
        )


@router.websocket("/ws/console/{slug}")
async def ws_console(websocket: WebSocket, slug: str) -> None:
    """Interactive PTY console attached to an app's tmux session (admin & operator only)."""
    db: sqlite3.Connection = websocket.app.state.db
    manager: PtyConsoleManager = websocket.app.state.console_manager

    user, close_code, close_reason = authenticate_ws_credentials(
        db,
        cookies=websocket.cookies,
        headers=websocket.headers,
        allowed_roles=CONSOLE_ALLOWED_ROLES,
    )
    if user is None:
        await websocket.close(code=close_code or 4401, reason=close_reason or "unauthorized")
        return

    try:
        get_app(db, slug)
    except AppNotFoundError:
        await websocket.close(code=4404, reason="app_not_found")
        return

    await websocket.accept()
    client_ip = websocket.client.host if websocket.client else None
    with suppress(WebSocketDisconnect):
        await serve_console_session(
            conn=db,
            manager=manager,
            slug=slug,
            user=user,
            send_json=websocket.send_json,
            receive_text=websocket.receive_text,
            ip=client_ip,
            disconnect_exc=(WebSocketDisconnect,),
        )
