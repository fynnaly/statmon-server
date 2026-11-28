"""PTY bridge manager for /ws/console/{slug} with multi-viewer locking and scrollback."""

from __future__ import annotations

import asyncio
import codecs
import os
import signal
import struct
import uuid
from collections import deque
from collections.abc import Awaitable, Callable
from contextlib import suppress
from dataclasses import dataclass, field
from typing import Any, Protocol

from backend.infra.tmux import TmuxClient, default_tmux, session_name

try:
    import fcntl
    import pty
    import termios

    HAS_UNIX_PTY = hasattr(os, "forkpty")
except ImportError:  # Windows dev host
    fcntl = None  # type: ignore[assignment]
    pty = None  # type: ignore[assignment]
    termios = None  # type: ignore[assignment]
    HAS_UNIX_PTY = False

DEFAULT_MAX_SCROLLBACK_LINES = 2000
DEFAULT_IDLE_TIMEOUT_SECONDS = 600.0


class PtyError(RuntimeError):
    """Raised when opening or interacting with a PTY fails."""


class PtyTransport(Protocol):
    """Abstract PTY transport so Unix forkpty can be mocked in unit tests."""

    def start_read(self, loop: asyncio.AbstractEventLoop, on_data: Callable[[bytes], None], on_eof: Callable[[int], None]) -> None: ...
    def write(self, data: bytes) -> None: ...
    def resize(self, cols: int, rows: int) -> None: ...
    def close(self) -> None: ...


class UnixForkPtyTransport:
    """Real Unix PTY attached to `tmux attach-session -t portal-<slug>` via os.forkpty()."""

    def __init__(self, slug: str) -> None:
        if not HAS_UNIX_PTY or fcntl is None or termios is None:
            raise PtyError("PTY Unix (os.forkpty) tidak tersedia di platform ini.")

        sess = session_name(slug)
        pid, master_fd = os.forkpty()
        if pid == 0:
            # Child process: replace image with tmux attach-session
            os.execvp("tmux", ["tmux", "attach-session", "-t", sess])
            os._exit(1)

        self.pid = pid
        self.master_fd = master_fd
        os.set_blocking(self.master_fd, False)
        self._loop: asyncio.AbstractEventLoop | None = None
        self._closed = False

    def start_read(
        self,
        loop: asyncio.AbstractEventLoop,
        on_data: Callable[[bytes], None],
        on_eof: Callable[[int], None],
    ) -> None:
        self._loop = loop

        def _on_readable() -> None:
            try:
                chunk = os.read(self.master_fd, 4096)
            except BlockingIOError:
                return
            except OSError:
                chunk = b""

            if not chunk:
                self._detach_reader()
                exit_code = self._wait_child_nonblocking()
                on_eof(exit_code)
                return
            on_data(chunk)

        loop.add_reader(self.master_fd, _on_readable)

    def _detach_reader(self) -> None:
        if self._loop is not None:
            with suppress(Exception):
                self._loop.remove_reader(self.master_fd)

    def _wait_child_nonblocking(self) -> int:
        try:
            waited_pid, status = os.waitpid(self.pid, os.WNOHANG)
            if waited_pid == 0:
                return 0
            if os.WIFEXITED(status):
                return os.WEXITSTATUS(status)
            if os.WIFSIGNALED(status):
                return 128 + os.WTERMSIG(status)
        except ChildProcessError:
            pass
        return 0

    def write(self, data: bytes) -> None:
        if self._closed:
            return
        os.write(self.master_fd, data)

    def resize(self, cols: int, rows: int) -> None:
        if self._closed or fcntl is None or termios is None:
            return
        safe_cols = max(1, min(cols, 500))
        safe_rows = max(1, min(rows, 200))
        winsize = struct.pack("HHHH", safe_rows, safe_cols, 0, 0)
        fcntl.ioctl(self.master_fd, termios.TIOCSWINSZ, winsize)
        with suppress(ProcessLookupError, OSError):
            os.kill(self.pid, signal.SIGWINCH)

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        self._detach_reader()
        with suppress(OSError):
            os.close(self.master_fd)
        with suppress(ProcessLookupError, ChildProcessError, OSError):
            os.kill(self.pid, signal.SIGHUP)
            os.waitpid(self.pid, os.WNOHANG)


