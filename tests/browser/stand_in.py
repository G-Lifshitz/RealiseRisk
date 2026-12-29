"""
Runs the real backend for the browser tests, cut off from the internet.

Everything the backend sends to the outside is answered here from answers.json: the AI provider, the searches and the
pages they find. The key in a request decides how the AI behaves, so a test picks a behavior by saving that key.

Prints one line of JSON with two ports: `api` is the backend as people run it, `site` has the web app, the web pages
that get checked, and /stand-in/* to control all this. Stops when its input closes.
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import socket
import sys
import threading
from html import escape
from pathlib import Path
from typing import Any, Dict, List

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
for name in list(os.environ):  # settings of whoever runs the tests, which can include real keys
    if name.endswith(("_API_KEY", "_BASE_URL", "_MODEL")) or name in ("AI_PROVIDER", "SERPAPI_KEY", "ALLOWED_ORIGINS"):
        del os.environ[name]

import httpx  # noqa: E402
import uvicorn  # noqa: E402
from starlette.applications import Starlette  # noqa: E402
from starlette.requests import Request  # noqa: E402
from starlette.responses import HTMLResponse, JSONResponse, Response  # noqa: E402
from starlette.routing import Mount, Route  # noqa: E402
from starlette.staticfiles import StaticFiles  # noqa: E402

from backend import app as backend  # noqa: E402
from backend import pages, search  # noqa: E402
from backend.providers import http as provider_http  # noqa: E402

ANSWERS = json.loads((Path(__file__).parent / "answers.json").read_text("utf-8"))
STORY, POSTER, HEBREW, SOURCES = (ANSWERS[name] for name in ("story", "poster", "hebrew", "sources"))
BEHAVIOR = {key: name for name, key in ANSWERS["keys"].items()}


class State:
    """What happened since the last reset."""

    def __init__(self) -> None:
        self.sent: List[Dict[str, str]] = []  # requests to the AI provider
        self.problems: List[str] = []  # things that should never happen in a test
        self.dropped = 0  # requests to the AI provider that were cancelled
        self.released = asyncio.Event()  # lets slow answers through
        self.is_over = False


state: State


# ── The AI provider ──

def _claim(number: int, claim: Dict[str, str]) -> Dict[str, Any]:
    return {
        "claim_id": f"C{number}", "quote": claim["quote"], "claim_text": claim["text"], "claim_type": claim["type"],
        "topic": claim["topic"], "specificity": "high", "checkability": "high", "time_sensitivity": "low",
        "potential_harm": claim["harm"], "risk_signals": [claim["signal"]], "missing_context": [],
        "recommended_verification_steps": ["Look for a study"], "search_queries": [claim["text"]],
    }


def _analysis(about: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "claims": [_claim(i, claim) for i, claim in enumerate(about["claims"], start=1)],
        "manipulation_signals": {
            "language_cues": [], "structure_cues": [], "source_cues": [], "media_cues": [],
            "engagement_cues": about["pressure"],
        },
        "transparency": {"primary_sources_cited": "none", "evidence_quality_notes": []},
        "ai_generated": {"verdict": "unclear", "confidence": 0.3, "signals": []},
        "uncertainty_and_limits": [],
        "overall_risk": {"level": about["risk"], "confidence": 0.8, "rationale": ["No study is named"]},
        "summary": about["summary"],
        "notes": "",
    }


def _reading(message: str) -> Dict[str, Any]:
    """A quote from every source in the message, under the name the backend gave it."""
    sites = dict(re.findall(r"^(S\d+):\n<data_\w+>\nTitle: .*\nSite: (.+)$", message, re.M))
    quotes = [
        {"source": name, "quote": source["quote"], "note": "Says so directly.", "stance": source["stance"]}
        for name, site in sites.items() for source in SOURCES if source["url"].split("/")[2].endswith(site)
    ]
    return {"quotes": quotes, "summary": "What the sources say.", "gaps": []}


def _answer(body: Dict[str, Any]) -> Dict[str, Any]:
    """The answer to one kind of request, recognized by the fields it asks for."""
    message = json.dumps(body["input"][-1], ensure_ascii=False)  # the first one has the instructions
    about = next((a for a in (POSTER, HEBREW) if a["claims"][0]["quote"] in message), STORY)
    fields = body["text"]["format"]["schema"]["properties"]
    if "visible_text" in fields and '"input_image"' in message:
        return {
            "format": "poster", "visible_text": POSTER["visible_text"], "scene": "A poster with a bottle",
            "ai_labels": [], "ai_artifacts": [], "limits": [],
        }
    if "corrections" in fields:
        return {"corrections": [], "risk_level": about["risk"], "confidence": 0.8, "rationale": ["No study is named"], "summary": ""}
    if "quotes" in fields:
        return _reading(body["input"][-1]["content"][0]["text"])
    if "claims" in fields:
        return _analysis(about)
    raise AssertionError(f"The stand-in has no answer with the fields {', '.join(fields)}")


def _reply(content: Dict[str, Any]) -> httpx.Response:
    return httpx.Response(200, json={"status": "completed", "usage": {"input_tokens": 10, "output_tokens": 5}, **content})


def _error(status: int, code: str, message: str) -> httpx.Response:
    return httpx.Response(status, json={"error": {"code": code, "message": message}})


async def provider(request: httpx.Request) -> httpx.Response:
    """Speaks OpenAI's Responses API."""
    key = request.headers.get("authorization", "").removeprefix("Bearer ")
    state.sent.append({"url": str(request.url), "key": key})
    behavior = BEHAVIOR.get(key)
    if request.url.host != "api.openai.com" or behavior is None:
        raise AssertionError(f"Unexpected request to {request.url.host}")
    if behavior == "refused":
        return _error(401, "invalid_api_key", f"Incorrect API key provided: {key}")
    if request.method == "GET":
        return httpx.Response(200, json={"data": [{"id": "gpt-6.2-sol"}, {"id": "stand-in-model"}]})
    if behavior == "no_credit":
        return _error(429, "insufficient_quota", "You exceeded your current quota.")
    if behavior == "timeout":
        raise httpx.ReadTimeout("", request=request)
    if behavior == "not_json":
        return httpx.Response(200, text="<html>Bad gateway</html>")
    if behavior == "slow":
        asked_in = state
        try:
            await asked_in.released.wait()
        except asyncio.CancelledError:
            asked_in.dropped += 1
            raise
        if asked_in.is_over:  # left behind by a test that stopped waiting, so it must not reach the cache
            raise httpx.ReadTimeout("", request=request)

    body = json.loads(request.content)
    if body.get("tools"):
        found = [{"url": s["url"]} for s in SOURCES if s["about"] in body["input"]]
        return _reply({"output": [{"type": "web_search_call", "action": {"sources": found}}]})
    text = "I would rather talk about the weather." if behavior == "prose" else json.dumps(_answer(body))
    return _reply({"output": [{"type": "message", "content": [{"type": "output_text", "text": text}]}]})


