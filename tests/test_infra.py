"""Unit tests for backend.infra adapters (tmux, proc_reader, android_ssh)."""

from __future__ import annotations

import json
import subprocess
import unittest
from pathlib import Path

from backend.infra.android_ssh import AndroidBridge, AndroidBridgeError, parse_battery_json
from backend.infra.proc_reader import (
    CpuSmoother,
    compute_cpu_pct_from_ps,
    parse_df_k_text,
    parse_etime_seconds,
    parse_meminfo_text,
    parse_net_dev_text,
    parse_proc_status_text,
    parse_ps_output,
)
from backend.infra.tmux import TmuxClient, TmuxError, session_name


def _fake_cp(returncode: int = 0, stdout: str = "", stderr: str = "") -> subprocess.CompletedProcess[str]:
    return subprocess.CompletedProcess(args=[], returncode=returncode, stdout=stdout, stderr=stderr)


class TmuxInfraTests(unittest.TestCase):
    def test_session_name_validation(self) -> None:
        self.assertEqual(session_name("absen-app"), "portal-absen-app")
        with self.assertRaises(ValueError):
            session_name("Invalid_Slug")
        with self.assertRaises(ValueError):
            session_name("a")

    def test_start_stop_and_pid_with_mock_runner(self) -> None:
        calls: list[list[str]] = []

        def fake_runner(args: list[str], *, timeout: float = 10.0) -> subprocess.CompletedProcess[str]:
            calls.append(args)
            if args[:2] == ["tmux", "has-session"]:
                return _fake_cp(returncode=0)
            if args[:2] == ["tmux", "list-panes"]:
                return _fake_cp(returncode=0, stdout="4321\n")
            if args[:2] == ["tmux", "list-sessions"]:
                return _fake_cp(returncode=0, stdout="portal-absen-app\nother-session\n")
            return _fake_cp(returncode=0)

        client = TmuxClient(runner=fake_runner)
        name = client.start_session(
            "absen-app",
            command=["node", "index.js"],
            cwd=Path("/root/apps/absen-app"),
            env={"PORT": "3001"},
        )
        self.assertEqual(name, "portal-absen-app")
        self.assertIn("PORT=3001", calls[0])

        self.assertEqual(client.get_pane_pid("absen-app"), 4321)
        self.assertEqual(client.list_portal_sessions(), ["absen-app"])

        client.stop_session("absen-app")
        self.assertTrue(any(c[:2] == ["tmux", "send-keys"] for c in calls))
        self.assertTrue(any(c[:2] == ["tmux", "kill-session"] for c in calls))

    def test_raises_tmux_error_on_nonzero_start(self) -> None:
        client = TmuxClient(runner=lambda args, timeout=10.0: _fake_cp(1, stderr="duplicate session"))
        with self.assertRaises(TmuxError):
            client.start_session("absen-app", command="node index.js", cwd="/root/apps/absen-app")


