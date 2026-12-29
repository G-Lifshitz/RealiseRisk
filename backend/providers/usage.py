"""Prints what each AI call used, so people can see where their money goes. Never prints content or keys."""
from __future__ import annotations

import logging
from typing import Any, Dict, Optional

# uvicorn shows this logger in the terminal without any setup.
_log = logging.getLogger("uvicorn.error")

# US dollars per million tokens: input, output, read from the cache, written to the cache.
# From https://platform.claude.com/docs/en/about-claude/pricing in December 2026. Other models are shown without a price.
_PRICES = {
    "claude-fable-5-2": (8, 40, 0.20, 10),
    "claude-opus-5-6": (4, 20, 0.20, 5),
    "claude-opus-5-5": (4, 20, 0.20, 5),
    "claude-sonnet-5-6": (2, 10, 0.10, 2.50),
    "claude-sonnet-5-5": (2, 10, 0.10, 2.50),
    "claude-haiku-5-5": (0.10, 0.50, 0.01, 0.125),
}
_HAIKU_LONG = (0.50, 2.50, 0.05, 0.625)  # Haiku 5.5 costs more when the input is over 100,000 tokens
_SEARCH = 0.01  # each

total = 0.0  # since the backend started


def cost_of(model: str, usage: Dict[str, Any]) -> Optional[float]:
    """The price of one Claude call in dollars, or None for models without a known price."""
    prices = _PRICES.get(model)
    if not prices:
        return None
    fresh, cached, written = (
        usage.get(name) or 0 for name in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens")
    )
    if model == "claude-haiku-5-5" and fresh + cached + written > 100_000:
        prices = _HAIKU_LONG
    searches = (usage.get("server_tool_use") or {}).get("web_search_requests") or 0
    tokens = fresh * prices[0] + (usage.get("output_tokens") or 0) * prices[1] + cached * prices[2] + written * prices[3]
    return tokens / 1_000_000 + searches * _SEARCH


def report(model: str, usage: Any) -> None:
    global total
    if not isinstance(usage, dict):
        return
    cached = usage.get("cache_read_input_tokens") or 0
    read = (usage.get("input_tokens") or usage.get("prompt_tokens") or 0) + (usage.get("cache_creation_input_tokens") or 0) + cached
    written = usage.get("output_tokens") or usage.get("completion_tokens") or 0
    searches = (usage.get("server_tool_use") or {}).get("web_search_requests") or 0
    parts = [f"{read:,} tokens in" + (f" ({cached:,} reused)" if cached else ""), f"{written:,} out"]
    if searches:
        parts.append(f"{searches} web {'search' if searches == 1 else 'searches'}")
    cost = cost_of(model, usage)
    if cost is not None:
        total += cost
        parts.append(f"about ${cost:.4f}, ${total:.2f} since the start")
    _log.info("AI call: %s, %s", model, ", ".join(parts))
