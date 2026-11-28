"""App registry: manifest validation, APPS_ROOT polling scanner, and CRUD."""

from __future__ import annotations

import json
import re
import shutil
import sqlite3
from pathlib import Path
from typing import Any

from backend.core.audit import record_audit, utc_now_iso
from backend.core.events import EventBus
from backend.infra.tmux import ENV_KEY_RE, SLUG_RE

VALID_RUNTIME_TYPES: frozenset[str] = frozenset({"node", "python", "bash", "custom"})
ALLOWED_ICONS: frozenset[str] = frozenset(
    {
        "badge",
        "point_of_sale",
        "database",
        "chat",
        "public",
        "inventory_2",
        "school",
        "analytics",
        "api",
        "settings",
    }
)
TRASH_DIR_NAME = "trash"


class RegistryError(Exception):
    """Base registry service exception."""


class ManifestValidationError(RegistryError):
    """Raised when manifest.json fails schema or uniqueness validation."""


class AppNotFoundError(RegistryError):
    """Raised when a requested app slug is not found."""


class AppAlreadyExistsError(RegistryError):
    """Raised when creating an app whose slug already exists."""


class AppConflictError(RegistryError):
    """Raised when archiving a running app or conflicting operation."""


def _is_safe_relative_path(raw: str) -> bool:
    if not raw or not raw.strip():
        return False
    p = Path(raw)
    if p.is_absolute():
        return False
    return ".." not in p.parts


