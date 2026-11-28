"""Verification tests for frontend assets, production UI purity, scripts, and branch workflow."""

from __future__ import annotations

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FRONTEND = ROOT / "frontend"
SCRIPTS = ROOT / "scripts"
WORKFLOWS = ROOT / ".github" / "workflows"
SKILLS = ROOT / ".agents" / "skills"


class FrontendAndHardeningTests(unittest.TestCase):
    def test_required_frontend_assets_and_fonts_exist(self) -> None:
        required_paths = [
            FRONTEND / "index.html",
            FRONTEND / "static" / "fonts" / "lexend-latin.woff2",
            FRONTEND / "static" / "fonts" / "material-symbols-outlined.ttf",
            FRONTEND / "static" / "css" / "tokens.css",
            FRONTEND / "static" / "css" / "base.css",
            FRONTEND / "static" / "css" / "components.css",
            FRONTEND / "static" / "js" / "main.js",
            FRONTEND / "static" / "js" / "router.js",
            FRONTEND / "static" / "js" / "api.js",
            FRONTEND / "static" / "js" / "ws.js",
            FRONTEND / "static" / "js" / "store.js",
            FRONTEND / "static" / "js" / "components" / "state-view.js",
            FRONTEND / "static" / "js" / "components" / "svg-chart.js",
            FRONTEND / "static" / "js" / "components" / "console-drawer.js",
            FRONTEND / "static" / "js" / "pages" / "setup.js",
            FRONTEND / "static" / "js" / "pages" / "login.js",
            FRONTEND / "static" / "js" / "pages" / "overview.js",
            FRONTEND / "static" / "js" / "pages" / "apps.js",
            FRONTEND / "static" / "js" / "pages" / "stats.js",
            FRONTEND / "static" / "js" / "pages" / "app-stats.js",
            FRONTEND / "static" / "js" / "pages" / "logs.js",
            FRONTEND / "static" / "js" / "pages" / "alerts.js",
            FRONTEND / "static" / "js" / "pages" / "users.js",
            FRONTEND / "static" / "js" / "pages" / "deploy.js",
            FRONTEND / "static" / "js" / "pages" / "audit.js",
        ]
        for path in required_paths:
            self.assertTrue(path.is_file(), f"Missing frontend asset: {path}")

    def test_no_em_dash_in_frontend_files(self) -> None:
        for ext in ("*.html", "*.css", "*.js"):
            for file_path in FRONTEND.rglob(ext):
                text = file_path.read_text(encoding="utf-8")
                self.assertNotIn("\u2014", text, f"Em dash found in {file_path}")

    def test_no_dev_preview_or_reference_ui_in_production_frontend(self) -> None:
        self.assertFalse(
            (FRONTEND / "static" / "js" / "pages" / "states.js").exists(),
            "states.js preview page must not exist in production frontend",
        )
        forbidden_markers = ("#/states", "State UI", "data contoh", "Referensi")
        for ext in ("*.html", "*.css", "*.js"):
            for file_path in FRONTEND.rglob(ext):
                text = file_path.read_text(encoding="utf-8")
                for marker in forbidden_markers:
                    self.assertNotIn(
                        marker,
                        text,
                        f"Dev/preview marker {marker!r} found in {file_path}",
                    )

    def test_termux_scripts_exist_and_follow_invariants(self) -> None:
        start_sh = (SCRIPTS / "start-portal.sh").read_text(encoding="utf-8")
        watchdog_sh = (SCRIPTS / "watchdog.sh").read_text(encoding="utf-8")
        install_sh = (SCRIPTS / "install.sh").read_text(encoding="utf-8")

        self.assertIn("flock", start_sh)
        self.assertIn("127.0.0.1", start_sh)
        self.assertIn("termux-wake-lock", start_sh)
        self.assertIn("/proc/net/tcp", watchdog_sh)
        self.assertIn("8444", install_sh)
        self.assertIn("host_termux", install_sh)

    def test_branch_skill_and_github_workflow_exist(self) -> None:
        skill_md = (SKILLS / "branch-release-workflow" / "SKILL.md").read_text(encoding="utf-8")
        self.assertIn("master", skill_md)
        self.assertIn("dev", skill_md)

        wf = (WORKFLOWS / "branch-pr-flow.yml").read_text(encoding="utf-8")
        self.assertIn("dev", wf)
        self.assertIn("master", wf)


if __name__ == "__main__":
    unittest.main()
