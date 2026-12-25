from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, Optional, Protocol, Sequence


@dataclass(frozen=True)
class ImageInput:
    data: bytes
    mime: str


class ProviderError(Exception):
    """A provider call failed. `message` is safe to show users and never contains a key."""

    def __init__(self, code: str, message: str, status: int = 502) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


class LLMClient(Protocol):
    """What the analysis code needs from any AI provider."""

    provider: str
    model: str

    async def complete(
        self,
        *,
        system: str,
        user: str,
        schema: Optional[Dict[str, Any]] = None,
        images: Sequence[ImageInput] = (),
        max_tokens: int = 8000,
    ) -> str:
        """Return the model's text. With `schema`, ask for JSON matching it as strictly as the provider allows."""
        ...
