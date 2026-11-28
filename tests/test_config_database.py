"""Unit tests for config loader and SQLite migration runner."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from backend.core.config import ConfigError, load_settings
from backend.core.database import connect, get_schema_version, init_db, run_migrations

EXPECTED_TABLES = {
    "users",
    "sessions",
    "apps",
    "metrics",
    "log_files",
    "log_index",
    "alerts",
    "deployments",
    "audit",
    "settings",
}


class ConfigTests(unittest.TestCase):
    def test_requires_non_empty_secret_key(self) -> None:
        with self.assertRaises(ConfigError):
            load_settings(env={})

        with self.assertRaises(ConfigError):
            load_settings(env={"SECRET_KEY": "   "})

    def test_loads_defaults_and_env_overrides(self) -> None:
        settings = load_settings(env={"SECRET_KEY": "test-secret"})
        self.assertEqual(settings.apps_root, Path("/root/apps"))
        self.assertEqual(settings.db_path, Path("/root/portal.db"))
        self.assertEqual(settings.host, "127.0.0.1")
        self.assertEqual(settings.port, 8080)
        self.assertEqual(settings.secret_key, "test-secret")

    def test_rejects_invalid_port(self) -> None:
        with self.assertRaises(ConfigError):
            load_settings(env={"SECRET_KEY": "ok", "PORT": "abc"})

        with self.assertRaises(ConfigError):
            load_settings(env={"SECRET_KEY": "ok", "PORT": "70000"})

    def test_reads_dotenv_file_with_env_precedence(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            env_file = Path(tmpdir) / ".env"
            env_file.write_text(
                'SECRET_KEY="from-file"\nPORT=9090\n# comment\nHOST=127.0.0.1\n',
                encoding="utf-8",
            )
            settings = load_settings(env={"PORT": "8081"}, env_file=env_file)
            self.assertEqual(settings.secret_key, "from-file")
            self.assertEqual(settings.port, 8081)


class DatabaseTests(unittest.TestCase):
    def test_initial_migration_creates_all_tables_and_is_idempotent(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            db_path = Path(tmpdir) / "nested" / "portal.db"
            conn = init_db(db_path)
            try:
                self.assertEqual(get_schema_version(conn), 1)
                rows = conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
                ).fetchall()
                tables = {row["name"] for row in rows}
                self.assertEqual(tables, EXPECTED_TABLES)

                fk_enabled = conn.execute("PRAGMA foreign_keys;").fetchone()[0]
                self.assertEqual(fk_enabled, 1)

                # Re-running migrations must be a no-op
                second_run = run_migrations(conn)
                self.assertEqual(second_run, [])
            finally:
                conn.close()

    def test_uninitialized_db_reports_version_zero(self) -> None:
        conn = connect(":memory:")
        try:
            self.assertEqual(get_schema_version(conn), 0)
        finally:
            conn.close()


if __name__ == "__main__":
    unittest.main()
