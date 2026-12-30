from __future__ import annotations

import pytest

from backend import app as app_module
from backend import video
from backend.extract import ExtractResult
from backend.models import AnalyzeResponse
from backend.providers import ProviderError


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
        r = client.post("/analyze/text", json={"text": "By Jane Doe\n\nA supplement cures diabetes."})
        assert r.status_code == 200
        assert r.json()["overall_risk"]["level"] == "high"
    assert len(llm_calls) == 1
    assert llm_calls[0]["byline_present"] is True


@pytest.mark.parametrize("text", ["Deaths rose, a rise caused by the new road.", "Powered by wordpress", "No byline here."])
def test_a_pasted_text_without_a_byline_leaves_author_and_date_open(client, llm_calls, text):
    client.post("/analyze/text", json={"text": text})
    assert (llm_calls[0]["byline_present"], llm_calls[0]["date_present"]) == (None, None)


def test_url_passes_extracted_article_to_llm(client, llm_calls, monkeypatch):
    async def fake_extract(url, **_):
        return ExtractResult(ok=True, text="Article body", title="Title", byline_present=False, date_present=True)

    monkeypatch.setattr(app_module, "fetch_and_extract", fake_extract)
    r = client.post("/analyze/url", json={"url": "https://example.com/a"})
    assert r.status_code == 200
    assert llm_calls[0]["content"] == "Article body"
    assert llm_calls[0]["date_present"] is True
    assert llm_calls[0]["source_type"] == "article"


def test_url_reports_extraction_failure(client, monkeypatch):
    async def fake_extract(url, **_):
        return ExtractResult(ok=False, text="", error="blocked")

    monkeypatch.setattr(app_module, "fetch_and_extract", fake_extract)
    r = client.post("/analyze/url", json={"url": "https://example.com/a"})
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "extraction_failed"


def test_empty_text_is_rejected(client):
    assert client.post("/analyze/text", json={"text": ""}).status_code == 422


def test_a_text_that_is_too_long_says_so_without_repeating_it(client, llm_calls):
    r = client.post("/analyze/text", json={"text": "secret " * 30_000})
    assert r.status_code == 422
    assert r.json()["error"]["message"] == "The text is too long. The most is 200,000 characters."
    assert "secret" not in r.text and llm_calls == []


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
    assert r.json()["error"]["code"] == "not_configured"
    assert "Settings" in r.json()["error"]["message"]


@pytest.mark.parametrize("encoding", ["multipart", "base64"])
def test_image_endpoints_share_the_same_pipeline(client, llm_calls, monkeypatch, encoding):
    seen = []

    async def fake_describe(llm, image_bytes):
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
    assert llm_calls[0]["source_type"] == "image"
    assert (llm_calls[0]["byline_present"], llm_calls[0]["date_present"]) == (None, None)


def test_invalid_base64_image_is_rejected(client):
    r = client.post("/analyze/image/bytes", json={"base64": "not base64!"})
    assert r.status_code == 400


def test_cache_is_separate_per_provider_and_model(client, llm_calls):
    choices = [
        {},
        {"X-AI-Provider": "anthropic", "X-AI-Key": "user-key"},
        {"X-AI-Provider": "openai", "X-AI-Key": "user-key", "X-AI-Model": "other-model"},
    ]
    for headers in choices * 2:
        assert client.post("/analyze/text", json={"text": "hi"}, headers=headers).status_code == 200
    assert [(c["llm"].provider, c["llm"].model) for c in llm_calls] == [
        ("openai", "gpt-6.2-sol"), ("anthropic", "claude-haiku-5-5"), ("openai", "other-model"),
    ]


def test_unknown_result_is_not_cached(client, llm_calls, analysis):
    analysis["overall_risk"]["level"] = "unknown"
    for _ in range(2):
        client.post("/analyze/text", json={"text": "hi"})
    assert len(llm_calls) == 2


def test_unexpected_errors_do_not_leak_details(client, monkeypatch, caplog):
    async def broken(**kwargs):
        raise RuntimeError(f"Illegal header value: {kwargs['llm']._key}")

    monkeypatch.setattr(app_module, "analyze_with_llm", broken)
    r = client.post("/analyze/text", json={"text": "hi"}, headers={"X-AI-Provider": "openai", "X-AI-Key": "user-key"})
    assert r.status_code == 500
    assert "user-key" not in r.text + caplog.text
    assert "RuntimeError" in caplog.text


