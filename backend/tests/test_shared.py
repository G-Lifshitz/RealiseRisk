"""
Examples in tests/shared/ that the backend and the extension must answer in exactly the same way. tests/ui/shared.test.mjs
runs the same files, except pages.json: tests/browser/reader.spec.mjs runs that one, in Chrome. Each example has what is `given` and what it `gives`.

After a rule or the wording changed on purpose, write what the backend gives now, and read the difference before committing:

    python -m backend.tests.test_shared --write
"""
from __future__ import annotations

import base64
import json
import re
import sys
from contextlib import ExitStack
from dataclasses import replace
from datetime import date
from ipaddress import ip_address
from pathlib import Path
from typing import Any, Callable, ContextManager, Dict, Iterator, List
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from fastapi.testclient import TestClient

from backend import app as app_module
from backend import bylines, pages, search
from backend.ai_detect import run_heuristics
from backend.analysis import apply_review, cut_at_sentence
from backend.cache import LRUCache
from backend.crosscheck import is_post, kind_of, minimum_risk, weigh
from backend.cutoffs import language_of, stands
from backend.extract import ExtractResult
from backend.grounding import QuoteFinder
from backend.models import AnalyzeResponse, ClaimToCheck, Evidence, ImageDescription, ModelAnalysis, Review, SourceReading
from backend.pages import coverage, excerpt, is_about, key_terms, site_of
from backend.prompts import (
    ANALYSIS_SYSTEM, READING_SYSTEM, REVIEW_SYSTEM, VISION_SYSTEM, Request, reading_message, retry_message, search_message,
)
from backend.providers import http as provider_http
from backend.providers.registry import PROVIDERS
from backend.providers.usage import cost_of
from backend.ratelimit import TokenBucketLimiter
from backend.structured import parse_json

FOLDER = Path(__file__).parents[2] / "tests" / "shared"
FORMATS = {"analysis": ModelAnalysis, "review": Review, "image": ImageDescription, "sources": SourceReading}
STEPS = {"analysis": ANALYSIS_SYSTEM, "review": REVIEW_SYSTEM, "image": VISION_SYSTEM, "sources": READING_SYSTEM}
KEY = {"X-AI-Provider": "anthropic", "X-AI-Key": "fake-key", "X-AI-Model": "claude-opus-5-6"}


def message(given: Dict[str, Any]) -> str:
    given = dict(given)
    kind = given.pop("kind")
    ids = iter(given.pop("ids", ()))
    if kind == "retry":
        return retry_message(given["message"], given["problem"])
    if kind == "search":
        return search_message(given["claim"], given["queries"])
    today = date.fromisoformat(given.pop("today"))
    if kind == "sources":
        return reading_message(given["claim"], given["sources"], today, new_id=lambda: next(ids))
    analysis = given.pop("analysis", None)
    request = Request(**given, today=today, new_id=lambda: next(ids))
    return request.analysis_message() if kind == "analysis" else request.review_message(analysis)


def quote(given: Dict[str, Any]) -> Any:
    return QuoteFinder(given["text"]).find(given["quote"])


def context(given: Dict[str, Any]) -> Dict[str, str]:
    finder = QuoteFinder(given["text"])
    before, after = finder.around(*finder.locate(given["quote"]))
    return {"before": before, "after": after}


def cutoff(given: Dict[str, Any]) -> bool:
    before, rest = given["sentence"].split("[")
    return stands(before, *rest.split("]"), given["language"])


def excerpt_for(given: Dict[str, Any]) -> Dict[str, Any]:
    text, subjects = given["text"], given["subjects"]
    return {
        "about": is_about(text, subjects), "coverage": round(coverage(text, subjects[0]), 6),
        "excerpt": excerpt(text, key_terms(subjects), given["limit"]),
    }


def verdict(given: Dict[str, Any]) -> Dict[str, Any]:
    evidence = [Evidence(url="", title="", quote="", note="", **{"kind": "other", **item}) for item in given["evidence"]]
    claim = ClaimToCheck(claim_text="A claim.", potential_harm=given["harm"])
    finding = weigh(evidence)
    return {"finding": finding, "minimum_risk": minimum_risk(claim, evidence, finding)}


