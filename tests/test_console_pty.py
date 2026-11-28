"""Unit tests for PTY console bridge (locking, scrollback, Ctrl+C, resize, signal, idle)."""

from __future__ import annotations

import asyncio
import json
import subprocess
import unittest
from collections.abc import Callable

from backend.core.audit import query_audit
from backend.core.database import init_db
from backend.core.security import SESSION_COOKIE_NAME
from backend.infra.pty_bridge import LineRingBuffer, PtyConsoleManager, PtyError
from backend.infra.tmux import TmuxClient
from backend.services.auth_service import authenticate_user
from backend.services.setup_service import create_initial_admin
from backend.services.user_service import create_user
from backend.services.ws_service import (
    CONSOLE_ALLOWED_ROLES,
    authenticate_ws_credentials,
    serve_console_session,
)
from backend.core.security import LoginRateLimiter


class _FakeDisconnect(Exception):
    pass


class FakePtyTransport:
    """In-memory mock PtyTransport simulating PTY bytes, resize, and EOF."""

    def __init__(self) -> None:
        self.written: list[bytes] = []
        self.resizes: list[tuple[int, int]] = []
        self.closed = False
        self._on_data: Callable[[bytes], None] | None = None
        self._on_eof: Callable[[int], None] | None = None

    def start_read(
        self,
        loop: asyncio.AbstractEventLoop,
        on_data: Callable[[bytes], None],
        on_eof: Callable[[int], None],
    ) -> None:
        self._on_data = on_data
        self._on_eof = on_eof

    def emit_output(self, text: str) -> None:
        if self._on_data:
            self._on_data(text.encode("utf-8"))

    def emit_eof(self, code: int = 0) -> None:
        if self._on_eof:
            self._on_eof(code)

    def write(self, data: bytes) -> None:
        self.written.append(data)

    def resize(self, cols: int, rows: int) -> None:
        self.resizes.append((cols, rows))

    def close(self) -> None:
        self.closed = True


def _fake_tmux_runner(alive: bool = True) -> Callable[..., subprocess.CompletedProcess[str]]:
    def _run(args: list[str], *, timeout: float = 10.0) -> subprocess.CompletedProcess[str]:
        sub = args[1] if len(args) > 1 else ""
        if sub == "has-session":
            return subprocess.CompletedProcess(args, 0 if alive else 1, "", "")
        if sub == "list-panes":
            return subprocess.CompletedProcess(args, 0 if alive else 1, "5555\n" if alive else "", "")
        return subprocess.CompletedProcess(args, 0, "", "")

    return _run


class RingBufferTests(unittest.TestCase):
    def test_ring_buffer_caps_at_max_lines(self) -> None:
        buf = LineRingBuffer(max_lines=3)
        for i in range(5):
            buf.append(f"line-{i}\n")
        self.assertEqual(buf.line_count(), 3)
        self.assertEqual(buf.contents(), "line-2\nline-3\nline-4\n")


class ConsoleAuthRoleTests(unittest.TestCase):
    def test_viewer_is_forbidden_from_console(self) -> None:
        conn = init_db(":memory:")
        try:
            payload, _ = create_initial_admin(
                conn,
                username="admin1",
                name="Admin",
                password="admin-password-123",
            )
            create_user(
                conn,
                actor_id=int(payload["user"]["id"]),
                username="viewer1",
                name="Viewer",
                password="viewer-password-123",
                role="viewer",
            )
            _, viewer_token = authenticate_user(
                conn,
                username="viewer1",
                password="viewer-password-123",
                rate_limiter=LoginRateLimiter(),
            )
            user, code, reason = authenticate_ws_credentials(
                conn,
                cookies={SESSION_COOKIE_NAME: viewer_token},
                headers={},
                allowed_roles=CONSOLE_ALLOWED_ROLES,
            )
            self.assertIsNone(user)
            self.assertEqual(code, 4403)
            self.assertEqual(reason, "forbidden")
        finally:
            conn.close()


