"""Ollama's own API. Its OpenAI-style one can't ask for a longer context, and lets models think for minutes first."""
from __future__ import annotations

import base64
import re
from typing import Any, Dict, List, Optional, Sequence

from .base import ImageInput, ProviderError
from .client import ProviderClient

# A real answer is about half this. Now and then a small model repeats itself without end.
MAX_ANSWER = 4000  # tokens
SMALLEST_CONTEXT = 16_384  # tokens. Ollama's default can be 4,096, and our instructions alone are longer than that
BYTES_PER_TOKEN = 3.5  # on the careful side: about 4.5 in English
IMAGE_TOKENS = 2000
_THINKING = re.compile(r"^\s*<think>.*?</think>", re.DOTALL)


def _context_for(text: str, images: int) -> int:
    """Room for what is sent and the answer. Ollama silently drops what doesn't fit. Doubles, as each change reloads the model."""
    needed = len(text.encode()) / BYTES_PER_TOKEN + images * IMAGE_TOKENS + MAX_ANSWER
    size = SMALLEST_CONTEXT
    while size < needed:
        size *= 2
    return size


class OllamaClient(ProviderClient):
    _models_path = "/v1/models"

    def __init__(self, *args: Any, base_url: str, **kwargs: Any) -> None:
        super().__init__(*args, base_url=base_url.removesuffix("/v1"), **kwargs)

    async def _generate(
        self, system: str, user: str, schema: Optional[Dict[str, Any]], images: Sequence[ImageInput],
        max_tokens: int, json_mode: bool = False,
    ) -> str:
        message: Dict[str, Any] = {"role": "user", "content": user}
        if images:
            message["images"] = [base64.b64encode(i.data).decode() for i in images]
        messages: List[Dict[str, Any]] = [{"role": "system", "content": system}, message]
        body: Dict[str, Any] = {
            "model": self.model,
            "messages": messages,
            "stream": False,
            "think": False,
            "options": {"num_ctx": _context_for(system + user, len(images)), "num_predict": min(max_tokens, MAX_ANSWER)},
        }
        if schema or json_mode:
            body["format"] = schema or "json"
        try:
            data = await self._send("POST", "/api/chat", images=bool(images), json=body)
        except ProviderError as e:
            if e.code != "model_not_found":
                raise
            raise ProviderError(
                e.code, f"Ollama doesn't have this model yet. Run `ollama pull {self.model}`, or pick another one in Settings.",
                e.status,
            ) from None
        text = (data.get("message") or {}).get("content") or ""
        return self._answer(_THINKING.sub("", text), truncated=data.get("done_reason") == "length")
