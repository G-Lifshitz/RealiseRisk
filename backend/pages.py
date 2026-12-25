"""Opens web pages found by a search, and picks the parts that matter for a claim."""
from __future__ import annotations

import asyncio
import math
import re
from collections import Counter
from dataclasses import dataclass, field
from typing import Any, Iterable, List, Optional, Set
from urllib.parse import urljoin, urlsplit

import httpx
import trafilatura
from bs4 import BeautifulSoup
from courlan import extract_domain

from .grounding import normalize
from .net import is_public_host
from .providers.http import SSL_CTX

MAX_PAGE_BYTES = 3_000_000
MAX_REDIRECTS = 5
TIMEOUT = httpx.Timeout(8.0, connect=5.0)
HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; source-checker/1.0)"}

transport: Optional[httpx.AsyncBaseTransport] = None  # tests put a mock here

_WORD = re.compile(r"\w+")
_WIKI_MARKS = re.compile(r"\[(?:edit(?: \| edit source)?|\d+|[a-z]|citation needed)\]")
_COMMON = frozenset(
    "a an and are as at be been but by can could did do does for from had has have he her his how i in into is it its "
    "may more most new no not of on one or our out over said says she so some such than that the their them there these "
    "they this to was we were what when which who will with would you your".split()
)


@dataclass
class Page:
    url: str
    title: str
    text: str
    date: Optional[str] = None
    html: str = field(default="", repr=False)


def is_wikipedia(url: str) -> bool:
    return site_of(url) == "wikipedia.org"


def site_of(url: str) -> str:
    """bbc.co.uk for https://www.bbc.co.uk/news. Pages with the same site count as one source."""
    try:
        host = (urlsplit(url).hostname or "").lower().rstrip(".")
    except ValueError:
        return ""
    return (extract_domain(url) or host).removeprefix("www.")


async def _download(url: str) -> Optional[httpx.Response]:
    """Fetch a public web page. Every redirect is checked, so a page can't lead into a private network."""
    async with httpx.AsyncClient(
        timeout=TIMEOUT, verify=SSL_CTX, headers={**HEADERS, "Accept": "text/html"}, transport=transport, follow_redirects=False
    ) as http:
        for _ in range(MAX_REDIRECTS + 1):
            parts = urlsplit(url)
            if parts.scheme not in ("http", "https") or not parts.hostname:
                return None
            if not await is_public_host(parts.hostname, parts.port or (443 if parts.scheme == "https" else 80)):
                return None
            async with http.stream("GET", url) as response:
                if response.is_redirect:
                    url = urljoin(url, response.headers.get("location", ""))
                    continue
                if response.status_code != 200 or "html" not in response.headers.get("content-type", ""):
                    return None
                body = b""
                async for chunk in response.aiter_bytes():
                    body += chunk
                    if len(body) > MAX_PAGE_BYTES:
                        return None
                headers = {"content-type": response.headers["content-type"]}
                return httpx.Response(200, content=body, headers=headers, request=httpx.Request("GET", url))
    return None


def _extract(html: str) -> Any:
    return trafilatura.bare_extraction(html, include_comments=False, include_tables=True, with_metadata=True)


async def read_page(url: str) -> Optional[Page]:
    """The readable text of a page, or None if it can't be opened."""
    try:
        response = await _download(url)
        found = await asyncio.to_thread(_extract, response.text) if response else None
    except Exception:
        return None  # one broken page should not stop a check
    text = ((found or {}).get("text") or "").strip()
    if len(text) < 100:
        return None
    address = str(response.url)
    title, published = (found.get("title") or site_of(address))[:200], found.get("date")
    if is_wikipedia(address):  # its date is when the article was started, years before most of the text
        text, title, published = _WIKI_MARKS.sub("", text), title.removesuffix(" - Wikipedia"), None
    return Page(url=address, title=title, text=text, date=published, html=response.text)


def cited_links(page: Page, terms: Set[str], limit: int) -> List[str]:
    """The original sources behind the parts of a Wikipedia article that say most about `terms`."""
    soup = BeautifulSoup(page.html, "html.parser")
    paragraphs = [p for p in soup.find_all("p") if p.find("sup", class_="reference")]
    ranked = sorted(paragraphs, key=lambda p: -len(terms & _stems(p.get_text())))
    links: List[str] = []
    for paragraph in ranked[:3]:
        for mark in paragraph.select("sup.reference a[href*='#cite_note']"):
            note = soup.find(id=mark["href"].split("#", 1)[1])
            for link in note.select("a.external[href^=http]") if note else []:
                if "archive.org" not in link["href"]:
                    links.append(link["href"])
                    break
    return list(dict.fromkeys(links))[:limit]


def key_terms(texts: Iterable[str]) -> Set[str]:
    """The words worth looking for, cut to a rough stem so that "cures" matches "cured"."""
    words = _WORD.findall(normalize(" ".join(texts)))
    return {_stem(w) for w in words if w not in _COMMON and (len(w) > 2 or w.isdigit())}


def _stems(text: str) -> Set[str]:
    return {_stem(w) for w in _WORD.findall(normalize(text))}


def _stem(word: str) -> str:
    return word if word.isdigit() or len(word) < 6 else word[: max(5, len(word) - 3)]


def excerpt(text: str, terms: Set[str], limit: int) -> str:
    """The paragraphs that say most about `terms`, in their original order. Empty when the text is about something else."""
    paragraphs = [p.strip() for p in text.split("\n") if len(p.strip()) > 30 and "||" not in p]
    found = [terms & _stems(p) for p in paragraphs]
    if len(set().union(*found) if found else ()) < max(2, math.ceil(len(terms) * 0.4)):
        return ""
    spread = Counter(term for present in found for term in present)
    # Words that are rare on this page say more than its general subject. Long paragraphs are not better.
    scores = [
        sum(math.log(1 + len(paragraphs) / spread[t]) for t in present) / (1 + len(p) / 1500)
        for p, present in zip(paragraphs, found)
    ]
    chosen: List[int] = []
    room = limit
    for i in sorted(range(len(paragraphs)), key=lambda i: -scores[i]):
        if not found[i] or room < 200:
            break
        paragraphs[i] = paragraphs[i][:room]
        room -= len(paragraphs[i])
        chosen.append(i)
    parts = []
    for i in sorted(chosen):
        if parts and i - 1 not in chosen:
            parts.append("[...]")
        parts.append(paragraphs[i])
    return "\n".join(parts)
