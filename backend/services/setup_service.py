"""Initial setup wizard business logic (first admin bootstrap)."""

from __future__ import annotations

import re
import sqlite3
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from backend.core.audit import record_audit
from backend.core.security import (
    generate_session_token,
    get_permissions_for_role,
    hash_password,
    hash_token,
)
from backend.services.auth_service import MIN_PASSWORD_LENGTH, SESSION_TTL_DAYS, to_public_user

_USERNAME_RE = re.compile(r"^[a-zA-Z0-9_.-]{3,32}$")


class SetupError(Exception):
    """Base setup wizard exception."""


class SetupAlreadyCompletedError(SetupError):
    """Raised when POST /api/setup is called after users already exist."""


class SetupValidationError(SetupError):
    """Raised when initial admin input fails validation."""


def has_active_admin(conn: sqlite3.Connection) -> bool:
    """Return True if at least one active admin exists."""
    row = conn.execute(
        "SELECT 1 FROM users WHERE role = 'admin' AND is_active = 1 LIMIT 1"
    ).fetchone()
    return row is not None


def is_setup_required(conn: sqlite3.Connection) -> bool:
    """Return True when the panel has no active admin yet."""
    return not has_active_admin(conn)


def is_users_table_empty(conn: sqlite3.Connection) -> bool:
    """Return True only when zero user rows exist in the database."""
    row = conn.execute("SELECT COUNT(*) AS cnt FROM users").fetchone()
    return int(row["cnt"]) == 0


def create_initial_admin(
    conn: sqlite3.Connection,
    *,
    username: str,
    name: str,
    password: str,
    email: str | None = None,
    ip: str | None = None,
    ua: str | None = None,
    now: datetime | None = None,
) -> tuple[dict[str, Any], str]:
    """Create the very first admin account and an initial session."""
    clean_username = username.strip()
    clean_name = name.strip()
    clean_email = email.strip() if email and email.strip() else None

    if not _USERNAME_RE.match(clean_username):
        raise SetupValidationError(
            "Username harus 3-32 karakter (huruf, angka, titik, garis bawah, atau tanda hubung)."
        )
    if not clean_name:
        raise SetupValidationError("Nama tampilan tidak boleh kosong.")
    if len(password) < MIN_PASSWORD_LENGTH:
        raise SetupValidationError(f"Password minimal {MIN_PASSWORD_LENGTH} karakter.")

    current_dt = now or datetime.now(UTC)
    now_iso = current_dt.isoformat(timespec="seconds").replace("+00:00", "Z")
    expires_iso = (
        (current_dt + timedelta(days=SESSION_TTL_DAYS))
        .isoformat(timespec="seconds")
        .replace("+00:00", "Z")
    )

    password_hash = hash_password(password)
    raw_token = generate_session_token()
    session_id = str(uuid.uuid4())
    token_digest = hash_token(raw_token)

    conn.execute("BEGIN IMMEDIATE")
    try:
        if not is_users_table_empty(conn):
            conn.rollback()
            raise SetupAlreadyCompletedError("Setup sudah selesai. Endpoint dinonaktifkan permanen.")

        cursor = conn.execute(
            """
            INSERT INTO users (
                username, name, email, role, password_hash,
                is_active, must_change_password, created_at, last_login_at
            )
            VALUES (?, ?, ?, 'admin', ?, 1, 0, ?, ?)
            """,
            (clean_username, clean_name, clean_email, password_hash, now_iso, now_iso),
        )
        admin_id = int(cursor.lastrowid)

        conn.execute(
            """
            INSERT INTO sessions (id, user_id, token_hash, ip, ua, created_at, expires_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (session_id, admin_id, token_digest, ip, ua, now_iso, expires_iso),
        )
        conn.commit()
    except SetupAlreadyCompletedError:
        raise
    except Exception:
        if conn.in_transaction:
            conn.rollback()
        raise

    record_audit(
        conn,
        actor_id=admin_id,
        action="setup.complete",
        target=clean_username,
        ip=ip,
        ts=now_iso,
    )

    user_row = dict(
        conn.execute(
            """
            SELECT id, username, name, email, role,
                   is_active, must_change_password, created_at, last_login_at
            FROM users
            WHERE id = ?
            """,
            (admin_id,),
        ).fetchone()
    )
    public_user = to_public_user(user_row)
    payload = {
        "user": public_user,
        "role": "admin",
        "permissions": get_permissions_for_role("admin"),
    }
    return payload, raw_token
