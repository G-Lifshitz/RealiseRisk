"""Several requests for the same check: paid once, and stopped only when nobody waits for it any more."""
from __future__ import annotations

import asyncio

import pytest

from backend.shared import SharedWork


class Check:
    """A check that takes until `finish` is set, and saves its answer."""

    def __init__(self, error: Exception | None = None) -> None:
        self.shared = SharedWork()
        self.finish = asyncio.Event()
        self.error = error
        self.saved = None
        self.started = self.dropped = 0

    async def work(self):
        self.started += 1
        try:
            await self.finish.wait()
        except asyncio.CancelledError:
            self.dropped += 1
            raise
        if self.error and self.started == 1:
            raise self.error
        self.saved = "saved"
        return f"paid {self.started}"

    async def ask(self):
        asked = asyncio.ensure_future(self.shared.run("key", self.work, lambda: self.saved))
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        return asked


async def leave(asked):
    asked.cancel()
    with pytest.raises(asyncio.CancelledError):
        await asked


def test_the_second_one_gets_what_the_first_one_paid_for():
    async def run():
        check = Check()
        asked = [await check.ask(), await check.ask()]
        check.finish.set()
        assert await asyncio.gather(*asked) == ["paid 1", "saved"]
        assert await (await check.ask()) == "saved"

    asyncio.run(run())


def test_it_goes_on_while_somebody_waits():
    async def run():
        check = Check()
        first, second, third = [await check.ask() for _ in range(3)]
        await leave(first)
        assert check.dropped == 0
        check.finish.set()
        # The second one hears what it cost, because the one who started it can't.
        assert await asyncio.gather(second, third) == ["paid 1", "saved"]
        assert check.started == 1

    asyncio.run(run())


def test_it_stops_when_the_last_one_leaves_and_can_be_started_again():
    async def run():
        check = Check()
        first, second = await check.ask(), await check.ask()
        await leave(first)
        await leave(second)
        again = await check.ask()
        assert (check.dropped, check.started) == (1, 2)
        check.finish.set()
        assert await again == "paid 2"

    asyncio.run(run())


def test_a_failure_belongs_to_the_one_who_started_it():
    async def run():
        check = Check(error=ValueError("wrong key"))
        first, second = await check.ask(), await check.ask()
        check.finish.set()
        with pytest.raises(ValueError):
            await first
        assert await second == "paid 2"

    asyncio.run(run())
