"""Unit and integration tests for security primitives and auth service/router."""

from __future__ import annotations

import importlib.util
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path

from backend.core.database import init_db
from backend.core.security import (
    LoginRateLimiter,
    hash_password,
    lookup_active_session_user,
    verify_password,
)
from backend.services.auth_service import (
    AccountDisabledError,
    InvalidCredentialsError,
    PasswordValidationError,
    RateLimitedError,
    authenticate_user,
    change_own_password,
    logout_session,
)
from tests.conftest import make_test_settings

HAS_FASTAPI = (
    importlib.util.find_spec("fastapi") is not None
    and importlib.util.find_spec("httpx") is not None
)


class SecurityPrimitivesTests(unittest.TestCase):
    def test_scrypt_hash_and_verify(self) -> None:
        hashed = hash_password("rahasia-kuat")
        self.assertTrue(hashed.startswith("scrypt$16384$8$1$"))
        self.assertTrue(verify_password("rahasia-kuat", hashed))
        self.assertFalse(verify_password("salah", hashed))
        self.assertFalse(verify_password("rahasia-kuat", "invalid-format"))

    def test_rate_limiter_locks_after_five_failures_and_expires(self) -> None:
        now = [100.0]
        limiter = LoginRateLimiter(max_failures=5, lockout_seconds=60, clock=lambda: now[0])

        for _ in range(4):
            self.assertEqual(limiter.record_failure("ip:user"), 0)
            self.assertEqual(limiter.check("ip:user"), 0)

        self.assertEqual(limiter.record_failure("ip:user"), 60)
        self.assertGreater(limiter.check("ip:user"), 0)

        now[0] += 61.0
        self.assertEqual(limiter.check("ip:user"), 0)


class AuthServiceTests(unittest.TestCase):
    def test_login_session_expiry_logout_and_password_change(self) -> None:
        conn = init_db(":memory:")
        try:
            with conn:
                cur = conn.execute(
                    """
                    INSERT INTO users (
                        username, name, role, password_hash,
                        is_active, must_change_password, created_at
                    )
                    VALUES ('admin', 'Admin', 'admin', ?, 1, 1, '2026-11-28T00:00:00Z')
                    """,
                    (hash_password("awal-1234"),),
                )
                user_id = int(cur.lastrowid)
                conn.execute(
                    """
                    INSERT INTO users (username, name, role, password_hash, is_active, created_at)
                    VALUES ('nonaktif', 'Off', 'viewer', ?, 0, '2026-11-28T00:00:00Z')
                    """,
                    (hash_password("awal-1234"),),
                )

            limiter = LoginRateLimiter()
            now = datetime(2026, 11, 28, 12, 0, 0, tzinfo=UTC)

            payload, token = authenticate_user(
                conn,
                username="admin",
                password="awal-1234",
                rate_limiter=limiter,
                ip="127.0.0.1",
                now=now,
            )
            self.assertEqual(payload["role"], "admin")
            self.assertIn("users:manage", payload["permissions"])

            active_user = lookup_active_session_user(
                conn,
                token,
                now_iso=(now + timedelta(days=1)).isoformat().replace("+00:00", "Z"),
            )
            self.assertIsNotNone(active_user)
            self.assertEqual(active_user["username"], "admin")

            # Expired after 30 days
            expired_user = lookup_active_session_user(
                conn,
                token,
                now_iso=(now + timedelta(days=31)).isoformat().replace("+00:00", "Z"),
            )
            self.assertIsNone(expired_user)

            # Change password clears must_change_password
            with self.assertRaises(PasswordValidationError):
                change_own_password(
                    conn,
                    user_id=user_id,
                    current_password="salah",
                    new_password="baru-password",
                )
            change_own_password(
                conn,
                user_id=user_id,
                current_password="awal-1234",
                new_password="baru-password",
            )
            row = conn.execute(
                "SELECT must_change_password FROM users WHERE id = ?",
                (user_id,),
            ).fetchone()
            self.assertEqual(row["must_change_password"], 0)

            # Logout revokes session
            logout_session(conn, token=token, actor_id=user_id)
            self.assertIsNone(
                lookup_active_session_user(
                    conn,
                    token,
                    now_iso=(now + timedelta(hours=1)).isoformat().replace("+00:00", "Z"),
                )
            )

            # Disabled user rejected
            with self.assertRaises(AccountDisabledError):
                authenticate_user(
                    conn,
                    username="nonaktif",
                    password="awal-1234",
                    rate_limiter=limiter,
                    ip="127.0.0.1",
                )

            # Rate limit after 5 failures
            for _ in range(4):
                with self.assertRaises(InvalidCredentialsError):
                    authenticate_user(
                        conn,
                        username="admin",
                        password="wrong",
                        rate_limiter=limiter,
                        ip="10.0.0.2",
                    )
            with self.assertRaises(RateLimitedError):
                authenticate_user(
                    conn,
                    username="admin",
                    password="wrong",
                    rate_limiter=limiter,
                    ip="10.0.0.2",
                )
        finally:
            conn.close()


@unittest.skipUnless(HAS_FASTAPI, "fastapi and httpx must be installed to run HTTP auth tests")
class AuthHttpTests(unittest.TestCase):
    def _seed_user(
        self,
        db_path: Path | str,
        *,
        username: str = "ghif",
        password: str = "rahasia-123",
        role: str = "admin",
    ) -> int:
        conn = init_db(db_path)
        try:
            with conn:
                cur = conn.execute(
                    """
                    INSERT INTO users (
                        username, name, email, role, password_hash,
                        is_active, must_change_password, created_at
                    )
                    VALUES (?, ?, ?, ?, ?, 1, 0, '2026-11-28T00:00:00Z')
                    """,
                    (
                        username,
                        username.title(),
                        f"{username}@example.com",
                        role,
                        hash_password(password),
                    ),
                )
                return int(cur.lastrowid)
        finally:
            conn.close()

    def test_http_login_me_password_logout_and_rate_limit(self) -> None:
        from fastapi.testclient import TestClient

        from backend.main import create_app

        with tempfile.TemporaryDirectory() as tmpdir:
            settings = make_test_settings(Path(tmpdir))
            self._seed_user(settings.db_path, username="ghif", password="password-lama", role="admin")
            app = create_app(settings=settings)
            with TestClient(app) as client:
                self.assertEqual(client.get("/api/auth/me").status_code, 401)

                res = client.post(
                    "/api/auth/login",
                    json={"username": "ghif", "password": "password-lama"},
                )
                self.assertEqual(res.status_code, 200)
                self.assertEqual(res.json()["role"], "admin")

                me_res = client.get("/api/auth/me")
                self.assertEqual(me_res.status_code, 200)
                self.assertEqual(me_res.json()["user"]["username"], "ghif")

                pw_res = client.patch(
                    "/api/auth/password",
                    json={
                        "current_password": "password-lama",
                        "new_password": "password-baru-123",
                    },
                )
                self.assertEqual(pw_res.status_code, 200)

                out_res = client.post("/api/auth/logout")
                self.assertEqual(out_res.status_code, 200)
                self.assertEqual(client.get("/api/auth/me").status_code, 401)

                for _ in range(4):
                    fail = client.post(
                        "/api/auth/login",
                        json={"username": "ghif", "password": "salah"},
                    )
                    self.assertEqual(fail.status_code, 401)
                locked = client.post(
                    "/api/auth/login",
                    json={"username": "ghif", "password": "salah"},
                )
                self.assertEqual(locked.status_code, 429)


if __name__ == "__main__":
    unittest.main()