def validate_manifest_dict(
    data: Any,
    *,
    expected_slug: str | None = None,
    used_ports: dict[int, str] | None = None,
) -> dict[str, Any]:
    """Validate and normalize a manifest dictionary; raise ManifestValidationError on error."""
    if not isinstance(data, dict):
        raise ManifestValidationError("manifest.json harus berupa objek JSON.")

    schema_ver = data.get("schema", 1)
    if not isinstance(schema_ver, int) or schema_ver != 1:
        raise ManifestValidationError("Field 'schema' wajib bernilai integer 1.")

    slug = data.get("slug")
    if not isinstance(slug, str) or not SLUG_RE.match(slug):
        raise ManifestValidationError(
            "Field 'slug' wajib cocok dengan pola ^[a-z0-9][a-z0-9-]{1,31}$."
        )
    if expected_slug is not None and slug != expected_slug:
        raise ManifestValidationError(
            f"Field 'slug' ({slug!r}) harus sama dengan nama folder/target ({expected_slug!r})."
        )

    name = data.get("name")
    if not isinstance(name, str) or not name.strip():
        raise ManifestValidationError("Field 'name' wajib diisi.")

    port = data.get("port")
    if isinstance(port, bool) or not isinstance(port, int) or not (1024 <= port <= 65535):
        raise ManifestValidationError("Field 'port' wajib integer di rentang 1024..65535.")
    if used_ports is not None and port in used_ports and used_ports[port] != slug:
        raise ManifestValidationError(
            f"Port {port} sudah digunakan oleh app '{used_ports[port]}'."
        )

    runtime = data.get("runtime")
    if not isinstance(runtime, dict):
        raise ManifestValidationError("Field 'runtime' wajib berupa objek.")
    rtype = runtime.get("type")
    if rtype not in VALID_RUNTIME_TYPES:
        raise ManifestValidationError(
            f"runtime.type harus salah satu dari: {', '.join(sorted(VALID_RUNTIME_TYPES))}."
        )
    entry = runtime.get("entry")
    if not isinstance(entry, str) or not entry.strip():
        raise ManifestValidationError("runtime.entry wajib diisi.")
    if rtype != "custom" and not _is_safe_relative_path(entry.split()[0]):
        raise ManifestValidationError("runtime.entry harus berupa path relatif di dalam folder app.")

    cwd = runtime.get("cwd", ".")
    if not isinstance(cwd, str) or not _is_safe_relative_path(cwd):
        raise ManifestValidationError("runtime.cwd harus berupa path relatif tanpa '..'.")

    env = runtime.get("env", {})
    if not isinstance(env, dict):
        raise ManifestValidationError("runtime.env harus berupa objek key-value.")
    normalized_env: dict[str, str] = {}
    for k, v in env.items():
        if not isinstance(k, str) or not ENV_KEY_RE.match(k):
            raise ManifestValidationError(f"Key env tidak valid: {k!r} (harus [A-Z_][A-Z0-9_]*).")
        if not isinstance(v, (str, int, float, bool)):
            raise ManifestValidationError(f"Nilai env '{k}' harus berupa string/angka.")
        normalized_env[k] = str(v)

    icon = data.get("icon")
    if icon is not None:
        if not isinstance(icon, str):
            raise ManifestValidationError("Field 'icon' harus berupa string atau null.")
        icon = icon.strip() or None
        if icon is not None and icon not in ALLOWED_ICONS:
            raise ManifestValidationError(
                f"Ikon '{icon}' tidak tersedia. Pilihan: {', '.join(sorted(ALLOWED_ICONS))}."
            )

    preview = data.get("preview")
    if preview is not None:
        if not isinstance(preview, dict) or not isinstance(preview.get("url"), str) or not preview["url"].strip():
            raise ManifestValidationError("preview.url wajib diisi jika preview disertakan.")
        hc = preview.get("healthcheck", "/")
        if not isinstance(hc, str):
            raise ManifestValidationError("preview.healthcheck harus berupa string.")
        preview = {"url": preview["url"].strip(), "healthcheck": hc.strip() or "/"}

    logs_cfg = data.get("logs") or {"dir": "logs", "pattern": "*.log"}
    if not isinstance(logs_cfg, dict):
        raise ManifestValidationError("Field 'logs' harus berupa objek.")
    log_dir = str(logs_cfg.get("dir", "logs")).strip() or "logs"
    if not _is_safe_relative_path(log_dir):
        raise ManifestValidationError("logs.dir harus berupa path relatif di dalam folder app.")
    log_pattern = str(logs_cfg.get("pattern", "*.log")).strip() or "*.log"

    depends_on = data.get("depends_on", [])
    tags = data.get("tags", [])
    if not isinstance(depends_on, list) or not all(isinstance(x, str) for x in depends_on):
        raise ManifestValidationError("Field 'depends_on' harus berupa list string.")
    if not isinstance(tags, list) or not all(isinstance(x, str) for x in tags):
        raise ManifestValidationError("Field 'tags' harus berupa list string.")

    return {
        "schema": 1,
        "slug": slug,
        "name": name.strip(),
        "description": str(data.get("description") or "").strip(),
        "author": str(data.get("author") or "").strip(),
        "version": str(data.get("version") or "0.1.0").strip(),
        "runtime": {
            "type": rtype,
            "entry": entry.strip(),
            "cwd": cwd.strip(),
            "env": normalized_env,
        },
        "port": port,
        "preview": preview,
        "logs": {"dir": log_dir, "pattern": log_pattern},
        "depends_on": depends_on,
        "tags": tags,
        "icon": icon,
    }


def _row_to_app_dict(row: sqlite3.Row) -> dict[str, Any]:
    manifest: dict[str, Any] | None = None
    port: int | None = None
    icon: str | None = None
    raw_manifest = row["manifest_json"]
    if raw_manifest:
        try:
            parsed = json.loads(raw_manifest)
            if isinstance(parsed, dict):
                manifest = parsed
                port = parsed.get("port") if isinstance(parsed.get("port"), int) else None
                icon = parsed.get("icon")
        except json.JSONDecodeError:
            manifest = None

    return {
        "slug": row["slug"],
        "path": row["path"],
        "name": row["name"],
        "desc": row["desc"],
        "author": row["author"],
        "version": row["version"],
        "status": row["status"],
        "port": port,
        "icon": icon,
        "created_at": row["created_at"],
        "manifest": manifest,
    }


