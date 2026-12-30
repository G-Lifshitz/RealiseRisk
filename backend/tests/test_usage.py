"""What a check used and about what it cost."""
from __future__ import annotations

import asyncio
import base64
import json
import logging

import httpx
import pytest

from backend import app as app_module
from backend.providers import ProviderError, usage
from backend.providers import http as provider_http
from backend.providers.anthropic import AnthropicClient
from backend.providers.client import _runs_locally
from backend.providers.registry import PROVIDERS
from backend.providers.usage import Meter

CLAUDE = {"X-AI-Provider": "anthropic", "X-AI-Key": "KEY123", "X-AI-Model": "claude-opus-5-6"}


def claude() -> AnthropicClient:
    return AnthropicClient(PROVIDERS["anthropic"], model="claude-opus-5-6", key="KEY123", base_url="https://x.example/v1")


def answer(value, **used) -> dict:
    text = value if isinstance(value, str) else json.dumps(value)
    return {"stop_reason": "end_turn", "content": [{"type": "text", "text": text}], "usage": used}


def model_answer(analysis: dict) -> dict:
    analysis["transparency"] = {"primary_sources_cited": "none", "evidence_quality_notes": []}
    return {**analysis, "ai_generated": {"verdict": "unclear", "confidence": 0.3, "signals": []}}


REVIEW = {"corrections": [], "risk_level": "high", "confidence": 0.9, "rationale": [], "summary": ""}


# --- Prices ---


def test_cost_counts_tokens_cache_and_searches():
    used = {
        "input_tokens": 1_000_000, "output_tokens": 100_000, "cache_read_input_tokens": 1_000_000,
        "cache_creation_input_tokens": 100_000, "server_tool_use": {"web_search_requests": 3},
    }
    assert usage.cost_of("claude-opus-5-6", used) == pytest.approx(4 + 2 + 0.20 + 0.50 + 0.03)


def test_long_prompts_cost_more_on_haiku():
    assert usage.cost_of("claude-haiku-5-5", {"input_tokens": 100_000}) == pytest.approx(0.01)
    assert usage.cost_of("claude-haiku-5-5", {"input_tokens": 200_000}) == pytest.approx(0.10)


def test_unknown_models_have_no_price():
    assert usage.cost_of("some-model", {"input_tokens": 5}) is None


def test_a_name_with_a_date_has_the_same_price():
    assert usage.cost_of("claude-haiku-4-5-20251001", {"input_tokens": 1_000_000}) == 1


def test_an_answer_by_a_fallback_model_is_priced_per_attempt():
    used = {
        "input_tokens": 1000, "output_tokens": 100,
        "iterations": [
            {"type": "message", "model": "claude-opus-5-6", "input_tokens": 1000, "output_tokens": 0},
            {"type": "fallback_message", "model": "claude-opus-4-8", "input_tokens": 1000, "output_tokens": 100},
        ],
    }
    assert usage.cost_of("claude-opus-4-8", used) == pytest.approx((1000 * 4 + 1000 * 5 + 100 * 25) / 1_000_000)
    used["iterations"][1]["model"] = "claude-unheard-of"
    assert usage.cost_of("claude-unheard-of", used) is None


# --- Counting ---


def test_each_call_is_reported_without_content_or_key(provider, caplog, monkeypatch):
    monkeypatch.setattr(usage, "total", 0.0)
    provider.reply(answer("ANSWER", input_tokens=1000, output_tokens=200))
    with caplog.at_level(logging.INFO, logger="uvicorn.error"):
        asyncio.run(claude().complete(system="SYSTEM", user="CONTENT"))
    assert caplog.messages[-1] == "AI call: claude-opus-5-6, 1,000 tokens in, 200 out, about $0.0080, $0.01 since the start"


@pytest.mark.parametrize("data, read, reused, written", [
    ({"usage": {"prompt_tokens": 10, "completion_tokens": 5, "prompt_tokens_details": {"cached_tokens": 4}}}, 10, 4, 5),
    ({"usage": {"input_tokens": 10, "output_tokens": 5, "input_tokens_details": {"cached_tokens": 4}}}, 10, 4, 5),
    ({"usageMetadata": {"promptTokenCount": 10, "candidatesTokenCount": 2, "thoughtsTokenCount": 3, "cachedContentTokenCount": 4}}, 10, 4, 5),
    ({"usage": {"input_tokens": 3, "cache_creation_input_tokens": 3, "cache_read_input_tokens": 4, "output_tokens": 5}}, 10, 4, 5),
])
def test_every_provider_s_way_of_counting_is_understood(caplog, data, read, reused, written):
    meter = Meter()
    with caplog.at_level(logging.INFO, logger="uvicorn.error"):
        meter.add("gpt", data)
    used = meter.used
    assert (used.calls, used.input_tokens, used.reused_tokens, used.output_tokens) == (1, read, reused, written)
    assert used.cost_usd is None  # never a made-up price
    assert caplog.messages == ["AI call: gpt, 10 tokens in (4 reused), 5 out"]


def test_one_call_without_a_price_leaves_the_whole_check_without_one():
    meter = Meter(has_prices=True)
    meter.add("claude-opus-5-6", {"usage": {"input_tokens": 1000}})
    assert meter.used.cost_usd == pytest.approx(0.004)
    meter.add("claude-opus-5-6", {})
    assert meter.used.cost_usd is None and meter.used.calls == 2 and meter.used.input_tokens == 1000


def test_a_call_that_timed_out_may_have_been_billed(monkeypatch):
    def slow(request):
        raise httpx.ReadTimeout("")

    monkeypatch.setattr(provider_http, "transport", httpx.MockTransport(slow))
    client = claude()
    with pytest.raises(ProviderError):
        asyncio.run(client.complete(system="", user=""))
    assert client.meter.used.calls == 1 and client.meter.used.cost_usd is None


