"""Deployment lifecycle (git pull, auto-rollback, history) and Tailscale inspection."""

from __future__ import annotations

import json
import re
import sqlite3
import subprocess
from collections.abc import Callable
from pathlib import Path
from typing import Any

from backend.core.audit import record_audit, utc_now_iso
from backend.infra.tmux import TmuxClient, default_tmux
from backend.services.process_service import ProcessError, restart_app
from backend.services.registry_service import get_app

_REF_RE = re.compile(r"^[a-zA-Z0-9_./-]{1,64}$")
TAILSCALE_SOCKET = "/var/run/tailscale/tailscaled.sock"

CommandRunner = Callable[..., subprocess.CompletedProcess[str]]


class DeployError(Exception):
    """Base deployment exception."""


class DeployPreconditionError(DeployError):
    """Raised when an app cannot be deployed or rolled back."""


class DeployExecutionError(DeployError):
    """Raised when git pull/checkout fails (after auto-rollback attempt)."""


def _default_runner(
    args: list[str],
    *,
    cwd: str | Path | None = None,
    timeout: float = 30.0,
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        args,
        cwd=str(cwd) if cwd is not None else None,
        shell=False,
        capture_output=True,
        text=True,
        timeout=timeout,
    )


def _write_deploy_log(app_dir: Path, slug: str, stamp: str, lines: list[str]) -> str:
    log_dir = app_dir / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    safe_stamp = re.sub(r"[^0-9]", "", stamp)
    log_path = log_dir / f"deploy-{slug}-{safe_stamp}.log"
    log_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return str(log_path)


def list_deployments(
    conn: sqlite3.Connection,
    *,
    app_id: str | None = None,
    limit: int = 50,
) -> list[dict[str, Any]]:
    """Query deployment history newest-first with optional app filter."""
    safe_limit = max(1, min(limit, 200))
    if app_id:
        rows = conn.execute(
            """
            SELECT id, app_id, action, ref, status, started_at, finished_at, log_path
            FROM deployments
            WHERE app_id = ?
            ORDER BY id DESC
            LIMIT ?
            """,
            (app_id.strip(), safe_limit),
        ).fetchall()
    else:
        rows = conn.execute(
            """
            SELECT id, app_id, action, ref, status, started_at, finished_at, log_path
            FROM deployments
            ORDER BY id DESC
            LIMIT ?
            """,
            (safe_limit,),
        ).fetchall()
    return [dict(r) for r in rows]


def _get_git_head(app_dir: Path, runner: CommandRunner) -> str:
    res = runner(["git", "rev-parse", "--short", "HEAD"], cwd=app_dir, timeout=10.0)
    if res.returncode != 0:
        err = (res.stderr or res.stdout or "").strip()
        raise DeployPreconditionError(f"Folder app bukan repository git yang valid: {err}")
    return (res.stdout or "").strip()


def deploy_app(
    conn: sqlite3.Connection,
    *,
    slug: str,
    actor_id: int,
    branch: str | None = None,
    strategy: str = "rolling",
    tmux: TmuxClient = default_tmux,
    runner: CommandRunner = _default_runner,
    ip: str | None = None,
) -> dict[str, Any]:
    """Pull latest git changes, restart app, and auto-rollback if pull or restart fails."""
    app = get_app(conn, slug)
    if app["status"] == "broken":
        raise DeployPreconditionError(f"App '{slug}' berstatus broken.")

    app_dir = Path(app["path"])
    if not (app_dir / ".git").exists():
        raise DeployPreconditionError(f"Folder '{slug}' tidak memiliki repository .git.")

    if branch and not _REF_RE.match(branch):
        raise DeployPreconditionError("Nama branch tidak valid.")

    started_at = utc_now_iso()
    prev_ref = _get_git_head(app_dir, runner)
    log_lines: list[str] = [f"[{started_at}] Deploy {slug} (prev={prev_ref}, strategy={strategy})"]

    with conn:
        cur = conn.execute(
            """
            INSERT INTO deployments (app_id, action, ref, status, started_at)
            VALUES (?, 'deploy', ?, 'running', ?)
            """,
            (slug, prev_ref, started_at),
        )
        dep_id = int(cur.lastrowid)

    pull_cmd = ["git", "pull", "--ff-only"]
    if branch:
        pull_cmd.extend(["origin", branch])

    pull_res = runner(pull_cmd, cwd=app_dir, timeout=60.0)
    log_lines.append(f"$ {' '.join(pull_cmd)}")
    if pull_res.stdout:
        log_lines.append(pull_res.stdout.strip())
    if pull_res.stderr:
        log_lines.append(pull_res.stderr.strip())

    if pull_res.returncode != 0:
        finished_at = utc_now_iso()
        log_lines.append(f"[{finished_at}] git pull gagal -> rollback ke {prev_ref}")
        runner(["git", "reset", "--hard", prev_ref], cwd=app_dir, timeout=20.0)
        log_path = _write_deploy_log(app_dir, slug, started_at, log_lines)
        with conn:
            conn.execute(
                """
                UPDATE deployments
                SET status = 'failed', finished_at = ?, log_path = ?
                WHERE id = ?
                """,
                (finished_at, log_path, dep_id),
            )
        record_audit(
            conn,
            actor_id=actor_id,
            action="app.deploy_failed",
            target=slug,
            ip=ip,
            detail={"prev_ref": prev_ref, "stage": "git_pull"},
            ts=finished_at,
        )
        raise DeployExecutionError("git pull gagal; kode dikembalikan ke commit sebelumnya.")

    new_ref = _get_git_head(app_dir, runner)
    try:
        restart_app(conn, slug=slug, actor_id=actor_id, tmux=tmux, ip=ip)
    except ProcessError as exc:
        finished_at = utc_now_iso()
        log_lines.append(f"[{finished_at}] restart gagal ({exc}) -> rollback ke {prev_ref}")
        runner(["git", "reset", "--hard", prev_ref], cwd=app_dir, timeout=20.0)
        try:
            restart_app(conn, slug=slug, actor_id=actor_id, tmux=tmux, ip=ip)
        except ProcessError:
            pass
        log_path = _write_deploy_log(app_dir, slug, started_at, log_lines)
        with conn:
            conn.execute(
                """
                UPDATE deployments
                SET status = 'failed', ref = ?, finished_at = ?, log_path = ?
                WHERE id = ?
                """,
                (prev_ref, finished_at, log_path, dep_id),
            )
        record_audit(
            conn,
            actor_id=actor_id,
            action="app.deploy_failed",
            target=slug,
            ip=ip,
            detail={"prev_ref": prev_ref, "failed_ref": new_ref, "stage": "restart"},
            ts=finished_at,
        )
        raise DeployExecutionError(f"Restart gagal setelah pull; rollback ke {prev_ref}: {exc}") from exc

    finished_at = utc_now_iso()
    log_lines.append(f"[{finished_at}] Deploy sukses: {prev_ref} -> {new_ref}")
    log_path = _write_deploy_log(app_dir, slug, started_at, log_lines)
    with conn:
        conn.execute(
            """
            UPDATE deployments
            SET status = 'success', ref = ?, finished_at = ?, log_path = ?
            WHERE id = ?
            """,
            (new_ref, finished_at, log_path, dep_id),
        )
    record_audit(
        conn,
        actor_id=actor_id,
        action="app.deploy",
        target=slug,
        ip=ip,
        detail={"prev_ref": prev_ref, "new_ref": new_ref, "strategy": strategy},
        ts=finished_at,
    )
    row = conn.execute("SELECT * FROM deployments WHERE id = ?", (dep_id,)).fetchone()
    return dict(row)


