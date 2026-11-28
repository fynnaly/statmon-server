"""Unit and integration tests for user management, sessions, and audit endpoints."""

from __future__ import annotations

import importlib.util
import tempfile
import unittest
from pathlib import Path

from backend.core.audit import query_audit
from backend.core.database import init_db
from backend.core.security import LoginRateLimiter, lookup_active_session_user
from backend.services.auth_service import InvalidCredentialsError, authenticate_user
from backend.services.setup_service import create_initial_admin
from backend.services.user_service import (
    DuplicateUsernameError,
    SessionNotFoundError,
    UserGuardError,
    activate_user,
    create_user,
    deactivate_user,
    list_own_sessions,
    list_users,
    reset_user_password,
    revoke_own_session,
    update_user,
)
from tests.conftest import make_test_settings

HAS_FASTAPI = (
    importlib.util.find_spec("fastapi") is not None
    and importlib.util.find_spec("httpx") is not None
)


class UserServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.conn = init_db(":memory:")
        payload, self.admin_token = create_initial_admin(
            self.conn,
            username="admin1",
            name="Admin Utama",
            password="admin-password-123",
        )
        self.admin_id = int(payload["user"]["id"])

    def tearDown(self) -> None:
        self.conn.close()

    def test_create_list_filter_and_duplicate_username(self) -> None:
        op = create_user(
            self.conn,
            actor_id=self.admin_id,
            username="operator1",
            name="Operator Satu",
            password="op-password-123",
            role="operator",
            email="op@example.com",
        )
        self.assertEqual(op["role"], "operator")
        self.assertTrue(op["must_change_password"])

        with self.assertRaises(DuplicateUsernameError):
            create_user(
                self.conn,
                actor_id=self.admin_id,
                username="operator1",
                name="Duplicate",
                password="op-password-123",
                role="viewer",
            )

        self.assertEqual(len(list_users(self.conn)), 2)
        self.assertEqual(len(list_users(self.conn, role="operator")), 1)
        self.assertEqual(len(list_users(self.conn, q="Satu")), 1)
        self.assertEqual(len(list_users(self.conn, status="inactive")), 0)

    def test_admin_self_protection_and_last_admin_guard(self) -> None:
        # Admin cannot demote or deactivate self
        with self.assertRaises(UserGuardError):
            update_user(
                self.conn,
                actor_id=self.admin_id,
                target_user_id=self.admin_id,
                role="operator",
            )
        with self.assertRaises(UserGuardError):
            deactivate_user(self.conn, actor_id=self.admin_id, target_user_id=self.admin_id)

        # Create a second admin; first admin cannot demote/deactivate last admin if only 1 exists,
        # but with 2 active admins, deactivating the second succeeds, then demoting/deactivating self still fails.
        admin2 = create_user(
            self.conn,
            actor_id=self.admin_id,
            username="admin2",
            name="Admin Kedua",
            password="admin2-password-123",
            role="admin",
        )
        deactivated = deactivate_user(
            self.conn,
            actor_id=self.admin_id,
            target_user_id=admin2["id"],
        )
        self.assertFalse(deactivated["is_active"])

        reactivated = activate_user(
            self.conn,
            actor_id=self.admin_id,
            target_user_id=admin2["id"],
        )
        self.assertTrue(reactivated["is_active"])

        # Now admin2 tries to demote admin1 -> allowed since admin2 is also active admin;
        # afterwards admin2 is the last active admin so admin1 cannot demote admin2.
        update_user(
            self.conn,
            actor_id=admin2["id"],
            target_user_id=self.admin_id,
            role="operator",
        )
        with self.assertRaises(UserGuardError):
            update_user(
                self.conn,
                actor_id=self.admin_id,
                target_user_id=admin2["id"],
                role="viewer",
            )

    def test_deactivate_and_reset_password_revoke_sessions(self) -> None:
        viewer = create_user(
            self.conn,
            actor_id=self.admin_id,
            username="viewer1",
            name="Viewer Satu",
            password="viewer-password-123",
            role="viewer",
        )
        limiter = LoginRateLimiter()
        _, token = authenticate_user(
            self.conn,
            username="viewer1",
            password="viewer-password-123",
            rate_limiter=limiter,
        )
        self.assertIsNotNone(lookup_active_session_user(self.conn, token))

        updated, temp_pw = reset_user_password(
            self.conn,
            actor_id=self.admin_id,
            target_user_id=viewer["id"],
        )
        self.assertTrue(updated["must_change_password"])
        self.assertIsNone(lookup_active_session_user(self.conn, token))

        # Old password rejected, temp password works
        with self.assertRaises(InvalidCredentialsError):
            authenticate_user(
                self.conn,
                username="viewer1",
                password="viewer-password-123",
                rate_limiter=limiter,
            )
        _, new_token = authenticate_user(
            self.conn,
            username="viewer1",
            password=temp_pw,
            rate_limiter=limiter,
        )
        self.assertIsNotNone(lookup_active_session_user(self.conn, new_token))

        sessions = list_own_sessions(self.conn, user_id=viewer["id"])
        self.assertEqual(len(sessions), 1)
        revoke_own_session(self.conn, user_id=viewer["id"], session_id=sessions[0]["id"])
        self.assertIsNone(lookup_active_session_user(self.conn, new_token))

        with self.assertRaises(SessionNotFoundError):
            revoke_own_session(self.conn, user_id=viewer["id"], session_id=sessions[0]["id"])

        audit_entries = query_audit(self.conn, actor="admin1", action="user.reset_password")
        self.assertEqual(len(audit_entries), 1)
        self.assertEqual(audit_entries[0]["target"], "viewer1")


@unittest.skipUnless(HAS_FASTAPI, "fastapi and httpx must be installed to run HTTP users tests")
class UsersAndAuditHttpTests(unittest.TestCase):
    def test_admin_crud_and_non_admin_forbidden(self) -> None:
        from fastapi.testclient import TestClient

        from backend.main import create_app

        with tempfile.TemporaryDirectory() as tmpdir:
            settings = make_test_settings(Path(tmpdir))
            app = create_app(settings=settings)
            with TestClient(app) as client:
                setup = client.post(
                    "/api/setup",
                    json={
                        "username": "ghif",
                        "name": "Ghifari",
                        "password": "admin-password-123",
                    },
                )
                self.assertEqual(setup.status_code, 201)

                created = client.post(
                    "/api/users",
                    json={
                        "username": "op1",
                        "name": "Operator Satu",
                        "role": "operator",
                        "password": "op-password-123",
                    },
                )
                self.assertEqual(created.status_code, 201)
                op_id = created.json()["id"]

                # Username cannot be updated (extra="forbid" -> 422)
                bad_patch = client.patch(
                    f"/api/users/{op_id}",
                    json={"username": "op2"},
                )
                self.assertEqual(bad_patch.status_code, 422)

                audit_res = client.get("/api/audit?actor=ghif")
                self.assertEqual(audit_res.status_code, 200)
                self.assertGreaterEqual(len(audit_res.json()), 2)

                # Switch to operator session -> admin endpoints must return 403
                client.post(
                    "/api/auth/login",
                    json={"username": "op1", "password": "op-password-123"},
                )
                self.assertEqual(client.get("/api/users").status_code, 403)
                self.assertEqual(client.get("/api/audit").status_code, 403)
                self.assertEqual(client.get("/api/users/me/sessions").status_code, 200)


if __name__ == "__main__":
    unittest.main()