def test_claude_prices_are_not_used_for_claude_models_elsewhere():
    meter = Meter(has_prices=False)
    meter.add("claude-opus-5-6", {"usage": {"prompt_tokens": 10}})
    assert meter.used.cost_usd is None


@pytest.mark.parametrize("provider_id, model, url, is_local", [
    ("ollama", "gemma4:26b", "http://localhost:11434/v1", True),
    ("ollama", "gemma4:26b", "http://192.168.1.5:11434/v1", True),
    ("ollama", "gpt-oss:120b-cloud", "http://localhost:11434/v1", False),
    ("ollama", "gpt-oss:120b", "https://ollama.com/v1", False),
    ("custom", "some-model", "http://localhost:4000/v1", False),
    ("anthropic", "claude-opus-5-6", "https://api.anthropic.com/v1", False),
])
def test_only_a_model_on_your_own_computer_is_free(provider_id, model, url, is_local):
    assert _runs_locally(PROVIDERS[provider_id], model, url) is is_local


def test_a_local_model_costs_nothing():
    meter = Meter(is_free=True)
    meter.add("gemma4:26b", {"prompt_eval_count": 10, "eval_count": 5})
    assert meter.used.cost_usd == 0 and meter.used.input_tokens == 10 and meter.used.output_tokens == 5


# --- What the API sends ---


def test_a_check_says_what_all_its_calls_used(client, provider, analysis):
    provider.reply(answer(model_answer(analysis), input_tokens=1000, output_tokens=100, cache_creation_input_tokens=1000))
    provider.reply(answer(REVIEW, input_tokens=2000, output_tokens=50))
    body = {"text": "A supplement cures diabetes in 7 days"}
    first = client.post("/analyze/text", json=body, headers=CLAUDE)
    assert first.json()["usage"] == {
        "calls": 2, "input_tokens": 4000, "reused_tokens": 0, "output_tokens": 150, "searches": 0,
        "cost_usd": pytest.approx((3000 * 4 + 1000 * 5 + 150 * 20) / 1_000_000), "from_earlier": False,
    }
    assert "KEY123" not in first.text

    again = client.post("/analyze/text", json=body, headers=CLAUDE).json()
    assert again["usage"]["from_earlier"] is True and again["usage"]["calls"] == 0 and again["usage"]["cost_usd"] == 0
    assert again["claims"] == first.json()["claims"] and len(provider.requests) == 2


def test_a_check_that_fails_says_what_it_used_until_then(client, provider):
    provider.reply({**answer("", input_tokens=1000), "stop_reason": "max_tokens"})
    error = client.post("/analyze/text", json={"text": "Some text"}, headers=CLAUDE).json()["error"]
    assert error["code"] == "truncated" and error["details"]["usage"]["cost_usd"] == pytest.approx(0.004)


def test_a_failure_before_the_first_call_has_no_usage(client, provider):
    provider.reply({}, status=401)
    error = client.post("/analyze/text", json={"text": "Some text"}, headers=CLAUDE).json()["error"]
    assert error["code"] == "invalid_key" and error["details"] == {}


# --- Not paying twice ---


def ask_twice(path: str, body: dict) -> list:
    """The same request again while the first one is still running."""
    async def run() -> list:
        server = httpx.ASGITransport(app=app_module.app, client=("127.0.0.1", 50000))
        async with httpx.AsyncClient(transport=server, base_url="http://127.0.0.1", headers=CLAUDE) as http:
            return await asyncio.gather(*(http.post(path, json=body) for _ in range(2)))

    return [response.json() for response in asyncio.run(run())]


def test_the_same_check_twice_at_once_is_paid_once(client, monkeypatch, analysis):
    asked = []

    async def answer_slowly(request: httpx.Request) -> httpx.Response:
        asked.append(request)
        await asyncio.sleep(0.02)
        return httpx.Response(200, json=answer(REVIEW if len(asked) == 2 else model_answer(analysis), input_tokens=10))

    monkeypatch.setattr(provider_http, "transport", httpx.MockTransport(answer_slowly))
    replies = ask_twice("/analyze/text", {"text": "A supplement cures diabetes in 7 days"})
    assert len(asked) == 2  # one analysis and one review
    assert sorted(reply["usage"]["calls"] for reply in replies) == [0, 2]
    assert replies[0]["claims"] == replies[1]["claims"]


def test_an_answer_that_nothing_can_be_rated_is_paid_once(client, provider, analysis):
    analysis["overall_risk"]["level"] = "unknown"
    analysis["claims"] = []
    provider.reply(answer(model_answer(analysis)))
    for _ in range(2):
        assert client.post("/analyze/text", json={"text": "Hm."}, headers=CLAUDE).json()["overall_risk"]["level"] == "unknown"
    assert len(provider.requests) == 1


def test_an_image_is_described_once_even_if_the_analysis_fails(client, provider, analysis):
    analysis["claims"] = []
    seen = {"format": "Photo", "visible_text": "", "scene": "A dog.", "ai_labels": [], "ai_artifacts": [], "limits": []}
    provider.reply(answer(seen, input_tokens=1000))
    provider.reply({}, status=400)
    provider.reply({}, status=400)  # without structured output
    body = {"base64": base64.b64encode(b"\x89PNG\r\n\x1a\nimage").decode()}
    failed = client.post("/analyze/image/bytes", json=body, headers=CLAUDE)
    assert failed.json()["error"]["details"]["usage"]["calls"] == 1  # only the description was paid for
    for value in (model_answer(analysis), REVIEW):
        provider.reply(answer(value, input_tokens=10))
    assert client.post("/analyze/image/bytes", json=body, headers=CLAUDE).json()["usage"]["calls"] == 2
