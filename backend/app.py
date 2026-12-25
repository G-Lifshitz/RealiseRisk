# backend/app.py
from __future__ import annotations

import base64
import binascii
import json
import re
from typing import Any, Dict, Optional

from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .cache import LRUCache
from .extract import fetch_and_extract
import os

from .llm import NotConfiguredError, OpenAICompatClient, analyze_with_llm, load_llm_config
from .models import AnalyzeImageBytesRequest, AnalyzeResponse, AnalyzeTextRequest, AnalyzeUrlRequest
from .ratelimit import TokenBucketLimiter
from .utils import client_ip, error_envelope, sha256_hex, stable_json_dumps
from .video import download_and_transcribe, is_video_url, platform_from_url
from .ai_detect import run_heuristics
from .vision import describe_image


app = FastAPI(title="MVP Risk Signals Backend", version="0.1.0")

# CORS: allow all for MVP (harden in production: restrict origins, methods, headers).
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

cache = LRUCache(max_items=512)
limiter = TokenBucketLimiter(rate_per_sec=0.5, burst=10.0, cost=1.0)
_SERPAPI_KEY: Optional[str] = os.getenv("SERPAPI_KEY", "").strip() or None


@app.exception_handler(NotConfiguredError)
async def not_configured(request: Request, exc: NotConfiguredError) -> JSONResponse:
    return JSONResponse(status_code=503, content=error_envelope(code="not_configured", message=str(exc)))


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


def _cache_key(mode: str, payload: Dict[str, Any]) -> str:
    raw = (mode + ":" + stable_json_dumps(payload)).encode("utf-8")
    return sha256_hex(raw)


@app.get("/healthz")
async def healthz() -> Dict[str, Any]:
    return {"ok": True}


@app.post("/analyze/text", response_model=AnalyzeResponse)
async def analyze_text(request: Request, body: AnalyzeTextRequest) -> JSONResponse:
    rl = _rate_limit_or_429(request)
    if rl:
        return rl

    meta = body.metadata.model_dump() if body.metadata else {}
    byline_present = bool(re.search(r"\bby\s+[a-z][a-z .'\\-]{2,40}\b", body.text[:3000].lower()))
    date_present = False 

    key = _cache_key("text", {"text": body.text, "metadata": meta})
    cached = cache.get(key)
    if cached is not None:
        return JSONResponse(content=cached)

    llm_cfg = load_llm_config()
    _, heuristic_signals = run_heuristics(body.text)
    try:
        llm = OpenAICompatClient(llm_cfg)
        resp = await analyze_with_llm(
            llm=llm,
            content=body.text,
            metadata=meta,
            byline_present=byline_present,
            date_present=date_present,
            enable_selfcheck=True,
            serpapi_key=_SERPAPI_KEY,
            heuristic_signals=heuristic_signals or None,
        )
    except Exception as e:
        return JSONResponse(
            status_code=500,
            content=error_envelope(code="llm_error", message="LLM analysis failed.", details={"exception": str(e)}),
        )

    payload = resp.model_dump()
    cache.set(key, payload)
    return JSONResponse(content=payload)


@app.post("/analyze/image", response_model=AnalyzeResponse)
async def analyze_image(
    request: Request,
    file: UploadFile = File(...),
    metadata: Optional[str] = Form(None),
) -> JSONResponse:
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

    return await _analyze_image(await file.read(), file.filename, meta)


@app.post("/analyze/image/bytes", response_model=AnalyzeResponse)
async def analyze_image_bytes(request: Request, body: AnalyzeImageBytesRequest) -> JSONResponse:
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
    return await _analyze_image(image_bytes, body.filename, meta)


async def _analyze_image(image_bytes: bytes, filename: Optional[str], meta: Dict[str, Any]) -> JSONResponse:
    llm_cfg = load_llm_config()
    description, vision_err = await describe_image(llm_cfg, image_bytes)

    if not description:
        return JSONResponse(
            status_code=422,
            content=error_envelope(
                code="vision_failed",
                message="Could not analyze image content.",
                details={"error": vision_err},
            ),
        )

    key = _cache_key("image", {"description": description, "metadata": meta})
    cached = cache.get(key)
    if cached is not None:
        return JSONResponse(content=cached)

    try:
        llm = OpenAICompatClient(llm_cfg)
        resp = await analyze_with_llm(
            llm=llm,
            content=description,
            metadata={**meta, "source": "image", "filename": filename},
            byline_present=False,
            date_present=False,
            enable_selfcheck=True,
            serpapi_key=_SERPAPI_KEY,
        )
    except Exception as e:
        return JSONResponse(
            status_code=500,
            content=error_envelope(code="llm_error", message="LLM analysis failed.", details={"exception": str(e)}),
        )

    payload = resp.model_dump()
    cache.set(key, payload)
    return JSONResponse(content=payload)


@app.post("/analyze/url", response_model=AnalyzeResponse)
async def analyze_url(request: Request, body: AnalyzeUrlRequest) -> JSONResponse:
    rl = _rate_limit_or_429(request)
    if rl:
        return rl

    meta = body.metadata.model_dump() if body.metadata else {}
    url = body.url.strip()

    # Cache by URL only for MVP (note: URL content can change; consider ETag/time-based invalidation later).
    key = _cache_key("url", {"url": url, "metadata": meta})
    cached = cache.get(key)
    if cached is not None:
        return JSONResponse(content=cached)

    llm_cfg = load_llm_config()

    if is_video_url(url):
        transcript, _ = await download_and_transcribe(url, llm_cfg)
        if transcript:
            platform = platform_from_url(url)
            try:
                llm = OpenAICompatClient(llm_cfg)
                resp = await analyze_with_llm(
                    llm=llm,
                    content=transcript,
                    metadata={**meta, "url": url, "source": "video_transcript", "platform": platform},
                    byline_present=False,
                    date_present=False,
                    enable_selfcheck=True,
                )
            except Exception as e:
                return JSONResponse(
                    status_code=500,
                    content=error_envelope(code="llm_error", message="LLM analysis failed.", details={"exception": str(e)}),
                )
            payload = resp.model_dump()
            cache.set(key, payload)
            return JSONResponse(content=payload)
        # Video download failed — fall through to text extraction

    ex = await fetch_and_extract(url)
    if not ex.ok:
        return JSONResponse(
            status_code=422,
            content=error_envelope(
                code="extraction_failed",
                message="Could not extract article text from the URL. Consider using paste-text workflow.",
                details={"url": url, "error": ex.error, "details": ex.details, "title": ex.title},
            ),
        )

    _, heuristic_signals = run_heuristics(ex.text)
    try:
        llm = OpenAICompatClient(llm_cfg)
        resp = await analyze_with_llm(
            llm=llm,
            content=ex.text,
            metadata={**meta, "url": url, "extraction": {"title": ex.title}},
            byline_present=bool(ex.byline_present),
            date_present=bool(ex.date_present),
            enable_selfcheck=True,
            serpapi_key=_SERPAPI_KEY,
            heuristic_signals=heuristic_signals or None,
        )
    except Exception as e:
        return JSONResponse(
            status_code=500,
            content=error_envelope(code="llm_error", message="LLM analysis failed.", details={"exception": str(e)}),
        )

    payload = resp.model_dump()
    cache.set(key, payload)
    return JSONResponse(content=payload)
