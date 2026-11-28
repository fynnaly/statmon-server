"""Centralized log hub: tailing, level parsing, copytruncate rotation, gzip, purge, and query."""

from __future__ import annotations

import gzip
import json
import re
import shutil
import sqlite3
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from backend.core.events import EventBus

DEFAULT_MAX_LOG_BYTES = 50 * 1024 * 1024  # 50 MB
DEFAULT_INDEX_RETENTION_DAYS = 90
DEFAULT_FILE_RETENTION_DAYS = 30
MAX_INDEXED_MSG_LEN = 2000

_LEVEL_RE = re.compile(
    r"\b(DEBUG|INFO|WARN(?:ING)?|ERR(?:OR)?|FATAL|CRITICAL)\b",
    re.IGNORECASE,
)
_ISO_PREFIX_RE = re.compile(
    r"^\[?(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\]?"
)

VALID_LEVELS: frozenset[str] = frozenset({"debug", "info", "warn", "error"})


def _normalize_level(raw: str) -> str:
    up = raw.upper()
    if up == "DEBUG":
        return "debug"
    if up in {"WARN", "WARNING"}:
        return "warn"
    if up in {"ERR", "ERROR", "FATAL", "CRITICAL"}:
        return "error"
    return "info"


def parse_log_line(raw_line: str, *, default_ts: int | None = None) -> tuple[str, int, str]:
    """Parse a raw log line into (level, unix_ts, message)."""
    line = raw_line.rstrip("\r\n")
    ts = default_ts if default_ts is not None else int(time.time())

    ts_match = _ISO_PREFIX_RE.match(line.strip())
    if ts_match:
        raw_ts = ts_match.group(1).replace(" ", "T")
        if raw_ts.endswith("Z"):
            raw_ts = raw_ts[:-1] + "+00:00"
        try:
            dt = datetime.fromisoformat(raw_ts)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=UTC)
            ts = int(dt.timestamp())
        except ValueError:
            pass

    lvl_match = _LEVEL_RE.search(line)
    level = _normalize_level(lvl_match.group(1)) if lvl_match else "info"
    msg = line[:MAX_INDEXED_MSG_LEN]
    return level, ts, msg


def _resolve_app_log_files(app_path: Path, manifest_json: str | None) -> list[Path]:
    if not manifest_json:
        return []
    try:
        manifest = json.loads(manifest_json)
    except json.JSONDecodeError:
        return []
    logs_cfg = manifest.get("logs") or {}
    rel_dir = str(logs_cfg.get("dir", "logs")).strip() or "logs"
    pattern = str(logs_cfg.get("pattern", "*.log")).strip() or "*.log"

    app_root = app_path.resolve()
    log_dir = (app_root / rel_dir).resolve()
    if log_dir != app_root and app_root not in log_dir.parents:
        return []
    if not log_dir.is_dir():
        return []

    files: list[Path] = []
    for candidate in sorted(log_dir.glob(pattern)):
        if not candidate.is_file() or candidate.suffix == ".gz":
            continue
        resolved = candidate.resolve()
        if log_dir in resolved.parents:
            files.append(resolved)
    return files


