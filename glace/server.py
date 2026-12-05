"""HTTP + WebSocket server: the bridge between the shell UI and the system."""

from __future__ import annotations

import asyncio
import json
import logging
import re
import socket
from typing import Any, Awaitable, Callable

from aiohttp import WSMsgType, web

from . import NAME, __version__
from .apps import AppManager, LaunchError, ShellManager
from .catalog import Catalog, CatalogError, load_default_flatpaks
from .compositor import connect_compositor
from .config import Paths, Settings, SettingsError
from .events import EventBus
from .idle import IdleManager
from .input import InputManager, batteries
from .profiles import Profiles
from .remote import RemoteService
from .system import timezones
from .system.bluetooth import BluetoothError
from .system.display import Display

log = logging.getLogger("glace.server")

LOCAL_HOSTS = {"127.0.0.1", "localhost", "[::1]", "::1"}


def ok(data: Any = None, status: int = 200) -> web.Response:
    return web.json_response({"ok": True} if data is None else data, status=status,
                             dumps=lambda d: json.dumps(d, ensure_ascii=False))


def fail(error: str, status: int = 400) -> web.Response:
    return web.json_response({"ok": False, "error": error}, status=status)


async def body(request: web.Request) -> dict:
    if not request.can_read_body:
        return {}
    try:
        data = await request.json()
    except ValueError:
        raise web.HTTPBadRequest(text="invalid json")
    if not isinstance(data, dict):
        raise web.HTTPBadRequest(text="expected an object")
    return data


