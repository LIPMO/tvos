"""Ambient mode energy saving: dim the laptop screen and switch to the
power-saver profile while the ambient clock is showing, then restore.

Both go through services the session user may use without root: logind's
Session.SetBrightness and power-profiles-daemon.
"""

from __future__ import annotations

import logging
from pathlib import Path

from .util import have, run

log = logging.getLogger("glace.energy")
BACKLIGHT = Path("/sys/class/backlight")


def backlight() -> tuple[str, int, int] | None:
    """(device, brightness, max) of the first backlight, if any."""
    if not BACKLIGHT.is_dir():
        return None
    for dev in sorted(BACKLIGHT.iterdir()):
        try:
            return dev.name, int((dev / "brightness").read_text()), int((dev / "max_brightness").read_text())
        except (OSError, ValueError):
            continue
    return None


class Energy:
    def __init__(self) -> None:
        self.saved_brightness: tuple[str, int] | None = None
        self.saved_profile: str | None = None
        self.eco = False

    async def _brightness(self, device: str, value: int) -> None:
        await run("busctl", "call", "org.freedesktop.login1", "/org/freedesktop/login1/session/auto",
                  "org.freedesktop.login1.Session", "SetBrightness", "ssu", "backlight", device, str(value),
                  timeout=5)

    async def set_eco(self, on: bool) -> dict:
        if on == self.eco:
            return {"eco": self.eco}
        self.eco = on
        if on:
            bl = backlight()
            if bl and have("busctl"):
                device, value, maximum = bl
                self.saved_brightness = (device, value)
                await self._brightness(device, max(1, min(value, maximum * 25 // 100)))
            if have("powerprofilesctl"):
                res = await run("powerprofilesctl", "get", timeout=5)
                if res.ok and res.out.strip() != "power-saver":
                    self.saved_profile = res.out.strip()
                    await run("powerprofilesctl", "set", "power-saver", timeout=5)
        else:
            if self.saved_brightness:
                await self._brightness(*self.saved_brightness)
                self.saved_brightness = None
            if self.saved_profile:
                await run("powerprofilesctl", "set", self.saved_profile, timeout=5)
                self.saved_profile = None
        log.info("ambient energy saving %s", "on" if on else "off")
        return {"eco": self.eco}