class LineRingBuffer:
    """Bounded line ring buffer storing up to N lines of terminal scrollback."""

    def __init__(self, max_lines: int = DEFAULT_MAX_SCROLLBACK_LINES) -> None:
        if max_lines < 1:
            raise ValueError("max_lines must be >= 1")
        self._lines: deque[str] = deque(maxlen=max_lines)
        self._partial = ""

    def append(self, text: str) -> None:
        """Append terminal output text while preserving partial current line."""
        if not text:
            return
        combined = self._partial + text
        parts = combined.splitlines(keepends=True)
        if parts and not parts[-1].endswith(("\n", "\r")):
            self._partial = parts.pop()
        else:
            self._partial = ""
        for line in parts:
            self._lines.append(line)

    def contents(self) -> str:
        """Return full buffered scrollback text."""
        return "".join(self._lines) + self._partial

    def line_count(self) -> int:
        """Return count of stored complete lines plus 1 if partial line exists."""
        return len(self._lines) + (1 if self._partial else 0)


@dataclass
class ConsoleViewer:
    """Connected WebSocket viewer attached to a PtySession."""

    viewer_id: str = field(default_factory=lambda: str(uuid.uuid4()))
    queue: asyncio.Queue[dict[str, Any]] = field(default_factory=lambda: asyncio.Queue(maxsize=512))


class PtySession:
    """Manages one shared PTY attached to a slug's tmux session."""

    def __init__(
        self,
        slug: str,
        transport: PtyTransport,
        *,
        max_scrollback_lines: int = DEFAULT_MAX_SCROLLBACK_LINES,
        idle_timeout: float = DEFAULT_IDLE_TIMEOUT_SECONDS,
        on_close: Callable[[str], None] | None = None,
    ) -> None:
        self.slug = slug
        self.transport = transport
        self.scrollback = LineRingBuffer(max_lines=max_scrollback_lines)
        self.idle_timeout = idle_timeout
        self._on_close = on_close

        self._decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
        self._viewers: dict[str, ConsoleViewer] = {}
        self._writer_id: str | None = None
        self._write_lock = asyncio.Lock()
        self._idle_task: asyncio.Task[None] | None = None
        self._closed = False
        self._started = False

    @property
    def writer_id(self) -> str | None:
        return self._writer_id

    @property
    def viewer_count(self) -> int:
        return len(self._viewers)

    def start(self, loop: asyncio.AbstractEventLoop) -> None:
        if self._started:
            return
        self._started = True
        self.transport.start_read(loop, self._handle_pty_bytes, self._handle_pty_eof)

    def _broadcast(self, msg: dict[str, Any]) -> None:
        for viewer in self._viewers.values():
            if viewer.queue.full():
                with suppress(asyncio.QueueEmpty):
                    viewer.queue.get_nowait()
            with suppress(asyncio.QueueFull):
                viewer.queue.put_nowait(msg)

    def _handle_pty_bytes(self, data: bytes) -> None:
        text = self._decoder.decode(data, final=False)
        if not text:
            return
        self.scrollback.append(text)
        self._broadcast({"t": "out", "d": text})

    def _handle_pty_eof(self, exit_code: int) -> None:
        tail = self._decoder.decode(b"", final=True)
        if tail:
            self.scrollback.append(tail)
            self._broadcast({"t": "out", "d": tail})
        self._broadcast({"t": "exit", "code": exit_code})
        self.close()

    def attach(self) -> ConsoleViewer:
        """Attach a new viewer, cancel idle timer, and enqueue scrollback if any."""
        if self._idle_task is not None:
            self._idle_task.cancel()
            self._idle_task = None

        viewer = ConsoleViewer()
        self._viewers[viewer.viewer_id] = viewer
        history = self.scrollback.contents()
        if history:
            with suppress(asyncio.QueueFull):
                viewer.queue.put_nowait({"t": "out", "d": history})
        return viewer

    def detach(self, viewer_id: str) -> None:
        """Detach a viewer, release writer lock if held, and schedule idle cleanup."""
        self._viewers.pop(viewer_id, None)
        if self._writer_id == viewer_id:
            self._writer_id = None
        if not self._viewers and not self._closed:
            self._schedule_idle_close()

    def _schedule_idle_close(self) -> None:
        if self._idle_task is not None:
            self._idle_task.cancel()
        with suppress(RuntimeError):
            loop = asyncio.get_running_loop()
            self._idle_task = loop.create_task(self._idle_waiter())

    async def _idle_waiter(self) -> None:
        try:
            await asyncio.sleep(self.idle_timeout)
            if not self._viewers:
                self.close()
        except asyncio.CancelledError:
            pass

    async def write_input(self, viewer_id: str, data: str) -> bool:
        """Write input string to PTY if viewer holds or acquires exclusive writer lock."""
        async with self._write_lock:
            if self._writer_id is None:
                self._writer_id = viewer_id
            elif self._writer_id != viewer_id:
                return False
            self.transport.write(data.encode("utf-8"))
            return True

    async def resize(self, viewer_id: str, cols: int, rows: int) -> bool:
        """Resize PTY if viewer holds or acquires exclusive writer lock."""
        async with self._write_lock:
            if self._writer_id is None:
                self._writer_id = viewer_id
            elif self._writer_id != viewer_id:
                return False
            self.transport.resize(cols, rows)
            return True

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        if self._idle_task is not None:
            self._idle_task.cancel()
            self._idle_task = None
        self.transport.close()
        if self._on_close is not None:
            self._on_close(self.slug)