class ConsolePtySessionTests(unittest.IsolatedAsyncioTestCase):
    async def test_multi_viewer_locking_ctrl_c_resize_and_scrollback(self) -> None:
        transports: list[FakePtyTransport] = []

        def factory(slug: str) -> FakePtyTransport:
            t = FakePtyTransport()
            transports.append(t)
            return t

        manager = PtyConsoleManager(
            transport_factory=factory,
            tmux=TmuxClient(runner=_fake_tmux_runner(alive=True)),
            max_scrollback_lines=2000,
            idle_timeout=0.05,
        )

        conn = init_db(":memory:")
        try:
            payload, _ = create_initial_admin(
                conn,
                username="ghif",
                name="Ghifari",
                password="admin-password-123",
            )
            user = payload["user"]

            out1: list[dict] = []
            in1: asyncio.Queue[str] = asyncio.Queue()
            out2: list[dict] = []
            in2: asyncio.Queue[str] = asyncio.Queue()

            async def recv1() -> str:
                msg = await in1.get()
                if msg == "__CLOSE__":
                    raise _FakeDisconnect()
                return msg

            async def recv2() -> str:
                msg = await in2.get()
                if msg == "__CLOSE__":
                    raise _FakeDisconnect()
                return msg

            t1 = asyncio.create_task(
                serve_console_session(
                    conn=conn,
                    manager=manager,
                    slug="absen-app",
                    user=user,
                    send_json=lambda d: _append_async(out1, d),
                    receive_text=recv1,
                    disconnect_exc=(_FakeDisconnect,),
                )
            )
            await asyncio.sleep(0.01)
            self.assertEqual(len(transports), 1)
            transport = transports[0]
            transport.emit_output("booting...\n")
            await asyncio.sleep(0.01)

            # Viewer 2 joins and immediately receives scrollback
            t2 = asyncio.create_task(
                serve_console_session(
                    conn=conn,
                    manager=manager,
                    slug="absen-app",
                    user=user,
                    send_json=lambda d: _append_async(out2, d),
                    receive_text=recv2,
                    disconnect_exc=(_FakeDisconnect,),
                )
            )
            await asyncio.sleep(0.01)
            self.assertIn({"t": "out", "d": "booting...\n"}, out2)

            # Viewer 1 claims exclusive write lock and sends Ctrl+C (0x03) + resize
            await in1.put(json.dumps({"t": "in", "d": "\x03"}))
            await in1.put(json.dumps({"t": "resize", "c": 120, "r": 40}))
            await asyncio.sleep(0.01)
            self.assertEqual(transport.written, [b"\x03"])
            self.assertEqual(transport.resizes, [(120, 40)])

            # Viewer 2 cannot write while Viewer 1 holds lock
            await in2.put(json.dumps({"t": "in", "d": "ls\n"}))
            await asyncio.sleep(0.01)
            self.assertEqual(transport.written, [b"\x03"])
            self.assertTrue(any(m.get("t") == "error" for m in out2))

            # Viewer 1 disconnects -> Viewer 2 can now acquire write lock
            await in1.put("__CLOSE__")
            await t1
            await in2.put(json.dumps({"t": "in", "d": "pwd\n"}))
            await asyncio.sleep(0.01)
            self.assertEqual(transport.written, [b"\x03", b"pwd\n"])

            # Viewer 2 disconnects -> idle timeout closes PTY session
            await in2.put("__CLOSE__")
            await t2
            await asyncio.sleep(0.08)
            self.assertTrue(transport.closed)
            self.assertIsNone(manager.get_session("absen-app"))

            audits = query_audit(conn, action="console.open")
            self.assertEqual(len(audits), 2)
        finally:
            manager.close_all()
            conn.close()

    async def test_rejects_when_tmux_session_not_running(self) -> None:
        manager = PtyConsoleManager(
            transport_factory=lambda slug: FakePtyTransport(),
            tmux=TmuxClient(runner=_fake_tmux_runner(alive=False)),
        )
        with self.assertRaises(PtyError):
            await manager.get_or_create_session("absen-app")


async def _append_async(target: list[dict], item: dict) -> None:
    target.append(item)


if __name__ == "__main__":
    unittest.main()
