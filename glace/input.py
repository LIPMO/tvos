"""Game controller handling outside the shell.

The shell itself reads the controller through the browser Gamepad API. This
module runs in the server and covers what a browser tab cannot do:

* the Guide (Xbox) button works everywhere: short press = Home, long press =
  Control Center, Guide + another button = shortcuts (volume, mouse, ...);
* apps that only understand a keyboard (YouTube on TV, ...) get arrow keys,
  Enter and Escape from the controller through a virtual keyboard;
* "mouse mode" turns the sticks into a pointer for websites that need one
  (logging in to Netflix, Xbox, ...).
"""

from __future__ import annotations

import asyncio
import logging
import math
import time
from pathlib import Path
from typing import Callable

try:
    import evdev
    from evdev import ecodes as E
except ImportError:  # pragma: no cover - evdev is a hard dependency on the device
    evdev = None
    E = None

log = logging.getLogger("glace.input")

VIRTUAL_NAME = "Glace Virtual Input"
REMOTE_PAD_NAME = "GlaceOS Remote"  # the phone remote's virtual controller (remote.py)
LONG_PRESS = 0.7
STICK_PRESS, STICK_RELEASE = 0.62, 0.38

DEFAULT_KEYMAP = {
    "A": "KEY_ENTER", "B": "KEY_ESC", "X": "KEY_SPACE", "Y": "KEY_TAB",
    "UP": "KEY_UP", "DOWN": "KEY_DOWN", "LEFT": "KEY_LEFT", "RIGHT": "KEY_RIGHT",
    "MENU": "KEY_ENTER", "VIEW": "KEY_ESC", "LB": "KEY_PAGEUP", "RB": "KEY_PAGEDOWN",
}
MOUSE_KEYMAP = {
    "B": "KEY_ESC", "MENU": "KEY_ENTER", "VIEW": "KEY_BACK",
    "UP": "KEY_UP", "DOWN": "KEY_DOWN", "LEFT": "KEY_LEFT", "RIGHT": "KEY_RIGHT",
    "RB": "KEY_TAB", "LB": "KEY_LEFTSHIFT+KEY_TAB",
}
MOUSE_BUTTONS = {"A": "BTN_LEFT", "RT": "BTN_LEFT", "X": "BTN_RIGHT", "LT": "BTN_RIGHT", "RS": "BTN_MIDDLE"}


def _button_names() -> dict[int, str]:
    if E is None:
        return {}
    return {
        E.BTN_SOUTH: "A", E.BTN_EAST: "B", E.BTN_NORTH: "X", E.BTN_WEST: "Y",
        E.BTN_TL: "LB", E.BTN_TR: "RB", E.BTN_TL2: "LT", E.BTN_TR2: "RT",
        E.BTN_SELECT: "VIEW", E.BTN_START: "MENU", E.BTN_MODE: "GUIDE",
        E.BTN_THUMBL: "LS", E.BTN_THUMBR: "RS",
        E.BTN_DPAD_UP: "UP", E.BTN_DPAD_DOWN: "DOWN", E.BTN_DPAD_LEFT: "LEFT", E.BTN_DPAD_RIGHT: "RIGHT",
        E.KEY_HOMEPAGE: "GUIDE", E.KEY_RECORD: "SHARE", E.KEY_BACK: "VIEW", E.KEY_MENU: "MENU",
    }


def key_codes(spec: str) -> list[int]:
    """'KEY_LEFTSHIFT+KEY_TAB' -> [42, 15]; unknown names are ignored."""
    codes = []
    for name in spec.split("+"):
        code = getattr(E, name.strip(), None) if E else None
        if isinstance(code, int):
            codes.append(code)
    return codes


def is_gamepad(caps: dict) -> bool:
    keys = set(caps.get(E.EV_KEY, []))
    abs_codes = {c[0] if isinstance(c, tuple) else c for c in caps.get(E.EV_ABS, [])}
    return bool(keys & {E.BTN_SOUTH, E.BTN_GAMEPAD}) and E.ABS_X in abs_codes


def is_guide_only(dev, caps: dict) -> bool:
    """Xbox controllers over Bluetooth report the Xbox button on a separate
    'Consumer Control' device as KEY_HOMEPAGE (and Share as KEY_RECORD)."""
    keys = set(caps.get(E.EV_KEY, []))
    name = (dev.name or "").lower()
    return bool(keys & {E.KEY_HOMEPAGE, E.KEY_RECORD}) and any(w in name for w in ("xbox", "controller", "gamepad"))


