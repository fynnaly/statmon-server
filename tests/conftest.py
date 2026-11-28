"""Shared test helpers and pytest fixtures."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from typing import Any

from backend.core.config import Settings


def make_test_settings(base_dir: Path) -> Settings:
    """Create isolated Settings rooted inside a temporary directory."""
    apps_root = base_dir / "apps"
    apps_root.mkdir(parents=True, exist_ok=True)
    return Settings(
        apps_root=apps_root,
        db_path=base_dir / "portal.db",
        host="127.0.0.1",
        port=8080,
        secret_key="test-secret-key-at-least-32-chars",
    )


try:
    import pytest
    from fastapi.testclient import TestClient

    from backend.main import create_app

    @pytest.fixture()
    def test_settings(tmp_path: Path) -> Settings:
        return make_test_settings(tmp_path)

    @pytest.fixture()
    def client(test_settings: Settings) -> Iterator[TestClient]:
        app = create_app(settings=test_settings)
        with TestClient(app) as test_client:
            yield test_client

except ImportError:
    # Allows stdlib unittest discovery when optional pytest/fastapi deps are absent.
    pytest: Any = None
