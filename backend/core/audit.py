"""Audit trail recording and query helpers."""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, datetime
from typing import Any


def utc_now_iso() -> str:
    """Return current UTC timestamp formatted as ISO-8601 with Z suffix."""
    return datetime.now(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def _serialize_detail(detail: dict[str, Any] | list[Any] | str | None) -> str | None:
    if detail is None or isinstance(detail, str):
        return detail
    return json.dumps(detail, ensure_ascii=False, separators=(",", ":"))


def _deserialize_detail(raw: str | None) -> Any:
    if raw is None:
        return None
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        return raw


def record_audit(
    conn: sqlite3.Connection,
    *,
    actor_id: int | None,
    action: str,
    target: str | None = None,
    ip: str | None = None,
    detail: dict[str, Any] | list[Any] | str | None = None,
    ts: str | None = None,
) -> int:
    """Insert an audit entry into SQLite and return its row id."""
    clean_action = action.strip()
    if not clean_action:
        raise ValueError("action must be a non-empty string")

    timestamp = ts or utc_now_iso()
    detail_text = _serialize_detail(detail)

    with conn:
        cursor = conn.execute(
            """
            INSERT INTO audit (ts, actor_id, action, target, ip, detail)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (timestamp, actor_id, clean_action, target, ip, detail_text),
        )
    return int(cursor.lastrowid)


def query_audit(
    conn: sqlite3.Connection,
    *,
    actor_id: int | None = None,
    actor: str | None = None,
    action: str | None = None,
    since: str | None = None,
    limit: int = 100,
    offset: int = 0,
) -> list[dict[str, Any]]:
    """Query audit rows newest-first with optional actor, action, and timestamp filters."""
    clauses: list[str] = []
    params: list[Any] = []

    if actor_id is not None:
        clauses.append("a.actor_id = ?")
        params.append(actor_id)
    elif actor:
        clean_actor = actor.strip()
        if clean_actor.isdigit():
            clauses.append("a.actor_id = ?")
            params.append(int(clean_actor))
        else:
            clauses.append("u.username = ?")
            params.append(clean_actor)
    if action:
        clauses.append("a.action = ?")
        params.append(action.strip())
    if since:
        clauses.append("a.ts >= ?")
        params.append(since)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    safe_limit = max(1, min(limit, 500))
    safe_offset = max(0, offset)
    params.extend([safe_limit, safe_offset])

    rows = conn.execute(
        f"""
        SELECT a.id, a.ts, a.actor_id, u.username AS actor_username,
               a.action, a.target, a.ip, a.detail
        FROM audit a
        LEFT JOIN users u ON u.id = a.actor_id
        {where_sql}
        ORDER BY a.ts DESC, a.id DESC
        LIMIT ? OFFSET ?
        """,
        params,
    ).fetchall()

    return [
        {
            "id": row["id"],
            "ts": row["ts"],
            "actor_id": row["actor_id"],
            "actor_username": row["actor_username"],
            "action": row["action"],
            "target": row["target"],
            "ip": row["ip"],
            "detail": _deserialize_detail(row["detail"]),
        }
        for row in rows
    ]