class LogHub:
    """Tails app log files incrementally, rotates/compresses safely, and indexes lines."""

    def __init__(
        self,
        *,
        max_file_bytes: int = DEFAULT_MAX_LOG_BYTES,
        index_retention_days: int = DEFAULT_INDEX_RETENTION_DAYS,
        file_retention_days: int = DEFAULT_FILE_RETENTION_DAYS,
    ) -> None:
        self.max_file_bytes = max_file_bytes
        self.index_retention_days = index_retention_days
        self.file_retention_days = file_retention_days

    def _get_or_create_log_file(
        self,
        conn: sqlite3.Connection,
        *,
        app_id: str,
        file_path: Path,
        today_str: str,
    ) -> tuple[int, int]:
        path_str = str(file_path)
        row = conn.execute(
            "SELECT id, bytes FROM log_files WHERE app_id = ? AND path = ? AND compressed = 0",
            (app_id, path_str),
        ).fetchone()
        if row is not None:
            return int(row["id"]), int(row["bytes"])

        with conn:
            cur = conn.execute(
                """
                INSERT INTO log_files (app_id, date, path, bytes, compressed)
                VALUES (?, ?, ?, 0, 0)
                """,
                (app_id, today_str, path_str),
            )
            return int(cur.lastrowid), 0

    def poll_once(
        self,
        conn: sqlite3.Connection,
        *,
        now_ts: int | None = None,
    ) -> list[dict[str, Any]]:
        """Read new complete lines from all registered app logs and index them."""
        ts_now = now_ts if now_ts is not None else int(time.time())
        today_str = datetime.fromtimestamp(ts_now, tz=UTC).strftime("%Y-%m-%d")
        apps_rows = conn.execute(
            "SELECT slug, path, manifest_json FROM apps WHERE status != 'broken'"
        ).fetchall()

        emitted: list[dict[str, Any]] = []
        for app_row in apps_rows:
            slug = app_row["slug"]
            app_path = Path(app_row["path"])
            for log_file in _resolve_app_log_files(app_path, app_row["manifest_json"]):
                file_id, tracked_offset = self._get_or_create_log_file(
                    conn,
                    app_id=slug,
                    file_path=log_file,
                    today_str=today_str,
                )
                try:
                    size = log_file.stat().st_size
                except OSError:
                    continue

                if size < tracked_offset:
                    tracked_offset = 0

                if size == tracked_offset:
                    continue

                try:
                    with log_file.open("rb") as fh:
                        fh.seek(tracked_offset)
                        chunk = fh.read()
                except OSError:
                    continue

                last_nl = chunk.rfind(b"\n")
                if last_nl == -1:
                    continue

                complete_bytes = chunk[: last_nl + 1]
                new_offset = tracked_offset + len(complete_bytes)
                lines = complete_bytes.decode("utf-8", errors="replace").splitlines()

                records: list[tuple[str, str, int, str, str, int, int]] = []
                line_offset = tracked_offset
                for raw_line in lines:
                    if raw_line.strip():
                        level, line_ts, msg = parse_log_line(raw_line, default_ts=ts_now)
                        records.append((slug, level, line_ts, slug, msg, file_id, line_offset))
                        emitted.append(
                            {"slug": slug, "level": level, "msg": msg, "ts": line_ts}
                        )
                    line_offset += len(raw_line.encode("utf-8", errors="replace")) + 1

                with conn:
                    if records:
                        conn.executemany(
                            """
                            INSERT INTO log_index (
                                app_id, level, ts, source, msg, file_id, byte_offset
                            )
                            VALUES (?, ?, ?, ?, ?, ?, ?)
                            """,
                            records,
                        )
                    conn.execute(
                        "UPDATE log_files SET bytes = ?, date = ? WHERE id = ?",
                        (new_offset, today_str, file_id),
                    )
        return emitted

    def rotate_and_purge(
        self,
        conn: sqlite3.Connection,
        *,
        now_dt: datetime | None = None,
    ) -> dict[str, int]:
        """Copytruncate-rotate oversized log files to .gz and purge expired index/files."""
        current_dt = now_dt or datetime.now(UTC)
        today_str = current_dt.strftime("%Y-%m-%d")
        rotated_count = 0

        active_rows = conn.execute(
            "SELECT id, app_id, path FROM log_files WHERE compressed = 0"
        ).fetchall()
        for row in active_rows:
            log_path = Path(row["path"])
            if not log_path.is_file():
                continue
            try:
                size = log_path.stat().st_size
            except OSError:
                continue

            if size <= self.max_file_bytes:
                continue

            # Copytruncate preserves open file descriptors held by detached tmux processes.
            stamp = current_dt.strftime("%Y-%m-%d_%H%M%S")
            archive_path = log_path.with_name(f"{log_path.stem}.{stamp}{log_path.suffix}.gz")
            with log_path.open("rb") as src, gzip.open(archive_path, "wb") as dst:
                shutil.copyfileobj(src, dst)

            with log_path.open("r+b") as fh:
                fh.truncate(0)

            archive_size = archive_path.stat().st_size
            with conn:
                conn.execute(
                    "UPDATE log_files SET bytes = 0, date = ? WHERE id = ?",
                    (today_str, row["id"]),
                )
                conn.execute(
                    """
                    INSERT INTO log_files (app_id, date, path, bytes, compressed)
                    VALUES (?, ?, ?, ?, 1)
                    """,
                    (row["app_id"], today_str, str(archive_path), archive_size),
                )
            rotated_count += 1

        index_cutoff = int((current_dt - timedelta(days=self.index_retention_days)).timestamp())
        file_cutoff_date = (current_dt - timedelta(days=self.file_retention_days)).strftime("%Y-%m-%d")

        with conn:
            idx_cur = conn.execute("DELETE FROM log_index WHERE ts < ?", (index_cutoff,))
            expired_files = conn.execute(
                "SELECT id, path FROM log_files WHERE compressed = 1 AND date < ?",
                (file_cutoff_date,),
            ).fetchall()
            for frow in expired_files:
                Path(frow["path"]).unlink(missing_ok=True)
                conn.execute("DELETE FROM log_files WHERE id = ?", (frow["id"],))

        return {
            "rotated": rotated_count,
            "purged_index": int(idx_cur.rowcount),
            "purged_files": len(expired_files),
        }