def _collect_used_ports(conn: sqlite3.Connection) -> dict[int, str]:
    ports: dict[int, str] = {}
    for row in conn.execute("SELECT slug, manifest_json FROM apps").fetchall():
        if not row["manifest_json"]:
            continue
        try:
            parsed = json.loads(row["manifest_json"])
        except json.JSONDecodeError:
            continue
        port = parsed.get("port") if isinstance(parsed, dict) else None
        if isinstance(port, int):
            ports[port] = row["slug"]
    return ports


def _write_manifest_atomic(app_dir: Path, manifest: dict[str, Any]) -> None:
    app_dir.mkdir(parents=True, exist_ok=True)
    target = app_dir / "manifest.json"
    tmp_path = app_dir / ".manifest.json.tmp"
    tmp_path.write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    tmp_path.replace(target)


def list_unregistered_folders(apps_root: Path) -> list[dict[str, str]]:
    """Return subdirectories inside APPS_ROOT that do not yet contain manifest.json."""
    if not apps_root.is_dir():
        return []
    items: list[dict[str, str]] = []
    for child in sorted(apps_root.iterdir(), key=lambda p: p.name):
        if not child.is_dir():
            continue
        if child.name == TRASH_DIR_NAME or child.name.startswith("."):
            continue
        if not (child / "manifest.json").is_file():
            items.append({"folder": child.name, "path": str(child)})
    return items


def _record_broken_alert(conn: sqlite3.Connection, slug: str, reason: str, now_iso: str) -> bool:
    """Create or increment deduped manifest.invalid alert; return True if newly created."""
    existing = conn.execute(
        """
        SELECT id FROM alerts
        WHERE kind = 'manifest.invalid' AND app_id = ? AND acked_at IS NULL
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
            (now_iso, reason, existing["id"]),
        )
        return False

    conn.execute(
        """
        INSERT INTO alerts (kind, severity, app_id, msg, first_seen, last_seen, count)
        VALUES ('manifest.invalid', 'warning', ?, ?, ?, ?, 1)
        """,
        (slug, reason, now_iso, now_iso),
    )
    return True


def scan_apps_root(
    conn: sqlite3.Connection,
    apps_root: Path,
) -> dict[str, Any]:
    """Scan APPS_ROOT for manifest.json files and synchronize the apps table."""
    if not apps_root.is_dir():
        return {"scanned": 0, "broken": [], "status_changes": [], "new_alerts": []}

    used_ports = _collect_used_ports(conn)
    existing_rows = {
        row["slug"]: dict(row)
        for row in conn.execute("SELECT slug, status, manifest_json FROM apps").fetchall()
    }

    now_iso = utc_now_iso()
    scanned = 0
    broken: list[str] = []
    status_changes: list[dict[str, str]] = []
    new_alerts: list[dict[str, Any]] = []

    for child in sorted(apps_root.iterdir(), key=lambda p: p.name):
        if not child.is_dir() or child.name == TRASH_DIR_NAME or child.name.startswith("."):
            continue
        manifest_path = child / "manifest.json"
        if not manifest_path.is_file():
            continue

        slug = child.name
        scanned += 1
        prev = existing_rows.get(slug)
        prev_status = prev["status"] if prev else None

        try:
            raw_text = manifest_path.read_text(encoding="utf-8")
            parsed = json.loads(raw_text)
            normalized = validate_manifest_dict(
                parsed,
                expected_slug=slug if SLUG_RE.match(slug) else None,
                used_ports=used_ports,
            )
            used_ports[normalized["port"]] = slug
            manifest_str = json.dumps(normalized, ensure_ascii=False, separators=(",", ":"))
            next_status = "stopped" if prev_status in (None, "broken") else prev_status

            with conn:
                if prev is None:
                    conn.execute(
                        """
                        INSERT INTO apps (
                            slug, path, name, desc, author, version,
                            manifest_json, status, created_at
                        )
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            slug,
                            str(child),
                            normalized["name"],
                            normalized["description"],
                            normalized["author"],
                            normalized["version"],
                            manifest_str,
                            next_status,
                            now_iso,
                        ),
                    )
                else:
                    conn.execute(
                        """
                        UPDATE apps
                        SET path = ?, name = ?, desc = ?, author = ?, version = ?,
                            manifest_json = ?, status = ?
                        WHERE slug = ?
                        """,
                        (
                            str(child),
                            normalized["name"],
                            normalized["description"],
                            normalized["author"],
                            normalized["version"],
                            manifest_str,
                            next_status,
                            slug,
                        ),
                    )

            if prev_status != next_status:
                status_changes.append({"slug": slug, "status": next_status})

        except (OSError, json.JSONDecodeError, ManifestValidationError) as exc:
            broken.append(slug)
            reason = f"Manifest '{slug}' invalid: {exc}"
            if not SLUG_RE.match(slug):
                # Cannot store invalid FK slug safely if folder name itself violates slug regex
                continue
            with conn:
                if prev is None:
                    conn.execute(
                        """
                        INSERT INTO apps (slug, path, name, manifest_json, status, created_at)
                        VALUES (?, ?, ?, NULL, 'broken', ?)
                        """,
                        (slug, str(child), slug, now_iso),
                    )
                else:
                    conn.execute(
                        "UPDATE apps SET path = ?, status = 'broken' WHERE slug = ?",
                        (str(child), slug),
                    )
                created = _record_broken_alert(conn, slug, reason, now_iso)
                if created:
                    new_alerts.append(
                        {"kind": "manifest.invalid", "severity": "warning", "slug": slug, "msg": reason}
                    )
            if prev_status != "broken":
                status_changes.append({"slug": slug, "status": "broken"})

    return {
        "scanned": scanned,
        "broken": broken,
        "status_changes": status_changes,
        "new_alerts": new_alerts,
    }