VIDEO_URL = "https://www.youtube.com/watch?v=abc"


def test_video_is_transcribed_and_analyzed(client, llm_calls, monkeypatch):
    async def fake(url, llm):
        return "Drink this and be cured"

    monkeypatch.setattr(app_module, "download_and_transcribe", fake)
    assert client.post("/analyze/url", json={"url": VIDEO_URL}).status_code == 200
    assert llm_calls[0]["content"] == "Drink this and be cured"
    assert llm_calls[0]["source_type"] == "video_transcript"
    assert (llm_calls[0]["byline_present"], llm_calls[0]["date_present"]) == (None, None)


def test_a_video_is_transcribed_once_even_if_the_analysis_fails(client, monkeypatch, analysis):
    transcribed = []

    async def fake(url, llm):
        transcribed.append(url)
        return "Drink this and be cured"

    async def failing(**kwargs):
        raise ProviderError("rate_limited", "Wait a minute.", 429)

    monkeypatch.setattr(app_module, "download_and_transcribe", fake)
    monkeypatch.setattr(app_module, "analyze_with_llm", failing)
    for _ in range(2):
        assert client.post("/analyze/url", json={"url": VIDEO_URL}).status_code == 429
    assert len(transcribed) == 1


def test_provider_without_transcription_says_so(client, llm_calls):
    r = client.post("/analyze/url", json={"url": VIDEO_URL}, headers={"X-AI-Provider": "anthropic", "X-AI-Key": "k"})
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "unsupported"
    assert "can't transcribe" in r.json()["error"]["message"]
    assert not llm_calls


def test_failed_video_on_a_post_falls_back_to_the_page_text(client, llm_calls, monkeypatch):
    async def no_video(url, llm):
        raise ProviderError("video_failed", "No video", 422)

    async def fake_extract(url, **_):
        return ExtractResult(ok=True, text="Post text", byline_present=False, date_present=False)

    monkeypatch.setattr(app_module, "download_and_transcribe", no_video)
    monkeypatch.setattr(app_module, "fetch_and_extract", fake_extract)
    assert client.post("/analyze/url", json={"url": "https://www.reddit.com/r/a/1"}).status_code == 200
    assert "not transcribed" in llm_calls[0]["metadata"]["note"]
    assert llm_calls[0]["source_type"] == "social_post"
    assert (llm_calls[0]["byline_present"], llm_calls[0]["date_present"]) == (None, None)
    assert client.post("/analyze/url", json={"url": VIDEO_URL}).json()["error"]["message"] == "No video"


def test_video_link_cannot_smuggle_options_into_yt_dlp(client, monkeypatch):
    async def must_not_run(*args, **kwargs):
        raise AssertionError("yt-dlp was started")

    monkeypatch.setattr(video.asyncio, "create_subprocess_exec", must_not_run)
    r = client.post("/analyze/url", json={"url": "--exec=evil.youtube.com"})
    assert r.json()["error"]["code"] == "video_failed"


def test_downloaded_video_goes_to_the_transcription_api(client, llm_calls, provider, monkeypatch):
    class Done:
        returncode = 0

        async def wait(self):
            return 0

    async def fake_yt_dlp(*args, **kwargs):
        assert args[-2:] == ("--", VIDEO_URL)
        with open(args[args.index("-o") + 1] % {"ext": "m4a"}, "wb") as f:
            f.write(b"sound")
        return Done()

    monkeypatch.setattr(video, "_yt_dlp_bin", lambda: "yt-dlp")
    monkeypatch.setattr(video.asyncio, "create_subprocess_exec", fake_yt_dlp)
    provider.reply({"text": "Spoken words"})
    assert client.post("/analyze/url", json={"url": VIDEO_URL}).status_code == 200
    sent = provider.requests[0]
    assert str(sent.url) == "https://api.openai.com/v1/audio/transcriptions"
    assert b"gpt-transcribe" in sent.content and b"sound" in sent.content
    assert llm_calls[0]["content"] == "Spoken words"