def query_logs(
    conn: sqlite3.Connection,
    *,
    app: str | None = None,
    level: str | None = None,
    from_ts: int | None = None,
    to_ts: int | None = None,
    q: str | None = None,
    cursor: int | None = None,
    limit: int = 100,
) -> dict[str, Any]:
    """Query indexed logs newest-first with cursor pagination and level counts."""
    clauses: list[str] = []
    params: list[Any] = []

    if app:
        clean_app = app.strip()
        if clean_app == "panel":
            clauses.append("source = 'panel'")
        else:
            clauses.append("app_id = ?")
            params.append(clean_app)

    if level:
        levels = [lv.strip().lower() for lv in level.split(",") if lv.strip()]
        invalid = [lv for lv in levels if lv not in VALID_LEVELS]
        if invalid:
            raise ValueError(f"Level log tidak valid: {', '.join(invalid)}")
        if levels:
            placeholders = ", ".join("?" for _ in levels)
            clauses.append(f"level IN ({placeholders})")
            params.extend(levels)

    if from_ts is not None:
        clauses.append("ts >= ?")
        params.append(from_ts)
    if to_ts is not None:
        clauses.append("ts <= ?")
        params.append(to_ts)

    if q and q.strip():
        escaped = q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        clauses.append("msg LIKE ? ESCAPE '\\'")
        params.append(f"%{escaped}%")

    base_where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    count_rows = conn.execute(
        f"SELECT level, COUNT(*) AS cnt FROM log_index {base_where} GROUP BY level",
        params,
    ).fetchall()
    counts = {lv: 0 for lv in ("debug", "info", "warn", "error")}
    for crow in count_rows:
        counts[crow["level"]] = int(crow["cnt"])

    page_clauses = list(clauses)
    page_params = list(params)
    if cursor is not None:
        page_clauses.append("id < ?")
        page_params.append(cursor)

    safe_limit = max(1, min(limit, 500))
    page_where = f"WHERE {' AND '.join(page_clauses)}" if page_clauses else ""
    page_params.append(safe_limit + 1)

    rows = conn.execute(
        f"""
        SELECT id, app_id, level, ts, source, msg, file_id, byte_offset
        FROM log_index
        {page_where}
        ORDER BY id DESC
        LIMIT ?
        """,
        page_params,
    ).fetchall()

    has_more = len(rows) > safe_limit
    items = [dict(r) for r in rows[:safe_limit]]
    next_cursor = items[-1]["id"] if has_more and items else None
    return {
        "items": items,
        "next_cursor": next_cursor,
        "has_more": has_more,
        "counts": counts,
    }


async def emit_log_events(event_bus: EventBus, lines: list[dict[str, Any]]) -> None:
    """Publish newly tailed log lines onto the real-time event bus."""
    for line in lines:
        await event_bus.publish(
            "log.line",
            slug=line["slug"],
            level=line["level"],
            msg=line["msg"],
            ts=line["ts"],
        )
