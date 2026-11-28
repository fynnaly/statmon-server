"""Unit tests for AlertEngine (dedup, thresholds, ports, ack) and metrics rollup."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from backend.core.database import init_db
from backend.services.alert_service import (
    AlertEngine,
    AlertNotFoundError,
    ack_all_alerts,
    list_alerts,
    update_alert_state,
)
from backend.services.metrics_service import query_metrics_history, rollup_metrics
from backend.services.registry_service import create_app
from backend.services.setup_service import create_initial_admin


class AlertEngineTests(unittest.TestCase):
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
            },
        )
        with self.conn:
            self.conn.execute("UPDATE apps SET status = 'running' WHERE slug = 'absen-app'")

    def tearDown(self) -> None:
        self.conn.close()
        self.tmpdir.cleanup()

    def test_dedup_thresholds_port_check_and_ack(self) -> None:
        engine = AlertEngine(port_checker=lambda port: False)
        snapshot = {
            "disk": {"pct": 92.5},
            "mem": {"pct": 91.0},
            "battery": {"temperature": 44.5},
        }
        first = engine.evaluate_snapshot(self.conn, snapshot)
        # Expect disk.high, ram.high, battery.temp_high, port.unreachable
        self.assertEqual(len(first), 4)

        # Repeated evaluation deduplicates instead of inserting new rows
        second = engine.evaluate_snapshot(self.conn, snapshot)
        self.assertEqual(second, [])

        listed = list_alerts(self.conn, acked="false")
        self.assertEqual(listed["unread_count"], 4)
        self.assertTrue(all(item["count"] == 2 for item in listed["items"]))

        disk_alert = next(i for i in listed["items"] if i["kind"] == "disk.high")
        acked = update_alert_state(
            self.conn,
            alert_id=disk_alert["id"],
            actor_id=self.admin_id,
            action="ack",
        )
        self.assertIsNotNone(acked["acked_at"])
        self.assertEqual(list_alerts(self.conn, acked="false")["unread_count"], 3)

        acked_count = ack_all_alerts(self.conn, actor_id=self.admin_id)
        self.assertEqual(acked_count, 3)
        self.assertEqual(list_alerts(self.conn)["unread_count"], 0)

        with self.assertRaises(AlertNotFoundError):
            update_alert_state(self.conn, alert_id=99999, actor_id=self.admin_id)


class MetricsRollupTests(unittest.TestCase):
    def setUp(self) -> None:
        self.conn = init_db(":memory:")

    def tearDown(self) -> None:
        self.conn.close()

    def test_rollup_raw_to_hour_to_day_and_purge(self) -> None:
        now_ts = 500 * 86400
        old_raw_ts_1 = now_ts - 10 * 86400
        old_raw_ts_2 = old_raw_ts_1 + 60
        old_hour_ts = now_ts - 100 * 86400
        expired_day_ts = now_ts - 420 * 86400

        with self.conn:
            # Two raw samples in the same hour > 7 days ago
            self.conn.execute(
                """
                INSERT INTO metrics (app_id, bucket, ts, cpu_avg, cpu_max, mem_avg, mem_max, disk, net_rx, net_tx)
                VALUES (NULL, 'raw', ?, 10.0, 15.0, 500.0, 510.0, 1000.0, 100.0, 200.0),
                       (NULL, 'raw', ?, 30.0, 40.0, 700.0, 720.0, 1020.0, 300.0, 400.0)
                """,
                (old_raw_ts_1, old_raw_ts_2),
            )
            # An hourly sample > 90 days ago
            self.conn.execute(
                """
                INSERT INTO metrics (app_id, bucket, ts, cpu_avg, cpu_max, mem_avg, mem_max, disk, net_rx, net_tx)
                VALUES (NULL, 'hour', ?, 25.0, 50.0, 600.0, 650.0, 900.0, 500.0, 600.0)
                """,
                (old_hour_ts,),
            )
            # A daily sample > 400 days ago (should be purged)
            self.conn.execute(
                """
                INSERT INTO metrics (app_id, bucket, ts, cpu_avg, cpu_max, mem_avg, mem_max, disk, net_rx, net_tx)
                VALUES (NULL, 'day', ?, 5.0, 10.0, 200.0, 220.0, 800.0, 10.0, 20.0)
                """,
                (expired_day_ts,),
            )

        res = rollup_metrics(self.conn, now_ts=now_ts)
        self.assertEqual(res["raw_to_hour"], 2)
        self.assertEqual(res["hour_to_day"], 1)
        self.assertEqual(res["purged_day"], 1)

        hour_pts = query_metrics_history(self.conn, range_key="30d", bucket="hour", now_ts=now_ts)["points"]
        self.assertEqual(len(hour_pts), 1)
        self.assertEqual(hour_pts[0]["cpu_avg"], 20.0)
        self.assertEqual(hour_pts[0]["cpu_max"], 40.0)
        self.assertEqual(hour_pts[0]["net_rx"], 400.0)

        day_pts = query_metrics_history(self.conn, range_key="1y", bucket="day", now_ts=now_ts)["points"]
        self.assertEqual(len(day_pts), 1)
        self.assertEqual(day_pts[0]["cpu_avg"], 25.0)


if __name__ == "__main__":
    unittest.main()
