"""System and per-app metrics collector, TTL battery cache, and history queries."""

from __future__ import annotations

import sqlite3
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from backend.core.audit import record_audit
from backend.core.events import EventBus
from backend.infra.android_ssh import AndroidBridge, AndroidBridgeError, default_android_bridge
from backend.infra.proc_reader import CpuSmoother, ProcReader, default_proc_reader
from backend.infra.tmux import TmuxClient, default_tmux
from backend.services.registry_service import get_app

BATTERY_CACHE_TTL_SECONDS = 30.0
RANGE_SECONDS: dict[str, int] = {
    "1h": 3600,
    "24h": 86400,
    "30d": 30 * 86400,
    "1y": 365 * 86400,
}


class MetricsError(Exception):
    """Base metrics exception."""


class InvalidStatsQueryError(MetricsError):
    """Raised on invalid range or bucket query parameter."""


class MetricsCollector:
    """Collects host and per-app metrics using PRoot-safe parsers and TTL caches."""

    def __init__(
        self,
        *,
        proc_reader: ProcReader = default_proc_reader,
        tmux: TmuxClient = default_tmux,
        android_bridge: AndroidBridge = default_android_bridge,
        battery_ttl: float = BATTERY_CACHE_TTL_SECONDS,
        clock: Callable[[], float] | None = None,
    ) -> None:
        self.proc_reader = proc_reader
        self.tmux = tmux
        self.android_bridge = android_bridge
        self.battery_ttl = battery_ttl
        self._clock = clock or time.time
        self._cpu_smoother = CpuSmoother()

        self._prev_net: tuple[int, int] | None = None
        self._latest_snapshot: dict[str, Any] | None = None
        self._battery_cache: dict[str, Any] | None = None
        self._battery_cached_at: float = 0.0

    def _safe_read_mem(self) -> dict[str, float]:
        try:
            return self.proc_reader.read_meminfo()
        except OSError:
            return {
                "total_mb": 0.0,
                "available_mb": 0.0,
                "used_mb": 0.0,
                "pct": 0.0,
                "swap_total_mb": 0.0,
                "swap_used_mb": 0.0,
            }

    def _safe_read_net(self) -> dict[str, Any]:
        try:
            return self.proc_reader.read_net_dev()
        except OSError:
            return {"rx_bytes": 0, "tx_bytes": 0, "interfaces": {}}

    def _safe_read_disk(self, apps_root: Path) -> tuple[dict[str, float], list[dict[str, Any]]]:
        disks = self.proc_reader.read_disks()
        if disks:
            primary = next((d for d in disks if d["mount"] == "/"), disks[0])
            return {
                "total_mb": primary["total_mb"],
                "used_mb": primary["used_mb"],
                "avail_mb": primary["avail_mb"],
                "pct": primary["pct"],
            }, disks
        target = apps_root if apps_root.exists() else Path(".")
        return self.proc_reader.read_path_disk_mb(target), []

    def get_battery_cached(self, *, force_refresh: bool = False) -> dict[str, Any] | None:
        """Return cached battery info (TTL 30s) or refresh via SSH 8024."""
        now = self._clock()
        is_fresh = (
            self._battery_cache is not None
            and (now - self._battery_cached_at) < self.battery_ttl
        )
        if is_fresh and not force_refresh:
            return self._battery_cache

        try:
            battery = self.android_bridge.read_battery()
        except (AndroidBridgeError, OSError, TimeoutError):
            return self._battery_cache

        self._battery_cache = battery
        self._battery_cached_at = now
        return battery

    def collect_sample(
        self,
        apps_root: Path,
        running_slugs: list[str],
        *,
        ts: int | None = None,
        refresh_battery: bool = True,
    ) -> dict[str, Any]:
        """Gather host, battery, and running-app OS metrics without touching SQLite."""
        now_ts = ts if ts is not None else int(self._clock())
        processes, raw_cpu = self.proc_reader.read_ps_processes()
        cpu_pct = self._cpu_smoother.update(raw_cpu)
        mem = self._safe_read_mem()
        net = self._safe_read_net()
        disk_summary, disks = self._safe_read_disk(apps_root)

        curr_rx = int(net.get("rx_bytes", 0))
        curr_tx = int(net.get("tx_bytes", 0))
        if self._prev_net is None:
            delta_rx, delta_tx = 0.0, 0.0
        else:
            delta_rx = float(max(0, curr_rx - self._prev_net[0]))
            delta_tx = float(max(0, curr_tx - self._prev_net[1]))
        self._prev_net = (curr_rx, curr_tx)

        battery = self.get_battery_cached() if refresh_battery else self._battery_cache

        pid_metrics_map: dict[str, dict[str, Any]] = {}
        for slug in running_slugs:
            pid = self.tmux.get_pane_pid(slug)
            pm = self.proc_reader.read_pid_metrics(pid) if pid is not None else None
            pid_metrics_map[slug] = {
                "pid": pid,
                "cpu_pct": float(pm["cpu_pct"]) if pm else 0.0,
                "mem_mb": float(pm["rss_mb"]) if pm else 0.0,
                "uptime_seconds": int(pm["uptime_seconds"]) if pm else 0,
            }

        return {
            "ts": now_ts,
            "cpu_pct": cpu_pct,
            "mem": mem,
            "disk": disk_summary,
            "disks": disks,
            "net": {
                "rx_bytes_total": curr_rx,
                "tx_bytes_total": curr_tx,
                "rx_bytes_delta": delta_rx,
                "tx_bytes_delta": delta_tx,
            },
            "battery": battery,
            "pid_metrics_map": pid_metrics_map,
            "processes": processes[:20],
        }

    def persist_sample(
        self,
        conn: sqlite3.Connection,
        sample_data: dict[str, Any],
    ) -> dict[str, Any]:
        """Persist a gathered sample into SQLite and update in-memory snapshot."""
        now_ts = int(sample_data["ts"])
        cpu_pct = float(sample_data["cpu_pct"])
        mem = sample_data["mem"]
        disk_summary = sample_data["disk"]
        delta_rx = float(sample_data["net"]["rx_bytes_delta"])
        delta_tx = float(sample_data["net"]["tx_bytes_delta"])
        pid_map = sample_data["pid_metrics_map"]

        apps_rows = conn.execute("SELECT slug, status FROM apps ORDER BY slug ASC").fetchall()
        app_samples: list[dict[str, Any]] = []
        for row in apps_rows:
            slug = row["slug"]
            status = row["status"]
            if status == "running" and slug in pid_map:
                pm = pid_map[slug]
                pid, app_cpu, app_mem, uptime_s = pm["pid"], pm["cpu_pct"], pm["mem_mb"], pm["uptime_seconds"]
            else:
                pid, app_cpu, app_mem, uptime_s = None, 0.0, 0.0, 0

            app_samples.append(
                {
                    "slug": slug,
                    "status": status,
                    "pid": pid,
                    "cpu_pct": app_cpu,
                    "mem_mb": app_mem,
                    "uptime_seconds": uptime_s,
                }
            )

        with conn:
            conn.execute(
                """
                INSERT INTO metrics (
                    app_id, bucket, ts, cpu_avg, cpu_max,
                    mem_avg, mem_max, disk, net_rx, net_tx
                )
                VALUES (NULL, 'raw', ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    now_ts,
                    cpu_pct,
                    cpu_pct,
                    mem["used_mb"],
                    mem["used_mb"],
                    disk_summary["used_mb"],
                    delta_rx,
                    delta_tx,
                ),
            )
            for sample in app_samples:
                conn.execute(
                    """
                    INSERT INTO metrics (
                        app_id, bucket, ts, cpu_avg, cpu_max,
                        mem_avg, mem_max, disk, net_rx, net_tx
                    )
                    VALUES (?, 'raw', ?, ?, ?, ?, ?, NULL, 0.0, 0.0)
                    """,
                    (
                        sample["slug"],
                        now_ts,
                        sample["cpu_pct"],
                        sample["cpu_pct"],
                        sample["mem_mb"],
                        sample["mem_mb"],
                    ),
                )

        snapshot = {
            "ts": now_ts,
            "cpu_pct": cpu_pct,
            "mem": mem,
            "disk": disk_summary,
            "disks": sample_data["disks"],
            "net": sample_data["net"],
            "battery": sample_data["battery"],
            "apps": app_samples,
            "processes": sample_data["processes"],
        }
        self._latest_snapshot = snapshot
        return snapshot

    def collect_tick(
        self,
        conn: sqlite3.Connection,
        apps_root: Path,
        *,
        ts: int | None = None,
        refresh_battery: bool = True,
    ) -> dict[str, Any]:
        """Collect one host + per-app sample, persist raw metrics, and update snapshot."""
        running_slugs = [
            row["slug"]
            for row in conn.execute("SELECT slug FROM apps WHERE status = 'running' ORDER BY slug ASC").fetchall()
        ]
        sample = self.collect_sample(
            apps_root,
            running_slugs,
            ts=ts,
            refresh_battery=refresh_battery,
        )
        return self.persist_sample(conn, sample)

    def get_snapshot(self, apps_root: Path) -> dict[str, Any]:
        """Return latest background-sampled host snapshot (fast path, ~0ms CPU read)."""
        if self._latest_snapshot is not None:
            return self._latest_snapshot

        mem = self._safe_read_mem()
        net = self._safe_read_net()
        disk_summary, disks = self._safe_read_disk(apps_root)
        return {
            "ts": int(self._clock()),
            "cpu_pct": 0.0,
            "mem": mem,
            "disk": disk_summary,
            "disks": disks,
            "net": {
                "rx_bytes_total": int(net.get("rx_bytes", 0)),
                "tx_bytes_total": int(net.get("tx_bytes", 0)),
                "rx_bytes_delta": 0.0,
                "tx_bytes_delta": 0.0,
            },
            "battery": self._battery_cache,
            "apps": [],
            "processes": [],
        }

    def execute_android_action(
        self,
        conn: sqlite3.Connection,
        *,
        actor_id: int,
        action: str,
        arg: Any = None,
        ip: str | None = None,
    ) -> dict[str, Any]:
        """Execute a whitelisted Android action via SSH 8024 and audit it."""
        output = self.android_bridge.call(action, arg)
        if action == "battery":
            self._battery_cache = self.android_bridge.read_battery()
            self._battery_cached_at = self._clock()
        record_audit(
            conn,
            actor_id=actor_id,
            action=f"android.{action}",
            target=str(arg) if arg is not None else None,
            ip=ip,
        )
        return {"action": action, "output": output}


def _resolve_bucket(conn: sqlite3.Connection, app_id: str | None, range_key: str, bucket: str) -> str:
    if bucket != "auto":
        return bucket
    if range_key in {"1h", "24h"}:
        return "raw"
    preferred = "hour" if range_key == "30d" else "day"
    if app_id is None:
        exists = conn.execute(
            "SELECT 1 FROM metrics WHERE app_id IS NULL AND bucket = ? LIMIT 1",
            (preferred,),
        ).fetchone()
    else:
        exists = conn.execute(
            "SELECT 1 FROM metrics WHERE app_id = ? AND bucket = ? LIMIT 1",
            (app_id, preferred),
        ).fetchone()
    return preferred if exists is not None else "raw"


def query_metrics_history(
    conn: sqlite3.Connection,
    *,
    app_id: str | None = None,
    range_key: str = "1h",
    bucket: str = "auto",
    now_ts: int | None = None,
) -> dict[str, Any]:
    """Query historical metrics for the host (app_id=None) or a specific app."""
    if range_key not in RANGE_SECONDS:
        raise InvalidStatsQueryError(f"Range tidak valid: {range_key!r}")
    if bucket not in {"auto", "raw", "hour", "day"}:
        raise InvalidStatsQueryError(f"Bucket tidak valid: {bucket!r}")

    if app_id is not None:
        get_app(conn, app_id)

    resolved_bucket = _resolve_bucket(conn, app_id, range_key, bucket)
    end_ts = now_ts if now_ts is not None else int(time.time())
    start_ts = end_ts - RANGE_SECONDS[range_key]

    if app_id is None:
        rows = conn.execute(
            """
            SELECT ts, cpu_avg, cpu_max, mem_avg, mem_max, disk, net_rx, net_tx
            FROM metrics
            WHERE app_id IS NULL AND bucket = ? AND ts >= ?
            ORDER BY ts ASC
            """,
            (resolved_bucket, start_ts),
        ).fetchall()
    else:
        rows = conn.execute(
            """
            SELECT ts, cpu_avg, cpu_max, mem_avg, mem_max, disk, net_rx, net_tx
            FROM metrics
            WHERE app_id = ? AND bucket = ? AND ts >= ?
            ORDER BY ts ASC
            """,
            (app_id, resolved_bucket, start_ts),
        ).fetchall()

    points = [dict(row) for row in rows]
    return {
        "app_id": app_id,
        "range": range_key,
        "bucket": resolved_bucket,
        "points": points,
    }


async def emit_metrics_tick(event_bus: EventBus, snapshot: dict[str, Any]) -> None:
    """Broadcast compact metrics.tick event to /ws/events subscribers."""
    await event_bus.publish(
        "metrics.tick",
        cpu=snapshot["cpu_pct"],
        mem=snapshot["mem"]["pct"],
        disk=snapshot["disk"]["pct"],
        ts=snapshot["ts"],
    )


def _rollup_bucket(
    conn: sqlite3.Connection,
    *,
    source_bucket: str,
    target_bucket: str,
    bucket_seconds: int,
    cutoff_ts: int,
) -> int:
    rows = conn.execute(
        """
        SELECT
            app_id,
            (ts / ?) * ? AS bucket_ts,
            AVG(cpu_avg) AS cpu_avg,
            MAX(cpu_max) AS cpu_max,
            AVG(mem_avg) AS mem_avg,
            MAX(mem_max) AS mem_max,
            MAX(disk) AS disk,
            SUM(COALESCE(net_rx, 0.0)) AS net_rx,
            SUM(COALESCE(net_tx, 0.0)) AS net_tx
        FROM metrics
        WHERE bucket = ? AND ts < ?
        GROUP BY app_id, (ts / ?)
        """,
        (bucket_seconds, bucket_seconds, source_bucket, cutoff_ts, bucket_seconds),
    ).fetchall()

    if not rows:
        return 0

    with conn:
        for row in rows:
            conn.execute(
                "DELETE FROM metrics WHERE app_id IS ? AND bucket = ? AND ts = ?",
                (row["app_id"], target_bucket, row["bucket_ts"]),
            )
            conn.execute(
                """
                INSERT INTO metrics (
                    app_id, bucket, ts, cpu_avg, cpu_max,
                    mem_avg, mem_max, disk, net_rx, net_tx
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    row["app_id"],
                    target_bucket,
                    row["bucket_ts"],
                    row["cpu_avg"],
                    row["cpu_max"],
                    row["mem_avg"],
                    row["mem_max"],
                    row["disk"],
                    row["net_rx"],
                    row["net_tx"],
                ),
            )
        deleted = conn.execute(
            "DELETE FROM metrics WHERE bucket = ? AND ts < ?",
            (source_bucket, cutoff_ts),
        )
    return int(deleted.rowcount)


def rollup_metrics(conn: sqlite3.Connection, *, now_ts: int | None = None) -> dict[str, int]:
    """Aggregate raw (>7d) -> hour (>90d) -> day and purge day (>400d)."""
    ts_now = now_ts if now_ts is not None else int(time.time())
    raw_cutoff = ts_now - 7 * 86400
    hour_cutoff = ts_now - 90 * 86400
    day_cutoff = ts_now - 400 * 86400

    raw_to_hour = _rollup_bucket(
        conn,
        source_bucket="raw",
        target_bucket="hour",
        bucket_seconds=3600,
        cutoff_ts=raw_cutoff,
    )
    hour_to_day = _rollup_bucket(
        conn,
        source_bucket="hour",
        target_bucket="day",
        bucket_seconds=86400,
        cutoff_ts=hour_cutoff,
    )
    with conn:
        purged = conn.execute(
            "DELETE FROM metrics WHERE bucket = 'day' AND ts < ?",
            (day_cutoff,),
        )
    return {
        "raw_to_hour": raw_to_hour,
        "hour_to_day": hour_to_day,
        "purged_day": int(purged.rowcount),
    }