class Glace:
    def __init__(self, dev: bool = False, host: str = "127.0.0.1", port: int = 8787,
                 remote_host: str = "0.0.0.0", remote_port: int = 8788) -> None:
        self.dev = dev
        self.host = host
        self.port = port
        self.paths = Paths()
        self.paths.ensure()
        self.profiles = Profiles(self.paths)
        self.settings = Settings(self.profiles.settings_file(self.profiles.current))
        self.paths.web_profiles = self.profiles.web_dir(self.profiles.current)
        self.bus = EventBus()
        self.catalog = Catalog(self.paths)
        self.compositor = connect_compositor(dev)

        if dev:
            from . import mock
            self.network = mock.MockNetwork()
            self.bluetooth = mock.MockBluetooth()
            self.audio = mock.MockAudio()
            self.power = mock.MockPower()
            self.store = mock.MockStore(self.bus)
            self.updates = mock.MockUpdates(self.bus)
            self.system_info = mock.mock_system_info
            self.batteries = mock.mock_batteries
            self.installer = mock.MockInstaller(self.bus)
            self.energy = mock.MockEnergy()
            self.surface = mock.MockSurface(self.bus)
        else:
            from .system.audio import Audio
            from .system.bluetooth import Bluetooth
            from .system.info import system_info
            from .system.installer import Installer
            from .system.network import Network
            from .system.power import Power
            from .system.store import Store
            from .system.updates import Updates
            self.network = Network()
            self.bluetooth = Bluetooth()
            self.audio = Audio()
            self.power = Power()
            self.store = Store(self.bus)
            self.updates = Updates(self.paths.glace_admin, self.bus)
            self.system_info = system_info
            self.batteries = batteries
            self.installer = Installer(self.paths.glace_admin, self.bus)
            from .system.energy import Energy
            from .system.surface import SurfaceDrivers
            self.energy = Energy()
            self.surface = SurfaceDrivers(self.paths.glace_admin, self.bus)

        self.apps = AppManager(self.paths, self.settings, self.catalog, self.compositor, self.bus,
                               self.store.installed, dev=dev)
        self.idle = IdleManager(self.compositor, self.settings, self.bus)
        self.input = InputManager(self.bus, self.apps, self.audio, self.settings,
                                  self.paths.screenshots, self.idle.touch)
        self.display = Display(self.compositor, self.paths.sway_dir, self.bus)
        self.shell = ShellManager(self.apps, self.compositor, self.paths, f"http://127.0.0.1:{port}/")
        self.remote = RemoteService(self, host=remote_host, port=remote_port)
        from .system.installer import is_live
        self.live = dev or is_live()
        self._background: list[asyncio.Task] = []
        self._last: dict[str, Any] = {}

    # ------------------------------------------------------------ lifecycle

    async def startup(self, app: web.Application) -> None:
        await self.compositor.start()
        await self.store.refresh()
        if not self.dev:
            await self.input.start()
        self.idle.start()
        self.shell.start()
        await self.remote.apply_settings()
        for coro in (self._watch("network", self.network.status, 12),
                     self._watch("audio", self.audio.status, 6),
                     self._watch("batteries", self._batteries, 45),
                     self._install_defaults()):
            self._background.append(asyncio.create_task(coro))
        log.info("%s %s ready on http://%s:%s%s", NAME, __version__, self.host, self.port,
                 " (development mode)" if self.dev else "")

    async def cleanup(self, app: web.Application) -> None:
        for task in self._background:
            task.cancel()
        await self.remote.stop()
        await self.input.stop()
        await self.compositor.stop()

    async def _batteries(self) -> list[dict]:
        return self.batteries()

    async def _watch(self, kind: str, getter: Callable[[], Awaitable[Any]], every: float) -> None:
        while True:
            try:
                value = await getter()
                if value != self._last.get(kind):
                    self._last[kind] = value
                    self.bus.publish(kind, value)
            except Exception:
                log.exception("polling %s failed", kind)
            await asyncio.sleep(every)

    async def _install_defaults(self) -> None:
        marker = self.paths.state / "defaults-installed"
        refs = load_default_flatpaks(self.paths.default_flatpaks)
        if self.dev or marker.exists() or not refs:
            return
        while True:
            status = await self.network.status()
            if status.get("online"):
                break
            await asyncio.sleep(15)
        await asyncio.sleep(10)
        await self.store.install_defaults(refs)
        marker.write_text("done\n")

    # ---------------------------------------------------------- middleware

    @web.middleware
    async def guard(self, request: web.Request, handler):
        host = request.headers.get("Host", "").rsplit(":", 1)[0]
        if not self.dev and host not in LOCAL_HOSTS:
            return fail("forbidden host", 403)
        origin = request.headers.get("Origin")
        if origin and (request.method != "GET" or request.path == "/ws"):
            if not (origin.startswith("chrome-extension://")
                               or origin == f"http://{request.headers.get('Host', '')}"):
                return fail("forbidden origin", 403)
        if request.method not in ("GET", "HEAD") and request.path.startswith("/api/"):
            # Browsers cannot add a custom header cross-site without a CORS
            # preflight we never grant: websites cannot drive this API.
            if request.headers.get("X-Glace") != "1":
                return fail("missing X-Glace header", 403)
        try:
            response = await handler(request)
        except (LaunchError, CatalogError, SettingsError, BluetoothError, ValueError) as exc:
            return fail(str(exc) or exc.__class__.__name__)
        if request.path == "/" or request.path.endswith((".html", ".js", ".css")):
            response.headers["Cache-Control"] = "no-cache"
        return response

    # ----------------------------------------------------------------- api

    async def state(self) -> dict:
        return {
            "name": NAME,
            "version": __version__,
            "dev": self.dev,
            "hostname": socket.gethostname(),
            "settings": self.settings.as_dict(),
            "apps": self.apps.public_apps(),
            "running": self.apps.running_public(),
            "current": self.apps.current,
            "network": await self.network.status(),
            "audio": await self.audio.status(),
            "batteries": self.batteries(),
            "mouse_mode": self.input.mouse_mode,
            "store_available": self.store.available,
            "input_available": self.input.available,
            "live": self.live,
            "profiles": self.profiles.public(),
            "surface": self.surface.public(),
        }

    def routes(self) -> list[web.RouteDef]:
        r = web
        return [
            r.get("/api/state", self.h_state),
            r.get("/api/apps", self.h_apps),
            r.post("/api/apps/{id}/launch", self.h_launch),
            r.post("/api/apps/{id}/close", self.h_close),
            r.post("/api/apps/{id}/cancel", self.h_cancel),
            r.post("/api/apps/{id}/install", self.h_install),
            r.post("/api/apps/{id}/uninstall", self.h_uninstall),
            r.post("/api/apps/website", self.h_add_website),
            r.delete("/api/apps/{id}", self.h_remove_website),
            r.post("/api/home", self.h_home),
            r.post("/api/activity", self.h_activity),
            r.get("/api/settings", self.h_settings),
            r.patch("/api/settings", self.h_settings_patch),
            r.post("/api/settings/reset", self.h_settings_reset),
            r.get("/api/network", self.h_network),
            r.post("/api/network/scan", self.h_network_scan),
            r.post("/api/network/connect", self.h_network_connect),
            r.post("/api/network/forget", self.h_network_forget),
            r.post("/api/network/wifi", self.h_network_wifi),
            r.get("/api/bluetooth", self.h_bt),
            r.post("/api/bluetooth/scan", self.h_bt_scan),
            r.post("/api/bluetooth/power", self.h_bt_power),
            r.post("/api/bluetooth/{mac}/{action}", self.h_bt_action),
            r.get("/api/audio", self.h_audio),
            r.post("/api/audio/volume", self.h_audio_volume),
            r.post("/api/audio/mute", self.h_audio_mute),
            r.post("/api/audio/output", self.h_audio_output),
            r.get("/api/display", self.h_display),
            r.post("/api/display/mode", self.h_display_mode),
            r.post("/api/display/scale", self.h_display_scale),
            r.post("/api/display/confirm", self.h_display_confirm),
            r.post("/api/display/revert", self.h_display_revert),
            r.get("/api/controllers", self.h_controllers),
            r.post("/api/input/mouse", self.h_mouse_mode),
            r.post("/api/input/osk", self.h_osk),
            r.get("/api/remote", self.h_remote),
            r.post("/api/remote/pairing", self.h_remote_pair_start),
            r.delete("/api/remote/pairing", self.h_remote_pair_stop),
            r.delete("/api/remote/devices/{id}", self.h_remote_revoke),
            r.get("/api/updates", self.h_updates),
            r.post("/api/updates/check", self.h_updates_check),
            r.post("/api/updates/install", self.h_updates_install),
            r.get("/api/profiles", self.h_profiles),
            r.post("/api/profiles", self.h_profile_add),
            r.patch("/api/profiles", self.h_profiles_options),
            r.patch("/api/profiles/{id}", self.h_profile_update),
            r.delete("/api/profiles/{id}", self.h_profile_remove),
            r.post("/api/profiles/{id}/select", self.h_profile_select),
            r.post("/api/energy", self.h_energy),
            r.get("/api/surface", self.h_surface),
            r.post("/api/surface/install", self.h_surface_install),
            r.get("/api/installer", self.h_installer),
            r.post("/api/installer/start", self.h_installer_start),
            r.get("/api/system/info", self.h_info),
            r.get("/api/system/timezones", self.h_timezones),
            r.post("/api/system/timezone", self.h_timezone),
            r.post("/api/system/hostname", self.h_hostname),
            r.post("/api/power/{action}", self.h_power),
            r.get("/ws", self.h_ws),
        ]

    async def h_state(self, request):
        return ok(await self.state())

    async def h_apps(self, request):
        return ok({"apps": self.apps.public_apps(), "running": self.apps.running_public()})

    async def h_launch(self, request):
        return ok(await self.apps.launch(request.match_info["id"]))

    async def h_close(self, request):
        await self.apps.close(request.match_info["id"])
        return ok()

    async def h_cancel(self, request):
        await self.apps.cancel_launch(request.match_info["id"])
        return ok()

    def _flatpak_ref(self, app_id: str) -> str:
        app = self.catalog.get(app_id)
        if not app or app["type"] != "flatpak":
            raise ValueError("not a store application")
        return app["flatpak"]

    async def h_install(self, request):
        await self.store.install(self._flatpak_ref(request.match_info["id"]))
        return ok()

    async def h_uninstall(self, request):
        app_id = request.match_info["id"]
        ref = self._flatpak_ref(app_id)
        await self.apps.close(app_id)
        await self.store.uninstall(ref)
        return ok()

    async def h_add_website(self, request):
        data = await body(request)
        app = self.catalog.add_website(data.get("name", ""), data.get("url", ""), data.get("input", "gamepad"))
        self.bus.publish("apps-changed", None)
        return ok({"id": app["id"]})

    async def h_remove_website(self, request):
        app_id = request.match_info["id"]
        await self.apps.close(app_id)
        self.catalog.remove_custom(app_id)
        self.bus.publish("apps-changed", None)
        return ok()

    async def h_home(self, request):
        await self.apps.home()
        return ok()

    async def h_activity(self, request):
        self.idle.touch()
        return ok()

    async def h_settings(self, request):
        return ok(self.settings.as_dict())

    async def h_settings_patch(self, request):
        changed = self.settings.update(await body(request))
        self.bus.publish("settings", self.settings.as_dict())
        if "remote_enabled" in changed:
            await self.remote.apply_settings()
        return ok(changed)

    async def h_settings_reset(self, request):
        self.settings.reset()
        self.bus.publish("settings", self.settings.as_dict())
        return ok()

    async def h_network(self, request):
        return ok(await self.network.status())

    async def h_network_scan(self, request):
        return ok({"networks": await self.network.scan()})

    async def h_network_connect(self, request):
        data = await body(request)
        ssid = str(data.get("ssid", ""))[:64]
        if not ssid:
            raise ValueError("ssid required")
        result = await self.network.connect(ssid, data.get("password") or None)
        self.bus.publish("network", await self.network.status())
        return ok(result)

    async def h_network_forget(self, request):
        data = await body(request)
        result = await self.network.forget(str(data.get("ssid", ""))[:64])
        self.bus.publish("network", await self.network.status())
        return ok(result)

    async def h_network_wifi(self, request):
        data = await body(request)
        result = await self.network.set_wifi(bool(data.get("enabled")))
        self.bus.publish("network", await self.network.status())
        return ok(result)

    async def h_bt(self, request):
        return ok(await self.bluetooth.status())

    async def h_bt_scan(self, request):
        return ok(await self.bluetooth.scan())

    async def h_bt_power(self, request):
        data = await body(request)
        await self.bluetooth.set_power(bool(data.get("on")))
        return ok(await self.bluetooth.status())

    async def h_bt_action(self, request):
        mac, action = request.match_info["mac"], request.match_info["action"]
        handlers = {"pair": self.bluetooth.pair, "connect": self.bluetooth.connect,
                    "disconnect": self.bluetooth.disconnect, "remove": self.bluetooth.remove}
        if action not in handlers:
            raise ValueError("unknown action")
        result = await handlers[action](mac)
        result["status"] = await self.bluetooth.status()
        return ok(result)

    async def h_audio(self, request):
        return ok(await self.audio.status())

    async def h_audio_volume(self, request):
        data = await body(request)
        if "delta" in data:
            status = await self.audio.change_volume(float(data["delta"]))
        else:
            status = await self.audio.set_volume(float(data.get("value", 0)))
        self._last["audio"] = status
        self.bus.publish("audio", status)
        return ok(status)

    async def h_audio_mute(self, request):
        data = await body(request)
        status = await self.audio.set_mute(data.get("muted"))
        self.bus.publish("audio", status)
        return ok(status)

    async def h_audio_output(self, request):
        data = await body(request)
        status = await self.audio.set_output(str(data.get("name", "")))
        self.bus.publish("audio", status)
        return ok(status)

    async def h_display(self, request):
        return ok(await self.display.status())

    async def h_display_mode(self, request):
        d = await body(request)
        return ok(await self.display.set_mode(str(d.get("output")), int(d.get("width", 0)),
                                              int(d.get("height", 0)), int(d.get("refresh", 0))))

    async def h_display_scale(self, request):
        d = await body(request)
        return ok(await self.display.set_scale(str(d.get("output")), float(d.get("scale", 1))))

    async def h_display_confirm(self, request):
        return ok(await self.display.confirm())

    async def h_display_revert(self, request):
        return ok(await self.display.revert())

    async def h_controllers(self, request):
        return ok({"controllers": self.input.controllers(), "batteries": self.batteries(),
                   "available": self.input.available})

    async def h_mouse_mode(self, request):
        data = await body(request)
        self.input.set_mouse_mode(bool(data.get("enabled")))
        return ok({"enabled": self.input.mouse_mode})

    async def h_updates(self, request):
        return ok(self.updates.public())

    async def h_updates_check(self, request):
        return ok(await self.updates.check())

    async def h_updates_install(self, request):
        return ok(await self.updates.install())

    async def h_info(self, request):
        info = await self.system_info()
        info["timezone"] = timezones.current_timezone()
        return ok(info)

    async def h_timezones(self, request):
        return ok({"current": timezones.current_timezone(), "zones": timezones.COMMON})

    async def h_timezone(self, request):
        zone = str((await body(request)).get("zone", ""))
        if not timezones.valid_timezone(zone):
            raise ValueError("unknown time zone")
        return ok({"ok": await self.updates.set_timezone(zone)})

    async def h_hostname(self, request):
        name = str((await body(request)).get("name", "")).strip()
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]{0,62}", name):
            raise ValueError("invalid hostname")
        return ok({"ok": await self.updates.set_hostname(name)})

    async def h_installer(self, request):
        return ok(await self.installer.status())

    async def h_installer_start(self, request):
        data = await body(request)
        return ok(await self.installer.start(str(data.get("disk", ""))))

    # ------------------------------------------------------------ profiles

    def _profiles_changed(self) -> web.Response:
        data = self.profiles.public()
        self.bus.publish("profiles", data)
        return ok(data)

    async def h_profiles(self, request):
        return ok(self.profiles.public())

    async def h_profile_add(self, request):
        data = await body(request)
        self.profiles.add(data.get("name"), data.get("color"))
        return self._profiles_changed()

    async def h_profiles_options(self, request):
        data = await body(request)
        if "ask_on_start" in data:
            self.profiles.ask_on_start = bool(data["ask_on_start"])
            self.profiles.save()
        return self._profiles_changed()

    async def h_profile_update(self, request):
        self.profiles.update(request.match_info["id"], await body(request))
        return self._profiles_changed()

    async def h_profile_remove(self, request):
        self.profiles.remove(request.match_info["id"])
        return self._profiles_changed()

    async def h_profile_select(self, request):
        profile_id = request.match_info["id"]
        if profile_id != self.profiles.current:
            base = {"language": self.settings["language"], "first_run": False}
            self.profiles.select(profile_id)
            await self.apps.close_all()  # web apps reopen with this profile's accounts
            self.settings.load(self.profiles.settings_file(profile_id), base=base)
            self.paths.web_profiles = self.profiles.web_dir(profile_id)
            self.paths.web_profiles.mkdir(parents=True, exist_ok=True)
            self.bus.publish("settings", self.settings.as_dict())
            await self.remote.apply_settings()
        return self._profiles_changed()

    # -------------------------------------------------------- energy, Surface

    async def h_energy(self, request):
        data = await body(request)
        eco = bool(data.get("eco")) and self.settings.get("ambient_eco", True)
        return ok(await self.energy.set_eco(eco))

    async def h_surface(self, request):
        return ok(self.surface.public())

    async def h_surface_install(self, request):
        return ok(await self.surface.install())

    async def h_osk(self, request):
        self.bus.publish("osk", {"action": "toggle", "app": self.apps.current})
        return ok()

    async def h_remote(self, request):
        return ok(self.remote.status())

    async def h_remote_pair_start(self, request):
        if not self.remote.running:
            await self.remote.start()
        return ok(self.remote.start_pairing())

    async def h_remote_pair_stop(self, request):
        self.remote.stop_pairing()
        return ok()

    async def h_remote_revoke(self, request):
        return ok({"ok": self.remote.revoke(request.match_info["id"])})

    async def h_power(self, request):
        action = request.match_info["action"]
        if action == "restart-shell":
            await self.shell.restart()
            return ok()
        if action in ("poweroff", "reboot"):
            await self.apps.close_all()
            await asyncio.sleep(0.5)
        return ok(await self.power.act(action))

    async def h_ws(self, request):
        ws = web.WebSocketResponse(heartbeat=20)
        await ws.prepare(request)
        queue = self.bus.subscribe()
        client = request.query.get("client", "shell")
        if client == "shell":
            await ws.send_json({"type": "hello", "data": await self.state()})

        async def pump() -> None:
            while True:
                event = await queue.get()
                await ws.send_json(event, dumps=lambda d: json.dumps(d, ensure_ascii=False))

        pump_task = asyncio.create_task(pump())
        try:
            async for msg in ws:
                if msg.type != WSMsgType.TEXT:
                    continue
                try:
                    data = json.loads(msg.data)
                except ValueError:
                    continue
                kind = data.get("type")
                if kind == "osk":
                    self.input.set_osk(bool(data.get("open")))
                elif kind == "activity":
                    self.idle.touch()
                elif kind == "home":
                    await self.apps.home()
        finally:
            pump_task.cancel()
            self.bus.unsubscribe(queue)
            if client == "extension":
                self.input.set_osk(False)
        return ws

    # ----------------------------------------------------------------- app

    def make_app(self) -> web.Application:
        app = web.Application(middlewares=[self.guard])
        app.add_routes(self.routes())

        async def index(request):
            return web.FileResponse(self.paths.shell / "index.html")

        app.router.add_get("/", index)
        if self.paths.data.is_dir():
            app.router.add_static("/data/", self.paths.data)
        app.router.add_static("/", self.paths.shell)
        app.on_startup.append(self.startup)
        app.on_cleanup.append(self.cleanup)
        return app


def serve(dev: bool = False, host: str = "127.0.0.1", port: int = 8787,
          remote_host: str = "0.0.0.0", remote_port: int = 8788) -> None:
    glace = Glace(dev=dev, host=host, port=port, remote_host=remote_host, remote_port=remote_port)
    web.run_app(glace.make_app(), host=host, port=port, print=None, access_log=None)