EDGE = 0.04          # a gesture starts within 4 % of a screen edge...
MIN_TRAVEL = 0.12    # ...and travels at least 12 % of the screen inward


def is_touchscreen(dev, caps: dict) -> bool:
    abs_codes = {c[0] if isinstance(c, tuple) else c for c in caps.get(E.EV_ABS, [])}
    try:
        direct = E.INPUT_PROP_DIRECT in dev.input_props()
    except Exception:
        direct = False
    return direct and E.ABS_X in abs_codes and E.ABS_Y in abs_codes and E.BTN_TOUCH in caps.get(E.EV_KEY, [])


def edge_gesture(start: tuple[float, float], end: tuple[float, float]) -> str | None:
    """System gestures on the touchscreen, from normalized (0..1) points:
    swipe up from the bottom edge = home, down from the top edge = control
    center, right from the left edge = back."""
    sx, sy = start
    dx, dy = end[0] - sx, end[1] - sy
    if sy > 1 - EDGE and -dy > MIN_TRAVEL and abs(dx) < -dy:
        return "home"
    if sy < EDGE and dy > MIN_TRAVEL and abs(dx) < dy:
        return "control-center"
    if sx < EDGE and dx > MIN_TRAVEL and abs(dy) < dx:
        return "back"
    return None


class Pad:
    """State of one physical controller."""

    def __init__(self, dev, names: dict[int, str], guide_only: bool = False) -> None:
        self.dev = dev
        self.names = names
        self.guide_only = guide_only
        self.grabbed = False
        self.pressed: set[str] = set()
        self.axes = {"lx": 0.0, "ly": 0.0, "rx": 0.0, "ry": 0.0}
        self.stick_dirs: set[str] = set()
        self.guide_at: float | None = None
        self.guide_used = False
        self.guide_task: asyncio.Task | None = None
        caps = dev.capabilities() if not guide_only else {}
        abs_codes = {c[0] for c in caps.get(E.EV_ABS, [])} if caps else set()
        self.ble_layout = E.ABS_GAS in abs_codes and E.ABS_BRAKE in abs_codes
        if self.ble_layout:
            self.axis_map = {E.ABS_X: "lx", E.ABS_Y: "ly", E.ABS_Z: "rx", E.ABS_RZ: "ry"}
            self.trigger_map = {E.ABS_BRAKE: "LT", E.ABS_GAS: "RT"}
        else:
            self.axis_map = {E.ABS_X: "lx", E.ABS_Y: "ly", E.ABS_RX: "rx", E.ABS_RY: "ry"}
            self.trigger_map = {E.ABS_Z: "LT", E.ABS_RZ: "RT"}
        self.ranges: dict[int, tuple[int, int]] = {}
        for code, info in caps.get(E.EV_ABS, []) if caps else []:
            self.ranges[code] = (info.min, info.max)

    @property
    def name(self) -> str:
        return self.dev.name

    def normalize(self, code: int, value: int) -> float:
        lo, hi = self.ranges.get(code, (-32768, 32767))
        if hi == lo:
            return 0.0
        return max(-1.0, min(1.0, (2 * (value - lo) / (hi - lo)) - 1.0))

    def trigger(self, code: int, value: int) -> float:
        lo, hi = self.ranges.get(code, (0, 255))
        return (value - lo) / (hi - lo) if hi != lo else 0.0


