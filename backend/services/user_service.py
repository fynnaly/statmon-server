"""User management and session lifecycle business logic."""

from __future__ import annotations

import re
import secrets
import sqlite3
from typing import Any

from backend.core.audit import record_audit, utc_now_iso
from backend.core.security import hash_password
from backend.services.auth_service import MIN_PASSWORD_LENGTH, to_public_user

_USERNAME_RE = re.compile(r"^[a-zA-Z0-9_.-]{3,32}$")
_VALID_ROLES = {"admin", "operator", "viewer"}


class UserServiceError(Exception):
    """Base user management exception."""


class UserNotFoundError(UserServiceError):
    """Raised when target user does not exist."""


class DuplicateUsernameError(UserServiceError):
    """Raised when creating a user with an already taken username."""


class UserValidationError(UserServiceError):
    """Raised on invalid user input."""


class UserGuardError(UserServiceError):
    """Raised when an operation violates admin self-protection or last-admin rules."""


class SessionNotFoundError(UserServiceError):
    """Raised when target active session is not found for the user."""


def _count_active_admins(conn: sqlite3.Connection) -> int:
    row = conn.execute(
        "SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin' AND is_active = 1"
    ).fetchone()
    return int(row["cnt"])


def _get_user_row(conn: sqlite3.Connection, user_id: int) -> sqlite3.Row:
    row = conn.execute(
        """
        SELECT id, username, name, email, role,
               is_active, must_change_password, created_at, last_login_at
        FROM users
        WHERE id = ?
        """,
        (user_id,),
    ).fetchone()
    if row is None:
        raise UserNotFoundError(f"Pengguna dengan id {user_id} tidak ditemukan.")
    return row


def _revoke_user_sessions(conn: sqlite3.Connection, user_id: int, now_iso: str) -> int:
    cursor = conn.execute(
        """
        UPDATE sessions
        SET revoked_at = ?
        WHERE user_id = ? AND revoked_at IS NULL
        """,
        (now_iso, user_id),
    )
    return int(cursor.rowcount)


def list_users(
    conn: sqlite3.Connection,
    *,
    role: str | None = None,
    q: str | None = None,
    status: str | None = None,
) -> list[dict[str, Any]]:
    """List users filtered by optional role, search query, and active status."""
    clauses: list[str] = []
    params: list[Any] = []

    if role:
        clean_role = role.strip()
        if clean_role not in _VALID_ROLES:
            raise UserValidationError(f"Role tidak valid: {clean_role}")
        clauses.append("role = ?")
        params.append(clean_role)

    if status == "active":
        clauses.append("is_active = 1")
    elif status == "inactive":
        clauses.append("is_active = 0")
    elif status not in (None, "", "all"):
        raise UserValidationError(f"Status filter tidak valid: {status}")

    if q and q.strip():
        escaped = q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        pattern = f"%{escaped}%"
        clauses.append("(username LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\' OR COALESCE(email, '') LIKE ? ESCAPE '\\')")
        params.extend([pattern, pattern, pattern])

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    rows = conn.execute(
        f"""
        SELECT id, username, name, email, role,
               is_active, must_change_password, created_at, last_login_at
        FROM users
        {where_sql}
        ORDER BY id ASC
        """,
        params,
    ).fetchall()
    return [to_public_user(dict(row)) for row in rows]


