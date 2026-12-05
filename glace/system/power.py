"""Power actions through systemd-logind (allowed for the active local seat)."""

from __future__ import annotations

from .util import run

ACTIONS = {"poweroff", "reboot", "suspend"}


class Power:
    async def act(self, action: str) -> dict:
        if action not in ACTIONS:
            raise ValueError("unknown power action")
        res = await run("systemctl", action, timeout=15)
        return {"ok": res.ok, "error": res.err.strip()[:200] if not res.ok else None}
