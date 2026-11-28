"""App process lifecycle control (start/stop/restart via tmux) and crash reconciliation."""

from __future__ import annotations

import shlex
import sqlite3
from pathlib import Path
from typing import Any

from backend.core.audit import record_audit, utc_now_iso
from backend.core.events import EventBus
from backend.infra.tmux import TmuxClient, TmuxError, default_tmux
from backend.services.registry_service import get_app


class ProcessError(Exception):
    """Base process control exception."""


class ProcessConflictError(ProcessError):
    """Raised when an app cannot be started/stopped in its current state."""


class ProcessExecutionError(ProcessError):
    """Raised when tmux fails to start or stop an app."""


def _resolve_command(app: dict[str, Any]) -> tuple[list[str] | str, Path, dict[str, str]]:
    manifest = app.get("manifest")
    if not manifest:
        raise ProcessConflictError(f"App '{app['slug']}' tidak memiliki manifest valid.")

    runtime = manifest["runtime"]
    rtype = runtime["type"]
    entry = runtime["entry"].strip()
    cwd_rel = runtime.get("cwd", ".").strip() or "."
    app_root = Path(app["path"]).resolve()
    cwd_path = (app_root / cwd_rel).resolve()

    if cwd_path != app_root and app_root not in cwd_path.parents:
        raise ProcessConflictError("runtime.cwd keluar dari folder app.")

    if rtype in {"node", "python", "bash"}:
        tokens = shlex.split(entry)
        if not tokens:
            raise ProcessConflictError("runtime.entry tidak boleh kosong.")
        script_path = (cwd_path / tokens[0]).resolve()
        if script_path != app_root and app_root not in script_path.parents:
            raise ProcessConflictError("runtime.entry keluar dari folder app.")
        if not script_path.is_file():
            raise ProcessConflictError(f"File entry tidak ditemukan: {tokens[0]}")
        interpreter = {"node": "node", "python": "python3", "bash": "bash"}[rtype]
        command: list[str] | str = [interpreter, *tokens]
    else:
        command = entry

    env = dict(runtime.get("env") or {})
    if "PORT" not in env and manifest.get("port"):
        env["PORT"] = str(manifest["port"])
    return command, cwd_path, env


def _record_deployment_event(
    conn: sqlite3.Connection,
    *,
    slug: str,
    action: str,
    status: str,
    ts: str,
) -> None:
    conn.execute(
        """
        INSERT INTO deployments (app_id, action, ref, status, started_at, finished_at, log_path)
        VALUES (?, ?, NULL, ?, ?, ?, NULL)
        """,
        (slug, action, status, ts, ts),
    )


def _record_crash_alert(conn: sqlite3.Connection, slug: str, now_iso: str) -> bool:
    """Create or increment deduped app.crash alert; return True if newly created."""
    msg = f"Proses app '{slug}' berhenti tak terduga (session tmux hilang)."
    existing = conn.execute(
        """
        SELECT id FROM alerts
        WHERE kind = 'app.crash' AND app_id = ? AND acked_at IS NULL
        """,
        (slug,),
    ).fetchone()
    if existing is not None:
        conn.execute(
            """
            UPDATE alerts
            SET last_seen = ?, count = count + 1, msg = ?
            WHERE id = ?
            """,
            (now_iso, msg, existing["id"]),
        )
        return False

    conn.execute(
        """
        INSERT INTO alerts (kind, severity, app_id, msg, first_seen, last_seen, count)
        VALUES ('app.crash', 'critical', ?, ?, ?, ?, 1)
        """,
        (slug, msg, now_iso, now_iso),
    )
    return True


def start_app(
    conn: sqlite3.Connection,
    *,
    slug: str,
    actor_id: int,
    tmux: TmuxClient = default_tmux,
    ip: str | None = None,
    record_history: bool = True,
) -> dict[str, Any]:
    """Start an app inside a detached tmux session."""
    app = get_app(conn, slug)
    if app["status"] == "broken":
        raise ProcessConflictError(f"App '{slug}' berstatus broken. Perbaiki manifest terlebih dahulu.")

    now_iso = utc_now_iso()
    if not tmux.has_session(slug):
        command, cwd_path, env = _resolve_command(app)
        try:
            tmux.start_session(slug, command=command, cwd=cwd_path, env=env)
        except TmuxError as exc:
            with conn:
                if record_history:
                    _record_deployment_event(conn, slug=slug, action="start", status="failed", ts=now_iso)
            raise ProcessExecutionError(str(exc)) from exc

    pid = tmux.get_pane_pid(slug)
    with conn:
        conn.execute("UPDATE apps SET status = 'running' WHERE slug = ?", (slug,))
        if record_history:
            _record_deployment_event(conn, slug=slug, action="start", status="success", ts=now_iso)

    if record_history:
        record_audit(
            conn,
            actor_id=actor_id,
            action="app.start",
            target=slug,
            ip=ip,
            detail={"pid": pid},
            ts=now_iso,
        )
    return {"slug": slug, "status": "running", "pid": pid}


