"""A model on this computer, through Ollama's own API, which allows a longer context than its OpenAI-style one."""
from __future__ import annotations

from typing import Any, Dict, List, Optional, Sequence

import httpx

from backend.providers.base import ImageInput, ProviderError

URL = "http://127.0.0.1:11434/api/chat"
CONTEXT = 16_384  # the instructions, a text of 7,000 characters, its first analysis and the answer
MAX_ANSWER = 4000  # tokens; now and then a model repeats itself without end, and a real answer is about half this


class OllamaClient:
    provider = name = "ollama"
    can_search = False

    def __init__(self, model: str, think: bool = False, transport: Optional[httpx.AsyncBaseTransport] = None) -> None:
        self.model = model
        self.think = think
        self.tokens = 0  # written so far
        self._transport = transport

    async def complete(
        self, *, system: str, user: str, schema: Optional[Dict[str, Any]] = None,
        images: Sequence[ImageInput] = (), max_tokens: int = 8000,
    ) -> str:
        body: Dict[str, Any] = {
            "model": self.model, "stream": False, "think": self.think, "keep_alive": "10m",
            "messages": [m for m in ({"role": "system", "content": system}, {"role": "user", "content": user}) if m["content"]],
            "options": {"num_ctx": CONTEXT, "num_predict": min(max_tokens, MAX_ANSWER)},
        }
        if schema:
            body["format"] = schema
        try:
            async with httpx.AsyncClient(timeout=600, transport=self._transport) as http:
                response = await http.post(URL, json=body)
                response.raise_for_status()
        except httpx.HTTPError as e:
            raise ProviderError("ollama", f"Ollama did not answer: {e}") from e
        data = response.json()
        self.tokens += data.get("eval_count") or 0
        if data.get("done_reason") == "length":
            raise ProviderError("truncated", "The answer was cut off.")
        return data["message"]["content"]

    async def search_web(self, *, system: str, user: str) -> List[str]:
        return []
