"""Work that several requests can wait for together, so the same check is paid for once."""
from __future__ import annotations

import asyncio
from typing import Any, Awaitable, Callable, Dict, Optional


class _Work:
    def __init__(self, work: Callable[[], Awaitable[Any]]) -> None:
        self.task = asyncio.ensure_future(work())
        self.waiting = 0
        self.has_payer = True  # the request that started it is still there to say what it cost


class SharedWork:
    """
    Runs each piece of work once at a time. It goes on as long as anybody waits for it, whoever asked first, and is
    cancelled when the last one is gone.
    """

    def __init__(self) -> None:
        self._running: Dict[str, _Work] = {}

    async def run(self, key: str, work: Callable[[], Awaitable[Any]], saved: Callable[[], Optional[Any]]) -> Any:
        """
        `saved()` is the answer kept from earlier, or None. Whoever starts the work gets its answer, or its error. The
        others get what it saved. If it saved nothing they start again, because it may have failed for a reason of
        its own, such as a wrong key.
        """
        while (answer := saved()) is None:
            current = self._running.get(key)
            is_first = current is None
            if current is None:
                current = self._running[key] = _Work(work)
            await self._wait(key, current, is_first)
            if is_first:
                return current.task.result()
            if not current.has_payer and not current.task.exception() and saved() is not None:
                current.has_payer = True
                return current.task.result()  # the one who started it left, so this is the one to hear what it cost
        return answer

    async def _wait(self, key: str, current: _Work, is_first: bool) -> None:
        current.waiting += 1
        try:
            await asyncio.wait({current.task})  # being cancelled here doesn't cancel the task
        except asyncio.CancelledError:
            if is_first:
                current.has_payer = False
            raise
        finally:
            current.waiting -= 1
            if not current.waiting:
                current.task.cancel()  # does nothing when it is done
            if (not current.waiting or current.task.done()) and self._running.get(key) is current:
                del self._running[key]