def stop_app(
    conn: sqlite3.Connection,
    *,
    slug: str,
    actor_id: int,
    tmux: TmuxClient = default_tmux,
    ip: str | None = None,
    record_history: bool = True,
) -> dict[str, Any]:
    """Stop an app's detached tmux session and mark status stopped."""
    get_app(conn, slug)
    now_iso = utc_now_iso()
    try:
        tmux.stop_session(slug)
    except TmuxError as exc:
        with conn:
            if record_history:
                _record_deployment_event(conn, slug=slug, action="stop", status="failed", ts=now_iso)
        raise ProcessExecutionError(str(exc)) from exc

    with conn:
        conn.execute("UPDATE apps SET status = 'stopped' WHERE slug = ?", (slug,))
        if record_history:
            _record_deployment_event(conn, slug=slug, action="stop", status="success", ts=now_iso)

    if record_history:
        record_audit(
            conn,
            actor_id=actor_id,
            action="app.stop",
            target=slug,
            ip=ip,
            ts=now_iso,
        )
    return {"slug": slug, "status": "stopped", "pid": None}


def restart_app(
    conn: sqlite3.Connection,
    *,
    slug: str,
    actor_id: int,
    tmux: TmuxClient = default_tmux,
    ip: str | None = None,
) -> dict[str, Any]:
    """Restart an app by stopping any existing session and starting fresh."""
    get_app(conn, slug)
    now_iso = utc_now_iso()
    stop_app(conn, slug=slug, actor_id=actor_id, tmux=tmux, ip=ip, record_history=False)
    result = start_app(conn, slug=slug, actor_id=actor_id, tmux=tmux, ip=ip, record_history=False)

    with conn:
        _record_deployment_event(conn, slug=slug, action="restart", status="success", ts=now_iso)
    record_audit(
        conn,
        actor_id=actor_id,
        action="app.restart",
        target=slug,
        ip=ip,
        detail={"pid": result["pid"]},
        ts=now_iso,
    )
    return result


def reconcile_process_states(
    conn: sqlite3.Connection,
    *,
    tmux: TmuxClient = default_tmux,
) -> dict[str, Any]:
    """Compare DB app statuses against active tmux sessions to detect crashes or recoveries."""
    active_slugs = set(tmux.list_portal_sessions())
    rows = conn.execute("SELECT slug, status FROM apps WHERE status != 'broken'").fetchall()
    now_iso = utc_now_iso()

    status_changes: list[dict[str, str]] = []
    new_alerts: list[dict[str, Any]] = []

    for row in rows:
        slug = row["slug"]
        db_status = row["status"]
        is_alive = slug in active_slugs

        if db_status == "running" and not is_alive:
            with conn:
                conn.execute("UPDATE apps SET status = 'crashed' WHERE slug = ?", (slug,))
                created = _record_crash_alert(conn, slug, now_iso)
            status_changes.append({"slug": slug, "status": "crashed"})
            if created:
                new_alerts.append(
                    {
                        "kind": "app.crash",
                        "severity": "critical",
                        "slug": slug,
                        "msg": f"Proses app '{slug}' berhenti tak terduga (session tmux hilang).",
                    }
                )
        elif db_status in {"stopped", "crashed"} and is_alive:
            with conn:
                conn.execute("UPDATE apps SET status = 'running' WHERE slug = ?", (slug,))
            status_changes.append({"slug": slug, "status": "running"})

    return {"status_changes": status_changes, "new_alerts": new_alerts}


async def emit_reconcile_events(event_bus: EventBus, result: dict[str, Any]) -> None:
    """Broadcast status changes and crash alerts detected during reconciliation."""
    for change in result.get("status_changes", []):
        await event_bus.publish("app.status", slug=change["slug"], status=change["status"])
    for alert in result.get("new_alerts", []):
        await event_bus.publish(
            "alert.new",
            kind=alert["kind"],
            severity=alert["severity"],
            msg=alert["msg"],
        )
