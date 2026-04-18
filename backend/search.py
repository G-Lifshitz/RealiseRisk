# backend/search.py
from __future__ import annotations

import asyncio
import ssl
from typing import Dict, List

import httpx

try:
    import truststore
    _SSL_CTX = truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
except Exception:
    _SSL_CTX = True

_SERPAPI_URL = "https://serpapi.com/search.json"


async def _search_one(query: str, api_key: str, num: int = 4) -> List[str]:
    """Query SerpAPI for a single claim. Returns list of 'Title: snippet' strings."""
    params = {
        "q": query,
        "api_key": api_key,
        "engine": "google",
        "num": num,
        "gl": "us",
        "hl": "en",
    }
    try:
        async with httpx.AsyncClient(timeout=10.0, verify=_SSL_CTX) as client:
            resp = await client.get(_SERPAPI_URL, params=params)
            if resp.status_code >= 400:
                return []
            data = resp.json()
            snippets = []
            for r in data.get("organic_results", [])[:num]:
                title = r.get("title", "")
                snippet = r.get("snippet", "")
                if snippet:
                    snippets.append(f"{title}: {snippet}" if title else snippet)
            return snippets
    except Exception:
        return []


async def search_claims(
    claim_texts: List[str],
    api_key: str,
    max_claims: int = 3,
) -> Dict[str, List[str]]:
    """
    Search the top `max_claims` high-checkability claims concurrently.
    Returns {claim_text: [result_snippet, ...]}
    """
    to_search = claim_texts[:max_claims]
    results = await asyncio.gather(*[_search_one(c, api_key) for c in to_search])
    return {claim: snippets for claim, snippets in zip(to_search, results) if snippets}
