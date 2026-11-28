"""Authentication business logic (login, session lifecycle, password change)."""

from __future__ import annotations

import sqlite3
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from backend.core.audit import record_audit, utc_now_iso
from backend.core.security import (
    LoginRateLimiter,
    generate_session_token,
    get_permissions_for_role,
    hash_password,
    hash_token,
    verify_password,
)

SESSION_TTL_DAYS = 30
MIN_PASSWORD_LENGTH = 8


class AuthError(Exception):
    """Base authentication domain exception."""


class InvalidCredentialsError(AuthError):
    """Raised when username or password is incorrect."""


class AccountDisabledError(AuthError):
    """Raised when an inactive user attempts to log in."""


class RateLimitedError(AuthError):
    """Raised when login attempts exceed the rate limit."""

    def __init__(self, retry_after: int) -> None:
        self.retry_after = retry_after
        super().__init__(f"Terlalu banyak percobaan login. Coba lagi dalam {retry_after} detik.")


class PasswordValidationError(AuthError):
    """Raised when password change fails validation or current password mismatch."""


def _rate_limit_key(username: str, ip: str | None) -> str:
    return f"{ip or 'unknown'}:{username.strip().lower()}"


def to_public_user(row: dict[str, Any]) -> dict[str, Any]:
    """Strip sensitive fields and normalize boolean flags for API output."""
    return {
        "id": row["id"],
        "username": row["username"],
        "name": row["name"],
        "email": row["email"],
        "role": row["role"],
        "is_active": bool(row["is_active"]),
        "must_change_password": bool(row["must_change_password"]),
        "created_at": row["created_at"],
        "last_login_at": row["last_login_at"],
    }


def authenticate_user(
    conn: sqlite3.Connection,
    *,
    username: str,
    password: str,
    rate_limiter: LoginRateLimiter,
    ip: str | None = None,
    ua: str | None = None,
    now: datetime | None = None,
) -> tuple[dict[str, Any], str]:
    """Authenticate credentials, enforce rate limiting, and create a session."""
    clean_username = username.strip()
    limit_key = _rate_limit_key(clean_username, ip)
    blocked_for = rate_limiter.check(limit_key)
    if blocked_for > 0:
        raise RateLimitedError(blocked_for)

    row = conn.execute(
        """
        SELECT id, username, name, email, role, password_hash,
               is_active, must_change_password, created_at, last_login_at
        FROM users
        WHERE username = ?
        """,
        (clean_username,),
    ).fetchone()

    if row is None or not verify_password(password, row["password_hash"]):
        locked_for = rate_limiter.record_failure(limit_key)
        record_audit(
            conn,
            actor_id=row["id"] if row is not None else None,
            action="auth.login_failed",
            target=clean_username or None,
            ip=ip,
            detail={"locked_seconds": locked_for} if locked_for else None,
        )
        if locked_for > 0:
            raise RateLimitedError(locked_for)
        raise InvalidCredentialsError("Username atau password salah.")

    if not row["is_active"]:
        record_audit(
            conn,
            actor_id=row["id"],
            action="auth.login_blocked",
            target=clean_username,
            ip=ip,
            detail={"reason": "inactive"},
        )
        raise AccountDisabledError("Akun dinonaktifkan. Hubungi admin.")

    rate_limiter.reset(limit_key)
    current_dt = now or datetime.now(UTC)
    now_iso = current_dt.isoformat(timespec="seconds").replace("+00:00", "Z")
    expires_iso = (
        (current_dt + timedelta(days=SESSION_TTL_DAYS))
        .isoformat(timespec="seconds")
        .replace("+00:00", "Z")
    )

    raw_token = generate_session_token()
    session_id = str(uuid.uuid4())
    token_digest = hash_token(raw_token)

    with conn:
        conn.execute(
            """
            INSERT INTO sessions (id, user_id, token_hash, ip, ua, created_at, expires_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (session_id, row["id"], token_digest, ip, ua, now_iso, expires_iso),
        )
        conn.execute(
            "UPDATE users SET last_login_at = ? WHERE id = ?",
            (now_iso, row["id"]),
        )

    record_audit(
        conn,
        actor_id=row["id"],
        action="auth.login",
        target=row["username"],
        ip=ip,
        ts=now_iso,
    )

    user_dict = dict(row)
    user_dict["last_login_at"] = now_iso
    public_user = to_public_user(user_dict)
    auth_payload = {
        "user": public_user,
        "role": public_user["role"],
        "permissions": get_permissions_for_role(public_user["role"]),
    }
    return auth_payload, raw_token


def logout_session(
    conn: sqlite3.Connection,
    *,
    token: str | None,
    actor_id: int | None = None,
    ip: str | None = None,
) -> None:
    """Revoke the active session matching the given raw token."""
    if not token:
        return
    token_digest = hash_token(token)
    now_iso = utc_now_iso()
    with conn:
        cursor = conn.execute(
            """
            UPDATE sessions
            SET revoked_at = ?
            WHERE token_hash = ? AND revoked_at IS NULL
            """,
            (now_iso, token_digest),
        )
    if cursor.rowcount > 0:
        record_audit(
            conn,
            actor_id=actor_id,
            action="auth.logout",
            target=str(actor_id) if actor_id is not None else None,
            ip=ip,
            ts=now_iso,
        )


def change_own_password(
    conn: sqlite3.Connection,
    *,
    user_id: int,
    current_password: str,
    new_password: str,
    ip: str | None = None,
) -> None:
    """Verify current password, update hash, and clear must_change_password flag."""
    if len(new_password) < MIN_PASSWORD_LENGTH:
        raise PasswordValidationError(
            f"Password baru minimal {MIN_PASSWORD_LENGTH} karakter."
        )

    row = conn.execute(
        "SELECT id, username, password_hash FROM users WHERE id = ? AND is_active = 1",
        (user_id,),
    ).fetchone()
    if row is None or not verify_password(current_password, row["password_hash"]):
        raise PasswordValidationError("Password saat ini tidak sesuai.")

    new_hash = hash_password(new_password)
    with conn:
        conn.execute(
            """
            UPDATE users
            SET password_hash = ?, must_change_password = 0
            WHERE id = ?
            """,
            (new_hash, user_id),
        )
    record_audit(
        conn,
        actor_id=user_id,
        action="auth.password_change",
        target=row["username"],
        ip=ip,
    )