class InputManager:
    def __init__(self, bus, apps, audio, settings, screenshots: Path,
                 on_activity: Callable[[], None]) -> None:
        self.bus = bus
        self.apps = apps
        self.audio = audio
        self.settings = settings
        self.screenshots = screenshots
        self.on_activity = on_activity
        self.pads: dict[str, Pad] = {}
        self.watch_only: dict[str, object] = {}
        self.ui = None
        self.mode = "none"
        self.mouse_mode = False
        self.osk_open = False
        self.current = "home"
        self.held_keys: dict[str, list[int]] = {}
        self._tasks: list[asyncio.Task] = []
        self._names = _button_names()
        self._mouse_frac = [0.0, 0.0, 0.0]
        self.available = evdev is not None

    # ---------------------------------------------------------------- startup

    async def start(self) -> None:
        if evdev is None:
            log.warning("python3-evdev missing: controller shortcuts disabled")
            return
        keys = {E.BTN_LEFT, E.BTN_RIGHT, E.BTN_MIDDLE}
        for spec in list(DEFAULT_KEYMAP.values()) + list(MOUSE_KEYMAP.values()):
            keys.update(key_codes(spec))
        for app in self.apps.catalog:
            for spec in app.get("keymap", {}).values():
                keys.update(key_codes(spec))
        keys.update(range(E.KEY_ESC, E.KEY_MICMUTE))
        try:
            self.ui = evdev.UInput({E.EV_KEY: sorted(keys),
                                    E.EV_REL: [E.REL_X, E.REL_Y, E.REL_WHEEL, E.REL_HWHEEL]},
                                   name=VIRTUAL_NAME, vendor=0x1209, product=0x6c61, version=1)
        except (OSError, evdev.UInputError) as exc:
            log.warning("cannot create virtual input device (%s): keyboard/mouse emulation disabled", exc)
        self.apps.focus_listeners.append(self._on_focus)
        self._tasks.append(asyncio.create_task(self._scan_loop(), name="input-scan"))
        self._tasks.append(asyncio.create_task(self._mouse_loop(), name="input-mouse"))

    async def stop(self) -> None:
        for task in self._tasks:
            task.cancel()
        for pad in self.pads.values():
            self._grab(pad, False)
        if self.ui:
            self.ui.close()

    async def _scan_loop(self) -> None:
        while True:
            try:
                self._scan()
            except Exception:
                log.exception("input scan failed")
            await asyncio.sleep(2.0)

    def _scan(self) -> None:
        for path in evdev.list_devices():
            if path in self.pads or path in self.watch_only:
                continue
            try:
                dev = evdev.InputDevice(path)
            except OSError:
                continue
            if dev.name == VIRTUAL_NAME:
                self.watch_only[path] = None
                dev.close()
                continue
            caps = dev.capabilities()
            if is_gamepad(caps) or is_guide_only(dev, caps):
                pad = Pad(dev, self._names, guide_only=not is_gamepad(caps))
                self.pads[path] = pad
                log.info("controller connected: %s (%s)", dev.name, path)
                if not pad.guide_only and dev.name != REMOTE_PAD_NAME:
                    self.bus.publish("controller", {"event": "connected", "name": dev.name})
                self._grab(pad, self.mode != "none")
                self._tasks.append(asyncio.create_task(self._read(path, pad)))
            elif is_touchscreen(dev, caps):
                log.info("touchscreen: %s (%s)", dev.name, path)
                self.watch_only[path] = dev
                self._tasks.append(asyncio.create_task(self._touch(path, dev)))
            elif E.EV_KEY in caps or E.EV_REL in caps:
                # Keyboards, remotes and mice only count as activity.
                self.watch_only[path] = dev
                self._tasks.append(asyncio.create_task(self._watch(path, dev)))
            else:
                self.watch_only[path] = None
                dev.close()

    async def _watch(self, path: str, dev) -> None:
        last = 0.0
        try:
            async for _ in dev.async_read_loop():
                now = time.monotonic()
                if now - last > 1.0:
                    last = now
                    self.on_activity()
        except OSError:
            pass
        finally:
            self.watch_only.pop(path, None)

    async def _touch(self, path: str, dev) -> None:
        """Watch the touchscreen (never grabbed: apps get every touch) for
        edge swipes."""
        ax, ay = dev.absinfo(E.ABS_X), dev.absinfo(E.ABS_Y)
        cur = [0.5, 0.5]
        start = None
        pending = False
        multi = False
        last = 0.0
        try:
            async for ev in dev.async_read_loop():
                if ev.type == E.EV_ABS and ev.code == E.ABS_X:
                    cur[0] = (ev.value - ax.min) / max(1, ax.max - ax.min)
                elif ev.type == E.EV_ABS and ev.code == E.ABS_Y:
                    cur[1] = (ev.value - ay.min) / max(1, ay.max - ay.min)
                elif ev.type == E.EV_KEY and ev.code == E.BTN_TOOL_DOUBLETAP and ev.value:
                    multi = True
                elif ev.type == E.EV_KEY and ev.code == E.BTN_TOUCH:
                    if ev.value:
                        pending, multi, start = True, False, None
                        now = time.monotonic()
                        if now - last > 1.0:
                            last = now
                            self.on_activity()
                    else:
                        if start and not multi:
                            gesture = edge_gesture(start, (cur[0], cur[1]))
                            if gesture:
                                asyncio.create_task(self._gesture(gesture))
                        start = None
                elif ev.type == E.EV_SYN and pending:
                    start, pending = (cur[0], cur[1]), False
        except OSError:
            pass
        finally:
            self.watch_only.pop(path, None)

    async def _gesture(self, name: str) -> None:
        log.debug("touch gesture: %s", name)
        if name == "home":
            await self._guide_short()
        elif name == "control-center":
            await self.apps.home()
            self.bus.publish("guide", {"action": "control-center"})
        elif name == "back":
            if self.apps.current == "home":
                self.bus.publish("guide", {"action": "back"})
            else:
                self.tap_key("KEY_ESC")

    async def _read(self, path: str, pad: Pad) -> None:
        try:
            async for event in pad.dev.async_read_loop():
                self._feed(pad, event)
        except OSError:
            pass
        except Exception:
            log.exception("controller handler crashed")
        finally:
            self.pads.pop(path, None)
            for name in list(pad.pressed):
                self._button(pad, name, False)
            if not pad.guide_only:
                log.info("controller disconnected: %s", pad.name)
                if pad.name != REMOTE_PAD_NAME:
                    self.bus.publish("controller", {"event": "disconnected", "name": pad.name})

    # ---------------------------------------------------------- raw -> logic

    def _feed(self, pad: Pad, ev) -> None:
        if ev.type == E.EV_KEY:
            name = pad.names.get(ev.code)
            if name and ev.value in (0, 1):
                self._button(pad, name, ev.value == 1)
        elif ev.type == E.EV_ABS:
            code = ev.code
            if code == E.ABS_HAT0X:
                self._button(pad, "LEFT", ev.value < 0)
                self._button(pad, "RIGHT", ev.value > 0)
            elif code == E.ABS_HAT0Y:
                self._button(pad, "UP", ev.value < 0)
                self._button(pad, "DOWN", ev.value > 0)
            elif code in pad.trigger_map:
                self._button(pad, pad.trigger_map[code], pad.trigger(code, ev.value) > 0.5)
            elif code in pad.axis_map:
                axis = pad.axis_map[code]
                pad.axes[axis] = pad.normalize(code, ev.value)
                if axis in ("lx", "ly"):
                    self._stick_dirs(pad)

    def _stick_dirs(self, pad: Pad) -> None:
        x, y = pad.axes["lx"], pad.axes["ly"]
        wanted = set()
        for name, value, sign in (("LEFT", x, -1), ("RIGHT", x, 1), ("UP", y, -1), ("DOWN", y, 1)):
            active = f"LS_{name}" in pad.stick_dirs
            v = value * sign
            if v > STICK_PRESS or (active and v > STICK_RELEASE):
                wanted.add(f"LS_{name}")
        for name in pad.stick_dirs - wanted:
            self._button(pad, name, False)
        for name in wanted - pad.stick_dirs:
            self._button(pad, name, True)
        pad.stick_dirs = wanted

    def _button(self, pad: Pad, name: str, pressed: bool) -> None:
        if pressed == (name in pad.pressed):
            return
        if pressed:
            pad.pressed.add(name)
        else:
            pad.pressed.discard(name)
        self.on_activity()

        if name == "GUIDE":
            self._guide(pad, pressed)
            return
        if name == "SHARE":
            if pressed:
                asyncio.create_task(self.screenshot())
            return
        if pad.guide_at is not None:
            pad.guide_used = True
            if pressed:
                asyncio.create_task(self._chord(name))
            return
        if name.startswith("LS_"):
            if self.mode == "keyboard":
                self._map_key(name, name[3:], pressed)
            return
        if self.mode == "keyboard":
            self._map_key(name, name, pressed)
        elif self.mode == "mouse":
            self._map_mouse(name, pressed)

    # --------------------------------------------------------------- guide

    def _guide(self, pad: Pad, pressed: bool) -> None:
        if pressed:
            pad.guide_at = time.monotonic()
            pad.guide_used = False
            pad.guide_task = asyncio.create_task(self._guide_long(pad))
            return
        if pad.guide_task:
            pad.guide_task.cancel()
        used = pad.guide_used
        pad.guide_at = None
        if not used:
            asyncio.create_task(self._guide_short())

    async def _guide_long(self, pad: Pad) -> None:
        await asyncio.sleep(LONG_PRESS)
        if pad.guide_at is not None and not pad.guide_used:
            pad.guide_used = True
            await self.apps.home()
            self.bus.publish("guide", {"action": "control-center"})

    async def _guide_short(self) -> None:
        if self.apps.current == "home":
            self.bus.publish("guide", {"action": "home"})
        else:
            await self.apps.home()

    async def _chord(self, name: str) -> None:
        if name in ("UP", "DOWN", "LS_UP", "LS_DOWN"):
            status = await self.audio.change_volume(0.05 if name.endswith("UP") else -0.05)
            self.bus.publish("volume", status)
        elif name in ("LEFT", "RIGHT", "LS_LEFT", "LS_RIGHT"):
            await self.apps.cycle(-1 if name.endswith("LEFT") else 1)
        elif name == "A":
            self.bus.publish("volume", await self.audio.set_mute(None))
        elif name == "Y":
            self.set_mouse_mode(not self.mouse_mode)
        elif name == "X":
            self.bus.publish("osk", {"action": "toggle", "app": self.apps.current})
        elif name == "VIEW":
            await self.apps.home()
            self.bus.publish("guide", {"action": "switcher"})
        elif name == "B":
            current = self.apps.current
            if current != "home":
                await self.apps.home()
                self.bus.publish("guide", {"action": "quit", "app": current})
        elif name == "MENU":
            await self.screenshot()

    # ---------------------------------------------------------------- modes

    def _on_focus(self, current: str) -> None:
        self.current = current
        if current == "home" and self.mouse_mode:
            self.mouse_mode = False
            self.bus.publish("mouse-mode", {"enabled": False})
        self._update_mode()

    def set_mouse_mode(self, enabled: bool) -> None:
        if enabled and self.apps.current == "home":
            enabled = False
        self.mouse_mode = enabled
        self.bus.publish("mouse-mode", {"enabled": enabled, "app": self.apps.current})
        self._update_mode()

    def set_osk(self, open_: bool) -> None:
        """The web companion's keyboard reads the controller itself: release it."""
        self.osk_open = open_
        self._update_mode()

    def _update_mode(self) -> None:
        if self.ui is None:
            mode = "none"
        elif self.osk_open:
            mode = "none"
        elif self.mouse_mode:
            mode = "mouse"
        elif self.current != "home" and self.apps.input_mode(self.current) == "keyboard":
            mode = "keyboard"
        else:
            mode = "none"
        if mode == self.mode:
            return
        log.info("input mode: %s", mode)
        self._release_all()
        self.mode = mode
        for pad in self.pads.values():
            self._grab(pad, mode != "none")

    def _grab(self, pad: Pad, grab: bool) -> None:
        if pad.guide_only or pad.grabbed == grab:
            return
        try:
            pad.dev.grab() if grab else pad.dev.ungrab()
            pad.grabbed = grab
        except OSError as exc:
            log.debug("grab(%s) failed on %s: %s", grab, pad.name, exc)

    # --------------------------------------------------------------- output

    def _emit_keys(self, codes: list[int], down: bool) -> None:
        if not self.ui or not codes:
            return
        for code in (codes if down else reversed(codes)):
            self.ui.write(E.EV_KEY, code, 1 if down else 0)
        self.ui.syn()

    def _map_key(self, source: str, logical: str, pressed: bool) -> None:
        if not pressed:
            codes = self.held_keys.pop(source, None)
            if codes:
                self._emit_keys(codes, False)
            return
        keymap = dict(DEFAULT_KEYMAP)
        keymap.update(self.apps.keymap(self.current))
        spec = keymap.get(logical)
        if not spec:
            return
        codes = key_codes(spec)
        self.held_keys[source] = codes
        self._emit_keys(codes, True)

    def _map_mouse(self, name: str, pressed: bool) -> None:
        if name in MOUSE_BUTTONS:
            code = getattr(E, MOUSE_BUTTONS[name])
            self.ui.write(E.EV_KEY, code, 1 if pressed else 0)
            self.ui.syn()
        elif name == "Y":
            if pressed:
                self.bus.publish("osk", {"action": "toggle", "app": self.apps.current})
        elif name in MOUSE_KEYMAP:
            self._mouse_key(name, pressed)

    def _mouse_key(self, name: str, pressed: bool) -> None:
        if not pressed:
            codes = self.held_keys.pop(name, None)
            if codes:
                self._emit_keys(codes, False)
            return
        codes = key_codes(MOUSE_KEYMAP[name])
        self.held_keys[name] = codes
        self._emit_keys(codes, True)

    def _release_all(self) -> None:
        for codes in self.held_keys.values():
            self._emit_keys(codes, False)
        self.held_keys.clear()
        if self.ui:
            for code in (E.BTN_LEFT, E.BTN_RIGHT, E.BTN_MIDDLE):
                self.ui.write(E.EV_KEY, code, 0)
            self.ui.syn()

    async def _mouse_loop(self) -> None:
        dt = 1 / 125
        while True:
            await asyncio.sleep(dt)
            if self.mode != "mouse" or not self.ui:
                continue
            lx = ly = rx = ry = 0.0
            for pad in self.pads.values():
                if pad.guide_only:
                    continue
                lx, ly = lx + pad.axes["lx"], ly + pad.axes["ly"]
                rx, ry = rx + pad.axes["rx"], ry + pad.axes["ry"]
            speed = 1500.0 * float(self.settings.get("mouse_speed", 1.0))
            moved = False
            mag = math.hypot(lx, ly)
            if mag > 0.12:
                curve = ((min(mag, 1.0) - 0.12) / 0.88) ** 2.2 * speed * dt
                self._mouse_frac[0] += lx / mag * curve
                self._mouse_frac[1] += ly / mag * curve
            if abs(ry) > 0.2:
                self._mouse_frac[2] += -math.copysign((abs(ry) - 0.2) / 0.8, ry) * 14 * dt
            for idx, code in ((0, E.REL_X), (1, E.REL_Y), (2, E.REL_WHEEL)):
                whole = int(self._mouse_frac[idx])
                if whole:
                    self._mouse_frac[idx] -= whole
                    self.ui.write(E.EV_REL, code, whole)
                    moved = True
            if moved:
                self.ui.syn()

    # ------------------------------------------------- phone remote output

    def pointer_move(self, dx: float, dy: float) -> None:
        if not self.ui:
            return
        speed = float(self.settings.get("mouse_speed", 1.0))
        self._mouse_frac[0] += max(-400.0, min(400.0, dx)) * speed
        self._mouse_frac[1] += max(-400.0, min(400.0, dy)) * speed
        wrote = False
        for idx, code in ((0, E.REL_X), (1, E.REL_Y)):
            whole = int(self._mouse_frac[idx])
            if whole:
                self._mouse_frac[idx] -= whole
                self.ui.write(E.EV_REL, code, whole)
                wrote = True
        if wrote:
            self.ui.syn()

    def pointer_button(self, name: str, down: bool) -> None:
        code = {"left": "BTN_LEFT", "right": "BTN_RIGHT", "middle": "BTN_MIDDLE"}.get(name)
        if not self.ui or not code:
            return
        self.ui.write(E.EV_KEY, getattr(E, code), 1 if down else 0)
        self.ui.syn()

    def pointer_scroll(self, dy: float, dx: float = 0.0) -> None:
        if not self.ui:
            return
        for value, code in ((dy, E.REL_WHEEL), (dx, E.REL_HWHEEL)):
            steps = int(max(-10, min(10, round(value))))
            if steps:
                self.ui.write(E.EV_REL, code, steps)
        self.ui.syn()

    def tap_key(self, spec: str) -> None:
        codes = key_codes(spec)
        self._emit_keys(codes, True)
        self._emit_keys(codes, False)

    # ---------------------------------------------------------------- misc

    async def screenshot(self) -> None:
        self.screenshots.mkdir(parents=True, exist_ok=True)
        path = self.screenshots / time.strftime("glace-%Y%m%d-%H%M%S.png")
        proc = await asyncio.create_subprocess_exec(
            "grim", str(path), stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
        ok = await proc.wait() == 0
        self.bus.publish("toast", {"key": "toast.screenshot" if ok else "toast.screenshotFailed",
                                   "icon": "camera", "vars": {"file": path.name}})

    def controllers(self) -> list[dict]:
        out = []
        for path, pad in self.pads.items():
            if pad.guide_only:
                continue
            info = pad.dev.info
            out.append({"path": path, "name": pad.name, "vendor": f"{info.vendor:04x}",
                        "product": f"{info.product:04x}", "bus": info.bustype})
        return out


def batteries() -> list[dict]:
    """The laptop battery and controller/peripheral batteries reported by the kernel."""
    out = []
    base = Path("/sys/class/power_supply")
    if not base.is_dir():
        return out
    for entry in sorted(base.iterdir()):
        def read(name: str) -> str:
            try:
                return (entry / name).read_text().strip()
            except OSError:
                return ""
        system = read("type") == "Battery" and read("scope") != "Device"
        if read("scope") != "Device" and not system:
            continue
        capacity = read("capacity")
        out.append({
            "id": entry.name,
            "system": system,
            "name": read("model_name") or entry.name,
            "capacity": int(capacity) if capacity.isdigit() else None,
            "level": read("capacity_level") or None,
            "status": read("status") or None,
        })
    return out
