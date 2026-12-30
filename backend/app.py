# backend/app.py
from __future__ import annotations

import base64
import binascii
import json
import os
from dataclasses import asdict
from typing import Any, Awaitable, Callable, Dict, Optional

import httpx
from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response

from . import bylines
from .ai_detect import run_heuristics
from .analysis import analyze_with_llm
from .cache import LRUCache
from .crosscheck import cross_check
from .extract import ExtractResult, extract_html, fetch_and_extract, is_twitter_url
from .middleware import ID_HEADER, AnswerErrors, StopWhenGone, stop
from .models import (
    AnalyzeImageBytesRequest, AnalyzeReply, AnalyzeTextRequest, AnalyzeUrlRequest, CheckRequest, CheckResponse,
    ImageRequest, PageRequest, PageResponse, StopRequest, Usage,
)
from .origins import OriginGuard, allowed_origins
from .pages import IMAGE_HEADERS, MAX_IMAGE_BYTES, PrivateAddress, TooLarge, download
from .providers import HEADERS, ProviderError, client_from_request, describe_providers, is_local
from .providers.client import ProviderClient
from .ratelimit import TokenBucketLimiter
from .search import SEARCH_FAILED
from .shared import SharedWork
from .utils import client_ip, error_envelope, matching_domain, sha256_hex, stable_json_dumps
from .video import download_and_transcribe, is_video_url, may_be_text_post, platform_from_url
from .vision import describe_image

app = FastAPI(title="RealiseRisk API", version="0.1.0")

_ORIGINS = allowed_origins()
app.add_middleware(StopWhenGone)
app.add_middleware(AnswerErrors)  # inside the CORS layer, so browsers can read the message
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=_ORIGINS.pattern,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", ID_HEADER, *HEADERS],
)
app.add_middleware(OriginGuard, allowed=_ORIGINS)  # added last, so it runs first

cache = LRUCache(max_items=512)
pages = LRUCache(max_items=32)  # so /page and the analysis that follows it open a link only once
limiter = TokenBucketLimiter(rate_per_sec=0.5, burst=20.0, cost=1.0)  # one analysis is followed by several checks
_SOCIAL_DOMAINS = ("twitter.com", "x.com", "instagram.com", "facebook.com", "reddit.com", "threads.net", "bsky.app")
_SERPAPI_KEY: Optional[str] = os.getenv("SERPAPI_KEY", "").strip() or None


@app.exception_handler(ProviderError)
async def provider_error(request: Request, exc: ProviderError) -> JSONResponse:
    # A request can fail after some of its AI calls were paid for.
    llm: Optional[ProviderClient] = getattr(request.state, "llm", None)
    details = {"usage": llm.meter.used.model_dump()} if llm and llm.meter.used.calls else None
    return JSONResponse(status_code=exc.status, content=error_envelope(code=exc.code, message=exc.message, details=details))


@app.exception_handler(RequestValidationError)
async def invalid_request(request: Request, exc: RequestValidationError) -> JSONResponse:
    """Say what is wrong. FastAPI's own answer has no message for the apps, and repeats what was sent."""
    first = exc.errors()[0]
    name = ".".join(str(part) for part in first["loc"] if part != "body")
    message = f"The request has a problem with {name or 'its body'}: {first['msg']}."
    if first["type"] == "string_too_long":
        message = f"The {name} is too long. The most is {first['ctx']['max_length']:,} characters."
    return JSONResponse(status_code=422, content=error_envelope(code="bad_request", message=message))


def _rate_limit_or_429(request: Request) -> Optional[JSONResponse]:
    ip = client_ip(request)
    allowed, retry_after = limiter.allow(ip)
    if allowed:
        return None
    return JSONResponse(
        status_code=429,
        content=error_envelope(
            code="rate_limited",
            message="Too many requests. Retry later.",
            details={"retry_after_seconds": round(retry_after, 2)},
        ),
        headers={"Retry-After": str(int(max(1.0, retry_after)))},
    )


