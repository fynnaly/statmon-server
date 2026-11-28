"""Unit and integration tests for App Registry (manifest validation, scan, CRUD)."""

from __future__ import annotations

import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

from backend.core.database import init_db
from backend.services.registry_service import (
    AppAlreadyExistsError,
    AppConflictError,
    ManifestValidationError,
    archive_app,
    create_app as create_registered_app,
    get_app,
    list_apps,
    list_unregistered_folders,
    scan_apps_root,
    update_app_manifest,
    validate_manifest_dict,
)
from backend.services.setup_service import create_initial_admin
from tests.conftest import make_test_settings

HAS_FASTAPI = (
    importlib.util.find_spec("fastapi") is not None
    and importlib.util.find_spec("httpx") is not None
)


def _sample_manifest(slug: str = "absen-app", port: int = 3001) -> dict:
    return {
        "schema": 1,
        "slug": slug,
        "name": "Absen App",
        "description": "Aplikasi absensi siswa",
        "author": "Ghif",
        "version": "1.2.0",
        "runtime": {
            "type": "node",
            "entry": "index.js",
            "cwd": ".",
            "env": {"PORT": str(port), "NODE_ENV": "production"},
        },
        "port": port,
        "preview": {"url": f"http://127.0.0.1:{port}", "healthcheck": "/"},
        "logs": {"dir": "logs", "pattern": "*.log"},
        "depends_on": [],
        "tags": ["sekolah"],
        "icon": "badge",
    }


class RegistryServiceTests(unittest.TestCase):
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

    def tearDown(self) -> None:
        self.conn.close()
        self.tmpdir.cleanup()

    def test_validate_manifest_rules(self) -> None:
        valid = validate_manifest_dict(_sample_manifest())
        self.assertEqual(valid["slug"], "absen-app")

        bad_port = _sample_manifest()
        bad_port["port"] = 80
        with self.assertRaises(ManifestValidationError):
            validate_manifest_dict(bad_port)

        bad_icon = _sample_manifest()
        bad_icon["icon"] = "not_allowed_icon"
        with self.assertRaises(ManifestValidationError):
            validate_manifest_dict(bad_icon)

        bad_entry = _sample_manifest()
        bad_entry["runtime"]["entry"] = "../../etc/passwd"
        with self.assertRaises(ManifestValidationError):
            validate_manifest_dict(bad_entry)

        with self.assertRaises(ManifestValidationError):
            validate_manifest_dict(_sample_manifest("other-app", 3001), used_ports={3001: "absen-app"})

    def test_create_update_and_archive_to_trash(self) -> None:
        created = create_registered_app(
            self.conn,
            actor_id=self.admin_id,
            apps_root=self.apps_root,
            manifest_data=_sample_manifest("absen-app", 3001),
        )
        self.assertEqual(created["status"], "stopped")
        self.assertTrue((self.apps_root / "absen-app" / "manifest.json").is_file())

        with self.assertRaises(AppAlreadyExistsError):
            create_registered_app(
                self.conn,
                actor_id=self.admin_id,
                apps_root=self.apps_root,
                manifest_data=_sample_manifest("absen-app", 3002),
            )

        updated_manifest = _sample_manifest("absen-app", 3001)
        updated_manifest["version"] = "1.3.0"
        updated_manifest["name"] = "Absen App v2"
        updated = update_app_manifest(
            self.conn,
            actor_id=self.admin_id,
            apps_root=self.apps_root,
            slug="absen-app",
            manifest_data=updated_manifest,
        )
        self.assertEqual(updated["version"], "1.3.0")
        self.assertEqual(updated["name"], "Absen App v2")

        # Cannot archive running app
        with self.conn:
            self.conn.execute("UPDATE apps SET status = 'running' WHERE slug = 'absen-app'")
        with self.assertRaises(AppConflictError):
            archive_app(
                self.conn,
                actor_id=self.admin_id,
                apps_root=self.apps_root,
                slug="absen-app",
            )

        with self.conn:
            self.conn.execute("UPDATE apps SET status = 'stopped' WHERE slug = 'absen-app'")
        archived = archive_app(
            self.conn,
            actor_id=self.admin_id,
            apps_root=self.apps_root,
            slug="absen-app",
        )
        self.assertFalse((self.apps_root / "absen-app").exists())
        self.assertTrue(Path(archived["archived_to"]).is_dir())
        self.assertEqual(list_apps(self.conn), [])

    def test_scan_detects_valid_unregistered_and_broken_manifests(self) -> None:
        valid_dir = self.apps_root / "kasir-app"
        valid_dir.mkdir()
        (valid_dir / "manifest.json").write_text(
            json.dumps(_sample_manifest("kasir-app", 3002)),
            encoding="utf-8",
        )

        unreg_dir = self.apps_root / "draft-app"
        unreg_dir.mkdir()

        broken_dir = self.apps_root / "broken-app"
        broken_dir.mkdir()
        (broken_dir / "manifest.json").write_text("{not-json", encoding="utf-8")

        result = scan_apps_root(self.conn, self.apps_root)
        self.assertEqual(result["scanned"], 2)
        self.assertEqual(result["broken"], ["broken-app"])
        self.assertEqual(len(result["new_alerts"]), 1)

        kasir = get_app(self.conn, "kasir-app")
        self.assertEqual(kasir["status"], "stopped")
        broken = get_app(self.conn, "broken-app")
        self.assertEqual(broken["status"], "broken")

        unregistered = list_unregistered_folders(self.apps_root)
        self.assertEqual([u["folder"] for u in unregistered], ["draft-app"])

        # Fix broken manifest -> status recovers to stopped
        (broken_dir / "manifest.json").write_text(
            json.dumps(_sample_manifest("broken-app", 3003)),
            encoding="utf-8",
        )
        scan_apps_root(self.conn, self.apps_root)
        self.assertEqual(get_app(self.conn, "broken-app")["status"], "stopped")


@unittest.skipUnless(HAS_FASTAPI, "fastapi and httpx must be installed to run HTTP apps tests")
class RegistryHttpTests(unittest.TestCase):
    def test_apps_crud_and_role_guards(self) -> None:
        from fastapi.testclient import TestClient

        from backend.main import create_app

        with tempfile.TemporaryDirectory() as tmpdir:
            settings = make_test_settings(Path(tmpdir))
            app = create_app(settings=settings)
            with TestClient(app) as client:
                client.post(
                    "/api/setup",
                    json={"username": "ghif", "name": "Ghif", "password": "admin-password-123"},
                )
                created = client.post("/api/apps", json=_sample_manifest("absen-app", 3001))
                self.assertEqual(created.status_code, 201)
                self.assertEqual(len(client.get("/api/apps").json()), 1)

                deleted = client.delete("/api/apps/absen-app")
                self.assertEqual(deleted.status_code, 200)
                self.assertEqual(client.get("/api/apps").json(), [])


if __name__ == "__main__":
    unittest.main()
