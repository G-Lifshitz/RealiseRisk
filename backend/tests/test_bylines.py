"""Who wrote a text and when: only real bylines and page metadata count, and what we can't tell stays open."""
from __future__ import annotations

import asyncio
import json
import time

import httpx
import pytest

from backend import extract
from backend.bylines import in_page, in_text

ARTICLE = "The council voted on Tuesday to close the bridge for two years while it is repaired. " * 3


def page(head: str = "", body: str = "") -> str:
    return f"<html><head><title>Bridge</title>{head}</head><body>{body}<p>{ARTICLE}</p></body></html>"


def data(**fields) -> str:
    return f'<script type="application/ld+json">{json.dumps({"@type": "NewsArticle", **fields})}</script>'


@pytest.mark.parametrize("text, expected", [
    ("By Alex Rivera, 12 March 2026\n\nThe council voted.", (True, True)),
    ("Bridge to close\nBy Jane Doe and John Smith\nMarch 3 was the day.", (True, None)),
    ("BY JANE DOE | HEALTH REPORTER\nA study says.", (True, None)),
    ("Written by Ludwig van der Berg", (True, None)),
    ("מאת ישראל ישראלי\nהעירייה הודיעה.", (True, None)),
    ("Deaths rose, a rise caused by the new road.", (None, None)),
    ("Powered by wordpress", (None, None)),
    ("Powered by WordPress Themes", (None, None)),
    ("By The Numbers\nFive facts about tea.", (None, None)),
    ("By Monday Evening\nIt was over.", (None, None)),
    ("By Royal Decree, the king closed every school in the country.", (None, None)),
    ("By John Smith Street the road is closed.", (None, None)),
    ("The report was written by Jane Doe", (None, None)),
    ("On 12 March 2026 the bridge closed.", (None, None)),
])
def test_pasted_text(text, expected):
    assert in_text(text) == expected


@pytest.mark.parametrize("html, author", [
    (page('<meta name="author" content="Jane Doe">'), True),
    (page(data(author={"@type": "Person", "name": "Jane Doe"})), True),
    (page(data(author=[{"name": "Jane Doe"}])), True),
    (page(body='<div class="meta">By <a href="/jane">Jane Doe</a></div>'), True),
    (page(body='<a rel="author" href="/jane">Jane Doe</a>'), True),
    (page('<meta property="article:author" content="https://www.facebook.com/thenote">'), False),
    (page('<meta name="author" content="admin">'), False),
    (page(body="<p>It was a rise caused by the new road.</p>"), False),
    (page(body="<p>Powered by wordpress</p>"), False),
    (page(), False),
    (page(body='<div class="byline">The Note team</div>'), None),
    (page(body="<p>Photos by Jane Doe for the Note</p>"), None),
    (page(body='<script type="application/ld+json">{broken</script>'), False),
])
def test_author_of_a_page(html, author):
    assert in_page(html)[0] is author


@pytest.mark.parametrize("html, date", [
    (page('<meta property="article:published_time" content="2026-03-12T08:00:00Z">'), True),
    (page(data(datePublished="2026-03-12")), True),
    (page(body='<article><time datetime="2026-03-12">12 March</time></article>'), True),
    (page(body="<p>By Jane Doe, March 12, 2026</p>"), True),
    (page(body='<header><time datetime="2026-12-29">Today</time></header>'), None),
    (page(body="<p>Published on 12 March 2026</p>"), None),
    (page(body="<footer><time>2026</time></footer>"), False),
    (page(), False),
])
def test_date_of_a_page(html, date):
    assert in_page(html)[1] is date


@pytest.mark.parametrize("date, expected", [('<a href="https://x.com/a/1">March 12, 2026</a>', True), ("", None)])
def test_a_post_on_x_is_dated_by_its_embed_code(monkeypatch, date, expected):
    html = f'<blockquote><p>Tea cures flu. <a href="https://t.co/x">Read</a></p>&mdash; Jane {date}</blockquote>'
    client = httpx.AsyncClient
    answer = httpx.MockTransport(lambda request: httpx.Response(200, json={"html": html, "author_name": "Jane"}))
    monkeypatch.setattr(extract.httpx, "AsyncClient", lambda **_: client(transport=answer))
    found = asyncio.run(extract.fetch_and_extract("https://x.com/jane/status/1"))
    assert (found.byline_present, found.date_present) == (True, expected)


def test_long_lines_do_not_slow_the_search_down():
    started = time.monotonic()
    in_text("By " + "Aa Bb, " * 700)
    in_page(page(body=f"<p>By {'A van de ' * 9000}</p>" * 5))
    assert time.monotonic() - started < 2
