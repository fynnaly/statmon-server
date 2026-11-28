"""In-memory async pub/sub event bus for real-time WebSocket broadcasting."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any


class EventBus:
    """Broadcasts structured domain events to active async subscribers."""

    def __init__(self, max_queue_size: int = 256) -> None:
        if max_queue_size < 1:
            raise ValueError("max_queue_size must be >= 1")
        self._max_queue_size = max_queue_size
        self._subscribers: set[asyncio.Queue[dict[str, Any]]] = set()

    @property
    def subscriber_count(self) -> int:
        """Return the number of currently connected subscribers."""
        return len(self._subscribers)

    @asynccontextmanager
    async def subscribe(self) -> AsyncIterator[asyncio.Queue[dict[str, Any]]]:
        """Register a bounded queue for the caller and clean it up on exit."""
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=self._max_queue_size)
        self._subscribers.add(queue)
        try:
            yield queue
        finally:
            self._subscribers.discard(queue)

    async def publish(self, event_type: str, **payload: Any) -> dict[str, Any]:
        """Publish an event to all subscribers without blocking on slow consumers."""
        if not event_type or not event_type.strip():
            raise ValueError("event_type must be a non-empty string")

        event: dict[str, Any] = {"e": event_type.strip(), **payload}
        for queue in list(self._subscribers):
            if queue.full():
                # Drop oldest buffered event so slow WS clients cannot stall producers.
                try:
                    queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                queue.put_nowait(event)
            except asyncio.QueueFull:
                pass
        return event


event_bus = EventBus()