# ── The rest of the internet ──

def _page(title: str, paragraphs: List[str], head: str = "", extra: str = "") -> str:
    text = "".join(f"<p>{escape(p)}</p>" for p in paragraphs)
    return (
        f'<!doctype html><html lang="en"><head><meta charset="utf-8"><title>{escape(title)}</title>{head}</head>'
        f"<body><article><h1>{escape(title)}</h1>{text}</article>{extra}</body></html>"
    )


async def searches(request: httpx.Request) -> httpx.Response:
    """Wikipedia and Europe PMC, which know nothing."""
    return httpx.Response(200, json={"query": {"search": []}, "resultList": {"result": []}})


_this_computer = httpx.AsyncHTTPTransport()
PICTURE = "http://pictures.example/poster.png"  # only the backend can reach it, as with sites that keep extensions out


async def sources(request: httpx.Request) -> httpx.Response:
    """The pages that look-ups find. The page that gets checked is a real one, on the site below."""
    if request.url.host == "127.0.0.1":
        return await _this_computer.handle_async_request(request)
    if str(request.url) == PICTURE:
        picture = (Path(__file__).parents[2] / "extension/icons/icon128.png").read_bytes()
        return httpx.Response(200, content=picture, headers={"Content-Type": "image/png"})
    source = next(s for s in SOURCES if s["url"] == str(request.url))
    return httpx.Response(200, html=_page("A source", [source["text"]]))