async def emit_scan_events(event_bus: EventBus, scan_result: dict[str, Any]) -> None:
    """Publish status changes and new alerts produced by scan_apps_root."""
    for change in scan_result.get("status_changes", []):
        await event_bus.publish("app.status", slug=change["slug"], status=change["status"])
    for alert in scan_result.get("new_alerts", []):
        await event_bus.publish(
            "alert.new",
            kind=alert["kind"],
            severity=alert["severity"],
            msg=alert["msg"],
        )


def list_apps(
    conn: sqlite3.Connection,
    *,
    status: str | None = None,
    q: str | None = None,
) -> list[dict[str, Any]]:
    """Return registered apps filtered by optional status or search query."""
    clauses: list[str] = []
    params: list[Any] = []

    if status:
        clauses.append("status = ?")
        params.append(status.strip())
    if q and q.strip():
        escaped = q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        pat = f"%{escaped}%"
        clauses.append(
            "(slug LIKE ? ESCAPE '\\' OR COALESCE(name, '') LIKE ? ESCAPE '\\' OR COALESCE(desc, '') LIKE ? ESCAPE '\\')"
        )
        params.extend([pat, pat, pat])

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    rows = conn.execute(
        f"""
        SELECT slug, path, name, desc, author, version, manifest_json, status, created_at
        FROM apps
        {where_sql}
        ORDER BY slug ASC
        """,
        params,
    ).fetchall()
    return [_row_to_app_dict(row) for row in rows]


def get_app(conn: sqlite3.Connection, slug: str) -> dict[str, Any]:
    """Return details for a single registered app or raise AppNotFoundError."""
    row = conn.execute(
        """
        SELECT slug, path, name, desc, author, version, manifest_json, status, created_at
        FROM apps
        WHERE slug = ?
        """,
        (slug,),
    ).fetchone()
    if row is None:
        raise AppNotFoundError(f"App '{slug}' tidak ditemukan.")
    return _row_to_app_dict(row)