def create_user(
    conn: sqlite3.Connection,
    *,
    actor_id: int,
    username: str,
    name: str,
    password: str,
    role: str = "viewer",
    email: str | None = None,
    must_change_password: bool = True,
    ip: str | None = None,
) -> dict[str, Any]:
    """Create a new user account."""
    clean_username = username.strip()
    clean_name = name.strip()
    clean_email = email.strip() if email and email.strip() else None

    if not _USERNAME_RE.match(clean_username):
        raise UserValidationError(
            "Username harus 3-32 karakter (huruf, angka, titik, garis bawah, atau tanda hubung)."
        )
    if not clean_name:
        raise UserValidationError("Nama tampilan tidak boleh kosong.")
    if role not in _VALID_ROLES:
        raise UserValidationError(f"Role tidak valid: {role}")
    if len(password) < MIN_PASSWORD_LENGTH:
        raise UserValidationError(f"Password minimal {MIN_PASSWORD_LENGTH} karakter.")

    now_iso = utc_now_iso()
    password_hash = hash_password(password)

    try:
        with conn:
            cursor = conn.execute(
                """
                INSERT INTO users (
                    username, name, email, role, password_hash,
                    is_active, must_change_password, created_at
                )
                VALUES (?, ?, ?, ?, ?, 1, ?, ?)
                """,
                (
                    clean_username,
                    clean_name,
                    clean_email,
                    role,
                    password_hash,
                    1 if must_change_password else 0,
                    now_iso,
                ),
            )
            new_id = int(cursor.lastrowid)
    except sqlite3.IntegrityError as exc:
        raise DuplicateUsernameError(f"Username '{clean_username}' sudah digunakan.") from exc

    record_audit(
        conn,
        actor_id=actor_id,
        action="user.create",
        target=clean_username,
        ip=ip,
        detail={"role": role},
        ts=now_iso,
    )
    return to_public_user(dict(_get_user_row(conn, new_id)))


def update_user(
    conn: sqlite3.Connection,
    *,
    actor_id: int,
    target_user_id: int,
    name: str | None = None,
    email: str | None = None,
    email_provided: bool = False,
    role: str | None = None,
    is_active: bool | None = None,
    ip: str | None = None,
) -> dict[str, Any]:
    """Update mutable fields of a user while enforcing admin safety guards."""
    target = _get_user_row(conn, target_user_id)

    if role is not None and role not in _VALID_ROLES:
        raise UserValidationError(f"Role tidak valid: {role}")

    if target_user_id == actor_id:
        if role is not None and role != target["role"]:
            raise UserGuardError("Admin tidak dapat mengubah role dirinya sendiri.")
        if is_active is False:
            raise UserGuardError("Admin tidak dapat menonaktifkan dirinya sendiri.")

    will_lose_admin = (
        target["role"] == "admin"
        and bool(target["is_active"])
        and (
            (role is not None and role != "admin")
            or (is_active is False)
        )
    )
    if will_lose_admin and _count_active_admins(conn) <= 1:
        raise UserGuardError("Minimal 1 admin aktif harus selalu tersedia.")

    updates: list[str] = []
    params: list[Any] = []
    changed: dict[str, Any] = {}

    if name is not None:
        clean_name = name.strip()
        if not clean_name:
            raise UserValidationError("Nama tampilan tidak boleh kosong.")
        updates.append("name = ?")
        params.append(clean_name)
        changed["name"] = clean_name

    if email_provided:
        clean_email = email.strip() if email and email.strip() else None
        updates.append("email = ?")
        params.append(clean_email)
        changed["email"] = clean_email

    if role is not None:
        updates.append("role = ?")
        params.append(role)
        changed["role"] = role

    if is_active is not None:
        updates.append("is_active = ?")
        params.append(1 if is_active else 0)
        changed["is_active"] = is_active

    if not updates:
        return to_public_user(dict(target))

    now_iso = utc_now_iso()
    params.append(target_user_id)
    with conn:
        conn.execute(f"UPDATE users SET {', '.join(updates)} WHERE id = ?", params)
        if is_active is False:
            _revoke_user_sessions(conn, target_user_id, now_iso)

    record_audit(
        conn,
        actor_id=actor_id,
        action="user.update",
        target=target["username"],
        ip=ip,
        detail=changed,
        ts=now_iso,
    )
    return to_public_user(dict(_get_user_row(conn, target_user_id)))


