"""A tiny publish/subscribe bus used to push live updates to the shell."""

from __future__ import annotations

import asyncio
import logging
from typing import Any

log = logging.getLogger("glace.events")


class EventBus:
    def __init__(self) -> None:
        self._queues: set[asyncio.Queue] = set()

    def subscribe(self) -> asyncio.Queue:
        queue: asyncio.Queue = asyncio.Queue(maxsize=256)
        self._queues.add(queue)
        return queue

    def unsubscribe(self, queue: asyncio.Queue) -> None:
        self._queues.discard(queue)

    def publish(self, kind: str, data: Any = None) -> None:
        event = {"type": kind, "data": data}
        for queue in list(self._queues):
            try:
                queue.put_nowait(event)
            except asyncio.QueueFull:
                # A client that stopped reading must not stall everyone else.
                log.warning("dropping slow event subscriber")
                self._queues.discard(queue)

    @property
    def subscribers(self) -> int:
        return len(self._queues)