def create_app(
    conn: sqlite3.Connection,
    *,
    actor_id: int,
    apps_root: Path,
    manifest_data: dict[str, Any],
    ip: str | None = None,
) -> dict[str, Any]:
    """Validate manifest, create folder + manifest.json, and register app in DB."""
    used_ports = _collect_used_ports(conn)
    normalized = validate_manifest_dict(manifest_data, used_ports=used_ports)
    slug = normalized["slug"]

    existing = conn.execute("SELECT 1 FROM apps WHERE slug = ?", (slug,)).fetchone()
    if existing is not None:
        raise AppAlreadyExistsError(f"App '{slug}' sudah terdaftar.")

    app_dir = apps_root / slug
    if (app_dir / "manifest.json").exists():
        raise AppAlreadyExistsError(f"manifest.json untuk '{slug}' sudah ada di disk.")

    _write_manifest_atomic(app_dir, normalized)
    now_iso = utc_now_iso()
    manifest_str = json.dumps(normalized, ensure_ascii=False, separators=(",", ":"))

    with conn:
        conn.execute(
            """
            INSERT INTO apps (
                slug, path, name, desc, author, version, manifest_json, status, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, 'stopped', ?)
            """,
            (
                slug,
                str(app_dir),
                normalized["name"],
                normalized["description"],
                normalized["author"],
                normalized["version"],
                manifest_str,
                now_iso,
            ),
        )

    record_audit(
        conn,
        actor_id=actor_id,
        action="app.create",
        target=slug,
        ip=ip,
        detail={"port": normalized["port"], "runtime": normalized["runtime"]["type"]},
        ts=now_iso,
    )
    return get_app(conn, slug)


def update_app_manifest(
    conn: sqlite3.Connection,
    *,
    actor_id: int,
    apps_root: Path,
    slug: str,
    manifest_data: dict[str, Any],
    ip: str | None = None,
) -> dict[str, Any]:
    """Validate updated manifest, write manifest.json, and update DB row."""
    existing = get_app(conn, slug)
    used_ports = _collect_used_ports(conn)
    normalized = validate_manifest_dict(
        manifest_data,
        expected_slug=slug,
        used_ports=used_ports,
    )

    app_dir = Path(existing["path"]) if existing["path"] else (apps_root / slug)
    _write_manifest_atomic(app_dir, normalized)
    manifest_str = json.dumps(normalized, ensure_ascii=False, separators=(",", ":"))
    next_status = "stopped" if existing["status"] == "broken" else existing["status"]

    with conn:
        conn.execute(
            """
            UPDATE apps
            SET name = ?, desc = ?, author = ?, version = ?, manifest_json = ?, status = ?
            WHERE slug = ?
            """,
            (
                normalized["name"],
                normalized["description"],
                normalized["author"],
                normalized["version"],
                manifest_str,
                next_status,
                slug,
            ),
        )

    record_audit(
        conn,
        actor_id=actor_id,
        action="app.manifest_update",
        target=slug,
        ip=ip,
        detail={"version": normalized["version"], "port": normalized["port"]},
    )
    return get_app(conn, slug)


def archive_app(
    conn: sqlite3.Connection,
    *,
    actor_id: int,
    apps_root: Path,
    slug: str,
    ip: str | None = None,
) -> dict[str, str]:
    """Archive an app by moving its folder to APPS_ROOT/trash/ instead of deleting."""
    existing = get_app(conn, slug)
    if existing["status"] == "running":
        raise AppConflictError("Hentikan app terlebih dahulu sebelum mengarsipkan.")

    app_dir = Path(existing["path"])
    trash_root = apps_root / TRASH_DIR_NAME
    trash_root.mkdir(parents=True, exist_ok=True)
    stamp = re.sub(r"[^0-9]", "", utc_now_iso())
    dest = trash_root / f"{slug}-{stamp}"

    moved_to = str(dest)
    if app_dir.exists():
        shutil.move(str(app_dir), str(dest))

    with conn:
        conn.execute("DELETE FROM apps WHERE slug = ?", (slug,))

    record_audit(
        conn,
        actor_id=actor_id,
        action="app.archive",
        target=slug,
        ip=ip,
        detail={"trash_path": moved_to},
    )
    return {"slug": slug, "archived_to": moved_to}
