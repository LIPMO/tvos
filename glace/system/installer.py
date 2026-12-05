"""Install GlaceOS from the live USB stick to a disk.

The work is done as root by ``glace-install`` (through ``glace-admin
install``); this module lists the disks, starts it and turns its output into
progress events for the shell:

    PROGRESS <percent> <step>     step: prepare | copy | boot | finish
    ERROR <message>
    DONE
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from pathlib import Path

from ..events import EventBus
from .util import have, run, stream

log = logging.getLogger("glace.installer")

MIN_SIZE = 16 * 1000**3
LIVE_MEDIUM = Path("/run/live/medium")


def is_live() -> bool:
    if LIVE_MEDIUM.is_dir():
        return True
    try:
        return "boot=live" in Path("/proc/cmdline").read_text()
    except OSError:
        return False


def parse_disks(lsblk_json: str, exclude: set[str] | None = None) -> list[dict]:
    """Disks a user may install to, from ``lsblk -J -b -d -o ...``."""
    exclude = exclude or set()
    try:
        devices = json.loads(lsblk_json).get("blockdevices", [])
    except ValueError:
        return []
    out = []
    for dev in devices:
        name = dev.get("name") or ""
        path = dev.get("path") or f"/dev/{name}"
        if dev.get("type") != "disk" or name.startswith(("loop", "zram", "sr", "ram", "fd")):
            continue
        if str(dev.get("ro")) in ("1", "True", "true") or path in exclude:
            continue
        size = int(dev.get("size") or 0)
        if size < MIN_SIZE:
            continue
        model = " ".join(filter(None, [(dev.get("vendor") or "").strip(), (dev.get("model") or "").strip()])) or name
        out.append({
            "path": path,
            "name": name,
            "model": model,
            "size": size,
            "transport": dev.get("tran") or "",
            "removable": str(dev.get("rm")) in ("1", "True", "true") or str(dev.get("hotplug")) in ("1", "True", "true"),
        })
    out.sort(key=lambda d: (d["removable"], d["transport"] == "usb", -d["size"]))
    return out


class Installer:
    def __init__(self, admin: Path, bus: EventBus) -> None:
        self.admin = admin
        self.bus = bus
        self.state: dict = {"running": False, "progress": 0, "step": None, "error": None, "done": False, "log": []}

    async def _live_disk(self) -> str | None:
        res = await run("findmnt", "-n", "-o", "SOURCE", str(LIVE_MEDIUM), timeout=5)
        source = res.out.strip()
        if not res.ok or not source.startswith("/dev/"):
            return None
        parent = await run("lsblk", "-n", "-o", "PKNAME", source, timeout=5)
        name = parent.out.strip().splitlines()[0] if parent.ok and parent.out.strip() else ""
        return f"/dev/{name}" if name else source

    async def disks(self) -> list[dict]:
        if not have("lsblk"):
            return []
        res = await run("lsblk", "-J", "-b", "-d", "-o", "NAME,PATH,SIZE,MODEL,VENDOR,TRAN,RM,RO,TYPE,HOTPLUG",
                        timeout=10)
        if not res.ok:
            return []
        live = await self._live_disk()
        return parse_disks(res.out, {live} if live else set())

    async def status(self) -> dict:
        return {"live": is_live(), "disks": await self.disks(), **self.public()}

    def public(self) -> dict:
        return dict(self.state)

    async def start(self, disk: str) -> dict:
        if self.state["running"]:
            return self.public()
        if not is_live():
            raise ValueError("not running from the live system")
        if disk not in {d["path"] for d in await self.disks()}:
            raise ValueError("unknown disk")
        self.state = {"running": True, "progress": 0, "step": "prepare", "error": None, "done": False,
                      "log": [], "disk": disk}
        self.bus.publish("installer", self.public())
        asyncio.create_task(self._run(disk))
        return self.public()

    async def _run(self, disk: str) -> None:
        error = None
        try:
            async for item in stream("sudo", "-n", str(self.admin), "install", disk,
                                     env={**os.environ, "LC_ALL": "C"}):
                if isinstance(item, int):
                    if item != 0 and not error:
                        error = f"exit code {item}"
                    break
                self._line(item)
                if item.startswith("ERROR "):
                    error = item[6:]
        except Exception as exc:  # pragma: no cover - defensive
            log.exception("installer crashed")
            error = str(exc)
        self.state.update(running=False, error=error, done=error is None)
        if error is None:
            self.state.update(progress=100, step="finish")
        self.bus.publish("installer", self.public())

    def _line(self, line: str) -> None:
        if line.startswith("PROGRESS "):
            parts = line.split()
            if len(parts) >= 3 and parts[1].isdigit():
                self.state["progress"] = min(100, int(parts[1]))
                self.state["step"] = parts[2]
                self.bus.publish("installer", self.public())
            return
        self.state["log"] = (self.state["log"] + [line])[-6:]
