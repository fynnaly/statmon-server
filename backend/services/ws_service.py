"""Pure WebSocket authentication, event streaming, and PTY console protocol helpers."""

from __future__ import annotations

import asyncio
import json
import sqlite3
from collections.abc import Awaitable, Callable, Mapping
from contextlib import suppress
from typing import Any

from backend.core.audit import record_audit
from backend.core.events import EventBus
from backend.core.security import SESSION_COOKIE_NAME, lookup_active_session_user
from backend.infra.pty_bridge import PtyConsoleManager, PtyError, PtySession
from backend.services.setup_service import is_setup_required

CONSOLE_ALLOWED_ROLES: frozenset[str] = frozenset({"admin", "operator"})


def authenticate_ws_credentials(
    conn: sqlite3.Connection,
    *,
    cookies: Mapping[str, str],
    headers: Mapping[str, str],
    allowed_roles: frozenset[str] | None = None,
) -> tuple[dict[str, Any] | None, int | None, str | None]:
    """Validate setup state, session credentials, and optional role restriction."""
    if is_setup_required(conn):
        return None, 4503, "setup_required"

    token = cookies.get(SESSION_COOKIE_NAME)
    if not token:
        auth_header = headers.get("authorization") or headers.get("Authorization") or ""
        if auth_header.lower().startswith("bearer "):
            token = auth_header[7:].strip() or None

    if not token:
        return None, 4401, "unauthorized"

    user = lookup_active_session_user(conn, token)
    if user is None:
        return None, 4401, "invalid_session"

    if allowed_roles is not None and user["role"] not in allowed_roles:
        return None, 4403, "forbidden"

    return user, None, None


async def forward_bus_events(
    event_bus: EventBus,
    send_json: Callable[[dict[str, Any]], Awaitable[None]],
    receive_text: Callable[[], Awaitable[str]],
    *,
    disconnect_exc: tuple[type[BaseException], ...] = (),
) -> None:
    """Stream events from EventBus to a WebSocket client until disconnect."""
    async with event_bus.subscribe() as queue:

        async def _sender() -> None:
            while True:
                event = await queue.get()
                await send_json(event)

        async def _receiver() -> None:
            while True:
                msg = await receive_text()
                if msg == "ping":
                    await send_json({"e": "pong"})

        send_task = asyncio.create_task(_sender())
        recv_task = asyncio.create_task(_receiver())
        try:
            done, pending = await asyncio.wait(
                {send_task, recv_task},
                return_when=asyncio.FIRST_COMPLETED,
            )
            for task in pending:
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task
            for task in done:
                exc = task.exception()
                if exc is not None and not (disconnect_exc and isinstance(exc, disconnect_exc)):
                    raise exc
        finally:
            for task in (send_task, recv_task):
                if not task.done():
                    task.cancel()
                    with suppress(asyncio.CancelledError):
                        await task


async def serve_console_session(
    *,
    conn: sqlite3.Connection,
    manager: PtyConsoleManager,
    slug: str,
    user: dict[str, Any],
    send_json: Callable[[dict[str, Any]], Awaitable[None]],
    receive_text: Callable[[], Awaitable[str]],
    ip: str | None = None,
    disconnect_exc: tuple[type[BaseException], ...] = (),
) -> None:
    """Attach a WebSocket client to a shared PTY console session and relay I/O."""
    try:
        session: PtySession = await manager.get_or_create_session(slug)
    except PtyError as exc:
        await send_json({"t": "error", "msg": str(exc)})
        return

    record_audit(
        conn,
        actor_id=user["id"],
        action="console.open",
        target=slug,
        ip=ip,
    )

    viewer = session.attach()

    async def _sender() -> None:
        while True:
            msg = await viewer.queue.get()
            await send_json(msg)

    async def _receiver() -> None:
        while True:
            raw = await receive_text()
            try:
                frame = json.loads(raw)
            except json.JSONDecodeError:
                await send_json({"t": "error", "msg": "Format pesan konsol bukan JSON valid."})
                continue

            if not isinstance(frame, dict):
                await send_json({"t": "error", "msg": "Frame konsol harus berupa objek JSON."})
                continue

            msg_type = frame.get("t")
            if msg_type == "in":
                data = frame.get("d")
                if not isinstance(data, str):
                    await send_json({"t": "error", "msg": "Field 'd' wajib berupa string."})
                    continue
                ok = await session.write_input(viewer.viewer_id, data)
                if not ok:
                    await send_json(
                        {"t": "error", "msg": "Konsol sedang dikunci oleh viewer lain (mode baca-saja)."}
                    )
            elif msg_type == "resize":
                cols = frame.get("c")
                rows = frame.get("r")
                if not isinstance(cols, int) or not isinstance(rows, int):
                    await send_json({"t": "error", "msg": "Resize membutuhkan integer 'c' dan 'r'."})
                    continue
                await session.resize(viewer.viewer_id, cols, rows)
            elif msg_type == "signal":
                sig_name = frame.get("s")
                if sig_name not in {"SIGTERM", "SIGKILL"}:
                    await send_json({"t": "error", "msg": "Sinyal harus SIGTERM atau SIGKILL."})
                    continue
                if session.writer_id is not None and session.writer_id != viewer.viewer_id:
                    await send_json(
                        {"t": "error", "msg": "Hanya writer aktif yang dapat mengirim sinyal."}
                    )
                    continue
                manager.send_signal(slug, sig_name)
                record_audit(
                    conn,
                    actor_id=user["id"],
                    action="console.signal",
                    target=slug,
                    ip=ip,
                    detail={"signal": sig_name},
                )
            else:
                await send_json({"t": "error", "msg": f"Tipe pesan tidak dikenal: {msg_type!r}"})

    send_task = asyncio.create_task(_sender())
    recv_task = asyncio.create_task(_receiver())
    try:
        done, pending = await asyncio.wait(
            {send_task, recv_task},
            return_when=asyncio.FIRST_COMPLETED,
        )
        for task in pending:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
        for task in done:
            exc = task.exception()
            if exc is not None and not (disconnect_exc and isinstance(exc, disconnect_exc)):
                raise exc
    finally:
        for task in (send_task, recv_task):
            if not task.done():
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task
        session.detach(viewer.viewer_id)
