"""System and process metric parsers for PRoot/Linux (/proc, ps, df)."""

from __future__ import annotations

import os
import shutil
import subprocess
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

# Artifacts of monitoring tools inside PRoot (docs/STATMON-TOOLS.md §6)
SKIP_PROCS: frozenset[str] = frozenset(
    {"ps", "pgrep", "head", "tail", "bash", "grep", "curl", "proot", "awk"}
)

CommandRunner = Callable[..., subprocess.CompletedProcess[str]]


def _default_runner(args: list[str], *, timeout: float = 5.0) -> subprocess.CompletedProcess[str]:
    try:
        return subprocess.run(
            args,
            shell=False,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except (FileNotFoundError, subprocess.TimeoutExpired) as exc:
        return subprocess.CompletedProcess(args=args, returncode=127, stdout="", stderr=str(exc))


class CpuSmoother:
    """Two-layer EMA + spike-damping smoother for noisy ps CPU readings."""

    def __init__(self, ema: float = 0.35, spike_threshold: float = 35.0) -> None:
        self.ema = ema
        self.spike_threshold = spike_threshold
        self._prev: float | None = None

    def update(self, raw: float) -> float:
        """Smooth a raw CPU percentage and return value clamped to 0..100."""
        prev = raw if self._prev is None else self._prev
        val = self.ema * raw + (1.0 - self.ema) * prev
        if abs(raw - val) > self.spike_threshold:
            val = (raw + prev) / 2.0
        clamped = max(0.0, min(100.0, round(val, 2)))
        self._prev = clamped
        return clamped


def parse_ps_output(text: str) -> list[dict[str, Any]]:
    """Parse `ps -eo pid,comm,%cpu,%mem,rss` output and strip PRoot artifacts."""
    rows: list[dict[str, Any]] = []
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("PID "):
            continue
        if "<defunct>" in line or "defunct" in line.lower():
            continue
        parts = line.split(None, 4)
        if len(parts) < 5:
            continue
        try:
            pid = int(parts[0])
            comm = parts[1]
            cpu_pct = float(parts[2])
            mem_pct = float(parts[3])
            rss_kb = int(parts[4])
        except ValueError:
            continue

        base_comm = Path(comm).name.lower()
        if base_comm in SKIP_PROCS:
            continue
        rows.append(
            {
                "pid": pid,
                "comm": comm,
                "cpu_pct": cpu_pct,
                "mem_pct": mem_pct,
                "rss_mb": round(rss_kb / 1024.0, 2),
            }
        )
    return rows


def compute_cpu_pct_from_ps(text: str, *, cpu_cores: int | None = None) -> float:
    """Compute host CPU usage % from `ps` output normalized by core count."""
    cores = cpu_cores if cpu_cores and cpu_cores > 0 else (os.cpu_count() or 1)
    procs = parse_ps_output(text)
    total_cpu = sum(p["cpu_pct"] for p in procs)
    return max(0.0, min(100.0, round(total_cpu / cores, 2)))


def parse_meminfo_text(text: str) -> dict[str, float]:
    """Parse /proc/meminfo contents into MB and percentage fields."""
    values_kb: dict[str, int] = {}
    for line in text.splitlines():
        if ":" not in line:
            continue
        key, rest = line.split(":", 1)
        tokens = rest.strip().split()
        if not tokens:
            continue
        try:
            values_kb[key.strip()] = int(tokens[0])
        except ValueError:
            continue

    total_kb = values_kb.get("MemTotal", 0)
    avail_kb = values_kb.get("MemAvailable", values_kb.get("MemFree", 0))
    used_kb = max(0, total_kb - avail_kb)
    swap_total_kb = values_kb.get("SwapTotal", 0)
    swap_free_kb = values_kb.get("SwapFree", 0)
    swap_used_kb = max(0, swap_total_kb - swap_free_kb)

    pct = round((used_kb / total_kb) * 100.0, 2) if total_kb > 0 else 0.0
    return {
        "total_mb": round(total_kb / 1024.0, 2),
        "available_mb": round(avail_kb / 1024.0, 2),
        "used_mb": round(used_kb / 1024.0, 2),
        "pct": pct,
        "swap_total_mb": round(swap_total_kb / 1024.0, 2),
        "swap_used_mb": round(swap_used_kb / 1024.0, 2),
    }


def parse_net_dev_text(text: str) -> dict[str, Any]:
    """Parse /proc/net/dev into aggregate rx/tx bytes (excluding loopback) and per-iface map."""
    interfaces: dict[str, dict[str, int]] = {}
    total_rx = 0
    total_tx = 0

    for line in text.splitlines()[2:]:
        if ":" not in line:
            continue
        iface, data = line.split(":", 1)
        iface = iface.strip()
        cols = data.split()
        if len(cols) < 10:
            continue
        try:
            rx_bytes = int(cols[0])
            tx_bytes = int(cols[8])
        except ValueError:
            continue
        interfaces[iface] = {"rx_bytes": rx_bytes, "tx_bytes": tx_bytes}
        if iface != "lo":
            total_rx += rx_bytes
            total_tx += tx_bytes

    return {"rx_bytes": total_rx, "tx_bytes": total_tx, "interfaces": interfaces}


def parse_df_k_text(text: str) -> list[dict[str, Any]]:
    """Parse `df -k` output and deduplicate PRoot bind-mounted filesystems by (total, used)."""
    disks: list[dict[str, Any]] = []
    seen_sizes: set[tuple[int, int]] = set()

    for line in text.splitlines()[1:]:
        parts = line.split()
        if len(parts) < 6:
            continue
        fs, total_s, used_s, avail_s, _pct_s, mount = parts[:6]
        try:
            total_kb = int(total_s)
            used_kb = int(used_s)
            avail_kb = int(avail_s)
        except ValueError:
            continue
        if total_kb <= 0:
            continue
        sig = (total_kb, used_kb)
        if sig in seen_sizes:
            continue
        seen_sizes.add(sig)
        disks.append(
            {
                "fs": fs,
                "mount": mount,
                "total_mb": round(total_kb / 1024.0, 2),
                "used_mb": round(used_kb / 1024.0, 2),
                "avail_mb": round(avail_kb / 1024.0, 2),
                "pct": round((used_kb / total_kb) * 100.0, 2),
            }
        )
    return disks


def parse_proc_status_text(text: str) -> dict[str, float]:
    """Extract VmRSS (in MB) from /proc/<pid>/status."""
    rss_kb = 0
    for line in text.splitlines():
        if line.startswith("VmRSS:"):
            parts = line.split(":", 1)[1].strip().split()
            if parts:
                try:
                    rss_kb = int(parts[0])
                except ValueError:
                    rss_kb = 0
            break
    return {"rss_mb": round(rss_kb / 1024.0, 2)}


def parse_etime_seconds(etime: str) -> int:
    """Parse `ps -o etime=` string (`[[dd-]hh:]mm:ss`) into total seconds."""
    text = etime.strip()
    if not text:
        return 0
    days = 0
    if "-" in text:
        day_part, text = text.split("-", 1)
        days = int(day_part)
    segs = [int(s) for s in text.split(":")]
    if len(segs) == 2:
        hours, mins, secs = 0, segs[0], segs[1]
    elif len(segs) == 3:
        hours, mins, secs = segs[0], segs[1], segs[2]
    else:
        return 0
    return days * 86400 + hours * 3600 + mins * 60 + secs


@dataclass
class ProcReader:
    """Testable system metrics reader for PRoot Linux hosts."""

    runner: CommandRunner = _default_runner
    meminfo_path: Path = Path("/proc/meminfo")
    net_dev_path: Path = Path("/proc/net/dev")
    proc_root: Path = Path("/proc")

    def read_ps_processes(self) -> tuple[list[dict[str, Any]], float]:
        """Run `ps -eo pid,comm,%cpu,%mem,rss` and return filtered processes + raw CPU %."""
        res = self.runner(["ps", "-eo", "pid,comm,%cpu,%mem,rss"], timeout=5.0)
        if res.returncode != 0:
            return [], 0.0
        procs = parse_ps_output(res.stdout or "")
        cpu_pct = compute_cpu_pct_from_ps(res.stdout or "")
        return procs, cpu_pct

    def read_meminfo(self) -> dict[str, float]:
        """Read and parse /proc/meminfo."""
        return parse_meminfo_text(self.meminfo_path.read_text(encoding="utf-8"))

    def read_net_dev(self) -> dict[str, Any]:
        """Read and parse /proc/net/dev."""
        return parse_net_dev_text(self.net_dev_path.read_text(encoding="utf-8"))

    def read_disks(self) -> list[dict[str, Any]]:
        """Run `df -k` and return deduplicated mount usage."""
        res = self.runner(["df", "-k"], timeout=5.0)
        if res.returncode != 0:
            return []
        return parse_df_k_text(res.stdout or "")

    def read_path_disk_mb(self, target: Path) -> dict[str, float]:
        """Return total/used/avail MB for the filesystem containing target."""
        if hasattr(os, "statvfs"):
            st = os.statvfs(target)
            total_bytes = st.f_blocks * st.f_frsize
            avail_bytes = st.f_bavail * st.f_frsize
            used_bytes = max(0, total_bytes - (st.f_bfree * st.f_frsize))
        else:
            usage = shutil.disk_usage(target)
            total_bytes = usage.total
            used_bytes = usage.used
            avail_bytes = usage.free

        pct = round((used_bytes / total_bytes) * 100.0, 2) if total_bytes > 0 else 0.0
        return {
            "total_mb": round(total_bytes / (1024 * 1024), 2),
            "used_mb": round(used_bytes / (1024 * 1024), 2),
            "avail_mb": round(avail_bytes / (1024 * 1024), 2),
            "pct": pct,
        }

    def read_pid_metrics(self, pid: int) -> dict[str, Any] | None:
        """Read CPU %, RSS MB, and uptime seconds for a single PID."""
        res = self.runner(
            ["ps", "-o", "pid=,%cpu=,rss=,etime=", "-p", str(pid)],
            timeout=5.0,
        )
        if res.returncode != 0 or not (res.stdout or "").strip():
            return None
        parts = res.stdout.strip().splitlines()[0].split()
        if len(parts) < 4:
            return None
        try:
            cpu_pct = float(parts[1])
            rss_kb = int(parts[2])
            uptime_s = parse_etime_seconds(parts[3])
        except ValueError:
            return None
        return {
            "pid": pid,
            "cpu_pct": cpu_pct,
            "rss_mb": round(rss_kb / 1024.0, 2),
            "uptime_seconds": uptime_s,
        }


default_proc_reader = ProcReader()