TransportFactory = Callable[[str], PtyTransport]


class PtyConsoleManager:
    """Registry of active shared PTY sessions keyed by app slug."""

    def __init__(
        self,
        *,
        transport_factory: TransportFactory | None = None,
        tmux: TmuxClient = default_tmux,
        max_scrollback_lines: int = DEFAULT_MAX_SCROLLBACK_LINES,
        idle_timeout: float = DEFAULT_IDLE_TIMEOUT_SECONDS,
    ) -> None:
        self._transport_factory = transport_factory or UnixForkPtyTransport
        self.tmux = tmux
        self.max_scrollback_lines = max_scrollback_lines
        self.idle_timeout = idle_timeout
        self._sessions: dict[str, PtySession] = {}
        self._lock = asyncio.Lock()

    def get_session(self, slug: str) -> PtySession | None:
        return self._sessions.get(slug)

    def _remove_session(self, slug: str) -> None:
        self._sessions.pop(slug, None)

    async def get_or_create_session(self, slug: str) -> PtySession:
        """Return existing PtySession for slug or spawn a new PTY attached to tmux."""
        async with self._lock:
            existing = self._sessions.get(slug)
            if existing is not None and not existing._closed:
                return existing

            if not self.tmux.has_session(slug):
                raise PtyError(f"Sesi tmux 'portal-{slug}' tidak aktif. Jalankan app terlebih dahulu.")

            transport = self._transport_factory(slug)
            session = PtySession(
                slug,
                transport,
                max_scrollback_lines=self.max_scrollback_lines,
                idle_timeout=self.idle_timeout,
                on_close=self._remove_session,
            )
            session.start(asyncio.get_running_loop())
            self._sessions[slug] = session
            return session

    def send_signal(self, slug: str, sig_name: str) -> None:
        """Send SIGTERM or SIGKILL to the tmux pane's process group (and kill session on SIGKILL)."""
        if sig_name not in {"SIGTERM", "SIGKILL"}:
            raise ValueError(f"Sinyal tidak didukung: {sig_name!r}")

        pane_pid = self.tmux.get_pane_pid(slug)
        sig = signal.SIGTERM if sig_name == "SIGTERM" else getattr(signal, "SIGKILL", signal.SIGTERM)
        if pane_pid is not None and hasattr(os, "killpg") and hasattr(os, "getpgid"):
            with suppress(ProcessLookupError, PermissionError, OSError):
                os.killpg(os.getpgid(pane_pid), sig)
        elif pane_pid is not None:
            with suppress(ProcessLookupError, PermissionError, OSError):
                os.kill(pane_pid, sig)

        if sig_name == "SIGKILL" and self.tmux.has_session(slug):
            self.tmux.kill_session(slug)

    def close_all(self) -> None:
        """Close all open PTY sessions during application shutdown."""
        for sess in list(self._sessions.values()):
            sess.close()
        self._sessions.clear()