class ProcReaderTests(unittest.TestCase):
    def test_ps_filters_proot_artifacts_and_computes_cpu(self) -> None:
        sample_ps = (
            "  PID COMMAND         %CPU %MEM   RSS\n"
            "14518 proot           35.7  0.2  4096\n"
            "  764 pgrep           16.6  0.1  2048\n"
            "  801 defunct <defunct> 9.0 0.0     0\n"
            "15231 node            24.0  1.5 65536\n"
            "15240 python3         16.0  1.0 32768\n"
        )
        procs = parse_ps_output(sample_ps)
        self.assertEqual([p["comm"] for p in procs], ["node", "python3"])
        self.assertEqual(compute_cpu_pct_from_ps(sample_ps, cpu_cores=4), 10.0)

    def test_cpu_smoother_damps_spikes_and_clamps(self) -> None:
        smoother = CpuSmoother(ema=0.35, spike_threshold=35.0)
        self.assertEqual(smoother.update(20.0), 20.0)
        spiked = smoother.update(90.0)
        # Normal EMA would be 0.35*90 + 0.65*20 = 44.5; diff 45.5 > 35 -> damped to (90+20)/2 = 55.0
        self.assertEqual(spiked, 55.0)

    def test_parse_meminfo_net_dev_df_and_etime(self) -> None:
        meminfo = (
            "MemTotal:        4096000 kB\n"
            "MemFree:          512000 kB\n"
            "MemAvailable:    2048000 kB\n"
            "SwapTotal:       1024000 kB\n"
            "SwapFree:         512000 kB\n"
        )
        mem = parse_meminfo_text(meminfo)
        self.assertEqual(mem["total_mb"], 4000.0)
        self.assertEqual(mem["used_mb"], 2000.0)
        self.assertEqual(mem["pct"], 50.0)
        self.assertEqual(mem["swap_used_mb"], 500.0)

        net_dev = (
            "Inter-|   Receive                                                |  Transmit\n"
            " face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets\n"
            "    lo: 1000 10 0 0 0 0 0 0 1000 10\n"
            " wlan0: 20480 20 0 0 0 0 0 0 40960 30\n"
        )
        net = parse_net_dev_text(net_dev)
        self.assertEqual(net["rx_bytes"], 20480)
        self.assertEqual(net["tx_bytes"], 40960)

        df_out = (
            "Filesystem     1K-blocks     Used Available Use% Mounted on\n"
            "/dev/root       50000000 20000000  30000000  40% /\n"
            "/dev/fuse       50000000 20000000  30000000  40% /data\n"
            "tmpfs            1024000        0   1024000   0% /tmp\n"
        )
        disks = parse_df_k_text(df_out)
        self.assertEqual(len(disks), 2)
        self.assertEqual(disks[0]["mount"], "/")

        self.assertEqual(parse_proc_status_text("Name:\tnode\nVmRSS:\t  65536 kB\n")["rss_mb"], 64.0)
        self.assertEqual(parse_etime_seconds("2-01:02:03"), 2 * 86400 + 3600 + 120 + 3)
        self.assertEqual(parse_etime_seconds("05:10"), 310)


class AndroidBridgeTests(unittest.TestCase):
    def test_whitelist_enforces_explicit_su_flag(self) -> None:
        captured: list[list[str]] = []

        def fake_runner(args: list[str], *, timeout: float = 15.0) -> subprocess.CompletedProcess[str]:
            captured.append(args)
            if args[-1] == "termux-battery-status":
                return _fake_cp(
                    0,
                    stdout=json.dumps(
                        {
                            "percentage": 78,
                            "status": "NOT_CHARGING",
                            "plugged": "PLUGGED_AC",
                            "temperature": 31.0,
                            "voltage": 4118,
                            "current": -1500,
                            "charge_counter": 2297880,
                        }
                    ),
                )
            return _fake_cp(0, stdout="ok")

        bridge = AndroidBridge(runner=fake_runner)
        battery = bridge.read_battery()
        self.assertEqual(battery["pct"], 78)
        self.assertFalse(battery["charging"])
        self.assertEqual(captured[0][-1], "termux-battery-status")

        bridge.call("brightness_set", 120)
        self.assertEqual(
            captured[1][-1],
            'su -c "settings put system screen_brightness 120"',
        )

        with self.assertRaises(ValueError):
            bridge.call("brightness_set", 999)

        with self.assertRaises(AndroidBridgeError):
            bridge.call("rm_rf_everything")

    def test_parse_battery_json_fallback(self) -> None:
        parsed = parse_battery_json(
            '{"level": 80, "scale": 100, "status": "CHARGING", "temperature": 33.5, "voltage": 4200, "current": 1000000}'
        )
        self.assertEqual(parsed["pct"], 80.0)
        self.assertTrue(parsed["charging"])
        self.assertEqual(parsed["current_ma"], 1000.0)
        self.assertEqual(parsed["watt"], 4.2)


if __name__ == "__main__":
    unittest.main()
