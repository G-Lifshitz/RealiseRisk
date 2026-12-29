"""What all provider adapters share."""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Sequence

from ..utils import matching_domain
from .base import ImageInput, ProviderError
from .http import refused, request_json
from .registry import ProviderInfo
from .schema import portable_schema, strip_fences, with_schema_prompt
from .usage import Meter

# Reasoning models spend part of the output limit on thinking, so leave room for it.
THINKING_TOKENS = 8000

_NOT_CHAT = re.compile(
    r"embed|whisper|transcri|tts|speech|voice|audio|realtime|live|image|imagine|dall-e|video|sora|veo|"
    r"moderation|guard|orpheus|ocr|babbage|davinci|instruct-0914|gpt-3\.5-turbo-instruct",
    re.IGNORECASE,
)


def _runs_locally(info: ProviderInfo, model: str, base_url: str) -> bool:
    """
    Ollama's own cloud models are billed, and their names end in "cloud". Other local addresses don't count as free,
    because a paid service can be behind them.
    """
    return info.id == "ollama" and not model.endswith("cloud") and not matching_domain(base_url, ("ollama.com",))


class ProviderClient:
    """Base adapter. Subclasses say how to build a request and how to read the answer."""

    def __init__(self, info: ProviderInfo, *, model: str, key: Optional[str], base_url: str) -> None:
        self.info = info
        self.provider = info.id
        self.name = info.name
        self.can_search = info.web_search
        self.model = model
        self.base_url = base_url
        self._key = key
        # One client serves one request to the backend, so this adds up what that request used.
        self.meter = Meter(has_prices=info.id == "anthropic", is_free=_runs_locally(info, model, base_url))

    def __repr__(self) -> str:
        return f"{type(self).__name__}({self.provider!r}, {self.model!r})"

    async def complete(
        self,
        *,
        system: str,
        user: str,
        schema: Optional[Dict[str, Any]] = None,
        images: Sequence[ImageInput] = (),
        max_tokens: int = 8000,
    ) -> str:
        limit = max_tokens + THINKING_TOKENS
        if schema is None:
            return await self._generate(system, user, None, images, limit)

        native = portable_schema(schema) if self.info.json_schema else None
        if native is not None:
            try:
                return await self._generate(system, user, native, images, limit)
            except ProviderError as e:
                # Older or smaller models may not know structured output, and answer with a 400.
                if e.code not in ("bad_request", "unsupported") or e.status == 413:
                    raise
        text = await self._generate(with_schema_prompt(system, native or schema), user, None, images, limit, json_mode=True)
        return strip_fences(text)

    async def list_models(self) -> List[Dict[str, str]]:
        """Models this key can use. Costs nothing, and fails when the key is wrong."""
        if self.info.key_check_path:
            await self._send("GET", self.info.key_check_path)
        try:
            models = self._read_models(await self._send("GET", self._models_path))
        except ProviderError as e:
            if e.code != "model_not_found":
                raise
            raise ProviderError(
                "provider_unavailable", f"{self.info.name} has no model list at this address. Check the base URL."
            ) from None
        return sorted((m for m in models if not _NOT_CHAT.search(m["id"])), key=lambda m: m["name"].lower())

    async def search_web(self, *, system: str, user: str) -> List[str]:
        """
        Addresses of pages the model found, without repeats. Its written answer is ignored: the addresses come
        from the search results, so the model can't make them up.
        """
        found = await self._search(system, user, 2000 + THINKING_TOKENS)
        return [url for url in dict.fromkeys(found) if isinstance(url, str) and url.startswith(("https://", "http://"))]

    async def _search(self, system: str, user: str, max_tokens: int) -> List[Any]:
        raise NotImplementedError

    async def transcribe(self, data: bytes, filename: str, mime: str) -> str:
        """Turn speech in an audio or video file into text."""
        raise ProviderError(
            "unsupported",
            f"{self.info.name} can't transcribe videos. Switch to OpenAI, Gemini, Grok, Mistral, Groq or OpenRouter, "
            "or paste the transcript as text.",
            422,
        )

    _models_path = "/models"

    async def _generate(
        self, system: str, user: str, schema: Optional[Dict[str, Any]], images: Sequence[ImageInput],
        max_tokens: int, json_mode: bool = False,
    ) -> str:
        raise NotImplementedError

    def _headers(self) -> Dict[str, str]:
        return {"Authorization": f"Bearer {self._key}"} if self._key else {}

    def _read_models(self, data: Dict[str, Any]) -> List[Dict[str, str]]:
        return [
            {"id": m["id"], "name": m.get("display_name") or m["id"]}
            for m in data.get("data") or []
            if isinstance(m, dict) and isinstance(m.get("id"), str)
        ]

    async def _send(
        self, method: str, path: str, *, headers: Optional[Dict[str, str]] = None, images: bool = False, **body: Any
    ) -> Dict[str, Any]:
        try:
            data = await request_json(
                self.info.name, method, self.base_url + path,
                headers={**self._headers(), **(headers or {})}, images=images, **body,
            )
        except ProviderError as e:
            if method == "POST" and e.code == "timeout":
                self.meter.add_unknown()  # the provider may have finished the answer and billed it
            raise
        if method == "POST":
            self.meter.add((body.get("json") or {}).get("model") or self.model, data)
        return data

    def _answer(self, text: str, *, truncated: bool = False, blocked: bool = False) -> str:
        """Check a reply before handing it on."""
        if blocked:
            raise refused(self.info.name)
        if truncated:
            raise ProviderError("truncated", f"The answer from {self.info.name} was cut off. Try a shorter text.")
        if not text.strip():
            raise ProviderError("empty", f"{self.info.name} sent an empty answer. Try again or pick another model.")
        return text
