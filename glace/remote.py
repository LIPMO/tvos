"""Phone remote: a web page served on the local network.

Any phone on the same network opens ``http://<tv>:8788`` (or scans the QR
code shown in Settings › Remote) and gets a remote: touch pad, D-pad,
gamepad, keyboard, app launcher, volume and power.

Security model
--------------
* The main shell API stays bound to 127.0.0.1. This second server only
  exposes the remote endpoints below.
* A phone must pair first with a 6-digit PIN that is only shown on the TV
  while its pairing screen is open (5 minutes, 5 attempts per PIN). Pairing
  returns a random token; only its SHA-256 is stored, and each phone can be
  revoked from the TV.
* Every call except ``/api/info`` and ``/api/pair`` needs the token, so a
  website opened elsewhere on the network cannot drive the TV.

Input is injected as a virtual Xbox 360 controller (uinput), so the phone
works everywhere a real controller does: in the shell, in web apps, in
Moonlight or Steam. Without uinput (development mode) button presses are
sent to the shell instead.
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import secrets
import socket
import time
from pathlib import Path
from typing import Any

from aiohttp import WSMsgType, web

from .apps import LaunchError
from .config import atomic_write_json, read_json

try:
    import evdev
    from evdev import AbsInfo, ecodes as E
except ImportError:  # pragma: no cover
    evdev = None
    E = None

log = logging.getLogger("glace.remote")

REMOTE_PAD_NAME = "GlaceOS Remote"
PIN_LIFETIME = 300
PIN_ATTEMPTS = 5
MAX_DEVICES = 16
BUTTONS = ("A", "B", "X", "Y", "LB", "RB", "LT", "RT", "VIEW", "MENU", "GUIDE", "LS", "RS",
           "UP", "DOWN", "LEFT", "RIGHT")
AXES = ("lx", "ly", "rx", "ry")
MEDIA_KEYS = {"playpause": "KEY_PLAYPAUSE", "next": "KEY_NEXTSONG", "previous": "KEY_PREVIOUSSONG",
              "stop": "KEY_STOPCD", "rewind": "KEY_REWIND", "forward": "KEY_FASTFORWARD"}


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def lan_addresses() -> list[str]:
    """IPv4 addresses a phone on the same network can reach."""
    found: list[str] = []
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("192.0.2.1", 9))  # no packet is sent: this only picks a route
            found.append(s.getsockname()[0])
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith("127.") and ip not in found:
                found.append(ip)
    except OSError:
        pass
    return found


def qr_svg(text: str) -> str | None:
    """An SVG QR code, or None when python3-qrcode is not installed."""
    try:
        import qrcode
    except ImportError:
        return None
    qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, border=2)
    qr.add_data(text)
    qr.make(fit=True)
    matrix = qr.get_matrix()
    size = len(matrix)
    path = []
    for y, row in enumerate(matrix):
        x = 0
        while x < size:
            if row[x]:
                start = x
                while x < size and row[x]:
                    x += 1
                path.append(f"M{start} {y}h{x - start}v1h-{x - start}z")
            else:
                x += 1
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" shape-rendering="crispEdges">'
            f'<rect width="{size}" height="{size}" fill="#fff"/><path fill="#000" d="{"".join(path)}"/></svg>')


class PairingError(Exception):
    pass


class Pairing:
    """Paired phones and the temporary PIN."""

    def __init__(self, path: Path) -> None:
        self.path = path
        stored = read_json(path, {})
        self.devices: dict[str, dict] = stored if isinstance(stored, dict) else {}
        self.pin: str | None = None
        self.pin_expires = 0.0
        self.attempts = 0

    def save(self) -> None:
        atomic_write_json(self.path, self.devices)

    def start(self) -> str:
        self.pin = f"{secrets.randbelow(1_000_000):06d}"
        self.pin_expires = time.monotonic() + PIN_LIFETIME
        self.attempts = 0
        return self.pin

    def stop(self) -> None:
        self.pin = None

    @property
    def active(self) -> bool:
        return self.pin is not None and time.monotonic() < self.pin_expires

    def pair(self, pin: str, name: str) -> tuple[str, str]:
        if not self.active:
            raise PairingError("pairing-closed")
        self.attempts += 1
        if not hmac.compare_digest(str(pin).strip(), self.pin or ""):
            if self.attempts >= PIN_ATTEMPTS:
                self.start()  # brute force protection: the TV shows a new PIN
                raise PairingError("pin-renewed")
            raise PairingError("bad-pin")
        token = secrets.token_urlsafe(32)
        device_id = secrets.token_hex(4)
        name = " ".join(str(name or "").split())[:40] or "Téléphone"
        if len(self.devices) >= MAX_DEVICES:
            oldest = min(self.devices, key=lambda d: self.devices[d].get("last_seen", 0))
            self.devices.pop(oldest)
        self.devices[device_id] = {"name": name, "hash": _hash(token), "created": int(time.time()),
                                   "last_seen": int(time.time())}
        self.save()
        self.start()  # one PIN, one phone
        return device_id, token

    def check(self, token: str | None) -> str | None:
        if not token:
            return None
        digest = _hash(token)
        for device_id, device in self.devices.items():
            if hmac.compare_digest(device.get("hash", ""), digest):
                return device_id
        return None

    def touch(self, device_id: str) -> None:
        device = self.devices.get(device_id)
        if device and time.time() - device.get("last_seen", 0) > 600:
            device["last_seen"] = int(time.time())
            self.save()

    def revoke(self, device_id: str) -> bool:
        if self.devices.pop(device_id, None) is None:
            return False
        self.save()
        return True

    def public(self) -> list[dict]:
        return [{"id": k, "name": v.get("name"), "created": v.get("created"), "last_seen": v.get("last_seen")}
                for k, v in sorted(self.devices.items(), key=lambda kv: -kv[1].get("last_seen", 0))]


class RemotePad:
    """A virtual Xbox 360 controller fed by phones."""

    def __init__(self) -> None:
        self.ui = None
        self.pressed: set[str] = set()

    def open(self) -> bool:
        if self.ui is not None:
            return True
        if evdev is None:
            return False
        stick = AbsInfo(value=0, min=-32768, max=32767, fuzz=16, flat=128, resolution=0)
        trigger = AbsInfo(value=0, min=0, max=255, fuzz=0, flat=0, resolution=0)
        hat = AbsInfo(value=0, min=-1, max=1, fuzz=0, flat=0, resolution=0)
        caps = {
            E.EV_KEY: [E.BTN_SOUTH, E.BTN_EAST, E.BTN_NORTH, E.BTN_WEST, E.BTN_TL, E.BTN_TR,
                       E.BTN_SELECT, E.BTN_START, E.BTN_MODE, E.BTN_THUMBL, E.BTN_THUMBR],
            E.EV_ABS: [(E.ABS_X, stick), (E.ABS_Y, stick), (E.ABS_RX, stick), (E.ABS_RY, stick),
                       (E.ABS_Z, trigger), (E.ABS_RZ, trigger), (E.ABS_HAT0X, hat), (E.ABS_HAT0Y, hat)],
        }
        try:
            # Microsoft's ids make browsers, SDL and Steam apply the standard mapping.
            self.ui = evdev.UInput(caps, name=REMOTE_PAD_NAME, vendor=0x045E, product=0x028E,
                                   version=0x0110, bustype=E.BUS_USB)
        except (OSError, evdev.UInputError) as exc:
            log.warning("cannot create the virtual remote controller: %s", exc)
            self.ui = None
        return self.ui is not None

    def close(self) -> None:
        if self.ui is not None:
            self.release_all()
            self.ui.close()
            self.ui = None

    def button(self, name: str, down: bool) -> None:
        if self.ui is None:
            return
        if down:
            self.pressed.add(name)
        else:
            self.pressed.discard(name)
        keys = {"A": E.BTN_SOUTH, "B": E.BTN_EAST, "X": E.BTN_NORTH, "Y": E.BTN_WEST, "LB": E.BTN_TL,
                "RB": E.BTN_TR, "VIEW": E.BTN_SELECT, "MENU": E.BTN_START, "GUIDE": E.BTN_MODE,
                "LS": E.BTN_THUMBL, "RS": E.BTN_THUMBR}
        if name in keys:
            self.ui.write(E.EV_KEY, keys[name], 1 if down else 0)
        elif name in ("LT", "RT"):
            self.ui.write(E.EV_ABS, E.ABS_Z if name == "LT" else E.ABS_RZ, 255 if down else 0)
        elif name in ("LEFT", "RIGHT"):
            value = 0 if not down else (-1 if name == "LEFT" else 1)
            self.ui.write(E.EV_ABS, E.ABS_HAT0X, value)
        elif name in ("UP", "DOWN"):
            value = 0 if not down else (-1 if name == "UP" else 1)
            self.ui.write(E.EV_ABS, E.ABS_HAT0Y, value)
        self.ui.syn()

    def axis(self, name: str, value: float) -> None:
        if self.ui is None:
            return
        code = {"lx": E.ABS_X, "ly": E.ABS_Y, "rx": E.ABS_RX, "ry": E.ABS_RY}[name]
        self.ui.write(E.EV_ABS, code, int(max(-1.0, min(1.0, value)) * 32767))
        self.ui.syn()

    def release_all(self) -> None:
        for name in list(self.pressed):
            self.button(name, False)
        for axis in AXES:
            self.axis(axis, 0.0)


class RemoteService:
    """The LAN server for phones, plus the pairing state the shell displays."""

    def __init__(self, glace, host: str = "0.0.0.0", port: int = 8788) -> None:
        self.g = glace
        self.host = host
        self.port = port
        self.pairing = Pairing(glace.paths.state / "remote-devices.json")
        self.pad = RemotePad()
        self.use_pad = not glace.dev
        self.runner: web.AppRunner | None = None
        self.sockets: set[web.WebSocketResponse] = set()
        self.error: str | None = None

    # ------------------------------------------------------------ lifecycle

    @property
    def running(self) -> bool:
        return self.runner is not None

    async def start(self) -> None:
        if self.runner is not None:
            return
        runner = web.AppRunner(self.make_app(), access_log=None)
        await runner.setup()
        site = web.TCPSite(runner, self.host, self.port)
        try:
            await site.start()
        except OSError as exc:
            self.error = str(exc)
            log.warning("phone remote unavailable on port %s: %s", self.port, exc)
            await runner.cleanup()
            return
        self.error = None
        self.runner = runner
        log.info("phone remote on http://%s:%s", self.host, self.port)

    async def stop(self) -> None:
        for ws in list(self.sockets):
            await ws.close()
        if self.runner is not None:
            await self.runner.cleanup()
            self.runner = None
        self.pad.close()
        self.pairing.stop()

    async def apply_settings(self) -> None:
        if self.g.settings.get("remote_enabled", True):
            await self.start()
        else:
            await self.stop()

    # -------------------------------------------------------- shell facing

    def urls(self) -> list[str]:
        return [f"http://{ip}:{self.port}" for ip in lan_addresses()]

    def status(self) -> dict:
        return {
            "enabled": bool(self.g.settings.get("remote_enabled", True)),
            "running": self.running,
            "error": self.error,
            "port": self.port,
            "urls": self.urls(),
            "hostname": f"{socket.gethostname()}.local",
            "devices": self.pairing.public(),
            "pairing": self.pairing.active,
            "connected": len(self.sockets),
        }

    def start_pairing(self) -> dict:
        pin = self.pairing.start()
        urls = self.urls()
        link = f"{urls[0]}/#pin={pin}" if urls else None
        return {"pin": pin, "expires_in": PIN_LIFETIME, "url": urls[0] if urls else None,
                "link": link, "qr": qr_svg(link) if link else None, **self.status()}

    def stop_pairing(self) -> None:
        self.pairing.stop()

    def revoke(self, device_id: str) -> bool:
        ok = self.pairing.revoke(device_id)
        if ok:
            for ws in list(self.sockets):
                if getattr(ws, "glace_device", None) == device_id:
                    asyncio.create_task(ws.close())
            self.g.bus.publish("remote", {"event": "revoked", "devices": self.pairing.public()})
        return ok

    # --------------------------------------------------------------- input

    def button(self, name: str, down: bool) -> None:
        self.g.idle.touch()
        if self.use_pad and self.pad.open():
            self.pad.button(name, down)
        else:
            # No uinput: drive the shell directly.
            self.g.bus.publish("remote-button", {"button": name, "down": down})

    def axis(self, name: str, value: float) -> None:
        if self.use_pad and self.pad.open():
            self.pad.axis(name, value)

    # ----------------------------------------------------------------- app

    def make_app(self) -> web.Application:
        app = web.Application(middlewares=[self.guard], client_max_size=64 * 1024)
        app.add_routes([
            web.get("/api/info", self.h_info),
            web.post("/api/pair", self.h_pair),
            web.get("/api/state", self.h_state),
            web.get("/api/apps", self.h_apps),
            web.post("/api/apps/{id}/launch", self.h_launch),
            web.post("/api/home", self.h_home),
            web.post("/api/volume", self.h_volume),
            web.post("/api/keyboard", self.h_keyboard),
            web.post("/api/text", self.h_text),
            web.post("/api/power/{action}", self.h_power),
            web.post("/api/forget", self.h_forget),
            web.get("/ws", self.h_ws),
            web.get("/", self.h_index),
            web.get("/icons.js", self.h_icons),
        ])
        if self.g.paths.remote.is_dir():
            app.router.add_static("/", self.g.paths.remote)
        return app

    PUBLIC = {"/api/info", "/api/pair", "/", "/icons.js"}

    @web.middleware
    async def guard(self, request: web.Request, handler):
        path = request.path
        if path.startswith("/api/") or path == "/ws":
            if path not in self.PUBLIC:
                token = request.query.get("token") if path == "/ws" else None
                auth = request.headers.get("Authorization", "")
                if auth.startswith("Bearer "):
                    token = auth[7:]
                device_id = self.pairing.check(token)
                if not device_id:
                    return web.json_response({"ok": False, "error": "unpaired"}, status=401)
                request["device"] = device_id
                self.pairing.touch(device_id)
            if request.method == "POST":
                # Cross-site form posts cannot set this content type without CORS.
                if request.content_type != "application/json" and request.can_read_body:
                    return web.json_response({"ok": False, "error": "json required"}, status=415)
        try:
            response = await handler(request)
        except (ValueError, KeyError, LaunchError) as exc:
            return web.json_response({"ok": False, "error": str(exc) or "bad request"}, status=400)
        if not path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-cache"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    async def _json(self, request) -> dict:
        if not request.can_read_body:
            return {}
        data = await request.json()
        if not isinstance(data, dict):
            raise ValueError("expected an object")
        return data

    async def h_index(self, request):
        index = self.g.paths.remote / "index.html"
        if not index.exists():
            return web.Response(text="remote UI missing", status=404)
        return web.FileResponse(index)

    async def h_icons(self, request):
        return web.FileResponse(self.g.paths.shell / "js" / "icons.js",
                                headers={"Content-Type": "text/javascript"})

    async def h_info(self, request):
        return web.json_response({
            "name": self.g.settings.get("device_name", "GlaceOS"),
            "language": self.g.settings.get("language", "fr"),
            "pairing": self.pairing.active,
        })

    async def h_pair(self, request):
        data = await self._json(request)
        try:
            device_id, token = self.pairing.pair(str(data.get("pin", "")), str(data.get("name", "")))
        except PairingError as exc:
            if str(exc) == "pin-renewed":
                self.g.bus.publish("remote", {"event": "pin", "pin": self.pairing.pin})
            return web.json_response({"ok": False, "error": str(exc)}, status=403)
        name = self.pairing.devices[device_id]["name"]
        self.g.bus.publish("remote", {"event": "paired", "name": name, "pin": self.pairing.pin,
                                      "devices": self.pairing.public()})
        return web.json_response({"ok": True, "token": token, "device": device_id,
                                  "name": self.g.settings.get("device_name", "GlaceOS")})

    async def snapshot(self) -> dict:
        current = self.g.apps.current
        app = self.g.catalog.get(current) if current != "home" else None
        audio = await self.g.audio.status()
        return {
            "name": self.g.settings.get("device_name", "GlaceOS"),
            "language": self.g.settings.get("language", "fr"),
            "current": current,
            "current_name": app["name"] if app else None,
            "volume": audio.get("volume"),
            "muted": audio.get("muted"),
            "mouse_mode": self.g.input.mouse_mode,
        }

    async def h_state(self, request):
        return web.json_response(await self.snapshot())

    async def h_apps(self, request):
        hidden = set(self.g.settings.get("hidden", []))
        pinned = self.g.settings.get("pinned", [])
        apps = []
        for app in self.g.apps.public_apps():
            if not app.get("installed") or app["id"] in hidden:
                continue
            apps.append({k: app.get(k) for k in ("id", "name", "category", "icon", "colors", "running", "type")})
        order = {app_id: i for i, app_id in enumerate(pinned)}
        apps.sort(key=lambda a: (order.get(a["id"], 999), a["category"] or "", a["name"].lower()))
        return web.json_response({"apps": apps, "pinned": pinned, "current": self.g.apps.current})

    async def h_launch(self, request):
        app_id = request.match_info["id"]
        app = self.g.catalog.get(app_id)
        if not app:
            raise ValueError("unknown app")
        self.g.idle.touch()
        if app["type"] == "builtin":
            await self.g.apps.home()
            self.g.bus.publish("open-view", {"id": app_id})
            return web.json_response({"ok": True})
        await self.g.apps.launch(app_id)
        return web.json_response({"ok": True})

    async def h_home(self, request):
        await self.g.apps.home()
        return web.json_response({"ok": True})

    async def h_volume(self, request):
        data = await self._json(request)
        if "mute" in data:
            status = await self.g.audio.set_mute(None if data["mute"] == "toggle" else bool(data["mute"]))
        else:
            delta = float(data.get("delta", 0))
            status = await self.g.audio.change_volume(max(-0.2, min(0.2, delta)))
        self.g.bus.publish("volume", status)
        return web.json_response(status)

    async def h_keyboard(self, request):
        """Open the on-screen keyboard of the shell or of the current web app."""
        self.g.bus.publish("osk", {"action": "toggle", "app": self.g.apps.current})
        return web.json_response({"ok": True})

    async def h_text(self, request):
        data = await self._json(request)
        text = str(data.get("text", ""))[:500]
        self.g.idle.touch()
        self.g.bus.publish("remote-text", {"text": text, "submit": bool(data.get("submit"))})
        return web.json_response({"ok": True})

    async def h_power(self, request):
        action = request.match_info["action"]
        if action not in ("poweroff", "reboot", "suspend", "screen-off"):
            raise ValueError("unknown action")
        if action == "screen-off":
            await self.g.compositor.command("output * power off")
            return web.json_response({"ok": True})
        if action in ("poweroff", "reboot"):
            await self.g.apps.close_all()
        return web.json_response(await self.g.power.act(action))

    async def h_forget(self, request):
        self.revoke(request["device"])
        return web.json_response({"ok": True})

    # ------------------------------------------------------------- socket

    async def h_ws(self, request):
        ws = web.WebSocketResponse(heartbeat=15, max_msg_size=16 * 1024)
        await ws.prepare(request)
        ws.glace_device = request["device"]
        self.sockets.add(ws)
        device = self.pairing.devices.get(request["device"], {})
        self.g.bus.publish("remote", {"event": "connected", "name": device.get("name"), "count": len(self.sockets)})
        queue = self.g.bus.subscribe()

        async def pump() -> None:
            await ws.send_json({"type": "state", "data": await self.snapshot()})
            while True:
                event = await queue.get()
                if event["type"] in ("focus", "audio", "volume", "settings", "mouse-mode", "apps-changed", "launch"):
                    await ws.send_json({"type": "state", "data": await self.snapshot()})

        pump_task = asyncio.create_task(pump())
        held: set[str] = set()
        try:
            async for msg in ws:
                if msg.type != WSMsgType.TEXT:
                    continue
                try:
                    data = json.loads(msg.data)
                except ValueError:
                    continue
                if isinstance(data, dict):
                    self._handle(data, held)
        finally:
            pump_task.cancel()
            self.g.bus.unsubscribe(queue)
            self.sockets.discard(ws)
            for name in held:
                self.button(name, False)
            if not self.sockets:
                self.pad.release_all() if self.pad.ui else None
        return ws

    def _handle(self, data: dict[str, Any], held: set[str]) -> None:
        kind = data.get("t")
        if kind == "b":
            name = str(data.get("b", ""))
            if name in BUTTONS:
                down = bool(data.get("d"))
                (held.add if down else held.discard)(name)
                self.button(name, down)
        elif kind == "ax":
            name = str(data.get("a", ""))
            if name in AXES:
                self.axis(name, float(data.get("v", 0)))
        elif kind == "m":
            self.g.idle.touch()
            self.g.input.pointer_move(float(data.get("x", 0)), float(data.get("y", 0)))
        elif kind == "c":
            self.g.input.pointer_button(str(data.get("b", "left")), bool(data.get("d")))
        elif kind == "s":
            self.g.input.pointer_scroll(float(data.get("y", 0)), float(data.get("x", 0)))
        elif kind == "k":
            spec = MEDIA_KEYS.get(str(data.get("k", "")))
            if spec:
                self.g.idle.touch()
                self.g.input.tap_key(spec)
