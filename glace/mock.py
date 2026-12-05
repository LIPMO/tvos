"""Simulated system services for ``glace --dev`` (UI work on any computer)."""

from __future__ import annotations

import asyncio
import random

from .events import EventBus


class MockNetwork:
    def __init__(self) -> None:
        self.connected = "Freebox-Salon"
        self.wifi_enabled = True
        self.saved = {"Freebox-Salon"}
        self.networks = [
            ("Freebox-Salon", 86, "WPA2"), ("Livebox-7A2C", 64, "WPA2"), ("SFR_BOX_4G", 48, "WPA2 WPA3"),
            ("Bbox-Maison", 41, "WPA2"), ("FreeWifi_secure", 37, "WPA2 802.1X"), ("Café du coin", 22, ""),
        ]

    async def status(self) -> dict:
        wifi = {"device": "wlan0", "type": "wifi", "state": "connected" if self.connected else "disconnected",
                "connection": self.connected, "ip": "192.168.1.42" if self.connected else None}
        eth = {"device": "eth0", "type": "ethernet", "state": "unavailable", "connection": None, "ip": None}
        return {"available": True, "wifi_enabled": self.wifi_enabled, "has_wifi": True,
                "online": bool(self.connected), "primary": wifi if self.connected else None,
                "devices": [wifi, eth]}

    async def scan(self) -> list[dict]:
        await asyncio.sleep(1.2)
        if not self.wifi_enabled:
            return []
        out = [{"ssid": s, "signal": max(5, sig + random.randint(-4, 4)), "secure": bool(sec), "security": sec,
                "active": s == self.connected, "saved": s in self.saved} for s, sig, sec in self.networks]
        return sorted(out, key=lambda n: (not n["active"], not n["saved"], -n["signal"]))

    async def connect(self, ssid: str, password: str | None = None) -> dict:
        await asyncio.sleep(2.0)
        secure = next((bool(sec) for s, _, sec in self.networks if s == ssid), True)
        if secure and ssid not in self.saved and (not password or len(password) < 8):
            return {"ok": False, "error": "bad-password"}
        self.connected = ssid
        self.saved.add(ssid)
        return {"ok": True}

    async def forget(self, ssid: str) -> dict:
        self.saved.discard(ssid)
        if self.connected == ssid:
            self.connected = None
        return {"ok": True}

    async def set_wifi(self, enabled: bool) -> dict:
        self.wifi_enabled = enabled
        if not enabled:
            self.connected = None
        return {"ok": True}


class MockBluetooth:
    def __init__(self) -> None:
        self.powered = True
        self.scanning = False
        self.devices = [
            {"mac": "98:7A:14:2B:11:C0", "name": "Xbox Wireless Controller", "kind": "gamepad",
             "paired": True, "connected": True, "trusted": True, "battery": 78},
            {"mac": "AC:80:0A:44:9E:21", "name": "Sony WH-1000XM5", "kind": "audio",
             "paired": True, "connected": False, "trusted": True, "battery": None},
        ]
        self.discoverable = [
            {"mac": "E4:17:D8:30:7F:02", "name": "8BitDo Ultimate 2", "kind": "gamepad",
             "paired": False, "connected": False, "trusted": False, "battery": None},
            {"mac": "5C:BA:37:12:AA:90", "name": "Xbox Wireless Controller", "kind": "gamepad",
             "paired": False, "connected": False, "trusted": False, "battery": None},
        ]

    async def status(self) -> dict:
        return {"available": True, "powered": self.powered, "scanning": self.scanning,
                "devices": [dict(d) for d in self.devices] if self.powered else []}

    async def scan(self, seconds: int = 12) -> dict:
        self.scanning = True
        await asyncio.sleep(3)
        self.scanning = False
        known = {d["mac"] for d in self.devices}
        self.devices += [dict(d) for d in self.discoverable if d["mac"] not in known]
        return await self.status()

    def _get(self, mac: str) -> dict:
        for d in self.devices:
            if d["mac"] == mac.upper():
                return d
        raise ValueError("unknown device")

    async def pair(self, mac: str) -> dict:
        await asyncio.sleep(2.5)
        d = self._get(mac)
        d.update(paired=True, trusted=True, connected=True, battery=100 if d["kind"] == "gamepad" else None)
        return {"ok": True}

    async def connect(self, mac: str) -> dict:
        await asyncio.sleep(1.5)
        self._get(mac)["connected"] = True
        return {"ok": True}

    async def disconnect(self, mac: str) -> dict:
        self._get(mac)["connected"] = False
        return {"ok": True}

    async def remove(self, mac: str) -> dict:
        self.devices = [d for d in self.devices if d["mac"] != mac.upper()]
        return {"ok": True}

    async def set_power(self, on: bool) -> dict:
        self.powered = on
        return {"ok": True}