def _cache_key(mode: str, llm: ProviderClient, payload: Dict[str, Any]) -> str:
    """Results differ per model, so each one gets its own entry. The API key is not part of it."""
    source = {"provider": llm.provider, "model": llm.model, "base_url": llm.base_url}
    return sha256_hex(f"{mode}:{stable_json_dumps([source, payload])}".encode("utf-8"))


async def _client(request: Request) -> ProviderClient:
    request.state.llm = await client_from_request(request)
    return request.state.llm


def _save(key: str, payload: Dict[str, Any]) -> None:
    """Keep an answer. Showing it again uses no AI, so it doesn't keep what it cost."""
    cache.set(key, {**payload, "usage": Usage(cost_usd=0.0, from_earlier=True).model_dump()})


_shared = SharedWork()


async def _once(key: str, work: Callable[[], Awaitable[Any]]) -> Any:
    """
    The saved answer if there is one. When the same check is still running, wait for its answer instead of paying
    twice. The AI calls stop only when nobody waits for that check any more.
    """
    return await _shared.run(key, work, saved=lambda: cache.get(key))


async def _analyze(key: str, llm: ProviderClient, **kwargs: Any) -> JSONResponse:
    resp = await analyze_with_llm(llm=llm, **kwargs)
    payload = {**resp.model_dump(), "usage": llm.meter.used.model_dump()}
    # Without a usable answer it should be possible to retry. An answer that says "unknown" would only cost the same again.
    if resp.overall_risk.level != "unknown" or resp.ai_generated:
        _save(key, payload)
    return JSONResponse(content=payload)


@app.get("/healthz")
async def healthz() -> Dict[str, Any]:
    return {"ok": True}


@app.post("/stop")
async def stop_request(body: StopRequest) -> Dict[str, Any]:
    """Stop a request that was sent with this X-Request-Id. Closing its connection does the same."""
    stop(body.id)
    return {"ok": True}


@app.get("/providers")
async def providers() -> Dict[str, Any]:
    """AI providers to choose from, and whether this server already has a key for them."""
    return describe_providers()


@app.post("/providers/test")
async def test_provider(request: Request) -> JSONResponse:
    """Check the key in the X-AI-* headers by listing the models it can use. Does not spend any tokens."""
    rl = _rate_limit_or_429(request)
    if rl:
        return rl
    llm = await client_from_request(request, need_model=False)  # people pick the model from this list
    models = await llm.list_models()
    return JSONResponse(content={"provider": llm.provider, "default_model": llm.info.default_model, "models": models})


@app.post("/analyze/text", response_model=AnalyzeReply)
async def analyze_text(request: Request, body: AnalyzeTextRequest) -> Any:
    rl = _rate_limit_or_429(request)
    if rl:
        return rl

    meta = body.metadata.model_dump() if body.metadata else {}

    llm = await _client(request)
    key = _cache_key("text", llm, {"text": body.text, "metadata": meta})
    _, heuristic_signals = run_heuristics(body.text)
    byline_present, date_present = bylines.in_text(body.text)
    return await _once(key, lambda: _analyze(
        key,
        llm=llm,
        content=body.text,
        metadata=meta,
        byline_present=byline_present,
        date_present=date_present,
        source_type="text",
        heuristic_signals=heuristic_signals or None,
    ))


@app.post("/check", response_model=CheckResponse)
async def check_claim(request: Request, body: CheckRequest) -> JSONResponse:
    """Compare one claim with other sources. Apps call this for each claim that /analyze returned."""
    rl = _rate_limit_or_429(request)
    if rl:
        return rl

    llm = await _client(request)
    key = _cache_key("check", llm, body.model_dump(exclude={"claim": {"claim_id"}}))
    result = await _once(key, lambda: _look_up(key, llm, body))
    return JSONResponse(content={**result, "claim_id": body.claim.claim_id})


async def _look_up(key: str, llm: ProviderClient, body: CheckRequest) -> Dict[str, Any]:
    checked = await cross_check(llm, body.claim, source_url=body.source_url, serpapi_key=_SERPAPI_KEY)
    checked.usage = llm.meter.used
    result = checked.model_dump()
    # Finding nothing may be a passing problem, so it should be possible to retry. If every search worked and the AI
    # read the pages, asking again would only cost the same again.
    if checked.evidence or (checked.pages_read and not any(limit.startswith(SEARCH_FAILED) for limit in checked.limits)):
        _save(key, result)
    return result


