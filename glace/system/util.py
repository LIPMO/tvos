"""Subprocess helpers shared by the system modules."""

from __future__ import annotations

import asyncio
import logging
import shutil
from dataclasses import dataclass
from typing import AsyncIterator

log = logging.getLogger("glace.system")


@dataclass
class Result:
    code: int
    out: str
    err: str

    @property
    def ok(self) -> bool:
        return self.code == 0


async def run(*argv: str, timeout: float = 30.0, stdin: str | None = None,
              env: dict[str, str] | None = None) -> Result:
    try:
        proc = await asyncio.create_subprocess_exec(
            *argv,
            stdin=asyncio.subprocess.PIPE if stdin is not None else asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE, env=env)
    except FileNotFoundError:
        return Result(127, "", f"{argv[0]}: command not found")
    except PermissionError as exc:
        return Result(126, "", str(exc))
    try:
        out, err = await asyncio.wait_for(
            proc.communicate(stdin.encode() if stdin is not None else None), timeout)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.wait()
        log.warning("timeout: %s", " ".join(argv))
        return Result(124, "", "timeout")
    return Result(proc.returncode or 0, out.decode(errors="replace"), err.decode(errors="replace"))


async def stream(*argv: str, env: dict[str, str] | None = None) -> AsyncIterator[str | int]:
    """Yield output lines (stdout and stderr merged, ``\\r`` treated as newline),
    then the exit code as the last item."""
    try:
        proc = await asyncio.create_subprocess_exec(
            *argv, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT, env=env)
    except FileNotFoundError:
        yield f"{argv[0]}: command not found"
        yield 127
        return
    assert proc.stdout is not None
    buf = b""
    while True:
        chunk = await proc.stdout.read(1024)
        if not chunk:
            break
        buf += chunk.replace(b"\r", b"\n")
        *lines, buf = buf.split(b"\n")
        for line in lines:
            text = line.decode(errors="replace").strip()
            if text:
                yield text
    if buf.strip():
        yield buf.decode(errors="replace").strip()
    yield await proc.wait()


def have(cmd: str) -> bool:
    return shutil.which(cmd) is not None
