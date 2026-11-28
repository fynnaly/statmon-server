"""Wrapper around tmux CLI for detached app process management."""

from __future__ import annotations

import re
import subprocess
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,31}$")
ENV_KEY_RE = re.compile(r"^[A-Z_][A-Z0-9_]*$")
SESSION_PREFIX = "portal-"

CommandRunner = Callable[..., subprocess.CompletedProcess[str]]


class TmuxError(RuntimeError):
    """Raised when a tmux CLI operation fails."""


def session_name(slug: str) -> str:
    """Validate an app slug and return its canonical tmux session name."""
    if not SLUG_RE.match(slug):
        raise ValueError(f"Slug app tidak valid: {slug!r}")
    return f"{SESSION_PREFIX}{slug}"


def _default_runner(args: list[str], *, timeout: float = 10.0) -> subprocess.CompletedProcess[str]:
    try:
        return subprocess.run(
            args,
            shell=False,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except FileNotFoundError as exc:
        return subprocess.CompletedProcess(args=args, returncode=127, stdout="", stderr=str(exc))
    except subprocess.TimeoutExpired as exc:
        return subprocess.CompletedProcess(args=args, returncode=124, stdout="", stderr=str(exc))


@dataclass
class TmuxClient:
    """Testable tmux CLI wrapper using shell=False."""

    runner: CommandRunner = _default_runner

    def has_session(self, slug: str) -> bool:
        """Return True if the tmux session for slug currently exists."""
        name = session_name(slug)
        res = self.runner(["tmux", "has-session", "-t", name], timeout=5.0)
        return res.returncode == 0

    def start_session(
        self,
        slug: str,
        *,
        command: list[str] | str,
        cwd: str | Path,
        env: dict[str, str] | None = None,
    ) -> str:
        """Start a detached tmux session running command inside cwd."""
        name = session_name(slug)
        args = ["tmux", "new-session", "-d", "-s", name, "-c", str(cwd)]

        env_pairs: list[str] = []
        for key, value in (env or {}).items():
            if not ENV_KEY_RE.match(key):
                raise ValueError(f"Nama env var tidak valid: {key!r}")
            env_pairs.append(f"{key}={value}")

        if isinstance(command, str):
            clean_cmd = command.strip()
            if not clean_cmd:
                raise ValueError("Perintah start app tidak boleh kosong.")
            inner = ["sh", "-lc", clean_cmd]
        else:
            if not command:
                raise ValueError("Perintah start app tidak boleh kosong.")
            inner = list(command)

        if env_pairs:
            args.extend(["env", *env_pairs, *inner])
        else:
            args.extend(inner)

        res = self.runner(args, timeout=10.0)
        if res.returncode != 0:
            err = (res.stderr or res.stdout or "").strip()
            raise TmuxError(f"Gagal menjalankan tmux session '{name}': {err}")
        return name

    def send_ctrl_c(self, slug: str) -> None:
        """Send Ctrl+C (SIGINT via tty) to the app tmux session."""
        name = session_name(slug)
        res = self.runner(["tmux", "send-keys", "-t", name, "C-c"], timeout=5.0)
        if res.returncode != 0:
            err = (res.stderr or res.stdout or "").strip()
            raise TmuxError(f"Gagal mengirim Ctrl+C ke '{name}': {err}")

    def kill_session(self, slug: str) -> None:
        """Terminate the tmux session for slug."""
        name = session_name(slug)
        res = self.runner(["tmux", "kill-session", "-t", name], timeout=5.0)
        if res.returncode != 0:
            err = (res.stderr or res.stdout or "").strip()
            raise TmuxError(f"Gagal menghentikan tmux session '{name}': {err}")

    def stop_session(self, slug: str) -> None:
        """Send Ctrl+C then kill the tmux session if it still exists."""
        if not self.has_session(slug):
            return
        try:
            self.send_ctrl_c(slug)
        except TmuxError:
            pass
        if self.has_session(slug):
            self.kill_session(slug)

    def get_pane_pid(self, slug: str) -> int | None:
        """Return the main pane PID of the app tmux session, or None if not running."""
        name = session_name(slug)
        res = self.runner(
            ["tmux", "list-panes", "-t", name, "-F", "#{pane_pid}"],
            timeout=5.0,
        )
        if res.returncode != 0:
            return None
        first_line = (res.stdout or "").strip().splitlines()[0] if (res.stdout or "").strip() else ""
        try:
            return int(first_line)
        except ValueError:
            return None

    def list_portal_sessions(self) -> list[str]:
        """List slugs of all active portal-* tmux sessions."""
        res = self.runner(
            ["tmux", "list-sessions", "-F", "#{session_name}"],
            timeout=5.0,
        )
        if res.returncode != 0:
            return []
        slugs: list[str] = []
        for line in (res.stdout or "").splitlines():
            line = line.strip()
            if line.startswith(SESSION_PREFIX):
                slug = line[len(SESSION_PREFIX) :]
                if SLUG_RE.match(slug):
                    slugs.append(slug)
        return slugs


default_tmux = TmuxClient()
