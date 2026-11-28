"""Unit and integration tests for setup wizard guard and bootstrap."""

from __future__ import annotations

import importlib.util
import tempfile
import unittest
from pathlib import Path

from backend.core.audit import query_audit
from backend.core.database import init_db
from backend.core.security import lookup_active_session_user
from backend.services.setup_service import (
    SetupAlreadyCompletedError,
    SetupValidationError,
    create_initial_admin,
    has_active_admin,
    is_setup_required,
    is_users_table_empty,
)
from tests.conftest import make_test_settings

HAS_FASTAPI = (
    importlib.util.find_spec("fastapi") is not None
    and importlib.util.find_spec("httpx") is not None
)


class SetupServiceTests(unittest.TestCase):
    def test_bootstrap_creates_first_admin_and_locks_permanently(self) -> None:
        conn = init_db(":memory:")
        try:
            self.assertTrue(is_setup_required(conn))
            self.assertFalse(has_active_admin(conn))
            self.assertTrue(is_users_table_empty(conn))

            with self.assertRaises(SetupValidationError):
                create_initial_admin(
                    conn,
                    username="x",
                    name="Admin",
                    password="password-123",
                )

            with self.assertRaises(SetupValidationError):
                create_initial_admin(
                    conn,
                    username="ghif",
                    name="Ghif",
                    password="short",
                )

            payload, token = create_initial_admin(
                conn,
                username="ghif",
                name="Ghifari",
                password="password-kuat-123",
                email="ghif@example.com",
                ip="127.0.0.1",
            )
            self.assertEqual(payload["role"], "admin")
            self.assertEqual(payload["user"]["username"], "ghif")
            self.assertFalse(is_setup_required(conn))
            self.assertTrue(has_active_admin(conn))
            self.assertFalse(is_users_table_empty(conn))

            session_user = lookup_active_session_user(conn, token)
            self.assertIsNotNone(session_user)
            self.assertEqual(session_user["username"], "ghif")

            audit_rows = query_audit(conn, action="setup.complete")
            self.assertEqual(len(audit_rows), 1)
            self.assertEqual(audit_rows[0]["target"], "ghif")

            with self.assertRaises(SetupAlreadyCompletedError):
                create_initial_admin(
                    conn,
                    username="second",
                    name="Second",
                    password="password-kuat-123",
                )
        finally:
            conn.close()


@unittest.skipUnless(HAS_FASTAPI, "fastapi and httpx must be installed to run HTTP setup tests")
class SetupHttpTests(unittest.TestCase):
    def test_setup_guard_blocks_until_first_admin_created(self) -> None:
        from fastapi.testclient import TestClient

        from backend.main import create_app

        with tempfile.TemporaryDirectory() as tmpdir:
            settings = make_test_settings(Path(tmpdir))
            app = create_app(settings=settings)
            with TestClient(app) as client:
                health = client.get("/api/health")
                self.assertEqual(health.status_code, 200)

                status_res = client.get("/api/setup")
                self.assertEqual(status_res.status_code, 200)
                self.assertEqual(status_res.json(), {"setup_required": True})

                blocked_me = client.get("/api/auth/me")
                self.assertEqual(blocked_me.status_code, 503)
                self.assertEqual(blocked_me.json(), {"setup_required": True})

                blocked_login = client.post(
                    "/api/auth/login",
                    json={"username": "ghif", "password": "secret"},
                )
                self.assertEqual(blocked_login.status_code, 503)
                self.assertEqual(blocked_login.json(), {"setup_required": True})

                setup_res = client.post(
                    "/api/setup",
                    json={
                        "username": "ghif",
                        "name": "Ghifari",
                        "password": "password-kuat-123",
                    },
                )
                self.assertEqual(setup_res.status_code, 201)
                self.assertEqual(setup_res.json()["role"], "admin")

                # Session cookie issued automatically on setup
                me_res = client.get("/api/auth/me")
                self.assertEqual(me_res.status_code, 200)
                self.assertEqual(me_res.json()["user"]["username"], "ghif")

                # Subsequent POST /api/setup permanently blocked
                second = client.post(
                    "/api/setup",
                    json={
                        "username": "other",
                        "name": "Other",
                        "password": "password-kuat-123",
                    },
                )
                self.assertEqual(second.status_code, 403)


if __name__ == "__main__":
    unittest.main()
