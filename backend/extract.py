# backend/extract.py
from __future__ import annotations

import re
import ssl
from dataclasses import dataclass
from typing import Any, Dict, Optional, Tuple

import httpx
import trafilatura

try:
    import truststore
    _SSL_CTX = truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
except Exception:
    _SSL_CTX = True  # httpx default
from bs4 import BeautifulSoup

from .pages import HEADERS, PrivateAddress, TooLarge, download
from .utils import matching_domain


@dataclass
class ExtractResult:
    ok: bool
    text: str
    title: Optional[str] = None
    byline_present: Optional[bool] = None
    date_present: Optional[bool] = None
    error: Optional[str] = None
    details: Optional[Dict] = None


def _detect_byline_and_date(html: str) -> Tuple[bool, bool]:
    soup = BeautifulSoup(html, "lxml")

    # Byline heuristics
    byline = False
    # Common meta tags
    for name in ["author", "article:author", "parsely-author"]:
        tag = soup.find("meta", attrs={"name": name}) or soup.find("meta", attrs={"property": name})
        if tag and (tag.get("content") or "").strip():
            byline = True
            break

    # Common visible patterns
    if not byline:
        text = soup.get_text(" ", strip=True)[:5000].lower()
        if re.search(r"\bby\s+[a-z][a-z .'-]{2,40}\b", text):
            byline = True

    # Date heuristics
    date = False
    for name in ["article:published_time", "date", "pubdate", "publish-date", "parsely-pub-date"]:
        tag = soup.find("meta", attrs={"name": name}) or soup.find("meta", attrs={"property": name})
        if tag and (tag.get("content") or "").strip():
            date = True
            break

    if not date:
        # <time datetime="...">
        t = soup.find("time")
        if t and ((t.get("datetime") or "").strip() or (t.get_text(strip=True) or "").strip()):
            date = True

    return byline, date


def is_twitter_url(url: str) -> bool:
    return matching_domain(url, ("twitter.com", "x.com")) is not None


async def _extract_tweet(url: str, timeout_s: float = 10.0) -> ExtractResult:
    """Extract tweet text via the public oEmbed API (no auth required)."""
    oembed_url = f"https://publish.twitter.com/oembed?url={url}&omit_script=true"
    try:
        async with httpx.AsyncClient(follow_redirects=True, timeout=timeout_s, verify=_SSL_CTX) as client:
            resp = await client.get(oembed_url)
            if resp.status_code >= 400:
                return ExtractResult(ok=False, text="", error="Tweet not found or unavailable.",
                                     details={"status_code": resp.status_code})
            data = resp.json()
    except Exception as e:
        return ExtractResult(ok=False, text="", error="Tweet fetch error.", details={"exception": str(e)})

    # Extract plain text from the HTML snippet
    html_snippet = data.get("html", "")
    author = data.get("author_name", "")
    soup = BeautifulSoup(html_snippet, "lxml")
    # The tweet text is in <p> tags inside the blockquote
    paragraphs = soup.find_all("p")
    text = " ".join(p.get_text(" ", strip=True) for p in paragraphs).strip()
    if not text:
        return ExtractResult(ok=False, text="", error="Could not extract tweet text.")

    full_text = f"Tweet by {author}:\n{text}" if author else text
    return ExtractResult(ok=True, text=full_text, title=f"Tweet by {author}", byline_present=bool(author), date_present=False)


MAX_LINK_BYTES = 5_000_000  # as much as the extension may send of a page
_PAGE_KINDS = ("text/", "html", "xml")
_MIN_TEXT = 100  # minimum characters to consider extraction successful

_FETCH_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/124.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    # No Accept-Encoding: httpx asks only for the kinds of compression it can unpack.
    "Cache-Control": "no-cache",
    "Pragma": "no-cache",
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "none",
    "Sec-Fetch-User": "?1",
    "Upgrade-Insecure-Requests": "1",
    # Chromium client-hint headers — required by many modern anti-bot systems
    "sec-ch-ua": '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"macOS"',
    "Connection": "keep-alive",
}


def _trafilatura_extract(html: str, favor_precision: bool) -> Optional[str]:
    try:
        result = trafilatura.extract(
            html,
            include_comments=False,
            include_tables=False,
            favor_precision=favor_precision,
            no_fallback=False,
        )
        text = (result or "").strip()
        return text if len(text) >= _MIN_TEXT else None
    except Exception:
        return None


