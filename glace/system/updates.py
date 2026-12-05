"""System (apt, through the glace-admin helper) and Flatpak updates."""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path

from ..events import EventBus
from .util import have, run, stream

log = logging.getLogger("glace.updates")


class Updates:
    def __init__(self, admin: Path, bus: EventBus) -> None:
        self.admin = admin
        self.bus = bus
        self.state: dict = {"checking": False, "installing": False, "apt": None, "flatpak": None, "log": []}

    def _sudo(self, *args: str) -> list[str]:
        return ["sudo", "-n", str(self.admin), *args]

    async def check(self) -> dict:
        self.state["checking"] = True
        self.bus.publish("updates", self.public())
        try:
            apt_count = None
            if self.admin.exists() and have("sudo"):
                res = await run(*self._sudo("apt-check"), timeout=300)
                if res.ok:
                    apt_count = len([l for l in res.out.splitlines() if l.strip()])
            flatpak_count = None
            if have("flatpak"):
                res = await run("flatpak", "remote-ls", "--updates", "--app", "--columns=application", timeout=120)
                if res.ok:
                    flatpak_count = len([l for l in res.out.splitlines() if l.strip()])
            self.state.update(apt=apt_count, flatpak=flatpak_count)
        finally:
            self.state["checking"] = False
            self.bus.publish("updates", self.public())
        return self.public()

    async def install(self) -> dict:
        if self.state["installing"]:
            return self.public()
        self.state.update(installing=True, log=[])
        self.bus.publish("updates", self.public())
        asyncio.create_task(self._install())
        return self.public()

    async def _install(self) -> None:
        ok = True
        try:
            steps = []
            if self.admin.exists() and have("sudo"):
                steps.append(self._sudo("apt-upgrade"))
            if have("flatpak"):
                steps.append(["flatpak", "update", "-y", "--noninteractive"])
            for argv in steps:
                async for item in stream(*argv):
                    if isinstance(item, int):
                        ok = ok and item == 0
                        break
                    self.state["log"] = (self.state["log"] + [item])[-8:]
                    self.bus.publish("updates", self.public())
        finally:
            self.state.update(installing=False, apt=0 if ok else self.state["apt"], flatpak=0 if ok else self.state["flatpak"])
            self.state["result"] = "ok" if ok else "failed"
            self.bus.publish("updates", self.public())

    def public(self) -> dict:
        return dict(self.state)

    async def set_hostname(self, name: str) -> bool:
        res = await run(*self._sudo("hostname", name), timeout=20)
        return res.ok

    async def set_timezone(self, zone: str) -> bool:
        res = await run(*self._sudo("timezone", zone), timeout=20)
        return res.ok
