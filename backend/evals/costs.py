"""
Estimate what each kind of check costs, without calling any AI.

    python -m backend.evals.costs            # a table with the price of every kind of check
    python -m backend.evals.costs --calls    # also every AI call behind it

The real API runs against a stand-in for Anthropic, which counts what it is sent and remembers instructions like
the real one does. The stand-in also plays the web, so nothing leaves this computer.

What is an estimate here:
- Input tokens: 3.1 characters each. Anthropic's pricing page counts 4 per token on a web page, and says models since
  Claude 4.7 make about 30% more tokens. Images: one token per 28 x 28 pixels, from its vision page. The few tokens
  that Anthropic adds for the answer format are left out.
- Output tokens: answers as long as those in web/samples.json, plus the guesses in THINKING. Only a paid call can tell.
- A repeated call can reuse instructions only after an earlier answer has arrived.
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import json
import math
import re
from dataclasses import dataclass, field
from ipaddress import ip_address
from pathlib import Path
from typing import Any, Dict, List, Tuple
from unittest.mock import patch

import httpx

from .. import app as api
from .. import pages, search
from ..cache import LRUCache
from ..models import ClaimToCheck
from ..prompts import ANALYSIS_SYSTEM, READING_SYSTEM, REVIEW_SYSTEM, SEARCH_SYSTEM, VISION_SYSTEM
from ..providers import http as provider_http
from ..providers.usage import cost_of
from ..ratelimit import TokenBucketLimiter

CHARS_PER_TOKEN = 3.1
SMALLEST_REUSE = 512  # tokens. Shorter instructions are never stored
SEARCH_RESULT_TOKENS = 3000  # guess: what one web search adds to the input
SOURCE_CHARS = 6000  # length of every page that a look-up finds
AUTOMATIC_LOOKUPS, AT_ONCE = 3, 2  # as in web/ui/checks.js

STEPS = {
    "describe image": VISION_SYSTEM, "analyze": ANALYSIS_SYSTEM, "review": REVIEW_SYSTEM, "search": SEARCH_SYSTEM,
    "compare sources": READING_SYSTEM,
}
THINKING = {"describe image": 300, "analyze": 1500, "review": 1000, "search": 400, "compare sources": 800}

_SAMPLES = json.loads((Path(__file__).parents[2] / "web" / "samples.json").read_text())
_CLAIMS = [claim for sample in _SAMPLES for claim in sample["result"]["claims"] if claim.get("search_queries")]


def tokens(text: str) -> int:
    return math.ceil(len(text) / CHARS_PER_TOKEN)


def write_text(length: int, about: str = "the harbour the council the bridge") -> str:
    """Plain sentences, all different, in paragraphs."""
    words = re.findall(r"\w+", about)
    sentences: List[str] = []
    while sum(map(len, sentences)) < length:
        n = len(sentences)
        sentences.append(
            f"Report {n + 1} says that {words[n % len(words)]} {words[(n * 3 + 1) % len(words)]} and "
            f"{words[(n * 5 + 2) % len(words)]} changed by {n * 7 % 90 + 3}% after a review of case {n * 13 + 11}."
            + ("\n" if n % 4 == 3 else " ")
        )
    return "".join(sentences)[:length].rsplit(".", 1)[0] + "."


def as_page(text: str) -> str:
    paragraphs = "".join(f"<p>{p}</p>" for p in text.split("\n"))
    return f"<html><head><title>Report</title></head><body><article><h1>Report</h1>{paragraphs}</article></body></html>"


def picture(width: int, height: int) -> bytes:
    """The start of a PNG file. Only its size matters here."""
    return b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR" + width.to_bytes(4, "big") + height.to_bytes(4, "big")


@dataclass
class Call:
    step: str
    model: str
    usage: Dict[str, Any]

    @property
    def cost(self) -> float:
        return cost_of(self.model, self.usage) or 0.0


Checks = Tuple[List[Call], List[Call]]  # analysis, look-ups


@dataclass
class StandIn:
    """Answers like Anthropic and like the web, and keeps a list of the AI calls."""

    claims: int = 3  # how many the analysis finds
    visible_text: str = ""  # in the image
    link: str = ""  # the page behind a link
    calls: List[Call] = field(default_factory=list)
    _stored: set = field(default_factory=set)

    async def anthropic(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        system = body["system"]
        blocks = [{"text": system}] if isinstance(system, str) else system
        instructions = "".join(block["text"] for block in blocks)
        step = next(name for name, text in STEPS.items() if instructions.startswith(text))
        content = body["messages"][0]["content"]
        parts = [{"type": "text", "text": content}] if isinstance(content, str) else content
        message = "".join(part.get("text", "") for part in parts)
        fresh = tokens(message) + sum(self._image_tokens(part) for part in parts if part["type"] == "image")

        usage: Dict[str, Any] = {}
        size = tokens(instructions)
        key = json.dumps([body["model"], body.get("output_config"), instructions])
        reusable = "cache_control" in blocks[-1] and size >= SMALLEST_REUSE
        if not reusable:
            fresh += size
        else:
            usage["cache_read_input_tokens" if key in self._stored else "cache_creation_input_tokens"] = size

        found: List[Dict[str, Any]] = []
        if step == "search":
            searches = body["tools"][0]["max_uses"]
            fresh += searches * SEARCH_RESULT_TOKENS
            usage["server_tool_use"] = {"web_search_requests": searches}
            found = [
                {"type": "web_search_tool_result", "content": [
                    {"url": f"https://site{len(self.calls)}-{n}-{i}.example/page"} for i in range(5)
                ]} for n in range(searches)
            ]
        answer = "" if step == "search" else json.dumps(self._answer(step, message))
        usage.update(input_tokens=fresh, output_tokens=tokens(answer) + THINKING[step])
        self.calls.append(Call(step, body["model"], usage))
        await asyncio.sleep(0.02)  # so calls at the same time overlap
        if reusable:
            self._stored.add(key)
        return httpx.Response(200, json={
            "model": body["model"], "stop_reason": "end_turn", "usage": usage,
            "content": [*found, {"type": "text", "text": answer}],
        })

    @staticmethod
    def _image_tokens(part: Dict[str, Any]) -> int:
        data = base64.b64decode(part["source"]["data"])
        width, height = int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
        shrink = min(1.0, 2576 / max(width, height))
        return min(4784, math.ceil(width * shrink / 28) * math.ceil(height * shrink / 28))

    def _answer(self, step: str, message: str) -> Dict[str, Any]:
        sentences = re.findall(r"Report \d+ says[^.]+\.", message)
        if step == "describe image":
            return {
                "format": "Screenshot of a social media post", "visible_text": self.visible_text, "ai_labels": [],
                "scene": "A photo of a bridge over a harbour with a caption above it.", "ai_artifacts": [], "limits": [],
            }
        if step == "analyze":
            sample = _SAMPLES[0]["result"]
            claims = [
                {**_CLAIMS[i % len(_CLAIMS)], "claim_id": f"C{i + 1}", "quote": sentences[i * 2]} for i in range(self.claims)
            ]
            evidence = {k: sample["transparency"][k] for k in ("primary_sources_cited", "evidence_quality_notes")}
            kept = ("manipulation_signals", "ai_generated", "uncertainty_and_limits", "overall_risk", "summary", "notes")
            return {"claims": claims, "transparency": evidence, **{k: sample[k] for k in kept}}
        if step == "review":
            risk = _SAMPLES[0]["result"]["overall_risk"]
            fix = {
                "claim_id": "C1", "action": "revise", "reason": "The source says this about one case, not about all of them.",
                "claim_text": _CLAIMS[0]["claim_text"], "remove_items": [], "add_risk_signals": [],
            }
            return {
                "corrections": [fix], "risk_level": risk["level"], "confidence": 0.8, "rationale": risk["rationale"], "summary": "",
            }
        evidence = _SAMPLES[1]["checks"]["C1"]["evidence"]
        names = re.findall(r"^(S\d):$", message, re.M)
        quotes = [
            {"source": name, "quote": message.split(f"{name}:\n")[1].split("\n\n")[1][:len(e["quote"])], "note": e["note"],
             "stance": e["stance"]} for name, e in zip(names, evidence)
        ]
        return {"quotes": quotes, "summary": _SAMPLES[1]["checks"]["C1"]["summary"], "gaps": []}

    def web(self, request: httpx.Request) -> httpx.Response:
        if request.url.host == "news.example":
            return httpx.Response(200, html=self.link)
        if request.url.path == "/w/api.php":
            titles = [f"{request.url.params['srsearch']} {n}" for n in range(3)]
            return httpx.Response(200, json={"query": {"search": [{"title": title} for title in titles]}})
        if "europepmc" in str(request.url):
            return httpx.Response(200, json={"resultList": {"result": []}})
        about = " ".join(claim["claim_text"] for claim in _CLAIMS)
        return httpx.Response(200, html=as_page(f"{write_text(SOURCE_CHARS, f'{about} {request.url.path}')}"))


@dataclass
class Kind:
    name: str
    path: str
    body: Dict[str, Any]
    claims: int
    visible_text: str = ""
    link: str = ""  # the page behind a link


def kinds(seed: str) -> List[Kind]:
    """Every kind of check. A different `seed` gives different content of the same length."""
    subject = f"harbour council bridge water {seed}"
    result = []
    for size, article, post, on_image, image, claims in (
        ("short", 3000, 450, 450, picture(1080, 1350), 3),
        ("long", 30_000, 30_000, 2500, picture(1290, 2796), 6),
    ):
        page, link = f"https://news.example/{seed}/{size}", f"https://news.example/{seed}/{size}/link"
        story = as_page(write_text(article, subject))
        data = base64.b64encode(image + seed.encode()).decode()
        result += [
            Kind(f"Page, {size}", "/analyze/url", {"url": page, "html": story}, claims),
            Kind(f"Link, {size}", "/analyze/url", {"url": link}, claims, link=story),
            Kind(f"Text, {size}", "/analyze/text", {"text": write_text(post, subject)}, claims),
            Kind(f"Image, {size}", "/analyze/image/bytes", {"base64": data}, claims, visible_text=write_text(on_image, subject)),
        ]
    return result


async def run(kind: Kind, stand_in: StandIn) -> Checks:
    """One check as the apps do it. Returns the calls of the analysis and those of the automatic look-ups."""
    stand_in.claims, stand_in.visible_text, stand_in.link, stand_in.calls = kind.claims, kind.visible_text, kind.link, []
    headers = {"X-AI-Provider": "anthropic", "X-AI-Key": "stand-in", "X-AI-Model": "claude-opus-5-6"}
    server = httpx.ASGITransport(app=api.app, client=("127.0.0.1", 50000))
    async with httpx.AsyncClient(transport=server, base_url="http://127.0.0.1:8000", headers=headers) as http:
        answer = await http.post(kind.path, json=kind.body)
        answer.raise_for_status()
        analysis, stand_in.calls = stand_in.calls, []
        turns = asyncio.Semaphore(AT_ONCE)

        async def look_up(claim: Dict[str, Any]) -> None:
            async with turns:
                sent = {name: claim[name] for name in ClaimToCheck.model_fields}
                (await http.post("/check", json={"claim": sent})).raise_for_status()

        await asyncio.gather(*(look_up(claim) for claim in answer.json()["claims"][:AUTOMATIC_LOOKUPS]))
    return analysis, stand_in.calls


async def _public(*_: Any) -> List[Any]:
    return [ip_address("93.184.215.14")]


async def measure(only: str = "") -> List[Tuple[str, Checks, Checks]]:
    """For every kind of check: the calls of a first check, and those of another one within five minutes."""
    rows = []
    for first, second in zip(kinds("a"), kinds("b")):
        if only not in first.name:
            continue
        stand_in = StandIn()
        web = httpx.MockTransport(stand_in.web)
        with (
            patch.object(provider_http, "transport", httpx.MockTransport(stand_in.anthropic)),
            patch.object(pages, "transport", web), patch.object(search, "transport", web),
            patch.object(pages, "find_addresses", _public), patch.object(api, "_SERPAPI_KEY", None),
            patch.object(api, "cache", LRUCache(max_items=64)),
            patch.object(search, "_found", LRUCache(max_items=64), create=True),  # older versions don't have it
            patch.object(api, "limiter", TokenBucketLimiter(rate_per_sec=100, burst=100)),
        ):
            alone = await run(first, stand_in)
            api.cache = LRUCache(max_items=64)  # the stand-in always finds the same claims, so forget them
            search._found = LRUCache(max_items=64)
            rows.append((first.name, alone, await run(second, stand_in)))
    return rows


def show_calls(calls: List[Call]) -> None:
    for call in calls:
        use = call.usage
        stored, reused = use.get("cache_creation_input_tokens", 0), use.get("cache_read_input_tokens", 0)
        searches = use.get("server_tool_use", {}).get("web_search_requests", 0)
        print(
            f"    {call.step:<16}{call.model:<18}{use['input_tokens']:>7,} new {stored:>6,} stored {reused:>6,} reused "
            f"{use['output_tokens']:>6,} out  {searches or '-'} searches  ${call.cost:.4f}"
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="Estimate what each kind of check costs, without calling any AI.")
    parser.add_argument("--calls", action="store_true", help="list every AI call")
    parser.add_argument("--only", default="", help="part of a name, such as 'Text' or 'long'")
    args = parser.parse_args()

    print(f"{'Estimated price in US dollars':<30}{'First check':>24}{'Next, within 5 minutes':>26}")
    print(f"{'':<30}{'alone':>12}{'+ look-ups':>12}{'alone':>14}{'+ look-ups':>12}")
    for name, *checks in asyncio.run(measure(args.only)):
        prices = []
        for analysis, lookups in checks:
            alone = sum(call.cost for call in analysis)
            prices += [alone, alone + sum(call.cost for call in lookups)]
        print(f"{name:<30}{prices[0]:>12.3f}{prices[1]:>12.3f}{prices[2]:>14.3f}{prices[3]:>12.3f}")
        if args.calls:
            for title, (analysis, lookups) in zip(("First", "Next"), checks):
                print(f"  {title}")
                show_calls(analysis + lookups)


if __name__ == "__main__":
    main()
