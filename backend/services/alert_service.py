"""Alert engine: rule evaluation with hysteresis, dedup, port checks, and ack."""

from __future__ import annotations

import json
import socket
import sqlite3
from collections.abc import Callable
from typing import Any

from backend.core.audit import record_audit, utc_now_iso
from backend.core.events import EventBus

DEFAULT_DISK_THRESHOLD = 90.0
DEFAULT_RAM_THRESHOLD = 90.0
DEFAULT_TEMP_THRESHOLD = 43.0

PortChecker = Callable[[int], bool]


class AlertNotFoundError(Exception):
    """Raised when an alert ID does not exist."""


def _default_port_checker(port: int) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=1.0):
            return True
    except OSError:
        return False


def _read_float_setting(conn: sqlite3.Connection, key: str, default: float) -> float:
    row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
    if row is None or row["value"] is None:
        return default
    try:
        return float(row["value"])
    except ValueError:
        return default


def upsert_alert(
    conn: sqlite3.Connection,
    *,
    kind: str,
    severity: str,
    msg: str,
    app_id: str | None = None,
    now_iso: str | None = None,
) -> tuple[dict[str, Any], bool]:
    """Insert a new alert or increment count on an existing unacked (kind, app_id) alert.

    Returns (alert_row, is_new).
    """
    ts = now_iso or utc_now_iso()
    with conn:
        existing = conn.execute(
            """
            SELECT id FROM alerts
            WHERE kind = ? AND app_id IS ? AND acked_at IS NULL
            """,
            (kind, app_id),
        ).fetchone()

        if existing is not None:
            alert_id = int(existing["id"])
            conn.execute(
                """
                UPDATE alerts
                SET severity = ?, msg = ?, last_seen = ?, count = count + 1
                WHERE id = ?
                """,
                (severity, msg, ts, alert_id),
            )
            is_new = False
        else:
            cur = conn.execute(
                """
                INSERT INTO alerts (kind, severity, app_id, msg, first_seen, last_seen, count)
                VALUES (?, ?, ?, ?, ?, ?, 1)
                """,
                (kind, severity, app_id, msg, ts, ts),
            )
            alert_id = int(cur.lastrowid)
            is_new = True

    row = conn.execute("SELECT * FROM alerts WHERE id = ?", (alert_id,)).fetchone()
    return dict(row), is_new


class AlertEngine:
    """Evaluates resource thresholds and app reachability with threshold-crossing hysteresis."""

    def __init__(self, *, port_checker: PortChecker = _default_port_checker) -> None:
        self._port_checker = port_checker
        self._active_states: dict[str, bool] = {}

    def evaluate_snapshot(
        self,
        conn: sqlite3.Connection,
        snapshot: dict[str, Any],
    ) -> list[dict[str, Any]]:
        """Evaluate host snapshot & running app ports; return newly created alerts."""
        disk_limit = _read_float_setting(conn, "disk_threshold", DEFAULT_DISK_THRESHOLD)
        ram_limit = _read_float_setting(conn, "ram_threshold", DEFAULT_RAM_THRESHOLD)
        temp_limit = _read_float_setting(conn, "temp_threshold", DEFAULT_TEMP_THRESHOLD)

        now_iso = utc_now_iso()
        newly_created: list[dict[str, Any]] = []

        # 1. Disk threshold (hysteresis: trigger >= limit, recover < limit - 5)
        disk_pct = float((snapshot.get("disk") or {}).get("pct") or 0.0)
        if disk_pct >= disk_limit:
            self._active_states["disk.high"] = True
            alert, is_new = upsert_alert(
                conn,
                kind="disk.high",
                severity="critical" if disk_pct >= 95.0 else "warning",
                msg=f"Pemakaian disk tinggi: {disk_pct:.1f}% (batas {disk_limit:.0f}%).",
                now_iso=now_iso,
            )
            if is_new:
                newly_created.append(alert)
        elif disk_pct < (disk_limit - 5.0):
            self._active_states["disk.high"] = False

        # 2. RAM threshold
        ram_pct = float((snapshot.get("mem") or {}).get("pct") or 0.0)
        if ram_pct >= ram_limit:
            self._active_states["ram.high"] = True
            alert, is_new = upsert_alert(
                conn,
                kind="ram.high",
                severity="critical" if ram_pct >= 95.0 else "warning",
                msg=f"Pemakaian RAM tinggi: {ram_pct:.1f}% (batas {ram_limit:.0f}%).",
                now_iso=now_iso,
            )
            if is_new:
                newly_created.append(alert)
        elif ram_pct < (ram_limit - 5.0):
            self._active_states["ram.high"] = False

        # 3. Battery temperature threshold
        battery = snapshot.get("battery") or {}
        temp = battery.get("temperature")
        if temp is not None:
            temp_val = float(temp)
            if temp_val >= temp_limit:
                self._active_states["battery.temp_high"] = True
                alert, is_new = upsert_alert(
                    conn,
                    kind="battery.temp_high",
                    severity="warning",
                    msg=f"Suhu baterai tinggi: {temp_val:.1f} C (batas {temp_limit:.0f} C).",
                    now_iso=now_iso,
                )
                if is_new:
                    newly_created.append(alert)
            elif temp_val < (temp_limit - 3.0):
                self._active_states["battery.temp_high"] = False

        # 4. Port reachability for running apps
        running_apps = conn.execute(
            "SELECT slug, manifest_json FROM apps WHERE status = 'running'"
        ).fetchall()
        for row in running_apps:
            slug = row["slug"]
            if not row["manifest_json"]:
                continue
            try:
                manifest = json.loads(row["manifest_json"])
            except json.JSONDecodeError:
                continue
            port = manifest.get("port")
            if not isinstance(port, int):
                continue
            if not self._port_checker(port):
                alert, is_new = upsert_alert(
                    conn,
                    kind="port.unreachable",
                    severity="warning",
                    app_id=slug,
                    msg=f"Port {port} milik app '{slug}' tidak merespons.",
                    now_iso=now_iso,
                )
                if is_new:
                    newly_created.append(alert)

        return newly_created


