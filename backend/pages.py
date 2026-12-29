"""Opens web pages found by a search, and picks the parts that matter for a claim."""
from __future__ import annotations

import asyncio
import math
import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple
from urllib.parse import urljoin, urlsplit

import httpx
import trafilatura
from bs4 import BeautifulSoup
from courlan import extract_domain

from .cache import LRUCache
from .grounding import WORD_CHAR, normalize
from .net import find_addresses, is_public
from .providers.http import SSL_CTX

MAX_PAGE_BYTES = 3_000_000
MAX_REDIRECTS = 5
MAX_SECONDS = 30  # for all of it, so a slow drip can't keep us waiting
TIMEOUT = httpx.Timeout(8.0, connect=5.0)
HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; source-checker/1.0)", "Accept": "text/html"}
MAX_IMAGE_BYTES = 20_000_000
IMAGE_HEADERS = {**HEADERS, "Accept": "image/jpeg,image/png,image/webp,image/gif,image/*;q=0.8"}

transport: Optional[httpx.AsyncBaseTransport] = None  # tests put a mock here
_articles = LRUCache(max_items=16)  # claims in one text often lead to the same Wikipedia article

PASSAGE_CHARS = 450

_WORD = re.compile(f"{WORD_CHAR}+")
_SENTENCE = re.compile(r".+?(?:[.!?\u3002][\"'\u201d\u2019)]*(?:\s+|$)|$)", re.S)
_WIKI_MARKS = re.compile(r"\[(?:edit(?: \| edit source)?|\d+|[a-z]|citation needed)\]")
_WIKI_REFERENCES = re.compile(r"^- (?:\u2191|\d+ \d).*$", re.M)  # the list at the end of an article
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


class PrivateAddress(Exception):
    """The link leads into a private network, or to no website at all."""


class TooLarge(Exception):
    """There is more behind the link than we are willing to read."""


async def download(
    url: str, *, kinds: Tuple[str, ...] = ("html",), headers: Dict[str, str] = HEADERS, max_bytes: int = MAX_PAGE_BYTES,
    timeout: httpx.Timeout = TIMEOUT, may_be_private: bool = False,
) -> httpx.Response:
    """
    Open a link that someone else may have written. The body is only read when that works and the content type
    has one of `kinds` in it, and never more of it than `max_bytes`.
    Every address on the way is checked, so a redirect can't lead into a private network. `may_be_private` is for links
    that somebody on this computer typed: a private one is opened, but a public one still can't lead to one.
    """
    async with asyncio.timeout(MAX_SECONDS), httpx.AsyncClient(
        timeout=timeout, verify=SSL_CTX, headers=headers, transport=transport, follow_redirects=False
    ) as http:
        for step in range(MAX_REDIRECTS + 1):
            parts = urlsplit(url)
            if parts.scheme not in ("http", "https") or not parts.hostname:
                raise httpx.UnsupportedProtocol("Not a web address")
            addresses = await find_addresses(parts.hostname, parts.port or (443 if parts.scheme == "https" else 80))
            is_private = bool(addresses) and not all(map(is_public, addresses))
            if step == 0:
                may_be_private = may_be_private and is_private
            if not addresses or (is_private and not may_be_private):
                raise PrivateAddress
            async with http.stream("GET", url) as response:
                if response.has_redirect_location:
                    url = urljoin(url, response.headers["location"])
                    continue
                kind = response.headers.get("content-type") or "text/html"
                body = b""
                if response.is_success and any(name in kind.lower() for name in kinds):
                    async for chunk in response.aiter_bytes():
                        body += chunk
                        if len(body) > max_bytes:
                            raise TooLarge
                return httpx.Response(
                    response.status_code, content=body, headers={"content-type": kind}, request=httpx.Request("GET", url)
                )
    raise httpx.TooManyRedirects("Too many redirects")


