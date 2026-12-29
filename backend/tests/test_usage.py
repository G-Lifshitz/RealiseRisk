"""The line in the terminal that says what a call cost."""
from __future__ import annotations

import asyncio
import logging

import pytest

from backend.providers import usage
from backend.providers.anthropic import AnthropicClient
from backend.providers.registry import PROVIDERS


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


def test_each_call_is_reported_without_content_or_key(provider, caplog, monkeypatch):
    monkeypatch.setattr(usage, "total", 0.0)
    provider.reply({
        "stop_reason": "end_turn", "content": [{"type": "text", "text": "ANSWER"}],
        "usage": {"input_tokens": 1000, "output_tokens": 200},
    })
    client = AnthropicClient(PROVIDERS["anthropic"], model="claude-opus-5-6", key="KEY123", base_url="https://x.example/v1")
    with caplog.at_level(logging.INFO, logger="uvicorn.error"):
        asyncio.run(client.complete(system="SYSTEM", user="CONTENT"))
    line = caplog.messages[-1]
    assert line == "AI call: claude-opus-5-6, 1,000 tokens in, 200 out, about $0.0080, $0.01 since the start"


def test_other_providers_are_counted_without_a_price(caplog):
    with caplog.at_level(logging.INFO, logger="uvicorn.error"):
        usage.report("gpt", {"prompt_tokens": 10, "completion_tokens": 5})
        usage.report("gpt", None)
    assert caplog.messages == ["AI call: gpt, 10 tokens in, 5 out"]