@app.post("/analyze/image", response_model=AnalyzeReply)
async def analyze_image(
    request: Request,
    file: UploadFile = File(...),
    metadata: Optional[str] = Form(None),
) -> Any:
    rl = _rate_limit_or_429(request)
    if rl:
        return rl

    try:
        meta: Dict[str, Any] = json.loads(metadata) if metadata else {}
        if not isinstance(meta, dict):
            raise ValueError("metadata must be a JSON object")
    except Exception as e:
        return JSONResponse(
            status_code=400,
            content=error_envelope(code="bad_request", message="Invalid metadata JSON.", details={"exception": str(e)}),
        )

    llm = await _client(request)
    return await _analyze_image(llm, await file.read(), file.filename, meta)


@app.post("/analyze/image/bytes", response_model=AnalyzeReply)
async def analyze_image_bytes(request: Request, body: AnalyzeImageBytesRequest) -> Any:
    """Same as /analyze/image, for clients that send base64 JSON instead of a multipart form."""
    rl = _rate_limit_or_429(request)
    if rl:
        return rl

    try:
        image_bytes = base64.b64decode(body.base64, validate=True)
    except (binascii.Error, ValueError):
        return JSONResponse(
            status_code=400,
            content=error_envelope(code="bad_request", message="Image is not valid base64."),
        )
    meta = body.metadata.model_dump() if body.metadata else {}
    llm = await _client(request)
    return await _analyze_image(llm, image_bytes, body.filename, meta)


async def _analyze_image(
    llm: ProviderClient, image_bytes: bytes, filename: Optional[str], meta: Dict[str, Any]
) -> Any:
    key = _cache_key("image", llm, {"image": sha256_hex(image_bytes), "metadata": meta})
    return await _once(key, lambda: _describe_and_analyze(key, llm, image_bytes, filename, meta))


async def _describe_and_analyze(
    key: str, llm: ProviderClient, image_bytes: bytes, filename: Optional[str], meta: Dict[str, Any]
) -> Any:
    # Kept apart from the analysis: if that fails, trying again should not pay for the description again.
    description_key = _cache_key("description", llm, {"image": sha256_hex(image_bytes)})
    description, vision_err = cache.get(description_key), None
    if not description:
        description, vision_err = await describe_image(llm, image_bytes)
        cache.set(description_key, description)
    if not description:
        return JSONResponse(
            status_code=422,
            content=error_envelope(
                code="vision_failed", message="Could not analyze image content.",
                details={"error": vision_err, "usage": llm.meter.used.model_dump()},
            ),
        )

    return await _analyze(
        key,
        llm=llm,
        content=description,
        metadata={**meta, "source": "image", "filename": filename},
        byline_present=None,
        date_present=None,
        source_type="image",
    )


async def _read_link(request: Request, url: str, html: Optional[str]) -> ExtractResult:
    """The text behind a link: from the reader's own browser if it sent the page, otherwise by opening the link."""
    local = is_local(request)
    key = sha256_hex(stable_json_dumps([url, html, local]).encode("utf-8"))
    saved = pages.get(key)
    if saved is not None:
        return saved
    ex = None
    if html and not is_twitter_url(url):  # a post is surrounded by other people's posts
        ex = extract_html(html)
    if ex is None or not ex.ok:
        ex = await fetch_and_extract(url, public_only=not local)
    if ex.ok:
        pages.set(key, ex)
    return ex


def _unreadable(url: str, ex: ExtractResult) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content=error_envelope(
            code="extraction_failed",
            message=ex.error or "This page could not be read. Try pasting the text instead.",
            details={"url": url, "details": ex.details, "title": ex.title},
        ),
    )


@app.post("/page", response_model=PageResponse)
async def read_page(request: Request, body: PageRequest) -> Any:
    """The text of a link, so apps can show it while the analysis runs. Uses no AI."""
    rl = _rate_limit_or_429(request)
    if rl:
        return rl
    url = body.url.strip()
    if body.video and is_video_url(url):
        return PageResponse()
    ex = await _read_link(request, url, body.html)
    return PageResponse(title=ex.title, text=ex.text) if ex.ok else _unreadable(url, ex)