def deactivate_user(
    conn: sqlite3.Connection,
    *,
    actor_id: int,
    target_user_id: int,
    ip: str | None = None,
) -> dict[str, Any]:
    """Soft-deactivate a user and immediately revoke all active sessions."""
    target = _get_user_row(conn, target_user_id)
    if target_user_id == actor_id:
        raise UserGuardError("Admin tidak dapat menonaktifkan dirinya sendiri.")
    if target["role"] == "admin" and bool(target["is_active"]) and _count_active_admins(conn) <= 1:
        raise UserGuardError("Minimal 1 admin aktif harus selalu tersedia.")

    now_iso = utc_now_iso()
    with conn:
        conn.execute("UPDATE users SET is_active = 0 WHERE id = ?", (target_user_id,))
        revoked_count = _revoke_user_sessions(conn, target_user_id, now_iso)

    record_audit(
        conn,
        actor_id=actor_id,
        action="user.deactivate",
        target=target["username"],
        ip=ip,
        detail={"revoked_sessions": revoked_count},
        ts=now_iso,
    )
    return to_public_user(dict(_get_user_row(conn, target_user_id)))


def activate_user(
    conn: sqlite3.Connection,
    *,
    actor_id: int,
    target_user_id: int,
    ip: str | None = None,
) -> dict[str, Any]:
    """Re-activate a previously deactivated user."""
    target = _get_user_row(conn, target_user_id)
    with conn:
        conn.execute("UPDATE users SET is_active = 1 WHERE id = ?", (target_user_id,))

    record_audit(
        conn,
        actor_id=actor_id,
        action="user.activate",
        target=target["username"],
        ip=ip,
    )
    return to_public_user(dict(_get_user_row(conn, target_user_id)))


def reset_user_password(
    conn: sqlite3.Connection,
    *,
    actor_id: int,
    target_user_id: int,
    ip: str | None = None,
) -> tuple[dict[str, Any], str]:
    """Generate a temporary password, flag must_change_password=1, and revoke old sessions."""
    target = _get_user_row(conn, target_user_id)
    temp_password = secrets.token_urlsafe(12)
    new_hash = hash_password(temp_password)
    now_iso = utc_now_iso()

    with conn:
        conn.execute(
            """
            UPDATE users
            SET password_hash = ?, must_change_password = 1
            WHERE id = ?
            """,
            (new_hash, target_user_id),
        )
        _revoke_user_sessions(conn, target_user_id, now_iso)

    record_audit(
        conn,
        actor_id=actor_id,
        action="user.reset_password",
        target=target["username"],
        ip=ip,
        ts=now_iso,
    )
    return to_public_user(dict(_get_user_row(conn, target_user_id))), temp_password


def list_own_sessions(
    conn: sqlite3.Connection,
    *,
    user_id: int,
    current_session_id: str | None = None,
) -> list[dict[str, Any]]:
    """Return active sessions belonging to the authenticated user."""
    now_iso = utc_now_iso()
    rows = conn.execute(
        """
        SELECT id, ip, ua, created_at, expires_at
        FROM sessions
        WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
        ORDER BY created_at DESC
        """,
        (user_id, now_iso),
    ).fetchall()
    return [
        {
            "id": row["id"],
            "ip": row["ip"],
            "ua": row["ua"],
            "created_at": row["created_at"],
            "expires_at": row["expires_at"],
            "is_current": row["id"] == current_session_id,
        }
        for row in rows
    ]


def revoke_own_session(
    conn: sqlite3.Connection,
    *,
    user_id: int,
    session_id: str,
    ip: str | None = None,
) -> None:
    """Revoke one active session owned by the authenticated user."""
    now_iso = utc_now_iso()
    with conn:
        cursor = conn.execute(
            """
            UPDATE sessions
            SET revoked_at = ?
            WHERE id = ? AND user_id = ? AND revoked_at IS NULL
            """,
            (now_iso, session_id, user_id),
        )
    if cursor.rowcount == 0:
        raise SessionNotFoundError("Sesi tidak ditemukan atau sudah dicabut.")

    record_audit(
        conn,
        actor_id=user_id,
        action="session.revoke",
        target=session_id,
        ip=ip,
        ts=now_iso,
    )