def rollback_app(
    conn: sqlite3.Connection,
    *,
    slug: str,
    actor_id: int,
    ref: str | None = None,
    tmux: TmuxClient = default_tmux,
    runner: CommandRunner = _default_runner,
    ip: str | None = None,
) -> dict[str, Any]:
    """Checkout a previous commit and restart the app."""
    app = get_app(conn, slug)
    app_dir = Path(app["path"])
    if not (app_dir / ".git").exists():
        raise DeployPreconditionError(f"Folder '{slug}' tidak memiliki repository .git.")

    current_ref = _get_git_head(app_dir, runner)
    target_ref = ref
    if target_ref is None:
        prev_row = conn.execute(
            """
            SELECT ref FROM deployments
            WHERE app_id = ? AND action IN ('deploy', 'rollback') AND status = 'success'
              AND ref IS NOT NULL AND ref != ?
            ORDER BY id DESC LIMIT 1
            """,
            (slug, current_ref),
        ).fetchone()
        target_ref = prev_row["ref"] if prev_row is not None else "HEAD~1"

    if not _REF_RE.match(target_ref) and target_ref != "HEAD~1":
        raise DeployPreconditionError("Referensi commit rollback tidak valid.")

    started_at = utc_now_iso()
    res = runner(["git", "reset", "--hard", target_ref], cwd=app_dir, timeout=20.0)
    if res.returncode != 0:
        err = (res.stderr or res.stdout or "").strip()
        raise DeployExecutionError(f"Rollback git gagal ke {target_ref}: {err}")

    resolved_ref = _get_git_head(app_dir, runner)
    restart_app(conn, slug=slug, actor_id=actor_id, tmux=tmux, ip=ip)
    finished_at = utc_now_iso()
    log_path = _write_deploy_log(
        app_dir,
        slug,
        started_at,
        [f"[{started_at}] Rollback {slug}: {current_ref} -> {resolved_ref}"],
    )
    with conn:
        cur = conn.execute(
            """
            INSERT INTO deployments (app_id, action, ref, status, started_at, finished_at, log_path)
            VALUES (?, 'rollback', ?, 'success', ?, ?, ?)
            """,
            (slug, resolved_ref, started_at, finished_at, log_path),
        )
        dep_id = int(cur.lastrowid)

    record_audit(
        conn,
        actor_id=actor_id,
        action="app.rollback",
        target=slug,
        ip=ip,
        detail={"from_ref": current_ref, "to_ref": resolved_ref},
        ts=finished_at,
    )
    row = conn.execute("SELECT * FROM deployments WHERE id = ?", (dep_id,)).fetchone()
    return dict(row)


def get_tailscale_status(*, runner: CommandRunner = _default_runner) -> dict[str, Any]:
    """Inspect tailscaled status and serve configuration without blocking."""
    try:
        res = runner(
            ["tailscale", f"--socket={TAILSCALE_SOCKET}", "status", "--json"],
            timeout=5.0,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        return {"connected": False, "hostname": None, "serve_url": None, "peers": 0, "error": str(exc)}

    if res.returncode != 0:
        return {
            "connected": False,
            "hostname": None,
            "serve_url": None,
            "peers": 0,
            "error": (res.stderr or res.stdout or "tailscale tidak aktif").strip(),
        }

    try:
        data = json.loads(res.stdout or "{}")
    except json.JSONDecodeError:
        return {"connected": False, "hostname": None, "serve_url": None, "peers": 0, "error": "invalid json"}

    self_node = data.get("Self") or {}
    dns_name = str(self_node.get("DNSName") or "").rstrip(".") or None
    online = bool(self_node.get("Online", False))
    peers = len(data.get("Peer") or {})
    serve_url = f"https://{dns_name}:8444" if dns_name else None

    return {
        "connected": online,
        "hostname": dns_name,
        "serve_url": serve_url,
        "peers": peers,
        "error": None,
    }
