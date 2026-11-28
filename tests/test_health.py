"""Tests for FastAPI application startup and /api/health."""

from __future__ import annotations

import importlib.util
import tempfile
import unittest
from pathlib import Path

from tests.conftest import make_test_settings

HAS_FASTAPI = (
    importlib.util.find_spec("fastapi") is not None
    and importlib.util.find_spec("httpx") is not None
)


@unittest.skipUnless(HAS_FASTAPI, "fastapi and httpx must be installed to run HTTP tests")
class HealthEndpointTests(unittest.TestCase):
    def test_health_endpoint_returns_ok_and_initializes_db(self) -> None:
        from fastapi.testclient import TestClient

        from backend.main import create_app

        with tempfile.TemporaryDirectory() as tmpdir:
            settings = make_test_settings(Path(tmpdir))
            app = create_app(settings=settings)
            with TestClient(app) as client:
                response = client.get("/api/health")
                self.assertEqual(response.status_code, 200)
                self.assertEqual(
                    response.json(),
                    {"status": "ok", "ok": True, "version": "0.1.0"},
                )
            self.assertTrue(settings.db_path.is_file())


if __name__ == "__main__":
    unittest.main()
