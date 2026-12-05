"""Hardware and software facts for Settings > About."""

from __future__ import annotations

import os
import platform
import shutil
import socket
from pathlib import Path

from .. import NAME, __version__
from .util import have, run


def _os_release() -> str:
    try:
        for line in Path("/etc/os-release").read_text().splitlines():
            if line.startswith("PRETTY_NAME="):
                return line.split("=", 1)[1].strip().strip('"')
    except OSError:
        pass
    return platform.system()


def _cpu() -> str:
    try:
        for line in Path("/proc/cpuinfo").read_text().splitlines():
            if line.startswith("model name"):
                return " ".join(line.split(":", 1)[1].split())
    except OSError:
        pass
    return platform.processor() or platform.machine()


def _memory() -> int:
    try:
        for line in Path("/proc/meminfo").read_text().splitlines():
            if line.startswith("MemTotal:"):
                return int(line.split()[1]) * 1024
    except (OSError, ValueError):
        pass
    return 0


def _uptime() -> int:
    try:
        return int(float(Path("/proc/uptime").read_text().split()[0]))
    except (OSError, ValueError):
        return 0


async def _gpu() -> str | None:
    if not have("lspci"):
        return None
    res = await run("lspci", timeout=5)
    for line in res.out.splitlines():
        if "VGA compatible controller" in line or "3D controller" in line or "Display controller" in line:
            return line.split(": ", 1)[-1]
    return None


async def system_info() -> dict:
    disk = shutil.disk_usage("/")
    return {
        "name": NAME,
        "version": __version__,
        "os": _os_release(),
        "kernel": platform.release(),
        "hostname": socket.gethostname(),
        "cpu": _cpu(),
        "cores": os.cpu_count(),
        "gpu": await _gpu(),
        "memory": _memory(),
        "disk_total": disk.total,
        "disk_free": disk.free,
        "uptime": _uptime(),
        "arch": platform.machine(),
    }
