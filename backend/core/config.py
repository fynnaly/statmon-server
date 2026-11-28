"""Configuration loader for Portal App."""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path


class ConfigError(ValueError):
    """Raised when required application configuration is missing or invalid."""


@dataclass(frozen=True, slots=True)
class Settings:
    """Immutable runtime settings loaded from environment variables."""

    apps_root: Path
    db_path: Path
    host: str
    port: int
    secret_key: str


def _parse_dotenv(env_file: Path) -> dict[str, str]:
    """Parse a simple KEY=VALUE .env file without external dependencies."""
    if not env_file.is_file():
        return {}

    parsed: dict[str, str] = {}
    for raw_line in env_file.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
            value = value[1:-1]
        if key:
            parsed[key] = value
    return parsed


def load_settings(
    env: Mapping[str, str] | None = None,
    env_file: Path | None = None,
) -> Settings:
    """Load and validate settings from mapping/environment and optional .env file."""
    merged: dict[str, str] = {}
    if env_file is not None:
        merged.update(_parse_dotenv(env_file))

    source = os.environ if env is None else env
    merged.update({k: v for k, v in source.items()})

    secret_key = merged.get("SECRET_KEY", "").strip()
    if not secret_key:
        raise ConfigError("SECRET_KEY wajib diisi dan tidak boleh kosong.")

    raw_port = merged.get("PORT", "8080").strip()
    try:
        port = int(raw_port)
    except ValueError as exc:
        raise ConfigError(f"PORT harus berupa angka valid, bukan: {raw_port!r}") from exc

    if not (1 <= port <= 65535):
        raise ConfigError(f"PORT harus berada di rentang 1..65535, bukan: {port}")

    host = merged.get("HOST", "127.0.0.1").strip() or "127.0.0.1"
    apps_root = Path(merged.get("APPS_ROOT", "/root/apps").strip() or "/root/apps")
    db_path = Path(merged.get("DB_PATH", "/root/portal.db").strip() or "/root/portal.db")

    return Settings(
        apps_root=apps_root,
        db_path=db_path,
        host=host,
        port=port,
        secret_key=secret_key,
    )