def _readability_extract(html: str) -> Optional[str]:
    try:
        from readability import Document  # type: ignore
        doc = Document(html)
        summary_html = doc.summary()
        soup = BeautifulSoup(summary_html, "lxml")
        text = soup.get_text("\n", strip=True).strip()
        return text if len(text) >= _MIN_TEXT else None
    except Exception:
        return None


def _raw_body_extract(html: str) -> Optional[str]:
    """Last-resort: strip all tags and return whatever text is in <body>."""
    try:
        soup = BeautifulSoup(html, "lxml")
        for tag in soup(["script", "style", "nav", "header", "footer", "aside"]):
            tag.decompose()
        body = soup.find("body")
        text = (body or soup).get_text(" ", strip=True).strip()
        return text if len(text) >= _MIN_TEXT else None
    except Exception:
        return None


def is_readable(text: str) -> bool:
    """False for compressed or binary data that was decoded as if it were text."""
    sample = text[:20_000]
    broken = sum(char == "\ufffd" or (ord(char) < 32 and char not in "\n\r\t\f") for char in sample)
    return broken <= len(sample) * 0.02


def extract_html(html: str) -> ExtractResult:
    """The article text of a page."""
    if not is_readable(html):
        return ExtractResult(ok=False, text="", error="This page could not be read. Try pasting the text instead.")

    byline, date = _detect_byline_and_date(html)
    title = None
    try:
        soup = BeautifulSoup(html, "lxml")
        if soup.title and soup.title.string:
            title = soup.title.string.strip()[:200]
    except Exception:
        pass

    # Extraction cascade: precision → recall → readability → raw body
    extracted = (
        _trafilatura_extract(html, favor_precision=True)
        or _trafilatura_extract(html, favor_precision=False)
        or _readability_extract(html)
        or _raw_body_extract(html)
    )

    if not extracted:
        return ExtractResult(
            ok=False, text="",
            error="There is too little text on this page to check. Try pasting the text instead.",
            title=title, byline_present=byline, date_present=date,
        )

    return ExtractResult(
        ok=True, text=extracted,
        title=title, byline_present=byline, date_present=date,
    )


transport: Optional[httpx.AsyncBaseTransport] = None  # tests put a mock here


def _failed(message: str, **details: Any) -> ExtractResult:
    return ExtractResult(ok=False, text="", error=message, details=details or None)


async def fetch_and_extract(url: str, timeout_s: float = 15.0, *, public_only: bool = False) -> ExtractResult:
    """Open a link. `public_only` refuses addresses that whoever asked may not be able to reach themselves."""
    if is_twitter_url(url):
        return await _extract_tweet(url, timeout_s=timeout_s)

    page: Optional[httpx.Response] = None
    try:
        # Some sites refuse visitors that look like a browser but aren't one, and let others in.
        for headers in (_FETCH_HEADERS, HEADERS):
            page = await download(
                url, kinds=_PAGE_KINDS, headers=headers, max_bytes=MAX_LINK_BYTES,
                timeout=httpx.Timeout(timeout_s), may_be_private=not public_only, transport=transport,
            )
            if page.status_code < 400 or page.status_code in (404, 410, 429):
                break
    except PrivateAddress:
        return _failed("This link leads to a private network, or to no website at all.")
    except TooLarge:
        return _failed("This page is too large to open. Try pasting the part you want to check instead.")
    except Exception:
        pass

    if page is not None and page.is_success:
        if not any(kind in page.headers["content-type"].lower() for kind in _PAGE_KINDS):
            return _failed("This link opens a file, not a web page. Try pasting its text instead.")
        return extract_html(page.text)
    status = page.status_code if page is not None else None
    if status == 403:
        message = (
            "Site blocked the request (HTTP 403). "
            "This site likely uses bot protection. Try pasting the article text directly."
        )
    elif status == 429:
        message = "Site returned rate-limit (HTTP 429). Wait a moment then retry, or paste the text."
    elif status and status >= 400:
        message = f"Site returned HTTP {status}. It may require login or a subscription."
    else:
        message = "Could not reach the URL. Check it is publicly accessible, then try pasting the text."
    return _failed(message, status_code=status)
