"""Helpers to follow processes we did not fork ourselves (sway spawns apps)."""

from __future__ import annotations

import asyncio
import logging
import os
from pathlib import Path
from typing import Callable

log = logging.getLogger("glace.procs")


def parent_pid(pid: int) -> int | None:
    try:
        stat = Path(f"/proc/{pid}/stat").read_text()
    except OSError:
        return None
    # The command name may contain spaces and parentheses: parse after the last ')'.
    fields = stat[stat.rfind(")") + 2:].split()
    try:
        return int(fields[1])
    except (IndexError, ValueError):
        return None


def ancestry(pid: int, limit: int = 64) -> list[int]:
    """``pid`` followed by its parents, up to (excluding) init."""
    chain = []
    while pid and pid > 1 and len(chain) < limit:
        chain.append(pid)
        nxt = parent_pid(pid)
        if nxt is None or nxt == pid:
            break
        pid = nxt
    return chain


def alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


class ProcessWatch:
    """Call ``callback`` once when ``pid`` exits, using a pidfd when possible."""

    def __init__(self, pid: int, callback: Callable[[], None]) -> None:
        self.pid = pid
        self._callback = callback
        self._fired = False
        self._fd: int | None = None
        self._task: asyncio.Task | None = None
        loop = asyncio.get_running_loop()
        try:
            self._fd = os.pidfd_open(pid)
            loop.add_reader(self._fd, self._fire)
        except ProcessLookupError:
            loop.call_soon(self._fire)
        except (OSError, AttributeError):
            self._task = asyncio.create_task(self._poll())

    async def _poll(self) -> None:
        while alive(self.pid):
            await asyncio.sleep(1.0)
        self._fire()

    def _fire(self) -> None:
        if self._fired:
            return
        self._fired = True
        self.cancel()
        try:
            self._callback()
        except Exception:
            log.exception("process exit callback failed")

    def cancel(self) -> None:
        if self._fd is not None:
            try:
                asyncio.get_running_loop().remove_reader(self._fd)
            except RuntimeError:
                pass
            os.close(self._fd)
            self._fd = None
        if self._task and self._task is not asyncio.current_task():
            self._task.cancel()


async def wait_pidfile(path: Path, timeout: float) -> int | None:
    deadline = asyncio.get_running_loop().time() + timeout
    while asyncio.get_running_loop().time() < deadline:
        try:
            text = path.read_text().strip()
            if text:
                return int(text)
        except (OSError, ValueError):
            pass
        await asyncio.sleep(0.05)
    return None


def signal_tree(pid: int, sig: int) -> None:
    """Signal the process group led by ``pid`` (glace-run makes it a leader)."""
    try:
        os.killpg(pid, sig)
        return
    except (ProcessLookupError, PermissionError):
        pass
    try:
        os.kill(pid, sig)
    except (ProcessLookupError, PermissionError):
        pass