class MockAudio:
    def __init__(self) -> None:
        self.volume, self.muted = 0.45, False
        self.outputs = [
            {"name": "hdmi-stereo", "label": "TV Samsung (HDMI)"},
            {"name": "analog-stereo", "label": "Sortie analogique"},
            {"name": "bluez_output.AC_80_0A_44_9E_21", "label": "Sony WH-1000XM5"},
        ]
        self.default = "hdmi-stereo"

    async def status(self) -> dict:
        return {"available": True, "volume": round(self.volume, 2), "muted": self.muted,
                "outputs": [dict(o, default=o["name"] == self.default) for o in self.outputs],
                "default": self.default}

    async def set_volume(self, value: float) -> dict:
        self.volume = max(0.0, min(1.0, float(value)))
        self.muted = False if self.volume > 0 else self.muted
        return await self.status()

    async def change_volume(self, delta: float) -> dict:
        return await self.set_volume(self.volume + delta)

    async def set_mute(self, muted: bool | None = None) -> dict:
        self.muted = (not self.muted) if muted is None else muted
        return await self.status()

    async def set_output(self, name: str) -> dict:
        if name not in {o["name"] for o in self.outputs}:
            raise ValueError("unknown output")
        self.default = name
        return await self.status()


class MockPower:
    async def act(self, action: str) -> dict:
        return {"ok": True, "simulated": True}


class MockStore:
    available = True

    def __init__(self, bus: EventBus) -> None:
        self.bus = bus
        self._installed = {"com.moonlight_stream.Moonlight", "com.valvesoftware.Steam", "com.spotify.Client",
                           "org.libretro.RetroArch"}
        self.jobs: dict[str, dict] = {}

    def installed(self) -> set[str]:
        return self._installed

    async def refresh(self) -> set[str]:
        return self._installed

    async def install(self, ref: str) -> None:
        asyncio.create_task(self._job(ref, "install"))

    async def uninstall(self, ref: str) -> None:
        asyncio.create_task(self._job(ref, "uninstall"))

    async def _job(self, ref: str, action: str) -> None:
        steps = range(0, 101, 7) if action == "install" else (50, 100)
        for p in steps:
            self.jobs[ref] = {"id": ref, "action": action, "state": "running", "progress": p}
            self.bus.publish("store", dict(self.jobs[ref]))
            await asyncio.sleep(0.35)
        (self._installed.add if action == "install" else self._installed.discard)(ref)
        self.bus.publish("store", {"id": ref, "action": action, "state": "done", "progress": 100})
        self.jobs.pop(ref, None)
        self.bus.publish("apps-changed", None)

    async def install_defaults(self, refs: list[str]) -> None:
        return None


class MockUpdates:
    def __init__(self, bus: EventBus) -> None:
        self.bus = bus
        self.state: dict = {"checking": False, "installing": False, "apt": None, "flatpak": None, "log": []}

    async def check(self) -> dict:
        self.state["checking"] = True
        self.bus.publish("updates", self.public())
        await asyncio.sleep(2)
        self.state.update(checking=False, apt=23, flatpak=2)
        self.bus.publish("updates", self.public())
        return self.public()

    async def install(self) -> dict:
        self.state.update(installing=True, log=[])
        asyncio.create_task(self._install())
        return self.public()

    async def _install(self) -> None:
        for line in ("Lecture des listes de paquets…", "Dépaquetage de chromium (156.0.8078.79)…",
                     "Paramétrage de mesa-va-drivers…", "Mise à jour de com.moonlight_stream.Moonlight…",
                     "Terminé."):
            self.state["log"] = (self.state["log"] + [line])[-8:]
            self.bus.publish("updates", self.public())
            await asyncio.sleep(0.8)
        self.state.update(installing=False, apt=0, flatpak=0, result="ok")
        self.bus.publish("updates", self.public())

    def public(self) -> dict:
        return dict(self.state)

    async def set_hostname(self, name: str) -> bool:
        return True

    async def set_timezone(self, zone: str) -> bool:
        return True


