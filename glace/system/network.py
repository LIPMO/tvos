"""Wi-Fi and Ethernet through NetworkManager's nmcli."""

from __future__ import annotations

from .util import have, run


def split_terse(line: str) -> list[str]:
    """Split one ``nmcli -t`` line: ':' separates fields, '\\' escapes."""
    fields, cur, escaped = [], [], False
    for ch in line:
        if escaped:
            cur.append(ch)
            escaped = False
        elif ch == "\\":
            escaped = True
        elif ch == ":":
            fields.append("".join(cur))
            cur = []
        else:
            cur.append(ch)
    fields.append("".join(cur))
    return fields


def parse_wifi_list(text: str, saved: set[str]) -> list[dict]:
    networks: dict[str, dict] = {}
    for line in text.splitlines():
        parts = split_terse(line)
        if len(parts) < 4:
            continue
        in_use, ssid, signal, security = parts[:4]
        if not ssid:
            continue
        try:
            strength = int(signal)
        except ValueError:
            strength = 0
        entry = {
            "ssid": ssid,
            "signal": strength,
            "secure": bool(security.strip()) and security.strip() != "--",
            "security": security.strip(),
            "active": in_use.strip() == "*",
            "saved": ssid in saved,
        }
        prev = networks.get(ssid)
        if prev is None or entry["active"] or (not prev["active"] and strength > prev["signal"]):
            networks[ssid] = entry
    return sorted(networks.values(), key=lambda n: (not n["active"], not n["saved"], -n["signal"]))


def explain_error(text: str) -> str:
    low = text.lower()
    if "secrets were required" in low or "802-1x" in low or ("psk" in low and "invalid" in low):
        return "bad-password"
    if "no network with ssid" in low:
        return "not-found"
    if "timeout" in low:
        return "timeout"
    return "failed"


class Network:
    async def status(self) -> dict:
        if not have("nmcli"):
            return {"available": False}
        dev = await run("nmcli", "-t", "-f", "DEVICE,TYPE,STATE,CONNECTION", "device", "status")
        radio = await run("nmcli", "radio", "wifi")
        devices = []
        for line in dev.out.splitlines():
            name, kind, state, conn = (split_terse(line) + ["", "", "", ""])[:4]
            if kind not in ("wifi", "ethernet"):
                continue
            item = {"device": name, "type": kind, "state": state, "connection": conn or None, "ip": None}
            if state == "connected":
                ip = await run("nmcli", "-t", "-g", "IP4.ADDRESS", "device", "show", name)
                item["ip"] = (ip.out.split("|")[0].strip().split("/")[0]) or None
            devices.append(item)
        connected = [d for d in devices if d["state"] == "connected"]
        primary = next((d for d in connected if d["type"] == "ethernet"), connected[0] if connected else None)
        return {
            "available": True,
            "wifi_enabled": radio.out.strip() == "enabled",
            "has_wifi": any(d["type"] == "wifi" for d in devices),
            "online": bool(connected),
            "primary": primary,
            "devices": devices,
        }

    async def scan(self) -> list[dict]:
        saved_out = await run("nmcli", "-t", "-f", "NAME,TYPE", "connection", "show")
        saved = {split_terse(l)[0] for l in saved_out.out.splitlines() if "wireless" in l}
        res = await run("nmcli", "-t", "-f", "IN-USE,SSID,SIGNAL,SECURITY", "device", "wifi", "list",
                        "--rescan", "yes", timeout=25)
        return parse_wifi_list(res.out, saved)

    async def connect(self, ssid: str, password: str | None = None) -> dict:
        argv = ["nmcli", "device", "wifi", "connect", ssid]
        if password:
            argv += ["password", password]
        res = await run(*argv, timeout=60)
        if res.ok:
            return {"ok": True}
        return {"ok": False, "error": explain_error(res.err + res.out)}

    async def forget(self, ssid: str) -> dict:
        res = await run("nmcli", "connection", "delete", "id", ssid)
        return {"ok": res.ok}

    async def set_wifi(self, enabled: bool) -> dict:
        res = await run("nmcli", "radio", "wifi", "on" if enabled else "off")
        return {"ok": res.ok}
