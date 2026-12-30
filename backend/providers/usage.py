"""Counts what AI calls use and about what they cost, so people can see where their money goes. Never sees content or keys."""
from __future__ import annotations

import logging
import re
from typing import Any, Dict, Optional, Tuple

from ..models import Usage

# uvicorn shows this logger in the terminal without any setup.
_log = logging.getLogger("uvicorn.error")

# US dollars per million tokens: input, output, read from the cache, written to the cache for five minutes.
# From https://platform.claude.com/docs/en/about-claude/pricing on 29 December 2026. Other models are shown without a price.
# After a change, run scripts/export_prompts.py, which copies the prices for the extension.
PRICES = {
    "claude-fable-5-2": (8, 40, 0.20, 10),
    "claude-fable-5-1": (10, 50, 0.25, 12.50),
    "claude-fable-5": (10, 50, 1, 12.50),
    "claude-opus-5-6": (4, 20, 0.20, 5),
    "claude-opus-5-5": (4, 20, 0.20, 5),
    "claude-opus-5": (5, 25, 0.50, 6.25),
    "claude-opus-4-8": (5, 25, 0.50, 6.25),
    "claude-opus-4-7": (5, 25, 0.50, 6.25),
    "claude-opus-4-6": (5, 25, 0.50, 6.25),
    "claude-sonnet-5-6": (2, 10, 0.10, 2.50),
    "claude-sonnet-5-5": (2, 10, 0.10, 2.50),
    "claude-sonnet-5": (2, 10, 0.20, 2.50),
    "claude-sonnet-4-6": (3, 15, 0.30, 3.75),
    "claude-haiku-5-5": (0.10, 0.50, 0.01, 0.125),
    "claude-haiku-4-5": (1, 5, 0.10, 1.25),
}
# Prices for the models that cost more when the input is over so many tokens.
LONG_PRICES = {"claude-haiku-5-5": (100_000, (0.50, 2.50, 0.05, 0.625))}
SEARCH_PRICE = 0.01  # each

total = 0.0  # since the backend started


def cost_of(model: str, usage: Dict[str, Any]) -> Optional[float]:
    """The price of one Claude call in dollars, or None for models without a known price."""
    searches = _searches(usage) * SEARCH_PRICE
    attempts = usage.get("iterations") or []
    if any(attempt.get("type") == "fallback_message" for attempt in attempts):
        # Another model took over after a refusal. Each attempt has its own price. A refusal is not always billed,
        # and the answer doesn't say so clearly, so this can be a little too high.
        costs = [_tokens_cost(attempt.get("model") or model, attempt) for attempt in attempts]
        return None if None in costs else sum(costs) + searches
    cost = _tokens_cost(model, usage)
    return None if cost is None else cost + searches


def _tokens_cost(model: str, usage: Dict[str, Any]) -> Optional[float]:
    model = re.sub(r"-\d{8}$", "", model)  # some names end in a date
    prices = PRICES.get(model)
    if not prices:
        return None
    fresh, cached, written = (
        usage.get(name) or 0 for name in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")
    )
    long_from, long_prices = LONG_PRICES.get(model, (0, prices))
    if fresh + cached + written > long_from:
        prices = long_prices
    tokens = fresh * prices[0] + (usage.get("output_tokens") or 0) * prices[1] + cached * prices[2] + written * prices[3]
    return tokens / 1_000_000


def _searches(usage: Dict[str, Any]) -> int:
    return (usage.get("server_tool_use") or {}).get("web_search_requests") or 0


def _count(usage: Dict[str, Any]) -> Tuple[int, int, int]:
    """(tokens read, how many of those were reused, tokens written), whatever the provider calls them."""
    def get(*names: str) -> int:
        return next((usage[name] for name in names if usage.get(name)), 0)

    if "promptTokenCount" in usage:  # Gemini
        read = get("promptTokenCount") + get("toolUsePromptTokenCount")
        return read, get("cachedContentTokenCount"), get("candidatesTokenCount") + get("thoughtsTokenCount")
    if "eval_count" in usage:  # Ollama
        return get("prompt_eval_count"), 0, get("eval_count")
    details = usage.get("input_tokens_details") or usage.get("prompt_tokens_details") or {}
    # Claude counts reused tokens apart from the others. OpenAI and those that copy it include them.
    apart = get("cache_read_input_tokens")
    read = get("input_tokens", "prompt_tokens") + get("cache_creation_input_tokens") + apart
    return read, apart or details.get("cached_tokens") or 0, get("output_tokens", "completion_tokens")


class Meter:
    """
    What the calls of one request to the backend used, together.
    `has_prices`: this is Anthropic's own API, which the prices above are for. `is_free`: the model runs on your own computer.
    """

    def __init__(self, *, has_prices: bool = False, is_free: bool = False) -> None:
        self._has_prices = has_prices
        self._is_free = is_free
        self.used = Usage(cost_usd=0.0)

    def add(self, model: str, answer: Dict[str, Any]) -> None:
        """Count one call from the provider's answer to it."""
        global total
        usage = answer.get("usage") or answer.get("usageMetadata") or (answer if "eval_count" in answer else None)  # Ollama
        if not isinstance(usage, dict):
            return self.add_unknown()
        read, reused, written = _count(usage)
        searches = _searches(usage)
        cost = 0.0 if self._is_free else cost_of(answer.get("model") or model, usage) if self._has_prices else None
        used = self.used
        used.calls += 1
        used.input_tokens += read
        used.reused_tokens += reused
        used.output_tokens += written
        used.searches += searches
        used.cost_usd = None if cost is None or used.cost_usd is None else used.cost_usd + cost

        parts = [f"{read:,} tokens in" + (f" ({reused:,} reused)" if reused else ""), f"{written:,} out"]
        if searches:
            parts.append(f"{searches} web {'search' if searches == 1 else 'searches'}")
        if cost:
            total += cost
            parts.append(f"about ${cost:.4f}, ${total:.2f} since the start")
        _log.info("AI call: %s, %s", model, ", ".join(parts))

    def add_unknown(self) -> None:
        """A call that may have been billed, but we were not told what it used."""
        self.used.calls += 1
        if not self._is_free:
            self.used.cost_usd = None
