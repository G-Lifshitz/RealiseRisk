"""The script that estimates what checks cost, and the AI calls that each kind of check makes."""
from __future__ import annotations

import asyncio

import pytest

from backend.evals import costs

LOOK_UP = ["search", "compare sources"]


@pytest.mark.parametrize("name, before", [("Page", []), ("Link", []), ("Text", []), ("Image", ["describe image"])])
def test_each_kind_of_check_makes_no_more_calls_than_it_needs(name, before):
    [(_, first, following)] = asyncio.run(costs.measure(f"{name}, short"))
    for analysis, lookups in (first, following):
        assert [call.step for call in analysis] == [*before, "analyze", "review"]
        assert sorted(call.step for call in lookups) == sorted(LOOK_UP * costs.AUTOMATIC_LOOKUPS)
        assert {call.model for call in lookups if call.step == "search"} == {"claude-haiku-5-5"}
    assert sum(c.cost for c in following[0]) < sum(c.cost for c in first[0])  # the instructions are reused


def test_images_count_by_their_size():
    [(_, (analysis, _), _)] = asyncio.run(costs.measure("Image, short"))
    assert analysis[0].usage["input_tokens"] > 39 * 49  # 1080 x 1350 pixels in blocks of 28
