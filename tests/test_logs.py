"""Unit tests for LogHub tailing, parsing, copytruncate rotation, purge, and cursor query."""

from __future__ import annotations

import gzip
import tempfile
import unittest
from datetime import UTC, datetime, timedelta
from pathlib import Path

from backend.core.database import init_db
from backend.services.log_service import LogHub, parse_log_line, query_logs
from backend.services.registry_service import create_app
from backend.services.setup_service import create_initial_admin


class LogHubTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.apps_root = Path(self.tmpdir.name) / "apps"
        self.apps_root.mkdir()
        self.conn = init_db(":memory:")
        payload, _ = create_initial_admin(
            self.conn,
            username="ghif",
            name="Ghif",
            password="admin-password-123",
        )
        self.admin_id = int(payload["user"]["id"])
        create_app(
            self.conn,
            actor_id=self.admin_id,
            apps_root=self.apps_root,
            manifest_data={
                "schema": 1,
                "slug": "absen-app",
                "name": "Absen App",
                "runtime": {"type": "node", "entry": "index.js", "cwd": ".", "env": {}},
                "port": 3001,
                "logs": {"dir": "logs", "pattern": "*.log"},
            },
        )
        self.log_dir = self.apps_root / "absen-app" / "logs"
        self.log_dir.mkdir(parents=True, exist_ok=True)
        self.log_file = self.log_dir / "app.log"

    def tearDown(self) -> None:
        self.conn.close()
        self.tmpdir.cleanup()

    def test_parse_log_line_extracts_level_and_timestamp(self) -> None:
        level, ts, msg = parse_log_line("2026-11-28T05:00:00Z [ERROR] DB connection failed")
        self.assertEqual(level, "error")
        self.assertEqual(ts, int(datetime(2026, 11, 28, 5, 0, 0, tzinfo=UTC).timestamp()))
        self.assertIn("DB connection failed", msg)

        lvl2, _, _ = parse_log_line("WARNING: slow query")
        self.assertEqual(lvl2, "warn")

    def test_incremental_tail_partial_line_and_cursor_pagination(self) -> None:
        hub = LogHub()
        # Write two complete lines and one incomplete line without trailing newline
        self.log_file.write_text(
            "INFO server started\nERROR failed bind port\nWARN partial",
            encoding="utf-8",
        )
        first = hub.poll_once(self.conn, now_ts=1000)
        self.assertEqual(len(first), 2)
        self.assertEqual([x["level"] for x in first], ["info", "error"])

        # Complete the partial line
        with self.log_file.open("a", encoding="utf-8") as fh:
            fh.write(" line finished\n")
        second = hub.poll_once(self.conn, now_ts=1005)
        self.assertEqual(len(second), 1)
        self.assertEqual(second[0]["level"], "warn")
        self.assertIn("partial line finished", second[0]["msg"])

        # Cursor pagination + filtering
        page1 = query_logs(self.conn, app="absen-app", limit=2)
        self.assertTrue(page1["has_more"])
        self.assertEqual(len(page1["items"]), 2)
        self.assertEqual(page1["counts"]["error"], 1)
        self.assertEqual(page1["counts"]["warn"], 1)

        page2 = query_logs(self.conn, app="absen-app", cursor=page1["next_cursor"], limit=2)
        self.assertFalse(page2["has_more"])
        self.assertEqual(len(page2["items"]), 1)

        err_only = query_logs(self.conn, level="error", q="bind")
        self.assertEqual(len(err_only["items"]), 1)

    def test_copytruncate_rotation_gzip_and_purge(self) -> None:
        hub = LogHub(max_file_bytes=20, index_retention_days=90, file_retention_days=30)
        self.log_file.write_text("INFO line 1\nERROR line 2\nINFO line 3\n", encoding="utf-8")
        hub.poll_once(self.conn, now_ts=int(datetime(2026, 11, 28, 12, 0, tzinfo=UTC).timestamp()))

        rot_dt = datetime(2026, 11, 28, 12, 5, tzinfo=UTC)
        res = hub.rotate_and_purge(self.conn, now_dt=rot_dt)
        self.assertEqual(res["rotated"], 1)
        # Active file truncated in-place (preserving inode) and archive .gz created
        self.assertEqual(self.log_file.stat().st_size, 0)
        gz_files = list(self.log_dir.glob("*.gz"))
        self.assertEqual(len(gz_files), 1)
        with gzip.open(gz_files[0], "rt", encoding="utf-8") as fh:
            self.assertIn("ERROR line 2", fh.read())

        # Subsequent writes to same active file are tailed cleanly from offset 0
        self.log_file.write_text("INFO after rotate\n", encoding="utf-8")
        tail_after = hub.poll_once(self.conn, now_ts=int(rot_dt.timestamp()) + 10)
        self.assertEqual(len(tail_after), 1)
        self.assertEqual(tail_after[0]["msg"], "INFO after rotate")

        # Purge index > 90 days and compressed files > 30 days
        old_dt = rot_dt + timedelta(days=95)
        purge_res = hub.rotate_and_purge(self.conn, now_dt=old_dt)
        self.assertGreaterEqual(purge_res["purged_index"], 3)
        self.assertEqual(purge_res["purged_files"], 1)
        self.assertFalse(gz_files[0].exists())


if __name__ == "__main__":
    unittest.main()
