"""Security primitives: scrypt hashing, token hashing, rate limiting, and session lookup."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import sqlite3
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from backend.core.audit import utc_now_iso

SCRYPT_N = 2**14
SCRYPT_R = 8
SCRYPT_P = 1
SCRYPT_DKLEN = 64
SALT_BYTES = 16
SESSION_COOKIE_NAME = "portal_session"

ROLE_PERMISSIONS: dict[str, tuple[str, ...]] = {
    "viewer": (
        "overview:read",
        "stats:read",
        "logs:read",
    ),
    "operator": (
        "overview:read",
        "stats:read",
        "logs:read",
        "console:open",
        "apps:control",
        "deploy:run",
        "android:action",
    ),
    "admin": (
        "overview:read",
        "stats:read",
        "logs:read",
        "console:open",
        "apps:control",
        "deploy:run",
        "android:action",
        "apps:manage",
        "users:manage",
        "settings:manage",
        "audit:read",
    ),
}


def get_permissions_for_role(role: str) -> list[str]:
    """Return effective permissions list for a given role."""
    return list(ROLE_PERMISSIONS.get(role, ()))


def hash_password(password: str, *, salt: bytes | None = None) -> str:
    """Hash a plaintext password using stdlib hashlib.scrypt."""
    if not password:
        raise ValueError("Password tidak boleh kosong.")
    salt_bytes = salt if salt is not None else secrets.token_bytes(SALT_BYTES)
    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt_bytes,
        n=SCRYPT_N,
        r=SCRYPT_R,
        p=SCRYPT_P,
        dklen=SCRYPT_DKLEN,
    )
    return f"scrypt${SCRYPT_N}${SCRYPT_R}${SCRYPT_P}${salt_bytes.hex()}${derived.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify a plaintext password against a stored scrypt hash in constant time."""
    if not password or not stored_hash:
        return False
    parts = stored_hash.split("$")
    if len(parts) != 6 or parts[0] != "scrypt":
        return False
    try:
        n = int(parts[1])
        r = int(parts[2])
        p = int(parts[3])
        salt_bytes = bytes.fromhex(parts[4])
        expected = bytes.fromhex(parts[5])
    except ValueError:
        return False

    if n <= 1 or r < 1 or p < 1 or not salt_bytes or not expected:
        return False

    derived = hashlib.scrypt(
        password.encode("utf-8"),
        salt=salt_bytes,
        n=n,
        r=r,
        p=p,
        dklen=len(expected),
    )
    return hmac.compare_digest(derived, expected)


def generate_session_token() -> str:
    """Generate a cryptographically random opaque session token."""
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    """Hash a session token with SHA-256 for database storage."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


@dataclass
class _AttemptState:
    failures: int = 0
    locked_until: float = 0.0


class LoginRateLimiter:
    """In-memory rate limiter locking out after consecutive failed logins."""

    def __init__(
        self,
        *,
        max_failures: int = 5,
        lockout_seconds: int = 60,
        clock: Callable[[], float] | None = None,
    ) -> None:
        self.max_failures = max_failures
        self.lockout_seconds = lockout_seconds
        self._clock = clock or time.monotonic
        self._lock = threading.Lock()
        self._attempts: dict[str, _AttemptState] = {}

    def check(self, key: str) -> int:
        """Return remaining lockout seconds (0 if allowed)."""
        now = self._clock()
        with self._lock:
            state = self._attempts.get(key)
            if state is None:
                return 0
            if state.locked_until > now:
                remaining = int(state.locked_until - now)
                return max(1, remaining)
            if state.locked_until and state.locked_until <= now:
                self._attempts.pop(key, None)
            return 0

    def record_failure(self, key: str) -> int:
        """Increment failure count and return lockout seconds if threshold reached."""
        now = self._clock()
        with self._lock:
            state = self._attempts.get(key)
            if state is None or (state.locked_until and state.locked_until <= now):
                state = _AttemptState()
                self._attempts[key] = state
            state.failures += 1
            if state.failures >= self.max_failures:
                state.locked_until = now + self.lockout_seconds
                return self.lockout_seconds
            return 0

    def reset(self, key: str) -> None:
        """Clear failure state after a successful login."""
        with self._lock:
            self._attempts.pop(key, None)


def lookup_active_session_user(
    conn: sqlite3.Connection,
    token: str,
    *,
    now_iso: str | None = None,
) -> dict[str, Any] | None:
    """Resolve an active, non-revoked, non-expired session token to its user row."""
    if not token:
        return None
    now = now_iso or utc_now_iso()
    token_digest = hash_token(token)
    row = conn.execute(
        """
        SELECT
            s.id AS session_id,
            u.id,
            u.username,
            u.name,
            u.email,
            u.role,
            u.is_active,
            u.must_change_password,
            u.created_at,
            u.last_login_at
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?
          AND s.revoked_at IS NULL
          AND s.expires_at > ?
          AND u.is_active = 1
        """,
        (token_digest, now),
    ).fetchone()
    if row is None:
        return None
    return dict(row)
