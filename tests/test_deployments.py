"""Unit tests for deployment service (deploy, auto-rollback, rollback, tailscale) & proxy."""

from __future__ import annotations

import importlib.util
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from backend.core.database import init_db
from backend.infra.tmux import TmuxClient
from backend.services.deploy_service import (
    DeployExecutionError,
    deploy_app,
    get_tailscale_status,
    list_deployments,
    rollback_app,
)
from backend.services.registry_service import create_app
from backend.services.setup_service import create_initial_admin

HAS_FASTAPI = (
    importlib.util.find_spec("fastapi") is not None
    and importlib.util.find_spec("httpx") is not None
)


class FakeGitAndTmux:
    def __init__(self, *, fail_pull: bool = False) -> None:
        self.head = "aaa1111"
        self.fail_pull = fail_pull
        self.git_calls: list[list[str]] = []
        self.sessions: dict[str, int] = {}

    def git_runner(
        self,
        args: list[str],
        *,
        cwd: str | Path | None = None,
        timeout: float = 30.0,
    ) -> subprocess.CompletedProcess[str]:
        self.git_calls.append(args)
        if args[:2] == ["git", "rev-parse"]:
            return subprocess.CompletedProcess(args, 0, f"{self.head}\n", "")
        if args[:2] == ["git", "pull"]:
            if self.fail_pull:
                return subprocess.CompletedProcess(args, 1, "", "merge conflict")
            self.head = "bbb2222"
            return subprocess.CompletedProcess(args, 0, "Updating aaa1111..bbb2222\n", "")
        if args[:3] == ["git", "reset", "--hard"]:
            self.head = "aaa1111" if args[3] == "HEAD~1" else args[3]
            return subprocess.CompletedProcess(args, 0, f"HEAD is now at {self.head}\n", "")
        return subprocess.CompletedProcess(args, 1, "", "unknown git command")

    def tmux_runner(
        self,
        args: list[str],
        *,
        timeout: float = 10.0,
    ) -> subprocess.CompletedProcess[str]:
        sub = args[1] if len(args) > 1 else ""
        if sub == "has-session":
            return subprocess.CompletedProcess(args, 0 if args[args.index("-t") + 1] in self.sessions else 1, "", "")
        if sub == "new-session":
            self.sessions[args[args.index("-s") + 1]] = 1234
            return subprocess.CompletedProcess(args, 0, "", "")
        if sub == "kill-session":
            self.sessions.pop(args[args.index("-t") + 1], None)
            return subprocess.CompletedProcess(args, 0, "", "")
        if sub == "list-panes":
            target = args[args.index("-t") + 1]
            return subprocess.CompletedProcess(args, 0 if target in self.sessions else 1, "1234\n", "")
        return subprocess.CompletedProcess(args, 0, "", "")


class DeployServiceTests(unittest.TestCase):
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
        app_dir = self.apps_root / "absen-app"
        app_dir.mkdir()
        (app_dir / ".git").mkdir()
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
                "preview": {"url": "http://127.0.0.1:3001", "healthcheck": "/"},
            },
        )

    def tearDown(self) -> None:
        self.conn.close()
        self.tmpdir.cleanup()

    def test_deploy_success_and_explicit_rollback(self) -> None:
        fake = FakeGitAndTmux()
        tmux = TmuxClient(runner=fake.tmux_runner)

        dep = deploy_app(
            self.conn,
            slug="absen-app",
            actor_id=self.admin_id,
            branch="main",
            tmux=tmux,
            runner=fake.git_runner,
        )
        self.assertEqual(dep["status"], "success")
        self.assertEqual(dep["ref"], "bbb2222")
        self.assertTrue(Path(dep["log_path"]).is_file())

        rb = rollback_app(
            self.conn,
            slug="absen-app",
            actor_id=self.admin_id,
            tmux=tmux,
            runner=fake.git_runner,
        )
        self.assertEqual(rb["action"], "rollback")
        self.assertEqual(rb["ref"], "aaa1111")

        # Subsequent rollback with explicit ref also succeeds
        rb2 = rollback_app(
            self.conn,
            slug="absen-app",
            actor_id=self.admin_id,
            ref="bbb2222",
            tmux=tmux,
            runner=fake.git_runner,
        )
        self.assertEqual(rb2["ref"], "bbb2222")
        self.assertGreaterEqual(len(list_deployments(self.conn, app_id="absen-app")), 3)

    def test_deploy_auto_rollbacks_when_git_pull_fails(self) -> None:
        fake = FakeGitAndTmux(fail_pull=True)
        tmux = TmuxClient(runner=fake.tmux_runner)

        with self.assertRaises(DeployExecutionError):
            deploy_app(
                self.conn,
                slug="absen-app",
                actor_id=self.admin_id,
                tmux=tmux,
                runner=fake.git_runner,
            )

        self.assertTrue(any(c[:3] == ["git", "reset", "--hard"] for c in fake.git_calls))
        history = list_deployments(self.conn, app_id="absen-app")
        self.assertEqual(history[0]["status"], "failed")

    def test_tailscale_status_parser(self) -> None:
        def fake_ts(args, *, cwd=None, timeout=30.0):
            return subprocess.CompletedProcess(
                args,
                0,
                json.dumps(
                    {
                        "Self": {"DNSName": "server.pardus-tint.ts.net.", "Online": True},
                        "Peer": {"p1": {}, "p2": {}},
                    }
                ),
                "",
            )

        status = get_tailscale_status(runner=fake_ts)
        self.assertTrue(status["connected"])
        self.assertEqual(status["serve_url"], "https://server.pardus-tint.ts.net:8444")
        self.assertEqual(status["peers"], 2)


@unittest.skipUnless(HAS_FASTAPI, "fastapi and httpx must be installed to test proxy router")
class PreviewProxyTests(unittest.TestCase):
    def test_resolve_preview_base_url_enforces_running_and_local_host(self) -> None:
        from backend.routers.proxy import resolve_preview_base_url

        with self.assertRaises(ValueError):
            resolve_preview_base_url({"slug": "a", "status": "stopped", "manifest": {"port": 3001}})

        with self.assertRaises(ValueError):
            resolve_preview_base_url(
                {"slug": "a", "status": "running", "manifest": {"preview": {"url": "http://evil.com"}}}
            )

        self.assertEqual(
            resolve_preview_base_url(
                {"slug": "a", "status": "running", "manifest": {"preview": {"url": "http://127.0.0.1:3001/"}}}
            ),
            "http://127.0.0.1:3001",
        )


if __name__ == "__main__":
    unittest.main()