@app.post("/image")
async def read_image(request: Request, body: ImageRequest) -> Response:
    """The image behind a link. The extension asks for it when an image's own site doesn't let extensions load it."""
    rl = _rate_limit_or_429(request)
    if rl:
        return rl
    try:
        found = await download(body.url.strip(), kinds=("image/",), headers=IMAGE_HEADERS, max_bytes=MAX_IMAGE_BYTES)
    except TooLarge:
        message = "This image is too large to open."
    except (PrivateAddress, httpx.HTTPError, httpx.InvalidURL, TimeoutError, ValueError):
        message = "This image could not be opened."
    else:
        if found.content:
            # Only ever read by our own code. A browser that is sent here by a link must not run an SVG's scripts.
            headers = {"Content-Disposition": "attachment", "X-Content-Type-Options": "nosniff"}
            return Response(found.content, media_type=found.headers["content-type"], headers=headers)
        message = "This image could not be opened."
    return JSONResponse(status_code=422, content=error_envelope(code="image_failed", message=message))


@app.post("/analyze/url", response_model=AnalyzeReply)
async def analyze_url(request: Request, body: AnalyzeUrlRequest) -> Any:
    rl = _rate_limit_or_429(request)
    if rl:
        return rl

    meta = body.metadata.model_dump() if body.metadata else {}
    url = body.url.strip()

    llm = await _client(request)
    video_error: Optional[ProviderError] = None
    may_have_video = is_video_url(url)
    if may_have_video and body.video:
        key = _cache_key("video", llm, {"url": url, "metadata": meta})
        try:
            return await _once(key, lambda: _transcribe_and_analyze(key, llm, url, meta))
        except _NoTranscript as e:
            if not may_be_text_post(url):
                raise e.error
            video_error = e.error

    ex = await _read_link(request, url, body.html)
    if not ex.ok:
        if video_error:
            raise video_error
        return _unreadable(url, ex)

    page_meta: Dict[str, Any] = {**meta, "url": url, "extraction": {"title": ex.title}}
    if may_have_video:
        page_meta["note"] = "Only the page text was read. Any video on the page was not transcribed."
    # Everything the analysis gets to see. The page's HTML is left out: it differs a little on every visit.
    page_key = _cache_key("url", llm, {"page": asdict(ex), "metadata": page_meta})
    _, heuristic_signals = run_heuristics(ex.text)
    is_post = matching_domain(url, _SOCIAL_DOMAINS) is not None
    return await _once(page_key, lambda: _analyze(
        page_key,
        llm=llm,
        content=ex.text,
        metadata=page_meta,
        # Every post has an author and a date, so not finding them only means that we can't read them.
        byline_present=ex.byline_present or None if is_post else ex.byline_present,
        date_present=ex.date_present or None if is_post else ex.date_present,
        source_type="social_post" if is_post else "article",
        heuristic_signals=heuristic_signals or None,
    ))


class _NoTranscript(Exception):
    """There is no video to read here, but the page may have text."""

    def __init__(self, error: ProviderError) -> None:
        super().__init__(error.code)
        self.error = error


async def _transcribe_and_analyze(key: str, llm: ProviderClient, url: str, meta: Dict[str, Any]) -> JSONResponse:
    # Kept apart from the analysis: if that fails, trying again should not pay for the transcript again.
    transcript_key = _cache_key("transcript", llm, {"url": url})
    transcript = cache.get(transcript_key)
    if not transcript:
        try:
            transcript = await download_and_transcribe(url, llm)
        except ProviderError as e:
            raise _NoTranscript(e) if e.code in ("video_failed", "unsupported") else e
        cache.set(transcript_key, transcript)
    return await _analyze(
        key,
        llm=llm,
        content=transcript,
        metadata={**meta, "url": url, "source": "video_transcript", "platform": platform_from_url(url)},
        byline_present=None,
        date_present=None,
        source_type="video_transcript",
    )
