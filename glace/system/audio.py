"""Volume and audio outputs through PipeWire (wpctl / pactl)."""

from __future__ import annotations

import json
import re

from .util import have, run

SINK = "@DEFAULT_AUDIO_SINK@"


def parse_volume(text: str) -> tuple[float, bool]:
    m = re.search(r"Volume:\s*([0-9.]+)", text)
    return (float(m.group(1)) if m else 0.0), "[MUTED]" in text


class Audio:
    async def status(self) -> dict:
        if not have("wpctl"):
            return {"available": False}
        vol = await run("wpctl", "get-volume", SINK, timeout=5)
        volume, muted = parse_volume(vol.out)
        outputs, default = [], None
        if have("pactl"):
            sinks = await run("pactl", "-f", "json", "list", "sinks", timeout=5)
            default_res = await run("pactl", "get-default-sink", timeout=5)
            default = default_res.out.strip() or None
            try:
                for sink in json.loads(sinks.out or "[]"):
                    outputs.append({
                        "name": sink.get("name"),
                        "label": sink.get("description") or sink.get("name"),
                        "default": sink.get("name") == default,
                    })
            except ValueError:
                pass
        return {"available": vol.ok, "volume": round(min(volume, 1.0), 2), "muted": muted,
                "outputs": outputs, "default": default}

    async def set_volume(self, value: float) -> dict:
        value = max(0.0, min(1.0, float(value)))
        await run("wpctl", "set-volume", "-l", "1.0", SINK, f"{value:.2f}", timeout=5)
        if value > 0:
            await run("wpctl", "set-mute", SINK, "0", timeout=5)
        return await self.status()

    async def change_volume(self, delta: float) -> dict:
        step = f"{abs(delta) * 100:.0f}%{'+' if delta > 0 else '-'}"
        await run("wpctl", "set-volume", "-l", "1.0", SINK, step, timeout=5)
        return await self.status()

    async def set_mute(self, muted: bool | None = None) -> dict:
        arg = "toggle" if muted is None else ("1" if muted else "0")
        await run("wpctl", "set-mute", SINK, arg, timeout=5)
        return await self.status()

    async def set_output(self, name: str) -> dict:
        status = await self.status()
        if name not in {o["name"] for o in status.get("outputs", [])}:
            raise ValueError("unknown output")
        await run("pactl", "set-default-sink", name, timeout=5)
        return await self.status()
