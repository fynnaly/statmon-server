"""SQLite connection helper and numbered SQL migration runner."""

from __future__ import annotations

import re
import sqlite3
from pathlib import Path

MIGRATIONS_DIR = Path(__file__).resolve().parent.parent / "migrations"
_MIGRATION_FILE_RE = re.compile(r"^(\d+)_([a-zA-Z0-9_]+)\.sql$")


def connect(db_path: str | Path) -> sqlite3.Connection:
    """Open a SQLite connection with WAL mode, foreign keys, and dict-like rows."""
    target = str(db_path)
    if target != ":memory:":
        Path(target).parent.mkdir(parents=True, exist_ok=True)

    conn = sqlite3.connect(target, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.execute("PRAGMA busy_timeout=5000;")
    return conn


def get_schema_version(conn: sqlite3.Connection) -> int:
    """Return the current numeric schema_version from settings, or 0 if uninitialized."""
    table_exists = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='settings'"
    ).fetchone()
    if table_exists is None:
        return 0

    row = conn.execute("SELECT value FROM settings WHERE key = 'schema_version'").fetchone()
    if row is None or row["value"] is None:
        return 0
    return int(row["value"])


def _discover_migrations(migrations_dir: Path) -> list[tuple[int, Path]]:
    """Return sorted (version, path) tuples for all NNN_name.sql files."""
    if not migrations_dir.is_dir():
        return []

    found: list[tuple[int, Path]] = []
    for path in migrations_dir.iterdir():
        if not path.is_file():
            continue
        match = _MIGRATION_FILE_RE.match(path.name)
        if match:
            found.append((int(match.group(1)), path))
    found.sort(key=lambda item: item[0])
    return found


def run_migrations(
    conn: sqlite3.Connection,
    migrations_dir: Path = MIGRATIONS_DIR,
) -> list[str]:
    """Apply pending SQL migrations in numeric order and update schema_version."""
    current_version = get_schema_version(conn)
    applied: list[str] = []

    for version, sql_path in _discover_migrations(migrations_dir):
        if version <= current_version:
            continue

        sql_script = sql_path.read_text(encoding="utf-8")
        conn.executescript(sql_script)
        with conn:
            conn.execute(
                "INSERT OR REPLACE INTO settings (key, value) VALUES ('schema_version', ?)",
                (str(version),),
            )
        current_version = version
        applied.append(sql_path.name)

    return applied


def init_db(
    db_path: str | Path,
    migrations_dir: Path = MIGRATIONS_DIR,
) -> sqlite3.Connection:
    """Open a database connection and apply any pending migrations."""
    conn = connect(db_path)
    run_migrations(conn, migrations_dir=migrations_dir)
    return conn
