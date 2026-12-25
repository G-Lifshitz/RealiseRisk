from __future__ import annotations

import pytest

from backend import app as app_module
from backend.extract import ExtractResult
from backend.models import AnalyzeResponse


@pytest.fixture
def llm_calls(monkeypatch, analysis):
    """Replace the LLM pipeline and collect the arguments it was called with."""
    calls = []

    async def fake(**kwargs):
        calls.append(kwargs)
        return AnalyzeResponse.model_validate(analysis)

    monkeypatch.setattr(app_module, "analyze_with_llm", fake)
    return calls


def test_healthz(client):
    assert client.get("/healthz").json() == {"ok": True}


def test_text_is_analyzed_once_then_cached(client, llm_calls):
    for _ in range(2):
        r = client.post("/analyze/text", json={"text": "By Jane Doe. A supplement cures diabetes."})
        assert r.status_code == 200
        assert r.json()["overall_risk"]["level"] == "high"
    assert len(llm_calls) == 1
    assert llm_calls[0]["byline_present"] is True


def test_url_passes_extracted_article_to_llm(client, llm_calls, monkeypatch):
    async def fake_extract(url):
        return ExtractResult(ok=True, text="Article body", title="Title", byline_present=False, date_present=True)

    monkeypatch.setattr(app_module, "fetch_and_extract", fake_extract)
    r = client.post("/analyze/url", json={"url": "https://example.com/a"})
    assert r.status_code == 200
    assert llm_calls[0]["content"] == "Article body"
    assert llm_calls[0]["date_present"] is True


def test_url_reports_extraction_failure(client, monkeypatch):
    async def fake_extract(url):
        return ExtractResult(ok=False, text="", error="blocked")

    monkeypatch.setattr(app_module, "fetch_and_extract", fake_extract)
    r = client.post("/analyze/url", json={"url": "https://example.com/a"})
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "extraction_failed"


def test_empty_text_is_rejected(client):
    assert client.post("/analyze/text", json={"text": ""}).status_code == 422


def test_rate_limit_returns_retry_after(client, llm_calls):
    codes = [client.post("/analyze/text", json={"text": "hi"}) for _ in range(11)]
    assert codes[9].status_code == 200
    assert codes[10].status_code == 429
    assert int(codes[10].headers["Retry-After"]) >= 1


@pytest.mark.parametrize(
    "path, kwargs",
    [
        ("/analyze/text", {"json": {"text": "hi"}}),
        ("/analyze/url", {"json": {"url": "https://example.com"}}),
        ("/analyze/image", {"files": {"file": ("a.png", b"x")}}),
    ],
)
def test_missing_api_key_is_a_readable_error(client, monkeypatch, path, kwargs):
    monkeypatch.delenv("OPENAI_API_KEY")
    r = client.post(path, **kwargs)
    assert r.status_code == 503
    assert r.json()["error"]["message"] == "OPENAI_API_KEY is not set."


@pytest.mark.parametrize("encoding", ["multipart", "base64"])
def test_image_endpoints_share_the_same_pipeline(client, llm_calls, monkeypatch, encoding):
    seen = []

    async def fake_describe(cfg, image_bytes):
        seen.append(image_bytes)
        return "A screenshot of a headline", None

    monkeypatch.setattr(app_module, "describe_image", fake_describe)
    if encoding == "multipart":
        r = client.post("/analyze/image", files={"file": ("a.png", b"pixels")})
    else:
        payload = {"base64": "cGl4ZWxz", "filename": "a.png", "metadata": {"platform": "mobile"}}
        r = client.post("/analyze/image/bytes", json=payload)
    assert r.status_code == 200
    assert seen == [b"pixels"]
    assert llm_calls[0]["metadata"]["filename"] == "a.png"


def test_invalid_base64_image_is_rejected(client):
    r = client.post("/analyze/image/bytes", json={"base64": "not base64!"})
    assert r.status_code == 400
