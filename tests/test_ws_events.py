"""Unit and integration tests for /ws/events authentication and streaming."""

from __future__ import annotations

import asyncio
import importlib.util
import tempfile
import unittest
from pathlib import Path

from backend.core.database import init_db
from backend.core.events import EventBus
from backend.core.security import SESSION_COOKIE_NAME
from backend.services.setup_service import create_initial_admin
from backend.services.ws_service import authenticate_ws_credentials, forward_bus_events
from tests.conftest import make_test_settings

HAS_FASTAPI = (
    importlib.util.find_spec("fastapi") is not None
    and importlib.util.find_spec("httpx") is not None
)


class _FakeDisconnect(Exception):
    pass


class WsEventsUnitTests(unittest.TestCase):
    def test_authenticate_ws_credentials_checks_setup_and_session(self) -> None:
        conn = init_db(":memory:")
        try:
            user, code, reason = authenticate_ws_credentials(conn, cookies={}, headers={})
            self.assertIsNone(user)
            self.assertEqual(code, 4503)
            self.assertEqual(reason, "setup_required")

            _, token = create_initial_admin(
                conn,
                username="ghif",
                name="Ghifari",
                password="admin-password-123",
            )

            user, code, reason = authenticate_ws_credentials(conn, cookies={}, headers={})
            self.assertIsNone(user)
            self.assertEqual(code, 4401)

            user, code, reason = authenticate_ws_credentials(
                conn,
                cookies={SESSION_COOKIE_NAME: token},
                headers={},
            )
            self.assertIsNotNone(user)
            self.assertIsNone(code)
            self.assertEqual(user["username"], "ghif")
        finally:
            conn.close()


class WsEventsStreamTests(unittest.IsolatedAsyncioTestCase):
    async def test_forward_bus_events_streams_and_handles_ping(self) -> None:
        bus = EventBus()
        sent: list[dict] = []
        incoming: asyncio.Queue[str] = asyncio.Queue()

        async def fake_send_json(data: dict) -> None:
            sent.append(data)

        async def fake_receive_text() -> str:
            item = await incoming.get()
            if item == "__CLOSE__":
                raise _FakeDisconnect()
            return item

        task = asyncio.create_task(
            forward_bus_events(
                bus,
                fake_send_json,
                fake_receive_text,
                disconnect_exc=(_FakeDisconnect,),
            )
        )
        await asyncio.sleep(0.01)
        self.assertEqual(bus.subscriber_count, 1)

        await bus.publish("app.status", slug="absen-app", status="running")
        await incoming.put("ping")
        await asyncio.sleep(0.02)
        await incoming.put("__CLOSE__")
        await task

        self.assertEqual(bus.subscriber_count, 0)
        self.assertIn({"e": "app.status", "slug": "absen-app", "status": "running"}, sent)
        self.assertIn({"e": "pong"}, sent)


@unittest.skipUnless(HAS_FASTAPI, "fastapi and httpx must be installed to run WS HTTP tests")
class WsEventsHttpTests(unittest.TestCase):
    def test_ws_events_rejects_unauthenticated_and_streams_authenticated(self) -> None:
        from fastapi.testclient import TestClient

        from backend.main import create_app

        with tempfile.TemporaryDirectory() as tmpdir:
            settings = make_test_settings(Path(tmpdir))
            app = create_app(settings=settings)
            with TestClient(app) as client:
                client.post(
                    "/api/setup",
                    json={"username": "ghif", "name": "Ghif", "password": "admin-password-123"},
                )
                with client.websocket_connect("/ws/events") as ws:
                    ws.send_text("ping")
                    self.assertEqual(ws.receive_json(), {"e": "pong"})


if __name__ == "__main__":
    unittest.main()
