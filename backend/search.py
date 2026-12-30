"""Finds pages that may say something about a claim."""
from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass
from datetime import date
from html import unescape
from typing import Any, Awaitable, Dict, Iterable, List, Optional, Sequence
from urllib.parse import quote

import httpx

from .cache import LRUCache
from .models import ClaimToCheck
from .pages import HEADERS, Page
from .prompts import SEARCH_SYSTEM, search_message
from .providers.base import LLMClient, ProviderError
from .providers.http import SSL_CTX

MAX_QUERIES = 2
_WIKIPEDIA = "https://en.wikipedia.org/w/api.php"
_EUROPE_PMC = "https://www.ebi.ac.uk/europepmc/webservices/rest/search"
_SERPAPI = "https://serpapi.com/search.json"
_RESEARCH_TOPICS = ("public_health", "science", "climate")
_JSON_HEADERS = {**HEADERS, "Accept": "application/json"}  # Europe PMC refuses a request that only accepts web pages

RETRY_DELAY_S = 1.5
SEARCH_FAILED = "This search failed: "  # how a limit starts

transport: Optional[httpx.AsyncBaseTransport] = None  # tests put a mock here
_titles = LRUCache(max_items=256)
_found = LRUCache(max_items=256)  # by the AI provider's search, which costs money


@dataclass
class Hit:
    url: str
    page: Optional[Page] = None  # when the search already returned the text


@dataclass
class Found:
    hits: List[Hit]  # best leads first
    searched: List[str]  # where we looked, for the reader
    limits: List[str]
    wider_web: bool  # False when only the open sources were searched


async def _get(url: str, params: Dict[str, Any]) -> Dict[str, Any]:
    async with httpx.AsyncClient(timeout=10.0, verify=SSL_CTX, headers=_JSON_HEADERS, transport=transport) as http:
        response = await http.get(url, params=params)
        response.raise_for_status()
        return response.json()


# Each search raises SearchFailed when its service has a problem, so that readers can be told.
class SearchFailed(Exception):
    pass


async def search_wikipedia(queries: Iterable[str]) -> List[Hit]:
    """One search at a time, and none twice, because Wikipedia allows only a few requests in a row."""
    results = []
    for query in queries:
        titles = _titles.get(query)
        if titles is None:
            titles = await _wikipedia_titles(query)
            _titles.set(query, titles)
        results.append([Hit(f"https://en.wikipedia.org/wiki/{quote(title.replace(' ', '_'))}") for title in titles])
    return _take_turns(*results)


async def _wikipedia_titles(query: str) -> List[str]:
    params = {"action": "query", "list": "search", "srsearch": query, "srlimit": 3, "srprop": "", "format": "json"}
    for is_last in (False, True):
        try:
            return [r["title"] for r in (await _get(_WIKIPEDIA, params))["query"]["search"]]
        except (httpx.HTTPError, ValueError, KeyError):  # when busy, it answers 200 without "query"
            if is_last:
                raise SearchFailed from None
            await asyncio.sleep(RETRY_DELAY_S)
    return []


async def search_research(query: str) -> List[Hit]:
    """Reviews in Europe PMC, which includes PubMed. A review weighs many studies, so it says more than a single one."""
    words = re.sub(r"[^\w\s-]", " ", query)
    reviews = '(PUB_TYPE:"review" OR PUB_TYPE:"systematic-review" OR PUB_TYPE:"meta-analysis")'
    params = {"query": f"TITLE_ABS:({words}) AND {reviews}", "format": "json", "resultType": "core", "pageSize": 4}
    try:
        results = (await _get(_EUROPE_PMC, params))["resultList"]["result"]
    except (httpx.HTTPError, ValueError, KeyError):
        raise SearchFailed from None
    hits = []
    for r in results:
        abstract = _plain(r.get("abstractText") or "")
        if len(abstract) < 100:
            continue
        url = f"https://europepmc.org/article/{r['source']}/{r['id']}"
        page = Page(url=url, title=_plain(r.get("title") or ""), text=abstract, date=r.get("firstPublicationDate"))
        hits.append(Hit(url, page=page))
    return hits


def _plain(html: str) -> str:
    return unescape(re.sub(r"<[^>]+>", "", re.sub(r"</?h4>", "\n", unescape(html)))).strip()


async def search_google(query: str, api_key: str) -> List[Hit]:
    params = {"q": query, "api_key": api_key, "engine": "google", "num": 6, "hl": "en"}
    try:
        results = (await _get(_SERPAPI, params)).get("organic_results") or []
    except (httpx.HTTPError, ValueError):
        raise SearchFailed from None
    return [Hit(r["link"]) for r in results if r.get("link")]


async def _search_with_provider(llm: LLMClient, claim: ClaimToCheck, queries: Sequence[str]) -> List[Hit]:
    """If something goes wrong after this search, trying again the same day doesn't pay for it again."""
    message = search_message(claim.claim_text, queries)
    key = str((date.today(), llm.provider, llm.model, message))
    urls = _found.get(key)
    if not urls:
        try:
            urls = await llm.search_web(system=SEARCH_SYSTEM, user=message)
        except ProviderError:
            raise SearchFailed from None
        _found.set(key, urls)
    return [Hit(url) for url in urls]


async def find_pages(llm: LLMClient, claim: ClaimToCheck, serpapi_key: Optional[str] = None) -> Found:
    queries = [q.strip()[:200] for q in claim.search_queries if q.strip()][:MAX_QUERIES] or [claim.claim_text[:200]]
    searches: Dict[str, Awaitable[List[Hit]]] = {}
    if llm.can_search:
        searches[f"The web, through {llm.name}"] = _search_with_provider(llm, claim, queries)
    if serpapi_key:
        searches["Google"] = _all(search_google(q, serpapi_key) for q in queries)
    wider = list(searches)
    searches["Wikipedia"] = search_wikipedia(queries)
    if claim.topic in _RESEARCH_TOPICS or claim.claim_type == "medical_claim":
        searches["Medical research (Europe PMC)"] = _all(search_research(q) for q in queries)

    results = dict(zip(searches, await asyncio.gather(*searches.values(), return_exceptions=True)))
    for error in results.values():
        if isinstance(error, BaseException) and not isinstance(error, SearchFailed):
            raise error
    worked = {place: hits for place, hits in results.items() if isinstance(hits, list)}
    return Found(
        hits=_take_turns(*worked.values()),
        searched=list(worked),
        limits=[f"{SEARCH_FAILED}{place}." for place in searches if place not in worked],
        wider_web=any(place in worked for place in wider),
    )


async def _all(searches: Iterable[Awaitable[List[Hit]]]) -> List[Hit]:
    """Run one service's searches. It counts as failed only when all of them do."""
    results = await asyncio.gather(*searches, return_exceptions=True)
    worked = [r for r in results if isinstance(r, list)]
    if not worked:
        raise results[0]
    return _take_turns(*worked)


def _take_turns(*lists: List[Hit]) -> List[Hit]:
    """The first of each list, then the second of each, and so on, so no search crowds out the others."""
    longest = max(map(len, lists), default=0)
    return [hits[i] for i in range(longest) for hits in lists if i < len(hits)]
