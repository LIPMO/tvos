"""Turn the screen off after a period without any input, unless a window
(a playing video, a game) inhibits idle."""

from __future__ import annotations

import asyncio
import logging
import time

from .compositor import Compositor
from .config import Settings
from .events import EventBus

log = logging.getLogger("glace.idle")


class IdleManager:
    def __init__(self, compositor: Compositor, settings: Settings, bus: EventBus) -> None:
        self.compositor = compositor
        self.settings = settings
        self.bus = bus
        self.last = time.monotonic()
        self.display_off = False
        self._task: asyncio.Task | None = None

    def start(self) -> None:
        self._task = asyncio.create_task(self._loop(), name="idle")

    def touch(self) -> None:
        self.last = time.monotonic()
        if self.display_off:
            self.display_off = False
            asyncio.create_task(self._power(True))

    async def _power(self, on: bool) -> None:
        log.info("display %s", "on" if on else "off")
        await self.compositor.command(f"output * power {'on' if on else 'off'}")
        self.bus.publish("display-power", {"on": on})

    async def _inhibited(self) -> bool:
        try:
            return any(con.get("inhibit_idle") and con.get("visible")
                       for _, con in await self.compositor.windows())
        except Exception:
            return False

    async def _loop(self) -> None:
        while True:
            await asyncio.sleep(20)
            minutes = self.settings.get("display_off_minutes", 0)
            if not minutes or self.display_off or not self.compositor.available:
                continue
            if time.monotonic() - self.last < minutes * 60:
                continue
            if await self._inhibited():
                self.last = time.monotonic()
                continue
            self.display_off = True
            await self._power(False)
