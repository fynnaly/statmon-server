"""Pydantic schemas for app registry and manifest.json."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

RuntimeType = Literal["node", "python", "bash", "custom"]


class RuntimeConfig(BaseModel):
    """Process runtime configuration inside manifest.json."""

    type: RuntimeType
    entry: str = Field(min_length=1, max_length=256)
    cwd: str = Field(default=".", max_length=256)
    env: dict[str, str] = Field(default_factory=dict)


class PreviewConfig(BaseModel):
    """Reverse-proxy preview configuration."""

    url: str = Field(min_length=1, max_length=512)
    healthcheck: str = Field(default="/", max_length=256)


class LogsConfig(BaseModel):
    """Log file discovery configuration."""

    dir: str = Field(default="logs", max_length=256)
    pattern: str = Field(default="*.log", max_length=64)


class AppManifest(BaseModel):
    """Canonical manifest.json schema (schema v1)."""

    model_config = {"populate_by_name": True}

    schema_version: int = Field(default=1, alias="schema")
    slug: str = Field(min_length=2, max_length=32, pattern=r"^[a-z0-9][a-z0-9-]{1,31}$")
    name: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=500)
    author: str = Field(default="", max_length=80)
    version: str = Field(default="0.1.0", max_length=32)
    runtime: RuntimeConfig
    port: int = Field(ge=1024, le=65535)
    preview: PreviewConfig | None = None
    logs: LogsConfig = Field(default_factory=LogsConfig)
    depends_on: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    icon: str | None = Field(default=None, max_length=40)


class AppSummary(BaseModel):
    """Registered application summary returned by /api/apps."""

    slug: str
    path: str
    name: str | None = None
    desc: str | None = None
    author: str | None = None
    version: str | None = None
    status: str
    port: int | None = None
    icon: str | None = None
    created_at: str
    manifest: dict[str, Any] | None = None


class UnregisteredFolder(BaseModel):
    """Directory under APPS_ROOT that has no manifest.json yet."""

    folder: str
    path: str
