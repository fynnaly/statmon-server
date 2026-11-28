"""Unit tests for metrics collector, battery TTL cache, stats history, and Android actions."""

from __future__ import annotations

import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from backend.core.audit import query_audit
from backend.core.database import init_db
from backend.infra.android_ssh import AndroidBridge
from backend.infra.proc_reader import ProcReader
from backend.infra.tmux import TmuxClient
from backend.services.metrics_service import (
    InvalidStatsQueryError,
    MetricsCollector,
    query_metrics_history,
)
from backend.services.registry_service import create_app
from backend.services.setup_service import create_initial_admin


def _cp(rc: int = 0, stdout: str = "") -> subprocess.CompletedProcess[str]:
    return subprocess.CompletedProcess(args=[], returncode=rc, stdout=stdout, stderr="")


class MetricsServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.base = Path(self.tmpdir.name)
        self.apps_root = self.base / "apps"
        self.apps_root.mkdir()

        self.meminfo = self.base / "meminfo"
        self.meminfo.write_text(
            "MemTotal:        4096000 kB\nMemAvailable:    2048000 kB\n",
            encoding="utf-8",
        )
        self.net_dev = self.base / "net_dev"
        self.net_step = [0]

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
        create_app(
            self.conn,
            actor_id=self.admin_id,
            apps_root=self.apps_root,
            manifest_data={
                "schema": 1,
                "slug": "kasir-app",
                "name": "Kasir App",
                "runtime": {"type": "node", "entry": "index.js", "cwd": ".", "env": {}},
                "port": 3002,
            },
        )
        with self.conn:
            self.conn.execute("UPDATE apps SET status = 'running' WHERE slug = 'absen-app'")

    def tearDown(self) -> None:
        self.conn.close()
        self.tmpdir.cleanup()

    def test_collect_tick_persists_host_and_app_metrics_with_zero_for_stopped(self) -> None:
        self.net_dev.write_text(
            "Inter-|   Receive | Transmit\n"
            " face |bytes packets errs drop fifo frame compressed multicast|bytes packets\n"
            " wlan0: 1000 10 0 0 0 0 0 0 2000 10\n",
            encoding="utf-8",
        )
        ssh_calls = [0]

        def fake_proc_runner(args: list[str], *, timeout: float = 5.0) -> subprocess.CompletedProcess[str]:
            if args[0] == "ps" and "-p" in args:
                return _cp(0, "1234 12.5 32768 01:30\n")
            if args[0] == "ps":
                return _cp(
                    0,
                    "PID COMMAND %CPU %MEM RSS\n"
                    "1234 node 20.0 1.5 32768\n"
                    "9999 proot 40.0 0.1 1024\n",
                )
            if args[0] == "df":
                return _cp(
                    0,
                    "Filesystem 1K-blocks Used Available Use% Mounted on\n"
                    "/dev/root 10240000 5120000 5120000 50% /\n",
                )
            return _cp(1)

        def fake_tmux_runner(args: list[str], *, timeout: float = 10.0) -> subprocess.CompletedProcess[str]:
            if args[1] == "list-panes":
                return _cp(0, "1234\n")
            return _cp(0)

        def fake_ssh_runner(args: list[str], *, timeout: float = 15.0) -> subprocess.CompletedProcess[str]:
            ssh_calls[0] += 1
            if args[-1] == "termux-battery-status":
                return _cp(0, json.dumps({"percentage": 78, "status": "NOT_CHARGING", "temperature": 31.0}))
            return _cp(0, "ok")

        now = [10000.0]
        collector = MetricsCollector(
            proc_reader=ProcReader(
                runner=fake_proc_runner,
                meminfo_path=self.meminfo,
                net_dev_path=self.net_dev,
            ),
            tmux=TmuxClient(runner=fake_tmux_runner),
            android_bridge=AndroidBridge(runner=fake_ssh_runner),
            battery_ttl=30.0,
            clock=lambda: now[0],
        )

        snap1 = collector.collect_tick(self.conn, self.apps_root, ts=10000)
        self.assertEqual(snap1["mem"]["pct"], 50.0)
        self.assertEqual(snap1["battery"]["pct"], 78)
        self.assertEqual(ssh_calls[0], 1)

        # Second tick within 30s TTL reuses cached battery & computes network delta
        self.net_dev.write_text(
            "Inter-|   Receive | Transmit\n"
            " face |bytes packets errs drop fifo frame compressed multicast|bytes packets\n"
            " wlan0: 3000 10 0 0 0 0 0 0 6000 10\n",
            encoding="utf-8",
        )
        now[0] = 10010.0
        snap2 = collector.collect_tick(self.conn, self.apps_root, ts=10010)
        self.assertEqual(ssh_calls[0], 1)
        self.assertEqual(snap2["net"]["rx_bytes_delta"], 2000.0)
        self.assertEqual(snap2["net"]["tx_bytes_delta"], 4000.0)

        host_hist = query_metrics_history(self.conn, app_id=None, range_key="1h", now_ts=10010)
        self.assertEqual(len(host_hist["points"]), 2)
        self.assertEqual(host_hist["points"][1]["net_rx"], 2000.0)

        absen_hist = query_metrics_history(self.conn, app_id="absen-app", range_key="1h", now_ts=10010)
        self.assertEqual(absen_hist["points"][0]["cpu_avg"], 12.5)
        self.assertEqual(absen_hist["points"][0]["mem_avg"], 32.0)

        # Stopped app records honest zero samples
        kasir_hist = query_metrics_history(self.conn, app_id="kasir-app", range_key="1h", now_ts=10010)
        self.assertEqual(kasir_hist["points"][0]["cpu_avg"], 0.0)
        self.assertEqual(kasir_hist["points"][0]["mem_avg"], 0.0)

        # Android action records audit
        res = collector.execute_android_action(
            self.conn,
            actor_id=self.admin_id,
            action="wakelock",
            ip="127.0.0.1",
        )
        self.assertEqual(res["output"], "ok")
        audits = query_audit(self.conn, action="android.wakelock")
        self.assertEqual(len(audits), 1)

        with self.assertRaises(InvalidStatsQueryError):
            query_metrics_history(self.conn, range_key="99d")


if __name__ == "__main__":
    unittest.main()
