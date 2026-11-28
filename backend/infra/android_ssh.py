"""Whitelisted SSH bridge from PRoot Debian to Termux host (port 8024) and Magisk root."""

from __future__ import annotations

import json
import re
import subprocess
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

_PROP_RE = re.compile(r"^[a-zA-Z0-9_.-]{1,128}$")

CommandRunner = Callable[..., subprocess.CompletedProcess[str]]


class AndroidBridgeError(RuntimeError):
    """Raised when an Android SSH command fails or is rejected."""


def _default_runner(args: list[str], *, timeout: float = 15.0) -> subprocess.CompletedProcess[str]:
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


def _validate_brightness(val: Any) -> str:
    try:
        num = int(val)
    except (TypeError, ValueError) as exc:
        raise ValueError("Nilai brightness harus berupa bilangan bulat 0..255.") from exc
    if not (0 <= num <= 255):
        raise ValueError("Nilai brightness harus di rentang 0..255.")
    return f"settings put system screen_brightness {num}"


def _validate_prop(prop: Any) -> str:
    text = str(prop or "").strip()
    if not _PROP_RE.match(text):
        raise ValueError(f"Nama properti Android tidak valid: {prop!r}")
    return f"getprop {text}"


# Explicit `su` flag per command (docs/STATMON-TOOLS.md §3):
# Termux binaries (Group C) & ADB-level tools (Group B) MUST NOT use `su -c`.
CMD_WHITELIST: dict[str, dict[str, Any]] = {
    "battery": {"su": False, "cmd": "termux-battery-status"},
    "wakelock": {"su": False, "cmd": "termux-wake-lock"},
    "model": {"su": False, "cmd": "getprop ro.product.model"},
    "getprop": {"su": False, "cmd": _validate_prop},
    "battery_dump": {"su": True, "cmd": "dumpsys battery"},
    "brightness_get": {"su": True, "cmd": "settings get system screen_brightness"},
    "brightness_set": {"su": True, "cmd": _validate_brightness},
    "packages": {"su": True, "cmd": "pm list packages -3"},
    "governor_get": {
        "su": True,
        "cmd": "cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor",
    },
}


def parse_battery_json(raw_json: str) -> dict[str, Any]:
    """Normalize `termux-battery-status` JSON output per STATMON-TOOLS.md §4.2."""
    data = json.loads(raw_json)
    pct = data.get("percentage")
    if pct is None and data.get("level") is not None and data.get("scale"):
        pct = round((float(data["level"]) / float(data["scale"])) * 100.0, 1)

    voltage_v = round(float(data["voltage"]) / 1000.0, 3) if data.get("voltage") is not None else None
    current_ma = round(float(data["current"]) / 1000.0, 2) if data.get("current") is not None else None
    watt = (
        round(abs(voltage_v * current_ma) / 1000.0, 3)
        if voltage_v is not None and current_ma is not None
        else None
    )

    return {
        "pct": pct,
        "status": data.get("status"),
        "plugged": data.get("plugged"),
        "temperature": data.get("temperature"),
        "health": data.get("health"),
        "voltage_v": voltage_v,
        "current_ma": current_ma,
        "watt": watt,
        "charge_counter": data.get("charge_counter"),
        "charging": data.get("status") == "CHARGING",
    }


@dataclass
class AndroidBridge:
    """Safe SSH wrapper executing whitelisted Android commands on Termux host."""

    key_path: str = "/root/.ssh/host_termux"
    port: int = 8024
    target: str = "u0_a138@127.0.0.1"
    timeout: float = 15.0
    runner: CommandRunner = _default_runner

    def build_ssh_args(self, remote_cmd: str) -> list[str]:
        """Build argument list for subprocess.run without shell interpolation."""
        return [
            "ssh",
            "-i",
            self.key_path,
            "-p",
            str(self.port),
            "-o",
            "BatchMode=yes",
            "-o",
            "StrictHostKeyChecking=no",
            "-o",
            "ConnectTimeout=8",
            self.target,
            remote_cmd,
        ]

    def call(self, action: str, arg: Any = None) -> str:
        """Execute a whitelisted Android command over SSH."""
        entry = CMD_WHITELIST.get(action)
        if entry is None:
            raise AndroidBridgeError(f"Perintah Android tidak terdaftar di whitelist: {action!r}")

        cmd_spec = entry["cmd"]
        cmd = cmd_spec(arg) if callable(cmd_spec) else cmd_spec
        remote = f"su -c {json.dumps(cmd)}" if entry["su"] else cmd

        res = self.runner(self.build_ssh_args(remote), timeout=self.timeout)
        if res.returncode != 0:
            err = (res.stderr or res.stdout or "").strip()
            raise AndroidBridgeError(f"Perintah Android '{action}' gagal: {err}")
        return (res.stdout or "").strip()

    def read_battery(self) -> dict[str, Any]:
        """Fetch and normalize battery status from `termux-battery-status`."""
        raw = self.call("battery")
        try:
            return parse_battery_json(raw)
        except (json.JSONDecodeError, TypeError, ValueError) as exc:
            raise AndroidBridgeError(f"Output JSON baterai tidak valid: {exc}") from exc


default_android_bridge = AndroidBridge()
