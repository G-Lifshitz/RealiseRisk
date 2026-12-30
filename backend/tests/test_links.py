"""Reading the text behind a link."""
from __future__ import annotations

import gzip
import ipaddress

import httpx
import pytest
from fastapi.testclient import TestClient

from backend import app as app_module
from backend import extract, pages, video
from backend.models import AnalyzeResponse

URL = "https://news.example/story"
STORY = "The city council voted on Tuesday to close the old bridge for repairs that will take about two years. "
PAGE = f"<html><head><title>Bridge to close</title></head><body><article><p>{STORY * 4}</p></article></body></html>"
# What a page looks like when it is still compressed but read as text.
GARBAGE = gzip.compress(PAGE.encode() * 50).decode("utf-8", errors="replace") * 20


@pytest.fixture
def site(monkeypatch):
    """Stands in for the internet: answers every address with the reply set for it."""
    replies, requests = {}, []

    def handle(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return replies[str(request.url)]

    async def addresses(host, port):
        return [ipaddress.ip_address("192.168.1.1" if host == "router.example" else "93.184.215.14")]

    monkeypatch.setattr(pages, "transport", httpx.MockTransport(handle))
    monkeypatch.setattr(pages, "find_addresses", addresses)
    replies[URL] = httpx.Response(200, html=PAGE)
    return replies, requests


@pytest.fixture
def analyzed(monkeypatch, analysis):
    calls = []

    async def fake(**kwargs):
        calls.append(kwargs)
        return AnalyzeResponse.model_validate(analysis)

    monkeypatch.setattr(app_module, "analyze_with_llm", fake)
    return calls


def test_page_gives_the_text_without_ai(client, site, analyzed):
    body = client.post("/page", json={"url": URL}).json()
    assert body["title"] == "Bridge to close"
    assert STORY.strip() in body["text"]
    assert analyzed == []


def test_a_link_is_opened_once_for_the_text_and_the_analysis(client, site, analyzed):
    text = client.post("/page", json={"url": URL}).json()["text"]
    assert client.post("/analyze/url", json={"url": URL}).status_code == 200
    assert analyzed[0]["content"] == text
    assert len(site[1]) == 1


def test_only_compression_that_can_be_unpacked_is_asked_for(client, site):
    client.post("/page", json={"url": URL})
    asked = {name.strip() for name in site[1][0].headers["accept-encoding"].split(",")}
    assert asked <= set(httpx._decoders.SUPPORTED_DECODERS)


@pytest.mark.parametrize("reply, message", [
    (httpx.Response(200, html=GARBAGE), "could not be read"),
    (httpx.Response(200, html="<html><body><p>Hi</p></body></html>"), "too little text"),
    (httpx.Response(200, content=b"%PDF-1.7", headers={"content-type": "application/pdf"}), "opens a file"),
    (httpx.Response(403), "HTTP 403"),
])
def test_unreadable_pages_never_reach_the_ai(client, site, analyzed, reply, message):
    site[0][URL] = reply
    for path in ("/page", "/analyze/url"):
        r = client.post(path, json={"url": URL})
        assert r.status_code == 422
        assert r.json()["error"]["code"] == "extraction_failed"
        assert message in r.json()["error"]["message"]
    assert analyzed == []


def test_other_languages_are_readable():
    assert extract.is_readable("מועצת העיר הצביעה ביום שלישי. 市议会周二投票。\n" * 50)
    assert not extract.is_readable(GARBAGE)


def test_page_from_the_browser_is_used_instead_of_opening_the_link(client, site, analyzed):
    html = PAGE.replace("city council", "members-only council")
    for path in ("/page", "/analyze/url"):
        assert client.post(path, json={"url": URL, "html": html}).status_code == 200
    assert "members-only council" in analyzed[0]["content"]
    assert site[1] == []


def test_link_is_opened_if_the_page_from_the_browser_has_no_text(client, site):
    r = client.post("/page", json={"url": URL, "html": "<html><body></body></html>"})
    assert STORY.strip() in r.json()["text"]


@pytest.mark.parametrize("url", ["https://www.reddit.com/r/a/1", "https://www.youtube.com/watch?v=abc"])
def test_without_videos_only_the_page_is_read(client, site, analyzed, monkeypatch, url):
    async def must_not_run(*args, **kwargs):
        raise AssertionError("yt-dlp was started")

    monkeypatch.setattr(video.asyncio, "create_subprocess_exec", must_not_run)
    site[0][url] = httpx.Response(200, html=PAGE)
    link = {"url": url, "video": False}
    assert STORY.strip() in client.post("/page", json=link).json()["text"]
    assert client.post("/analyze/url", json=link).status_code == 200
    assert STORY.strip() in analyzed[0]["content"]
    assert "not transcribed" in analyzed[0]["metadata"]["note"]
    assert analyzed[0]["source_type"] != "video_transcript"


def test_videos_have_no_text_yet(client, site):
    assert client.post("/page", json={"url": "https://www.youtube.com/watch?v=abc"}).json() == {"title": None, "text": None}
    assert site[1] == []


INSIDE = "http://router.example/admin"
JUMP = "https://news.example/jump"


def test_the_network_cannot_reach_private_addresses(client, site):
    site[0][INSIDE] = httpx.Response(200, html=PAGE)
    site[0][JUMP] = httpx.Response(302, headers={"location": INSIDE})
    other = TestClient(app_module.app, client=("203.0.113.9", 50000))
    assert other.post("/page", json={"url": URL}).status_code == 200
    for url in (INSIDE, JUMP):
        r = other.post("/page", json={"url": url})
        assert r.status_code == 422
        assert "private network" in r.json()["error"]["message"]
    assert INSIDE not in [str(request.url) for request in site[1]]


def test_only_a_private_address_you_typed_yourself_is_opened(client, site):
    site[0][INSIDE] = httpx.Response(302, headers={"location": "/admin/home"})
    site[0]["http://router.example/admin/home"] = httpx.Response(200, html=PAGE)
    site[0][JUMP] = httpx.Response(302, headers={"location": INSIDE})
    r = client.post("/page", json={"url": JUMP})
    assert "private network" in r.json()["error"]["message"]
    assert [str(request.url) for request in site[1]] == [JUMP]
    assert client.post("/page", json={"url": INSIDE}).status_code == 200  # your own computer, your own router


def test_a_page_without_end_is_not_read_to_the_end(client, site):
    read = []

    async def endless():
        while True:
            read.append(1)
            yield b"<p>more</p>" * 100_000

    site[0][URL] = httpx.Response(200, headers={"content-type": "text/html"}, content=endless())
    r = client.post("/page", json={"url": URL})
    assert "too large" in r.json()["error"]["message"]
    assert len(read) == 5


def test_a_site_that_refuses_browsers_is_asked_again_plainly(client, site):
    def picky(request):
        site[1].append(request)
        return httpx.Response(403) if "Chrome" in request.headers["user-agent"] else httpx.Response(200, html=PAGE)

    pages.transport.handler = picky
    assert STORY.strip() in client.post("/page", json={"url": URL}).json()["text"]
    assert len(site[1]) == 2


def test_failed_pages_are_tried_again(client, site):
    site[0][URL] = httpx.Response(503)
    assert client.post("/page", json={"url": URL}).status_code == 422
    site[0][URL] = httpx.Response(200, html=PAGE)
    assert client.post("/page", json={"url": URL}).status_code == 200


def test_the_same_article_is_analyzed_once_however_its_html_changes(client, site, analyzed):
    def check(html, url=URL):
        return client.post("/analyze/url", json={"url": url, "html": html}).status_code

    assert check(PAGE) == check(PAGE.replace("<body>", '<body data-visit="2"><!-- ad -->')) == 200
    assert len(analyzed) == 1
    # Everything that can change the answer still leads to a new one.
    check(PAGE.replace("two years", "six years"))
    check(PAGE.replace("<head>", '<head><meta name="author" content="Ann Lee">'))
    check(PAGE.replace("Bridge to close", "Bridge closes"))
    check(PAGE, "https://other.example/story")
    assert len(analyzed) == 5


PNG = b"\x89PNG\r\n\x1a\n" + b"pixels"
PICTURE = "https://images.example/a.png"


def test_an_image_on_another_site_is_fetched_for_the_extension(client, site):
    site[0][PICTURE] = httpx.Response(200, content=PNG, headers={"content-type": "image/png"})
    r = client.post("/image", json={"url": PICTURE})
    assert (r.status_code, r.content, r.headers["content-type"]) == (200, PNG, "image/png")
    assert r.headers["content-disposition"] == "attachment"


@pytest.mark.parametrize("url, reply", [
    (PICTURE, httpx.Response(200, html=PAGE)),
    (PICTURE, httpx.Response(404)),
    (PICTURE, httpx.Response(302, headers={"location": INSIDE})),
    (PICTURE, httpx.Response(302)),  # a redirect to nowhere
    (INSIDE, httpx.Response(200, content=PNG, headers={"content-type": "image/png"})),  # no page may lead us there
    ("file:///etc/passwd", None),
])
def test_only_public_images_are_fetched(client, site, url, reply):
    site[0][url] = reply
    r = client.post("/image", json={"url": url})
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "image_failed"
    assert INSIDE not in [str(request.url) for request in site[1]]
