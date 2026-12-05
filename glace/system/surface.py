"""Microsoft Surface support: the touchscreen and the pen need the
linux-surface kernel and iptsd, installed on demand through glace-admin."""

from __future__ import annotations

import asyncio
import os
from pathlib import Path

from ..events import EventBus
from .util import run, stream

DMI = Path("/sys/class/dmi/id")


def is_surface() -> bool:
    try:
        vendor = (DMI / "sys_vendor").read_text().strip()
        product = (DMI / "product_name").read_text().strip()
    except OSError:
        return False
    return vendor.startswith("Microsoft") and "Surface" in product


def drivers_installed() -> bool:
    return Path("/usr/bin/iptsd").exists() or any(Path("/boot").glob("vmlinuz-*surface*"))


class SurfaceDrivers:
    def __init__(self, admin: Path, bus: EventBus) -> None:
        self.admin = admin
        self.bus = bus
        self.state: dict = {"running": False, "done": False, "error": None, "mok": False, "log": []}

    def public(self) -> dict:
        return {"surface": is_surface(), "installed": drivers_installed(), **self.state}

    async def install(self) -> dict:
        if not self.state["running"]:
            self.state = {"running": True, "done": False, "error": None, "mok": False, "log": []}
            self.bus.publish("surface", self.public())
            asyncio.create_task(self._run())
        return self.public()

    async def _run(self) -> None:
        error = None
        async for item in stream("sudo", "-n", str(self.admin), "surface-drivers",
                                 env={**os.environ, "LC_ALL": "C"}):
            if isinstance(item, int):
                if item != 0 and not error:
                    error = f"exit code {item}"
                break
            if item.startswith("ERROR "):
                error = item[6:]
            elif item == "MOK":
                self.state["mok"] = True
            self.state["log"] = (self.state["log"] + [item])[-6:]
            self.bus.publish("surface", self.public())
        self.state.update(running=False, done=error is None, error=error)
        self.bus.publish("surface", self.public())
