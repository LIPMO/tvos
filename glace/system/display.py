"""Screen resolution, refresh rate and scale through sway outputs.

Mode changes are applied immediately and reverted automatically unless the
user confirms them, like on a real TV: a mode the screen cannot show must
never leave the user with a black picture.
"""

from __future__ import annotations

import asyncio
import logging
from pathlib import Path

from ..compositor import Compositor, quote
from ..events import EventBus

log = logging.getLogger("glace.display")

REVERT_AFTER = 15.0


def _mode_key(mode: dict) -> tuple[int, int, int]:
    return int(mode.get("width", 0)), int(mode.get("height", 0)), int(mode.get("refresh", 0))


def summarize(output: dict) -> dict:
    modes = sorted({_mode_key(m) for m in output.get("modes", [])}, reverse=True)
    cur = output.get("current_mode") or {}
    return {
        "name": output.get("name"),
        "label": " ".join(x for x in (output.get("make"), output.get("model")) if x and x != "Unknown") or output.get("name"),
        "active": output.get("active", False),
        "current": {"width": cur.get("width"), "height": cur.get("height"), "refresh": cur.get("refresh")},
        "modes": [{"width": w, "height": h, "refresh": r} for (w, h, r) in modes],
        "scale": output.get("scale", 1.0),
        "adaptive_sync": output.get("adaptive_sync_status") == "enabled",
    }


class Display:
    def __init__(self, compositor: Compositor, conf_dir: Path, bus: EventBus) -> None:
        self.compositor = compositor
        self.conf = conf_dir / "outputs.conf"
        self.bus = bus
        self._pending: asyncio.Task | None = None
        self._previous: dict | None = None

    async def status(self) -> dict:
        outputs = [summarize(o) for o in await self.compositor.outputs()]
        return {"available": bool(outputs), "outputs": outputs, "pending": self._pending is not None}

    async def _find(self, name: str) -> dict:
        for out in (await self.status())["outputs"]:
            if out["name"] == name:
                return out
        raise ValueError("unknown output")

    async def set_mode(self, name: str, width: int, height: int, refresh: int) -> dict:
        out = await self._find(name)
        if {"width": width, "height": height, "refresh": refresh} not in out["modes"]:
            raise ValueError("unsupported mode")
        if self._previous is None:
            self._previous = {"name": name, **out["current"], "scale": out["scale"]}
        await self._apply(name, width, height, refresh)
        self._arm_revert()
        return {"ok": True, "revert_in": REVERT_AFTER}

    async def set_scale(self, name: str, scale: float) -> dict:
        out = await self._find(name)
        scale = max(0.5, min(3.0, float(scale)))
        await self.compositor.command(f"output {quote(name)} scale {scale:g}")
        cur = out["current"]
        self._persist(name, cur["width"], cur["height"], cur["refresh"], scale)
        return {"ok": True}

    async def set_adaptive_sync(self, name: str, enabled: bool) -> dict:
        await self._find(name)
        await self.compositor.command(f"output {quote(name)} adaptive_sync {'on' if enabled else 'off'}")
        return {"ok": True}

    async def confirm(self) -> dict:
        if self._pending:
            self._pending.cancel()
            self._pending = None
        self._previous = None
        for out in (await self.status())["outputs"]:
            if out["active"] and out["current"]["width"]:
                c = out["current"]
                self._persist(out["name"], c["width"], c["height"], c["refresh"], out["scale"])
        return {"ok": True}

    async def revert(self) -> dict:
        if self._pending:
            self._pending.cancel()
            self._pending = None
        prev, self._previous = self._previous, None
        if prev:
            await self._apply(prev["name"], prev["width"], prev["height"], prev["refresh"])
            self.bus.publish("display", {"reverted": True})
        return {"ok": True}

    def _arm_revert(self) -> None:
        if self._pending:
            self._pending.cancel()

        async def later() -> None:
            await asyncio.sleep(REVERT_AFTER)
            self._pending = None
            log.info("display mode not confirmed, reverting")
            await self.revert()

        self._pending = asyncio.create_task(later())

    async def _apply(self, name: str, width: int, height: int, refresh: int) -> None:
        await self.compositor.command(f"output {quote(name)} mode {width}x{height}@{refresh / 1000:.3f}Hz")

    def _persist(self, name: str, width: int, height: int, refresh: int, scale: float) -> None:
        lines = []
        try:
            lines = [l for l in self.conf.read_text().splitlines() if not l.startswith(f"output {quote(name)} ")]
        except OSError:
            pass
        lines.append(f"output {quote(name)} mode {width}x{height}@{refresh / 1000:.3f}Hz scale {scale:g}")
        self.conf.parent.mkdir(parents=True, exist_ok=True)
        self.conf.write_text("# Written by GlaceOS\n" + "\n".join(l for l in lines if not l.startswith("#")) + "\n")
