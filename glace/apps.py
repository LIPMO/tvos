"""Launching, resuming and closing applications; tracking their windows."""

from __future__ import annotations

import asyncio
import logging
import os
import shutil
import signal
import time
from dataclasses import dataclass, field
from typing import Callable

from . import browser
from .catalog import Catalog, public_app
from .compositor import HOME_WORKSPACE, Compositor, app_workspace, workspace_app
from .config import Paths, Settings, atomic_write_json
from .events import EventBus
from .procs import ProcessWatch, alive, ancestry, signal_tree, wait_pidfile

log = logging.getLogger("glace.apps")

HOME = "home"


class LaunchError(RuntimeError):
    """Raised with a short machine-readable code the shell translates."""


@dataclass
class RunningApp:
    app_id: str
    pid: int | None = None
    state: str = "launching"  # launching | running
    started: float = field(default_factory=time.monotonic)
    windows: set[int] = field(default_factory=set)
    reveal: bool = True
    watch: ProcessWatch | None = None
    timeout_task: asyncio.Task | None = None

    def public(self) -> dict:
        return {"id": self.app_id, "state": self.state, "windows": len(self.windows),
                "uptime": int(time.monotonic() - self.started)}


class AppManager:
    LAUNCH_TIMEOUT = 75.0
    GRACE_AFTER_LAUNCH = 30.0

    def __init__(self, paths: Paths, settings: Settings, catalog: Catalog,
                 compositor: Compositor, bus: EventBus, installed: Callable[[], set[str]],
                 dev: bool = False) -> None:
        self.paths = paths
        self.settings = settings
        self.catalog = catalog
        self.compositor = compositor
        self.bus = bus
        self.installed_flatpaks = installed
        self.dev = dev
        self.running: dict[str, RunningApp] = {}
        self.current = HOME
        self.shell_pid: int | None = None
        self.focus_listeners: list[Callable[[str], None]] = []
        compositor.on_window = self._on_window
        compositor.on_workspace = self._on_workspace

    # ---------------------------------------------------------------- queries

    def available(self, app: dict) -> bool:
        kind = app["type"]
        if kind == "builtin":
            return True
        if kind == "web":
            return self.dev or browser.find_browser(app.get("drm", False)) is not None
        if kind == "flatpak":
            return app["flatpak"] in self.installed_flatpaks()
        if kind == "native":
            return self.dev and app.get("dev_installed", True) or shutil.which(app["command"][0]) is not None
        return False

    def public_apps(self) -> list[dict]:
        out = []
        for app in self.catalog:
            item = public_app(app)
            item["installed"] = self.available(app)
            run = self.running.get(app["id"])
            item["running"] = run is not None
            item["state"] = run.state if run else None
            out.append(item)
        return out

    def running_public(self) -> list[dict]:
        return [run.public() for run in self.running.values()]

    def input_mode(self, app_id: str) -> str:
        app = self.catalog.get(app_id)
        return app.get("input", "native") if app else "native"

    def keymap(self, app_id: str) -> dict:
        app = self.catalog.get(app_id)
        return dict(app.get("keymap", {})) if app else {}

    # --------------------------------------------------------------- commands

    def build_command(self, app: dict) -> tuple[list[str], dict[str, str]]:
        env: dict[str, str] = {"GLACE_APP": app["id"]}
        kind = app["type"]
        if kind == "web":
            path = browser.find_browser(prefer_chrome=app.get("drm", False))
            if not path:
                raise LaunchError("no-browser")
            profile = self.paths.web_profiles / app["id"]
            profile.mkdir(parents=True, exist_ok=True)
            browser.mark_clean_exit(profile)
            return browser.webapp_command(path, app, profile, self.paths.extension), env
        if kind == "flatpak":
            return ["flatpak", "run", app["flatpak"], *app.get("args", [])], env
        if kind == "native":
            return [*app["command"], *app.get("args", [])], env
        raise LaunchError("builtin")

    async def launch(self, app_id: str) -> dict:
        app = self.catalog.get(app_id)
        if not app:
            raise LaunchError("unknown-app")
        if app["type"] == "builtin":
            raise LaunchError("builtin")
        if not self.available(app):
            raise LaunchError("not-installed")
        if app_id in self.running:
            await self.resume(app_id)
            return self.running[app_id].public()

        argv, env = self.build_command(app)
        run = RunningApp(app_id)
        self.running[app_id] = run
        self._publish_running()
        self.bus.publish("launch", {"id": app_id, "state": "launching"})
        log.info("launching %s: %s", app_id, " ".join(argv))

        if self.dev:
            asyncio.create_task(self._dev_launch(run))
            return run.public()

        launch_dir = self.paths.runtime / "launch"
        launch_dir.mkdir(parents=True, exist_ok=True)
        pidfile = launch_dir / f"{app_id}.pid"
        spec = launch_dir / f"{app_id}.json"
        pidfile.unlink(missing_ok=True)
        atomic_write_json(spec, {"argv": argv, "env": env, "pidfile": str(pidfile),
                                 "cwd": os.path.expanduser("~")})
        await self.compositor.spawn(app_workspace(app_id), [str(self.paths.glace_run), str(spec)])
        pid = await wait_pidfile(pidfile, 5.0)
        if pid is None:
            self.running.pop(app_id, None)
            self._publish_running()
            self.bus.publish("launch", {"id": app_id, "state": "failed", "error": "spawn-failed"})
            raise LaunchError("spawn-failed")
        run.pid = pid
        run.watch = ProcessWatch(pid, lambda: self._on_exit(app_id, pid))
        run.timeout_task = asyncio.create_task(self._launch_timeout(run))
        return run.public()

    async def _dev_launch(self, run: RunningApp) -> None:
        await asyncio.sleep(1.4)
        if self.running.get(run.app_id) is not run:
            return
        run.state = "running"
        self._publish_running()
        self.bus.publish("launch", {"id": run.app_id, "state": "running"})
        if run.reveal:
            await self.compositor.focus_workspace(app_workspace(run.app_id))

    async def _launch_timeout(self, run: RunningApp) -> None:
        await asyncio.sleep(self.LAUNCH_TIMEOUT)
        if self.running.get(run.app_id) is run and run.state == "launching":
            log.warning("%s opened no window after %ss", run.app_id, self.LAUNCH_TIMEOUT)
            run.state = "running"
            run.reveal = False
            self._publish_running()
            self.bus.publish("launch", {"id": run.app_id, "state": "failed", "error": "no-window"})

    async def resume(self, app_id: str) -> None:
        run = self.running.get(app_id)
        if not run:
            await self.launch(app_id)
            return
        if run.state == "launching":
            run.reveal = True
            return
        if not run.windows and not self.dev:
            # Apps such as Steam keep running without a window: launching the
            # command again asks the existing instance to show itself.
            app = self.catalog.get(app_id)
            if app:
                run.state, run.reveal = "launching", True
                argv, env = self.build_command(app)
                spec = self.paths.runtime / "launch" / f"{app_id}-again.json"
                atomic_write_json(spec, {"argv": argv, "env": env, "pidfile": str(spec.with_suffix(".pid"))})
                await self.compositor.spawn(app_workspace(app_id), [str(self.paths.glace_run), str(spec)])
                self._publish_running()
                return
        await self.compositor.focus_workspace(app_workspace(app_id))

    async def cancel_launch(self, app_id: str) -> None:
        run = self.running.get(app_id)
        if run and run.state == "launching":
            run.reveal = False
            await self.close(app_id)

    async def home(self) -> None:
        await self.compositor.focus_workspace(HOME_WORKSPACE)

    async def cycle(self, step: int) -> None:
        """Jump to the previous/next running application (Guide + ←/→)."""
        ids = [i for i, r in self.running.items() if r.state == "running"]
        if not ids:
            return
        if self.current in ids:
            target = ids[(ids.index(self.current) + step) % len(ids)]
        else:
            target = ids[0] if step > 0 else ids[-1]
        await self.resume(target)

    async def close(self, app_id: str) -> None:
        run = self.running.get(app_id)
        if not run:
            return
        app = self.catalog.get(app_id) or {}
        log.info("closing %s", app_id)
        if self.dev or not run.pid:
            self._forget(app_id)
            return
        if app.get("type") == "flatpak":
            proc = await asyncio.create_subprocess_exec(
                "flatpak", "kill", app["flatpak"],
                stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL)
            await proc.wait()
        signal_tree(run.pid, signal.SIGTERM)
        asyncio.create_task(self._ensure_dead(run.pid))

    async def _ensure_dead(self, pid: int) -> None:
        await asyncio.sleep(6)
        if alive(pid):
            log.warning("pid %s ignored SIGTERM, killing", pid)
            signal_tree(pid, signal.SIGKILL)

    async def close_all(self) -> None:
        for app_id in list(self.running):
            await self.close(app_id)

    # ----------------------------------------------------------------- events

    def _forget(self, app_id: str) -> None:
        run = self.running.pop(app_id, None)
        if not run:
            return
        if run.watch:
            run.watch.cancel()
        if run.timeout_task:
            run.timeout_task.cancel()
        self._publish_running()
        if self.current == app_id:
            asyncio.create_task(self.home())

    def _on_exit(self, app_id: str, pid: int) -> None:
        run = self.running.get(app_id)
        if not run or run.pid != pid:
            return
        log.info("%s exited", app_id)
        if run.state == "launching" and run.reveal:
            self.bus.publish("launch", {"id": app_id, "state": "failed", "error": "exited"})
        self._forget(app_id)

    def owner(self, pid: int | None) -> str | None:
        if not pid:
            return None
        chain = set(ancestry(pid))
        if self.shell_pid and self.shell_pid in chain:
            return "shell"
        for app_id, run in self.running.items():
            if run.pid and run.pid in chain:
                return app_id
        return None

    async def _workspace_of(self, con_id: int) -> str | None:
        for ws, con in await self.compositor.windows():
            if con.get("id") == con_id:
                return ws
        return None

    async def _on_window(self, change: str, con: dict) -> None:
        con_id = con.get("id")
        if con_id is None:
            return
        if change == "new":
            owner = self.owner(con.get("pid"))
            if owner is None:
                return
            ws = await self._workspace_of(con_id)
            if owner == "shell":
                if ws != HOME_WORKSPACE:
                    await self.compositor.move_to_workspace(con_id, HOME_WORKSPACE)
                return
            run = self.running[owner]
            target = app_workspace(owner)
            if ws != target:
                await self.compositor.move_to_workspace(con_id, target)
            if run.windows:
                await self.compositor.make_popup(con_id)
            run.windows.add(con_id)
            if run.state == "launching":
                run.state = "running"
                if run.timeout_task:
                    run.timeout_task.cancel()
                self._publish_running()
                self.bus.publish("launch", {"id": owner, "state": "running"})
                if run.reveal:
                    await self.compositor.focus_workspace(target)
        elif change == "close":
            for app_id, run in list(self.running.items()):
                if con_id in run.windows:
                    run.windows.discard(con_id)
                    if not run.windows:
                        asyncio.create_task(self._maybe_leave(app_id, run))

    async def _maybe_leave(self, app_id: str, run: RunningApp) -> None:
        await asyncio.sleep(1.2)
        if self.running.get(app_id) is not run or run.windows:
            return
        if time.monotonic() - run.started < self.GRACE_AFTER_LAUNCH:
            # A splash screen closed before the main window: keep waiting.
            run.state = "launching"
            self._publish_running()
            return
        if self.current == app_id:
            await self.home()

    async def _on_workspace(self, name: str) -> None:
        if name == HOME_WORKSPACE:
            current = HOME
        else:
            current = workspace_app(name)
            if current is None:
                # Sway starts on workspace "1": bring the shell forward.
                await self.home()
                return
        if current == self.current:
            return
        self.current = current
        self.bus.publish("focus", {"current": current})
        for listener in self.focus_listeners:
            listener(current)

    def _publish_running(self) -> None:
        self.bus.publish("running", self.running_public())