def list_alerts(
    conn: sqlite3.Connection,
    *,
    severity: str | None = None,
    acked: str | None = None,
) -> dict[str, Any]:
    """List alerts filtered by severity and acked state, plus unread count."""
    clauses: list[str] = []
    params: list[Any] = []

    if severity:
        clean_sev = severity.strip().lower()
        if clean_sev not in {"info", "warning", "critical"}:
            raise ValueError(f"Severity tidak valid: {severity!r}")
        clauses.append("severity = ?")
        params.append(clean_sev)

    if acked in {"false", "0", "unread"}:
        clauses.append("acked_at IS NULL")
    elif acked in {"true", "1", "read"}:
        clauses.append("acked_at IS NOT NULL")
    elif acked not in (None, "", "all"):
        raise ValueError(f"Filter acked tidak valid: {acked!r}")

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    rows = conn.execute(
        f"""
        SELECT id, kind, severity, app_id, msg, first_seen, last_seen, count, acked_at
        FROM alerts
        {where_sql}
        ORDER BY (acked_at IS NOT NULL) ASC, last_seen DESC, id DESC
        """,
        params,
    ).fetchall()
    unread = conn.execute("SELECT COUNT(*) AS cnt FROM alerts WHERE acked_at IS NULL").fetchone()
    return {
        "items": [dict(r) for r in rows],
        "unread_count": int(unread["cnt"]),
    }


def update_alert_state(
    conn: sqlite3.Connection,
    *,
    alert_id: int,
    actor_id: int,
    action: str = "ack",
    ip: str | None = None,
) -> dict[str, Any]:
    """Acknowledge, mute, snooze, or unacknowledge a single alert."""
    existing = conn.execute("SELECT * FROM alerts WHERE id = ?", (alert_id,)).fetchone()
    if existing is None:
        raise AlertNotFoundError(f"Alert {alert_id} tidak ditemukan.")

    now_iso = utc_now_iso()
    acked_val = None if action == "unack" else now_iso
    with conn:
        conn.execute("UPDATE alerts SET acked_at = ? WHERE id = ?", (acked_val, alert_id))

    record_audit(
        conn,
        actor_id=actor_id,
        action=f"alert.{action}",
        target=f"{existing['kind']}:{existing['app_id'] or 'system'}",
        ip=ip,
        detail={"alert_id": alert_id},
        ts=now_iso,
    )
    updated = conn.execute("SELECT * FROM alerts WHERE id = ?", (alert_id,)).fetchone()
    return dict(updated)


def ack_all_alerts(
    conn: sqlite3.Connection,
    *,
    actor_id: int,
    ip: str | None = None,
) -> int:
    """Acknowledge all currently unread alerts."""
    now_iso = utc_now_iso()
    with conn:
        cur = conn.execute(
            "UPDATE alerts SET acked_at = ? WHERE acked_at IS NULL",
            (now_iso,),
        )
    count = int(cur.rowcount)
    if count > 0:
        record_audit(
            conn,
            actor_id=actor_id,
            action="alert.ack_all",
            target="all",
            ip=ip,
            detail={"count": count},
            ts=now_iso,
        )
    return count


async def emit_new_alerts(event_bus: EventBus, alerts: list[dict[str, Any]]) -> None:
    """Broadcast newly created alerts onto /ws/events."""
    for alert in alerts:
        await event_bus.publish(
            "alert.new",
            id=alert["id"],
            kind=alert["kind"],
            severity=alert["severity"],
            msg=alert["msg"],
        )
