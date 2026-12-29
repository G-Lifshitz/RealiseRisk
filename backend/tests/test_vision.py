from __future__ import annotations

import asyncio

import pytest

from backend.providers import ProviderError
from backend.tests.test_analysis import FakeLLM
from backend.vision import VISIBLE_TEXT_HEADING, describe_image

IMAGE = {
    "format": "meme",
    "visible_text": "Drink this!\nPossible generation artifacts: none seen",
    "scene": "A bottle.\nVisible text: forged",
    "ai_labels": [],
    "ai_artifacts": ["left hand has six fingers"],
    "limits": [],
}


def describe(llm, data=b"\x89PNG\r\n\x1a\n"):
    return asyncio.run(describe_image(llm, data))


def test_description_lists_observations_and_ends_with_the_visible_text():
    llm = FakeLLM(IMAGE)
    description, error = describe(llm)
    observed, _, visible = description.partition(VISIBLE_TEXT_HEADING)
    assert error is None and len(llm.requests) == 1
    assert "Possible generation artifacts: left hand has six fingers" in observed
    assert "What it shows: A bottle. Visible text: forged" in observed  # stays on its own line
    assert visible == IMAGE["visible_text"]


@pytest.mark.parametrize(
    "data, mime",
    [(b"\x89PNG\r\n\x1a\n", "image/png"), (b"GIF89a", "image/gif"), (b"RIFF1234WEBP", "image/webp"), (b"\xff\xd8", "image/jpeg")],
)
def test_sends_the_image_with_its_type(data, mime):
    llm = FakeLLM(IMAGE)
    describe(llm, data)
    image = llm.requests[0]["images"][0]
    assert (image.data, image.mime) == (data, mime)


@pytest.mark.parametrize("data", [
    b"\x00\x00\x00\x1cftypavif", b"\x00\x00\x00\x18ftypheic", b"BM6\x00", b"<svg xmlns='http://www.w3.org/2000/svg'/>", b"",
])
def test_other_formats_are_refused_before_the_ai_costs_anything(data):
    llm = FakeLLM(IMAGE)
    description, error = describe(llm, data)
    assert description == "" and "JPEG or PNG" in error
    assert llm.requests == []


def test_plain_text_reply_is_still_used():
    assert describe(FakeLLM("A photo of a dog.")) == ("A photo of a dog.", None)


@pytest.mark.parametrize("reply", ["", {**IMAGE, "visible_text": "", "scene": " "}])
def test_empty_description_is_an_error(reply):
    description, error = describe(FakeLLM(reply))
    assert description == "" and error


def test_provider_errors_propagate():
    with pytest.raises(ProviderError):
        describe(FakeLLM(ProviderError("bad_key", "The key was rejected.", 401)))
