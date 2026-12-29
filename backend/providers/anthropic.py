from __future__ import annotations

import base64
from typing import Any, Dict, List, Optional, Sequence

from .base import ImageInput, ProviderError
from .client import ProviderClient

# On these models a safety refusal can be answered by another Claude model instead (billed to the same key).
_FALLBACK_MODELS = {
    "claude-fable-5-2", "claude-fable-5-1", "claude-fable-5", "claude-mythos-5-2", "claude-mythos-5-1",
    "claude-opus-5-6", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-6", "claude-sonnet-5-5",
}


# Long instructions are the same for every check. Reusing them within five minutes costs 5% of the normal price,
# and storing them costs 25% extra once. Claude doesn't store less than 512 tokens. Longer than that are the
# instructions for the analysis, the review and comparing sources, which run up to three times per check.
_CACHE_FROM_CHARS = 4000
_MAX_SEARCHES = 2


class AnthropicClient(ProviderClient):
    _models_path = "/models?limit=1000"

    def _headers(self) -> Dict[str, str]:
        return {**super()._headers(), "anthropic-version": "2026-10-21"}

    async def _generate(
        self, system: str, user: str, schema: Optional[Dict[str, Any]], images: Sequence[ImageInput],
        max_tokens: int, json_mode: bool = False,
    ) -> str:
        content: list = [
            {
                "type": "image",
                "source": {"type": "base64", "media_type": i.mime, "data": base64.b64encode(i.data).decode()},
            }
            for i in images
        ]
        content.append({"type": "text", "text": user})
        # No temperature (rejected), and thinking stays at the model's own default.
        body: Dict[str, Any] = {
            "model": self.model,
            "max_tokens": max_tokens,
            "system": [_reusable(system)] if len(system) >= _CACHE_FROM_CHARS else system,
            "messages": [{"role": "user", "content": content}],
        }
        if schema:
            body["output_config"] = {"format": {"type": "json_schema", "schema": schema}}
        headers = {}
        if self.model in _FALLBACK_MODELS:
            headers["anthropic-beta"] = "server-side-fallback-2026-07-01"
            body["fallbacks"] = "default"

        data = await self._send("POST", "/messages", headers=headers, images=bool(images), json=body)
        stop = data.get("stop_reason")
        if stop == "schema_enforcement_failed":
            raise ProviderError("bad_request", f"{self.info.name} could not produce a valid answer. Try again.")
        texts = [b.get("text") or "" for b in data.get("content") or [] if b.get("type") == "text"]
        return self._answer(texts[-1] if texts else "", truncated=stop == "max_tokens", blocked=stop == "refusal")

    async def _search(self, system: str, user: str, max_tokens: int) -> List[Any]:
        cheap = self.info.search_model
        if cheap and cheap != self.model:
            try:
                return await self._search_with(cheap, system, user, max_tokens)
            except ProviderError as e:
                if e.code not in ("model_not_found", "bad_request", "unsupported"):
                    raise  # the other model would fail in the same way
        return await self._search_with(self.model, system, user, max_tokens)

    async def _search_with(self, model: str, system: str, user: str, max_tokens: int) -> List[Any]:
        body = {
            "model": model,
            "max_tokens": max_tokens,
            "system": system,
            "messages": [{"role": "user", "content": user}],
            # The basic version: it works with every model and doesn't need code execution.
            "tools": [{"type": "web_search_20250305", "name": "web_search", "max_uses": _MAX_SEARCHES}],
        }
        data = await self._send("POST", "/messages", json=body)
        results = [b.get("content") for b in data.get("content") or [] if b.get("type") == "web_search_tool_result"]
        # A search that failed has an error object here instead of a list.
        return [r.get("url") for found in results if isinstance(found, list) for r in found]


def _reusable(text: str) -> Dict[str, Any]:
    return {"type": "text", "text": text, "cache_control": {"type": "ephemeral"}}