_find_address = socket.getaddrinfo


def find_address(host: Any, port: Any, *args: Any, **kwargs: Any) -> Any:
    """Only this computer can be reached. The sources look public, because the backend opens no others."""
    name = host.decode() if isinstance(host, bytes) else host
    if name in {url.split("/")[2] for url in [PICTURE, *(s["url"] for s in SOURCES)]}:
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.215.14", port))]
    if name not in (None, "localhost", "127.0.0.1"):
        state.problems.append(f"The backend tried to reach {name}")
        raise socket.gaierror(socket.EAI_NONAME, "The browser tests have no internet")
    return _find_address(host, port, *args, **kwargs)


# ── The web app, the pages to check, and the controls ──

MEMBERS = "Log in to read this story."
AUTHOR = '<meta name="author" content="A. Writer"><meta name="date" content="2026-12-01">'


async def story(request: Request) -> Response:
    return HTMLResponse(_page(STORY["title"], STORY["paragraphs"], AUTHOR))


async def members(request: Request) -> Response:
    """A story that only shows up in the reader's own browser, next to fields with private things in them."""
    script = f"""<input value="private address"><textarea>private draft</textarea><div contenteditable></div><script>
      document.querySelector('article').innerHTML = {json.dumps("".join(f"<p>{escape(p)}</p>" for p in STORY["paragraphs"]))};
    </script>"""
    return HTMLResponse(_page(STORY["title"], [MEMBERS], AUTHOR, script))


async def short(request: Request) -> Response:
    return HTMLResponse(_page("Almost nothing", ["Too short."]))


async def anything(request: Request) -> Response:
    """Another program that answers every request with a page."""
    return HTMLResponse("<h1>Hello from another program</h1>")


async def reset(request: Request) -> Response:
    global state
    state.is_over = True
    state.released.set()
    state = State()
    for cache in (backend.cache, backend.pages, pages._articles, search._titles, search._found):
        cache.__init__(max_items=cache.max_items)
    backend.limiter._buckets.clear()
    return Response()


async def release(request: Request) -> Response:
    state.released.set()
    return Response()


async def seen(request: Request) -> Response:
    return JSONResponse({"sent": state.sent, "dropped": state.dropped, "problems": state.problems})


site = Starlette(routes=[
    Route("/story", story), Route("/members", members), Route("/short", short),
    Route("/stand-in/reset", reset, methods=["POST"]), Route("/stand-in/release", release, methods=["POST"]),
    Route("/stand-in/seen", seen),
    Route("/providers", anything), Route("/analyze/text", anything, methods=["POST"]),
    Mount("/", StaticFiles(directory=ROOT / "web", html=True)),
])


def _guarded(handler: Any) -> httpx.MockTransport:
    async def handle(request: httpx.Request) -> httpx.Response:
        try:
            return await handler(request)
        except httpx.HTTPError:
            raise
        except Exception as e:
            state.problems.append(f"{type(e).__name__}: {e}")
            raise
    return httpx.MockTransport(handle)


async def main() -> None:
    global state
    state = State()
    provider_http.transport = _guarded(provider)
    provider_http.RETRY_DELAY_S = 0
    search.transport = _guarded(searches)
    pages.transport = _guarded(sources)
    socket.getaddrinfo = find_address

    ports = [socket.create_server(("127.0.0.1", 0)) for _ in range(2)]
    api_server = uvicorn.Server(uvicorn.Config(backend.app))  # logs what `uvicorn backend.app:app` logs
    site_server = uvicorn.Server(uvicorn.Config(site, log_config=None))
    print(json.dumps({"api": ports[0].getsockname()[1], "site": ports[1].getsockname()[1]}), flush=True)
    await asyncio.gather(*(server.serve(sockets=[port]) for server, port in zip((api_server, site_server), ports)))


def stop_with_the_tests() -> None:
    sys.stdin.read()
    os._exit(0)


if __name__ == "__main__":
    threading.Thread(target=stop_with_the_tests, daemon=True).start()
    asyncio.run(main())
