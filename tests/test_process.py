"""Unit tests for process control (start/stop/restart) and crash reconciliation."""

from __future__ import annotations

import subprocess
import tempfile
import unittest
from pathlib import Path

from backend.core.audit import query_audit
from backend.core.database import init_db
from backend.infra.tmux import TmuxClient
from backend.services.process_service import (
    ProcessConflictError,
    reconcile_process_states,
    restart_app,
    start_app,
    stop_app,
)
from backend.services.registry_service import create_app, get_app
from backend.services.setup_service import create_initial_admin


class FakeTmuxRunner:
    """In-memory mock tmux runner tracking active portal-* sessions."""

    def __init__(self) -> None:
        self.sessions: dict[str, int] = {}
        self.commands: list[list[str]] = []

    def __call__(self, args: list[str], *, timeout: float = 10.0) -> subprocess.CompletedProcess[str]:
        self.commands.append(args)
        sub = args[1] if len(args) > 1 else ""
        if sub == "has-session":
            target = args[args.index("-t") + 1]
            return subprocess.CompletedProcess(args, 0 if target in self.sessions else 1, "", "")
        if sub == "new-session":
            target = args[args.index("-s") + 1]
            self.sessions[target] = 9001
            return subprocess.CompletedProcess(args, 0, "", "")
        if sub == "send-keys":
            return subprocess.CompletedProcess(args, 0, "", "")
        if sub == "kill-session":
            target = args[args.index("-t") + 1]
            self.sessions.pop(target, None)
            return subprocess.CompletedProcess(args, 0, "", "")
        if sub == "list-panes":
            target = args[args.index("-t") + 1]
            pid = self.sessions.get(target)
            if pid is None:
                return subprocess.CompletedProcess(args, 1, "", "no session")
            return subprocess.CompletedProcess(args, 0, f"{pid}\n", "")
        if sub == "list-sessions":
            out = "\n".join(self.sessions.keys())
            return subprocess.CompletedProcess(args, 0, out, "")
        return subprocess.CompletedProcess(args, 1, "", "unsupported")


class ProcessServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.apps_root = Path(self.tmpdir.name) / "apps"
        self.apps_root.mkdir(parents=True, exist_ok=True)
        self.conn = init_db(":memory:")
        payload, _ = create_initial_admin(
            self.conn,
            username="ghif",
            name="Ghifari",
            password="admin-password-123",
        )
        self.admin_id = int(payload["user"]["id"])

        app_dir = self.apps_root / "absen-app"
        app_dir.mkdir(parents=True, exist_ok=True)
        (app_dir / "index.js").write_text("console.log('ok');\n", encoding="utf-8")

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
        self.runner = FakeTmuxRunner()
        self.tmux = TmuxClient(runner=self.runner)

    def tearDown(self) -> None:
        self.conn.close()
        self.tmpdir.cleanup()

    def test_start_restart_stop_records_audit_and_deployments(self) -> None:
        started = start_app(self.conn, slug="absen-app", actor_id=self.admin_id, tmux=self.tmux)
        self.assertEqual(started["status"], "running")
        self.assertEqual(started["pid"], 9001)
        self.assertEqual(get_app(self.conn, "absen-app")["status"], "running")

        restarted = restart_app(self.conn, slug="absen-app", actor_id=self.admin_id, tmux=self.tmux)
        self.assertEqual(restarted["status"], "running")

        stopped = stop_app(self.conn, slug="absen-app", actor_id=self.admin_id, tmux=self.tmux)
        self.assertEqual(stopped["status"], "stopped")
        self.assertEqual(get_app(self.conn, "absen-app")["status"], "stopped")

        dep_actions = [
            row["action"]
            for row in self.conn.execute("SELECT action FROM deployments ORDER BY id ASC").fetchall()
        ]
        self.assertEqual(dep_actions, ["start", "restart", "stop"])

        audits = query_audit(self.conn)
        self.assertIn("app.start", [a["action"] for a in audits])
        self.assertIn("app.restart", [a["action"] for a in audits])
        self.assertIn("app.stop", [a["action"] for a in audits])

    def test_rejects_missing_entry_and_broken_app(self) -> None:
        (self.apps_root / "absen-app" / "index.js").unlink()
        with self.assertRaises(ProcessConflictError):
            start_app(self.conn, slug="absen-app", actor_id=self.admin_id, tmux=self.tmux)

        with self.conn:
            self.conn.execute("UPDATE apps SET status = 'broken' WHERE slug = 'absen-app'")
        with self.assertRaises(ProcessConflictError):
            start_app(self.conn, slug="absen-app", actor_id=self.admin_id, tmux=self.tmux)

    def test_reconcile_detects_crash_and_recovers_running_session(self) -> None:
        start_app(self.conn, slug="absen-app", actor_id=self.admin_id, tmux=self.tmux)

        # Simulate unexpected process death outside panel
        self.runner.sessions.clear()
        res = reconcile_process_states(self.conn, tmux=self.tmux)
        self.assertEqual(res["status_changes"], [{"slug": "absen-app", "status": "crashed"}])
        self.assertEqual(len(res["new_alerts"]), 1)
        self.assertEqual(get_app(self.conn, "absen-app")["status"], "crashed")

        # Simulate detached session still alive when panel restarts
        self.runner.sessions["portal-absen-app"] = 9999
        recovered = reconcile_process_states(self.conn, tmux=self.tmux)
        self.assertEqual(recovered["status_changes"], [{"slug": "absen-app", "status": "running"}])
        self.assertEqual(get_app(self.conn, "absen-app")["status"], "running")


if __name__ == "__main__":
    unittest.main()
