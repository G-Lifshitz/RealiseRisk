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
from datetime import date
from pathlib import Path
from typing import Any, Callable, Dict, List
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from fastapi.testclient import TestClient

from backend import app as app_module
from backend import bylines
from backend.ai_detect import run_heuristics
from backend.analysis import apply_review, cut_at_sentence
from backend.cache import LRUCache
from backend.extract import ExtractResult
from backend.grounding import QuoteFinder
from backend.models import AnalyzeResponse, ImageDescription, ModelAnalysis, Review
from backend.prompts import (
    ANALYSIS_SYSTEM, REVIEW_SYSTEM, VISION_SYSTEM, Request, reading_message, retry_message, search_message,
)
from backend.providers import http as provider_http
from backend.providers.usage import cost_of
from backend.ratelimit import TokenBucketLimiter
from backend.structured import parse_json

FOLDER = Path(__file__).parents[2] / "tests" / "shared"
FORMATS = {"analysis": ModelAnalysis, "review": Review, "image": ImageDescription}
STEPS = {"analysis": ANALYSIS_SYSTEM, "review": REVIEW_SYSTEM, "image": VISION_SYSTEM}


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


def check(given: Dict[str, Any]) -> Dict[str, Any]:
    """A whole check, with a stand-in for Claude that gives `answers` in turn."""
    replies = iter(given["answers"])
    asked: List[Dict[str, str]] = []

    def claude(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        system = body["system"] if isinstance(body["system"], str) else body["system"][0]["text"]
        step = next(name for name, instructions in STEPS.items() if system.startswith(instructions))
        asked.append({"step": step, "message": tidy(body["messages"][0]["content"][-1]["text"])})
        reply = next(replies)
        return httpx.Response(reply.get("status", 200), json=reply["body"], headers={"retry-after": "0"})

    about = given.get("page") or {}
    page = ExtractResult(
        ok=True, text=about.get("text", ""), title=about.get("title"),
        byline_present=about.get("bylinePresent"), date_present=about.get("datePresent"),
    )
    with ExitStack() as stack:
        for target, name, value in (
            (provider_http, "transport", httpx.MockTransport(claude)),
            (app_module, "cache", LRUCache(max_items=16)),
            (app_module, "pages", LRUCache(max_items=16)),
            (app_module, "limiter", TokenBucketLimiter(rate_per_sec=1, burst=1000)),
            (app_module, "fetch_and_extract", AsyncMock(return_value=page)),
        ):
            stack.enter_context(patch.object(target, name, value))
        client = TestClient(app_module.app, client=("127.0.0.1", 50000))
        if about:
            path, body = "url", {"url": about["url"]}
        elif "image" in given:
            data = base64.b64encode(given["image"]["data"].encode()).decode()
            path, body = "image/bytes", {"base64": data, "filename": given["image"]["filename"]}
        else:
            path, body = "text", {"text": given["text"] * given.get("times", 1)}
        reply = client.post(
            f"/analyze/{path}", json=body,
            headers={"X-AI-Provider": "anthropic", "X-AI-Key": "fake-key", "X-AI-Model": "claude-opus-5-6"},
        ).json()
    assert next(replies, None) is None, "Some answers were never asked for"
    if "error" in reply:
        reply = {"error": reply["error"]["code"], "usage": reply["error"]["details"].get("usage")}
    return {"asked": asked, "result": reply}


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
