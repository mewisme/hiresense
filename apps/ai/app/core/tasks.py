"""Owner tasks for work that must outlive the request that started it.

A request may time out or disconnect while a model, PDF or encode thread is still
running. That thread keeps using slots and buffers, so the task awaiting it is
owned here and is only ever drained, never cancelled: `aclose` waits for the real
work to finish.
"""

import asyncio
import threading
from collections.abc import Coroutine
from typing import Any


class OwnedTasks:
    def __init__(self) -> None:
        self._tasks: set[asyncio.Task[Any]] = set()
        self._events: dict[asyncio.Task[Any], threading.Event] = {}
        self._closing = False

    @property
    def closing(self) -> bool:
        return self._closing

    def start[T](
        self,
        coro: Coroutine[Any, Any, T],
        *,
        cancel_event: threading.Event | None = None,
    ) -> asyncio.Task[T]:
        """Own `coro`. `cancel_event`, when given, is set if a waiter gives up."""
        if self._closing:
            coro.close()
            raise RuntimeError("The service is closing and accepts no new work")
        task = asyncio.create_task(coro)
        self._tasks.add(task)
        if cancel_event is not None:
            self._events[task] = cancel_event
        task.add_done_callback(self._finished)
        return task

    def _finished(self, task: asyncio.Task[Any]) -> None:
        self._tasks.discard(task)
        self._events.pop(task, None)
        # A waiter that gave up never reads the outcome.
        if not task.cancelled():
            task.exception()

    async def wait[T](
        self, task: asyncio.Task[T], *, deadline: float | None = None
    ) -> T:
        """Result of an owned task. `deadline` is an event-loop time bounding this
        waiter only; the owner keeps running and `TimeoutError` is raised."""
        event = self._events.get(task)
        timeout = (
            None
            if deadline is None
            else max(deadline - asyncio.get_running_loop().time(), 0)
        )
        try:
            done, _ = await asyncio.wait({task}, timeout=timeout)
        except BaseException:
            if event is not None:
                event.set()
            raise
        if not done:
            if event is not None:
                event.set()
            raise TimeoutError
        return task.result()

    async def aclose(self) -> None:
        """Stop admitting work, ask running work to stop, wait for it to finish."""
        self._closing = True
        for event in tuple(self._events.values()):
            event.set()
        while self._tasks:
            await asyncio.wait(tuple(self._tasks))
