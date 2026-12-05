"""Bluetooth (controllers, headphones, remotes) through bluetoothctl."""

from __future__ import annotations

import asyncio
import re

from .util import have, run

MAC_RE = re.compile(r"^([0-9A-F]{2}:){5}[0-9A-F]{2}$")
_DEVICE_LINE = re.compile(r"^Device (([0-9A-F]{2}:){5}[0-9A-F]{2}) (.*)$")


class BluetoothError(ValueError):
    pass


def check_mac(mac: str) -> str:
    mac = (mac or "").upper()
    if not MAC_RE.match(mac):
        raise BluetoothError("invalid address")
    return mac


def parse_devices(text: str) -> dict[str, str]:
    out = {}
    for line in text.splitlines():
        m = _DEVICE_LINE.match(line.strip())
        if m:
            out[m.group(1)] = m.group(3)
    return out


def parse_info(text: str) -> dict:
    info: dict = {}
    for line in text.splitlines():
        key, _, value = line.strip().partition(": ")
        if not value:
            continue
        if key in ("Name", "Alias", "Icon"):
            info[key.lower()] = value
        elif key in ("Paired", "Connected", "Trusted", "Bonded"):
            info[key.lower()] = value == "yes"
        elif key == "Battery Percentage":
            m = re.search(r"\((\d+)\)", value)
            if m:
                info["battery"] = int(m.group(1))
    return info


def kind_of(icon: str | None, name: str) -> str:
    low = (name or "").lower()
    if icon == "input-gaming" or any(w in low for w in ("controller", "manette", "gamepad", "xbox", "dualsense", "8bitdo")):
        return "gamepad"
    if icon in ("audio-headset", "audio-headphones", "audio-card") or "buds" in low or "headphone" in low:
        return "audio"
    if icon in ("input-keyboard",):
        return "keyboard"
    if icon in ("input-mouse", "input-tablet"):
        return "mouse"
    if icon == "phone":
        return "phone"
    return "other"


class Bluetooth:
    def __init__(self) -> None:
        self.scanning = False

    async def status(self) -> dict:
        if not have("bluetoothctl"):
            return {"available": False, "devices": []}
        show = await run("bluetoothctl", "show", timeout=5)
        if not show.ok or "Controller" not in show.out:
            return {"available": False, "devices": []}
        powered = "Powered: yes" in show.out
        listing = await run("bluetoothctl", "devices", timeout=5)
        names = parse_devices(listing.out)
        infos = await asyncio.gather(*(run("bluetoothctl", "info", mac, timeout=5) for mac in list(names)[:40]))
        devices = []
        for mac, res in zip(names, infos):
            info = parse_info(res.out)
            name = info.get("alias") or info.get("name") or names[mac]
            unnamed = name.replace("-", ":").upper() == mac
            if unnamed and not info.get("paired"):
                continue
            devices.append({
                "mac": mac, "name": name, "kind": kind_of(info.get("icon"), name),
                "paired": info.get("paired", False), "connected": info.get("connected", False),
                "trusted": info.get("trusted", False), "battery": info.get("battery"),
            })
        devices.sort(key=lambda d: (not d["connected"], not d["paired"], d["kind"] != "gamepad", d["name"].lower()))
        return {"available": True, "powered": powered, "scanning": self.scanning, "devices": devices}

    async def scan(self, seconds: int = 12) -> dict:
        self.scanning = True
        try:
            await run("bluetoothctl", "--timeout", str(seconds), "scan", "on", timeout=seconds + 5)
        finally:
            self.scanning = False
        return await self.status()

    async def pair(self, mac: str) -> dict:
        mac = check_mac(mac)
        # Keep discovery running while pairing: Bluetooth LE controllers
        # (Xbox Series, 8BitDo...) need it to be found again.
        scan = await asyncio.create_subprocess_exec(
            "bluetoothctl", "--timeout", "40", "scan", "on",
            stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
        try:
            pair = await run("bluetoothctl", "--agent", "NoInputNoOutput", "pair", mac, timeout=35)
            paired = pair.ok or "AlreadyExists" in pair.out + pair.err or "Pairing successful" in pair.out
            if not paired:
                return {"ok": False, "error": "pair-failed"}
            await run("bluetoothctl", "trust", mac, timeout=10)
            conn = await run("bluetoothctl", "connect", mac, timeout=25)
            return {"ok": conn.ok or "Connection successful" in conn.out}
        finally:
            if scan.returncode is None:
                scan.terminate()
            await scan.wait()

    async def connect(self, mac: str) -> dict:
        res = await run("bluetoothctl", "connect", check_mac(mac), timeout=25)
        return {"ok": res.ok or "Connection successful" in res.out}

    async def disconnect(self, mac: str) -> dict:
        res = await run("bluetoothctl", "disconnect", check_mac(mac), timeout=15)
        return {"ok": res.ok}

    async def remove(self, mac: str) -> dict:
        res = await run("bluetoothctl", "remove", check_mac(mac), timeout=15)
        return {"ok": res.ok}

    async def set_power(self, on: bool) -> dict:
        if on:
            await run("rfkill", "unblock", "bluetooth", timeout=5)
        res = await run("bluetoothctl", "power", "on" if on else "off", timeout=10)
        return {"ok": res.ok}
