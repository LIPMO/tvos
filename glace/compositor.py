"""Window management through Sway's IPC socket.

Every application lives alone on its own workspace (``glace-app-<id>``), the
shell lives on ``glace-home``. Without bars, borders or gaps each workspace is a
full-screen surface, so switching apps is just switching workspaces and apps
keep running in the background like on a real TV box.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import struct
from typing import Any, Awaitable, Callable

log = logging.getLogger("glace.compositor")

HOME_WORKSPACE = "glace-home"
APP_WORKSPACE_PREFIX = "glace-app-"

WindowCallback = Callable[[str, dict], Awaitable[None]]
WorkspaceCallback = Callable[[str], Awaitable[None]]


def app_workspace(app_id: str) -> str:
    return APP_WORKSPACE_PREFIX + app_id


def workspace_app(name: str | None) -> str | None:
    if name and name.startswith(APP_WORKSPACE_PREFIX):
        return name[len(APP_WORKSPACE_PREFIX):]
    return None


def quote(arg: str) -> str:
    """Quote a value for a sway command (double quotes, escaped)."""
    return '"' + arg.replace("\\", "\\\\").replace('"', '\\"') + '"'


class SwayIPC:
    """Minimal async implementation of the i3/sway IPC protocol."""

    MAGIC = b"i3-ipc"
    HEADER = struct.Struct("=6sII")
    RUN_COMMAND, GET_WORKSPACES, SUBSCRIBE, GET_OUTPUTS, GET_TREE = 0, 1, 2, 3, 4
    GET_VERSION = 7
    EVENT_BIT = 1 << 31
    EVENT_NAMES = {0: "workspace", 1: "output", 3: "window", 6: "shutdown"}

    def __init__(self, path: str) -> None:
        self.path = path
        self._reader: asyncio.StreamReader | None = None
        self._writer: asyncio.StreamWriter | None = None
        self._lock = asyncio.Lock()

    async def connect(self) -> None:
        self._reader, self._writer = await asyncio.open_unix_connection(self.path)

    async def close(self) -> None:
        if self._writer:
            self._writer.close()
            try:
                await self._writer.wait_closed()
            except OSError:
                pass

    async def _send(self, msg_type: int, payload: str = "") -> None:
        assert self._writer is not None
        data = payload.encode()
        self._writer.write(self.HEADER.pack(self.MAGIC, len(data), msg_type) + data)
        await self._writer.drain()

    async def _recv(self) -> tuple[int, Any]:
        assert self._reader is not None
        header = await self._reader.readexactly(self.HEADER.size)
        magic, length, msg_type = self.HEADER.unpack(header)
        if magic != self.MAGIC:
            raise ConnectionError("bad sway IPC magic")
        body = await self._reader.readexactly(length)
        return msg_type, json.loads(body) if body else None

    async def request(self, msg_type: int, payload: str = "") -> Any:
        async with self._lock:
            await self._send(msg_type, payload)
            while True:
                reply_type, body = await self._recv()
                if reply_type == msg_type:
                    return body

    async def command(self, cmd: str) -> list[dict]:
        result = await self.request(self.RUN_COMMAND, cmd)
        for item in result or []:
            if not item.get("success", False):
                log.warning("sway command failed: %s -> %s", cmd, item.get("error"))
        return result or []

    async def events(self, names: list[str]):
        await self._send(self.SUBSCRIBE, json.dumps(names))
        _, reply = await self._recv()
        if not reply or not reply.get("success"):
            raise ConnectionError(f"sway refused subscription {names}")
        while True:
            msg_type, body = await self._recv()
            if msg_type & self.EVENT_BIT:
                yield self.EVENT_NAMES.get(msg_type & ~self.EVENT_BIT, str(msg_type)), body


def iter_windows(node: dict, workspace: str | None = None):
    """Yield ``(workspace_name, container)`` for every window in a sway tree."""
    if node.get("type") == "workspace":
        workspace = node.get("name")
    if node.get("pid") and node.get("type") in ("con", "floating_con") and not node.get("nodes"):
        yield workspace, node
    for child in node.get("nodes", []) + node.get("floating_nodes", []):
        yield from iter_windows(child, workspace)


class Compositor:
    """Interface shared by the real Sway backend and the development stand-in."""

    available = False

    def __init__(self) -> None:
        self.current_workspace = HOME_WORKSPACE
        self.on_window: WindowCallback | None = None
        self.on_workspace: WorkspaceCallback | None = None

    async def start(self) -> None: ...

    async def stop(self) -> None: ...

    async def spawn(self, workspace: str, argv: list[str]) -> None:
        raise NotImplementedError

    async def focus_workspace(self, name: str) -> None:
        self.current_workspace = name
        if self.on_workspace:
            await self.on_workspace(name)

    async def move_to_workspace(self, con_id: int, workspace: str) -> None: ...

    async def make_popup(self, con_id: int) -> None: ...

    async def focus_window(self, con_id: int) -> None: ...

    async def windows(self) -> list[tuple[str | None, dict]]:
        return []

    async def outputs(self) -> list[dict]:
        return []

    async def command(self, cmd: str) -> list[dict]:
        return []


class SwayCompositor(Compositor):
    available = True

    def __init__(self, socket_path: str) -> None:
        super().__init__()
        self.socket_path = socket_path
        self.ipc = SwayIPC(socket_path)
        self._event_task: asyncio.Task | None = None

    async def start(self) -> None:
        await self.ipc.connect()
        workspaces = await self.ipc.request(SwayIPC.GET_WORKSPACES)
        for ws in workspaces or []:
            if ws.get("focused"):
                self.current_workspace = ws.get("name")
        self._event_task = asyncio.create_task(self._event_loop(), name="sway-events")
        log.info("connected to sway at %s (workspace %s)", self.socket_path, self.current_workspace)

    async def stop(self) -> None:
        if self._event_task:
            self._event_task.cancel()
        await self.ipc.close()

    async def _event_loop(self) -> None:
        while True:
            events = SwayIPC(self.socket_path)
            try:
                await events.connect()
                async for name, body in events.events(["window", "workspace", "shutdown"]):
                    await self._dispatch(name, body)
            except asyncio.CancelledError:
                await events.close()
                raise
            except (OSError, asyncio.IncompleteReadError, ConnectionError) as exc:
                log.warning("sway event stream lost (%s), reconnecting", exc)
                await events.close()
                await asyncio.sleep(1)

    async def _dispatch(self, name: str, body: dict) -> None:
        try:
            if name == "workspace" and body.get("change") == "focus":
                current = (body.get("current") or {}).get("name")
                if current:
                    self.current_workspace = current
                    if self.on_workspace:
                        await self.on_workspace(current)
            elif name == "window" and self.on_window:
                await self.on_window(body.get("change", ""), body.get("container") or {})
            elif name == "shutdown":
                log.info("sway is shutting down")
        except Exception:  # a bad handler must never kill the event stream
            log.exception("error while handling sway %s event", name)

    async def command(self, cmd: str) -> list[dict]:
        return await self.ipc.command(cmd)

    async def spawn(self, workspace: str, argv: list[str]) -> None:
        # Sway remembers the workspace that was focused when ``exec`` ran and
        # maps the new window (and its children's windows) there, so the app
        # opens on its own workspace while the shell stays visible.
        back = self.current_workspace
        line = " ".join(quote(a) for a in argv)
        await self.ipc.command(f"workspace {quote(workspace)}; exec {line}; workspace {quote(back)}")

    async def focus_workspace(self, name: str) -> None:
        await self.ipc.command(f"workspace {quote(name)}")

    async def move_to_workspace(self, con_id: int, workspace: str) -> None:
        await self.ipc.command(f"[con_id={int(con_id)}] move container to workspace {quote(workspace)}")

    async def make_popup(self, con_id: int) -> None:
        await self.ipc.command(
            f"[con_id={int(con_id)}] floating enable, resize set width 82 ppt height 86 ppt, move position center, focus"
        )

    async def focus_window(self, con_id: int) -> None:
        await self.ipc.command(f"[con_id={int(con_id)}] focus")

    async def windows(self) -> list[tuple[str | None, dict]]:
        tree = await self.ipc.request(SwayIPC.GET_TREE)
        return list(iter_windows(tree or {}))

    async def outputs(self) -> list[dict]:
        return await self.ipc.request(SwayIPC.GET_OUTPUTS) or []


class DevCompositor(Compositor):
    """Stand-in used by ``glace --dev``: nothing is spawned, focus is simulated."""

    async def spawn(self, workspace: str, argv: list[str]) -> None:
        log.info("[dev] would exec on %s: %s", workspace, " ".join(argv))

    async def outputs(self) -> list[dict]:
        modes = [
            {"width": w, "height": h, "refresh": r}
            for (w, h) in ((3840, 2160), (2560, 1440), (1920, 1080), (1280, 720))
            for r in (60000, 50000, 30000)
        ]
        return [{
            "name": "HDMI-A-1", "make": "Samsung", "model": "QE55Q80", "active": True,
            "current_mode": {"width": 1920, "height": 1080, "refresh": 60000},
            "modes": modes, "scale": 1.0, "adaptive_sync_status": "disabled",
        }]


def connect_compositor(dev: bool) -> Compositor:
    sock = os.environ.get("SWAYSOCK")
    if not dev and sock and os.path.exists(sock):
        return SwayCompositor(sock)
    if not dev:
        log.warning("SWAYSOCK not set: running without a compositor")
    return DevCompositor()
