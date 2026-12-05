"""Optional applications from Flathub, installed per user (no password)."""

from __future__ import annotations

import asyncio
import logging
import re
import time

from ..events import EventBus
from .util import have, run, stream

log = logging.getLogger("glace.store")

FLATHUB = "https://dl.flathub.org/repo/flathub.flatpakrepo"
_PERCENT = re.compile(r"(\d{1,3})%")


class StoreError(RuntimeError):
    pass


class Store:
    def __init__(self, bus: EventBus) -> None:
        self.bus = bus
        self._installed: set[str] = set()
        self._checked = 0.0
        self.jobs: dict[str, dict] = {}
        self._lock = asyncio.Lock()

    @property
    def available(self) -> bool:
        return have("flatpak")

    def installed(self) -> set[str]:
        return self._installed

    async def refresh(self) -> set[str]:
        if not self.available:
            self._installed = set()
            return self._installed
        res = await run("flatpak", "list", "--app", "--columns=application", timeout=20)
        if res.ok:
            self._installed = {l.strip() for l in res.out.splitlines() if l.strip()}
            self._checked = time.monotonic()
        return self._installed

    async def ensure_remote(self) -> None:
        await run("flatpak", "remote-add", "--user", "--if-not-exists", "flathub", FLATHUB, timeout=60)

    def _job(self, ref: str, **fields) -> None:
        job = self.jobs.setdefault(ref, {"id": ref})
        job.update(fields)
        self.bus.publish("store", dict(job))

    async def install(self, ref: str) -> None:
        if not self.available:
            raise StoreError("flatpak-missing")
        if ref in self.jobs and self.jobs[ref].get("state") == "running":
            return
        self._job(ref, action="install", state="running", progress=0)
        asyncio.create_task(self._run_job(ref, "install"))

    async def uninstall(self, ref: str) -> None:
        if not self.available:
            raise StoreError("flatpak-missing")
        self._job(ref, action="uninstall", state="running", progress=0)
        asyncio.create_task(self._run_job(ref, "uninstall"))

    async def _run_job(self, ref: str, action: str) -> None:
        async with self._lock:
            if action == "install":
                await self.ensure_remote()
                argv = ["flatpak", "install", "--user", "-y", "--noninteractive", "flathub", ref]
            else:
                argv = ["flatpak", "uninstall", "-y", "--noninteractive", ref]
            code, last = 1, ""
            async for item in stream(*argv):
                if isinstance(item, int):
                    code = item
                    break
                last = item
                m = _PERCENT.findall(item)
                if m:
                    self._job(ref, progress=min(100, int(m[-1])))
            await self.refresh()
            ok = code == 0
            log.info("flatpak %s %s: %s", action, ref, "ok" if ok else last)
            self._job(ref, state="done" if ok else "failed", progress=100 if ok else 0,
                      error=None if ok else last[-160:])
            self.bus.publish("apps-changed", None)
            self.jobs.pop(ref, None)

    async def install_defaults(self, refs: list[str]) -> None:
        """Install the image's default apps the first time we are online."""
        if not self.available or not refs:
            return
        await self.refresh()
        missing = [r for r in refs if r not in self._installed]
        for ref in missing:
            log.info("installing default app %s", ref)
            await self.install(ref)