class ShellManager:
    """Keeps the full-screen shell browser alive on the home workspace."""

    def __init__(self, apps: AppManager, compositor: Compositor, paths: Paths, url: str) -> None:
        self.apps = apps
        self.compositor = compositor
        self.paths = paths
        self.url = url
        self._task: asyncio.Task | None = None
        self._restart = asyncio.Event()

    def start(self) -> None:
        if self.compositor.available:
            self._task = asyncio.create_task(self._supervise(), name="shell")

    async def restart(self) -> None:
        pid = self.apps.shell_pid
        if pid:
            signal_tree(pid, signal.SIGTERM)

    def _kill_stale(self) -> None:
        """Close the shell window a previous (crashed) server left behind."""
        try:
            pid = int((self.paths.runtime / "launch" / "shell.pid").read_text().strip())
            with open(f"/proc/{pid}/cmdline", "rb") as fh:
                cmdline = fh.read()
        except (OSError, ValueError):
            return
        if b"--class=glace-shell" in cmdline:
            log.info("closing the shell left by a previous server (pid %d)", pid)
            signal_tree(pid, signal.SIGTERM)

    async def _supervise(self) -> None:
        self._kill_stale()
        delay = 1.0
        while True:
            started = time.monotonic()
            pid = await self._spawn()
            if pid:
                self.apps.shell_pid = pid
                exited = asyncio.Event()
                ProcessWatch(pid, exited.set)
                await exited.wait()
                self.apps.shell_pid = None
                log.warning("shell browser exited")
            if time.monotonic() - started > 60:
                delay = 1.0
            await asyncio.sleep(delay)
            delay = min(delay * 2, 15.0)

    async def _spawn(self) -> int | None:
        path = browser.find_browser()
        if not path:
            log.error("no Chromium found: install the 'chromium' package")
            return None
        profile = self.paths.state / "shell-profile"
        profile.mkdir(parents=True, exist_ok=True)
        browser.mark_clean_exit(profile)
        launch_dir = self.paths.runtime / "launch"
        launch_dir.mkdir(parents=True, exist_ok=True)
        pidfile = launch_dir / "shell.pid"
        spec = launch_dir / "shell.json"
        pidfile.unlink(missing_ok=True)
        atomic_write_json(spec, {"argv": browser.shell_command(path, self.url, profile),
                                 "env": {}, "pidfile": str(pidfile)})
        await self.compositor.spawn(HOME_WORKSPACE, [str(self.paths.glace_run), str(spec)])
        await self.compositor.focus_workspace(HOME_WORKSPACE)
        return await wait_pidfile(pidfile, 5.0)