async def mock_system_info() -> dict:
    from . import NAME, __version__
    return {
        "name": NAME, "version": __version__, "os": "Debian GNU/Linux 13 (trixie)",
        "kernel": "6.12.48+deb13-amd64", "hostname": "glace", "cpu": "AMD Ryzen 7 7840HS w/ Radeon 780M Graphics",
        "cores": 16, "gpu": "Advanced Micro Devices, Inc. [AMD/ATI] Phoenix1 (Radeon 780M)",
        "memory": 16 * 1024 ** 3, "disk_total": 512 * 1000 ** 3, "disk_free": 401 * 1000 ** 3,
        "uptime": 7260, "arch": "x86_64",
    }


def mock_batteries() -> list[dict]:
    return [{"id": "BAT0", "system": True, "name": "Surface Battery", "capacity": 64,
             "level": None, "status": "Charging"},
            {"id": "xbox-controller-battery", "system": False, "name": "Xbox Wireless Controller", "capacity": 78,
             "level": None, "status": "Discharging"}]


class MockInstaller:
    """Pretends to run from the USB stick, with two internal disks."""

    def __init__(self, bus: EventBus) -> None:
        self.bus = bus
        self.state: dict = {"running": False, "progress": 0, "step": None, "error": None, "done": False, "log": []}

    async def disks(self) -> list[dict]:
        return [
            {"path": "/dev/nvme0n1", "name": "nvme0n1", "model": "Samsung SSD 980 500GB", "size": 500_107_862_016,
             "transport": "nvme", "removable": False},
            {"path": "/dev/sda", "name": "sda", "model": "Seagate BarraCuda 2TB", "size": 2_000_398_934_016,
             "transport": "sata", "removable": False},
        ]

    async def status(self) -> dict:
        return {"live": True, "disks": await self.disks(), **self.public()}

    def public(self) -> dict:
        return dict(self.state)

    async def start(self, disk: str) -> dict:
        if disk not in {d["path"] for d in await self.disks()}:
            raise ValueError("unknown disk")
        self.state.update(running=True, progress=0, step="prepare", error=None, done=False, disk=disk)
        self.bus.publish("installer", self.public())
        asyncio.create_task(self._run())
        return self.public()

    async def _run(self) -> None:
        plan = [(4, "prepare"), (9, "prepare")] + [(p, "copy") for p in range(12, 81, 4)] + \
               [(84, "boot"), (90, "boot"), (95, "finish")]
        for pct, step in plan:
            await asyncio.sleep(0.35)
            self.state.update(progress=pct, step=step)
            self.bus.publish("installer", self.public())
        await asyncio.sleep(0.6)
        self.state.update(running=False, progress=100, done=True)
        self.bus.publish("installer", self.public())


class MockEnergy:
    def __init__(self) -> None:
        self.eco = False

    async def set_eco(self, on: bool) -> dict:
        self.eco = on
        return {"eco": on}


class MockSurface:
    """Pretends to be a Surface without its touchscreen drivers."""

    def __init__(self, bus: EventBus) -> None:
        self.bus = bus
        self.state = {"surface": True, "installed": False, "running": False, "done": False,
                      "error": None, "mok": False, "log": []}

    def public(self) -> dict:
        return dict(self.state)

    async def install(self) -> dict:
        if not self.state["running"]:
            self.state.update(running=True, done=False, error=None)
            self.bus.publish("surface", self.public())
            asyncio.create_task(self._run())
        return self.public()

    async def _run(self) -> None:
        for line in ("Adding the linux-surface repository", "Installing linux-image-surface iptsd", "MOK"):
            await asyncio.sleep(1.2)
            if line == "MOK":
                self.state["mok"] = True
            self.state["log"] = (self.state["log"] + [line])[-6:]
            self.bus.publish("surface", self.public())
        self.state.update(running=False, done=True, installed=True)
        self.bus.publish("surface", self.public())