def answer(given: Dict[str, Any]) -> Dict[str, Any]:
    value, problem = parse_json(FORMATS[given["format"]], json.dumps(given["answer"]))
    return {"value": value.model_dump()} if value else {"problem": problem}


def review(given: Dict[str, Any]) -> Dict[str, Any]:
    """The examples only have the fields that a review can change."""
    result = given["result"]
    blank = {
        "quote": "", "claim_type": "other", "topic": "other", "specificity": "low", "checkability": "low",
        "time_sensitivity": "low", "potential_harm": "low",
    }
    full = AnalyzeResponse.model_validate({
        **result,
        "claims": [{**blank, **claim} for claim in result["claims"]],
        "manipulation_signals": {f"{name}_cues": [] for name in ("language", "structure", "source", "media", "engagement")},
        "transparency": {
            "primary_sources_cited": "none", "evidence_quality_notes": [], "byline_present": None, "date_present": None,
        },
    })
    apply_review(full, Review.model_validate(given["review"]))
    after = full.model_dump()
    claims = [{name: claim[name] for name in result["claims"][0]} for claim in after["claims"]]
    return {**{name: after[name] for name in result}, "claims": claims}


def byline(given: str, find: Callable[[str], Any] = bylines.in_text) -> Dict[str, Any]:
    author, date = find(given)
    return {"bylinePresent": author, "datePresent": date}


def cost(given: Dict[str, Any]) -> Any:
    return cost_of(given["model"], given["usage"])