def _extract(html: str) -> Any:
    # Only dates the page states clearly. A guess, such as the date in a footer, is worse than none.
    dates = {"extensive_search": False, "original_date": True, "max_date": date.today().isoformat()}
    return trafilatura.bare_extraction(html, include_comments=False, with_metadata=True, date_extraction_params=dates)


async def read_page(url: str) -> Optional[Page]:
    """The readable text of a page, or None if it can't be opened."""
    saved = _articles.get(url)
    if saved:
        return saved
    try:
        response = await download(url)
        found = await asyncio.to_thread(_extract, response.text) if response.content else None
    except Exception:
        return None  # one broken page should not stop a check
    text = ((found or {}).get("text") or "").strip()
    if len(text) < 100:
        return None
    address = str(response.url)
    title, published = (found.get("title") or site_of(address))[:200], found.get("date")
    if is_wikipedia(address):  # its date is when the article was started, years before most of the text
        text, title, published = _WIKI_REFERENCES.sub("", _WIKI_MARKS.sub("", text)), title.removesuffix(" - Wikipedia"), None
    page = Page(url=address, title=title, text=text, date=published, html=response.text)
    if is_wikipedia(address):
        _articles.set(url, page)
    return page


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
    """The words worth looking for, cut to a rough stem so that "treatments" matches "treated"."""
    words = _WORD.findall(normalize(" ".join(texts)))
    return {_stem(w) for w in words if w not in _COMMON and (len(w) > 2 or w.isdigit())}


def _stems(text: str) -> Set[str]:
    return {_stem(w) for w in _WORD.findall(normalize(text))}


def _stem(word: str) -> str:
    if word.isdigit() or len(word) < 4:
        return word
    word = word.removesuffix("s")
    return word if len(word) < 6 else word[: max(5, len(word) - 3)]


def coverage(text: str, subject: str) -> float:
    """How much of the key terms of `subject` a page has, from 0 to 1."""
    terms = key_terms([subject])
    return len(terms & _stems(text)) / len(terms) if terms else 0.0


def is_about(text: str, subjects: Iterable[str]) -> bool:
    """Whether a page has at least half of the key terms of one subject, such as a search query."""
    words = _stems(text)
    wanted = [key_terms([subject]) for subject in subjects]
    return any(terms and len(terms & words) >= max(2, len(terms) / 2) for terms in wanted)


def _passages(text: str) -> List[Tuple[int, str]]:
    """The text in pieces of a few sentences, each with the number of its paragraph."""
    pieces: List[Tuple[int, str]] = []
    for number, paragraph in enumerate(text.split("\n")):
        if len(paragraph.strip()) <= 30 or "||" in paragraph:
            continue
        piece = ""
        for sentence in _SENTENCE.findall(paragraph.strip()):
            if piece and len(piece) + len(sentence) > PASSAGE_CHARS:
                pieces.append((number, piece))
                piece = ""
            piece += sentence
        pieces.append((number, piece))
    return pieces


def excerpt(text: str, terms: Set[str], limit: int) -> str:
    """The passages that say most about `terms`, in their original order. Gaps are marked with [...]."""
    pieces = _passages(text)
    found = [terms & _stems(piece) for _, piece in pieces]
    spread = Counter(term for present in found for term in present)
    # Words that are rare on this page say more than its general subject.
    scores = [sum(math.log(1 + len(pieces) / spread[t]) for t in present) for present in found]
    chosen: List[int] = []
    room = limit
    for i in sorted(range(len(pieces)), key=lambda i: -scores[i]):
        if found[i] and len(pieces[i][1]) <= room:
            room -= len(pieces[i][1])
            chosen.append(i)
    result = ""
    last = None
    for i in sorted(chosen):
        if last is not None and i - last > 1:
            result += "\n[...]\n"
        elif last is not None and pieces[last][0] != pieces[i][0]:
            result += "\n"
        result += pieces[i][1]
        last = i
    return result