def stand_in(replies: Iterator[Dict[str, Any]], asked: List[Dict[str, str]]) -> httpx.MockTransport:
    """Claude, giving these replies in turn and writing down what it was asked."""
    def claude(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        system = body["system"] if isinstance(body["system"], str) else body["system"][0]["text"]
        step = next(name for name, instructions in STEPS.items() if system.startswith(instructions))
        asked.append({"step": step, "message": tidy(body["messages"][0]["content"][-1]["text"])})
        reply = next(replies)
        return httpx.Response(reply.get("status", 200), json=reply["body"], headers={"retry-after": "0"})

    return httpx.MockTransport(claude)


def post(path: str, body: Dict[str, Any], given: Dict[str, Any], *patches: ContextManager[Any]) -> Dict[str, Any]:
    """What the backend answers, and what it asked Claude."""
    replies = iter(given["answers"])
    asked: List[Dict[str, str]] = []
    with ExitStack() as stack:
        for change in (
            patch.object(provider_http, "transport", stand_in(replies, asked)),
            patch.object(app_module, "cache", LRUCache(max_items=16)),
            patch.object(app_module, "pages", LRUCache(max_items=16)),
            patch.object(app_module, "limiter", TokenBucketLimiter(rate_per_sec=1, burst=1000)),
            *patches,
        ):
            stack.enter_context(change)
        reply = TestClient(app_module.app, client=("127.0.0.1", 50000)).post(path, json=body, headers=KEY).json()
    assert next(replies, None) is None, "Some answers were never asked for"
    if "error" in reply:
        reply = {"error": reply["error"]["code"], "usage": reply["error"]["details"].get("usage")}
    return {"asked": asked, "result": reply}


def check(given: Dict[str, Any]) -> Dict[str, Any]:
    """A whole check of a text, page or image."""
    about = given.get("page") or {}
    page = ExtractResult(
        ok=True, text=about.get("text", ""), title=about.get("title"),
        byline_present=about.get("bylinePresent"), date_present=about.get("datePresent"),
    )
    if about:
        path, body = "url", {"url": about["url"]}
    elif "image" in given:
        data = base64.b64encode(given["image"]["data"].encode()).decode()
        path, body = "image/bytes", {"base64": data, "filename": given["image"]["filename"]}
    else:
        path, body = "text", {"text": given["text"] * given.get("times", 1)}
    return post(f"/analyze/{path}", body, given, patch.object(app_module, "fetch_and_extract", AsyncMock(return_value=page)))


def lookup(given: Dict[str, Any]) -> Dict[str, Any]:
    """
    A whole look-up, without a web search of the AI provider. `titles`: what Wikipedia finds. `articles`: their texts.
    `reviews`: what Europe PMC finds. Null stands for a service that is broken, or an article that can't be opened.
    """
    def internet(request: httpx.Request) -> httpx.Response:
        if request.url.host == "www.ebi.ac.uk":
            found = given["reviews"]
            answer = found and httpx.Response(200, json={"resultList": {"result": found["found"]}})
        elif request.url.path == "/w/api.php":
            found = given["titles"]
            titles = (found or {}).get(request.url.params["srsearch"], [])
            answer = None if found is None else httpx.Response(200, json={"query": {"search": [{"title": t} for t in titles]}})
        else:
            title = request.url.path.removeprefix("/wiki/").replace("_", " ")
            found = given["articles"][title]
            lines = "".join(f"<p>{line}</p>" for line in (found or "").split("\n"))
            answer = found and httpx.Response(200, html=f"<html><head><title>{title} - Wikipedia</title></head><body>{lines}</body></html>")
        return answer or httpx.Response(503)

    transport = httpx.MockTransport(internet)
    result = post(
        "/check", {"claim": given["claim"], "source_url": given.get("sourceUrl")}, given,
        patch.object(search, "transport", transport),
        patch.object(search, "_titles", LRUCache(max_items=9)),
        patch.object(search, "RETRY_DELAY_S", 0),
        patch.object(pages, "transport", transport),
        patch.object(pages, "_articles", LRUCache(max_items=9)),
        patch.object(pages, "find_addresses", AsyncMock(return_value=[ip_address("93.184.215.14")])),
        patch.dict(PROVIDERS, anthropic=replace(PROVIDERS["anthropic"], web_search=False)),
    )
    if "checked_on" in result["result"]:
        result["result"]["checked_on"] = "TODAY"
    return result


def tidy(text: str) -> str:
    """Without what is different every time, and without the middle of a very long message."""
    text = re.sub(r"(?<=Today's date: )\S+", "TODAY", text)
    known = re.search(r"Data block ID: (\w{16})", text)
    text = text.replace(known[1], "ID") if known else text
    return text if len(text) < 5000 else f"{text[:1000]} [{len(text)}] {text[-500:]}"


EXAMPLES: Dict[str, Callable[[Any], Any]] = {
    "messages": message,
    "quotes": quote,
    "answers": answer,
    "review": review,
    "style": lambda given: run_heuristics(given)[1],
    "bylines": byline,
    "pages": lambda given: byline(given, bylines.in_page),
    "cuts": lambda given: cut_at_sentence(given["text"], given["limit"]),
    "costs": cost,
    "checks": check,
    "contexts": context,
    "cutoffs": cutoff,
    "languages": language_of,
    "sites": lambda given: {"site": site_of(given), "kind": kind_of(given), "isPost": is_post(given)},
    "excerpts": excerpt_for,
    "verdicts": verdict,
    "lookups": lookup,
}


def load(name: str) -> List[Dict[str, Any]]:
    return json.loads((FOLDER / f"{name}.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("name, example", [
    pytest.param(name, example, id=f"{name}: {example.get('name', i)}") for name in EXAMPLES for i, example in enumerate(load(name))
])
def test_the_backend_gives_what_the_shared_example_says(name, example):
    gives = json.loads(json.dumps(EXAMPLES[name](example["given"])))
    assert gives == example["gives"]


def test_every_shared_example_is_used():
    assert {path.stem for path in FOLDER.glob("*.json")} == set(EXAMPLES)


def _write() -> None:
    for name, run in EXAMPLES.items():
        lines = []
        for example in load(name):
            example["gives"] = run(example["given"])
            line = json.dumps(example, ensure_ascii=False)
            lines.append(line if len(line) <= 200 else json.dumps(example, ensure_ascii=False, indent=1))
        (FOLDER / f"{name}.json").write_text("[\n" + ",\n".join(lines) + "\n]\n", encoding="utf-8")


if __name__ == "__main__" and "--write" in sys.argv[1:]:
    _write()
