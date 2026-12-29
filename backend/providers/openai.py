"""OpenAI's two API styles. Most other providers copy one of them."""
from __future__ import annotations

import base64
import re
from typing import Any, Dict, List, Optional, Sequence

from .base import ImageInput
from .client import ProviderClient
from .http import error_for

_THINKING = re.compile(r"^\s*<think>.*?</think>", re.DOTALL)


def _takes_cache_marks(model: str) -> bool:
    """Whether this GPT model lets us say what to keep. Older ones keep what they like for free, and reject the marks."""
    match = re.match(r"gpt-(\d+)(?:\.(\d+))?", model)
    return match is not None and (int(match[1]), int(match[2] or 0)) >= (5, 6)


def _data_url(image: ImageInput) -> str:
    return f"data:{image.mime};base64,{base64.b64encode(image.data).decode()}"


class _OpenAIStyleClient(ProviderClient):
    def _model_for(self, images: Sequence[ImageInput]) -> str:
        if images and self.info.vision_model and self.model == self.info.default_model:
            return self.info.vision_model
        return self.model

    def _read_models(self, data: Dict[str, Any]) -> List[Dict[str, str]]:
        # Mistral says which models can chat; the others leave the field out.
        entries = [m for m in data.get("data") or [] if (m.get("capabilities") or {}).get("completion_chat", True)]
        return super()._read_models({"data": entries})

    async def transcribe(self, data: bytes, filename: str, mime: str) -> str:
        if not self.info.transcribe_model:
            return await super().transcribe(data, filename, mime)
        result = await self._send(
            "POST", self.info.transcribe_path,
            data={"model": self.info.transcribe_model}, files={"file": (filename, data, mime)},
        )
        return str(result.get("text") or "").strip()


class ResponsesClient(_OpenAIStyleClient):
    """The Responses API: OpenAI and xAI."""

    async def _generate(
        self, system: str, user: str, schema: Optional[Dict[str, Any]], images: Sequence[ImageInput],
        max_tokens: int, json_mode: bool = False,
    ) -> str:
        content: list = [{"type": "input_text", "text": user}]
        content += [{"type": "input_image", "image_url": _data_url(i)} for i in images]
        body: Dict[str, Any] = {
            "model": self._model_for(images),
            "input": [{"role": "user", "content": content}],
            "max_output_tokens": max_tokens,
            "store": False,
        }
        if self.info.id == "openai":
            # Not in the `instructions` field: GPT-6.2 and later charge the full price for what is in there every time.
            # Storing costs 25% extra once, so only the instructions are marked and never the content.
            rules: Dict[str, Any] = {"type": "input_text", "text": system}
            if _takes_cache_marks(body["model"]):
                rules["prompt_cache_breakpoint"] = {"mode": "explicit"}
                body["prompt_cache_options"] = {"mode": "explicit"}
            else:
                body["prompt_cache_key"] = "realiserisk"
            body["input"].insert(0, {"role": "developer", "content": [rules]})
        else:
            body["instructions"] = system
        if schema:
            body["text"] = {"format": {"type": "json_schema", "name": "result", "schema": schema, "strict": True}}

        data = await self._send("POST", "/responses", images=bool(images), json=body)
        if data.get("status") == "failed":
            raise error_for(self.info.name, 500, "")
        blocks = [b for item in data.get("output") or [] if item.get("type") == "message" for b in item["content"]]
        reason = (data.get("incomplete_details") or {}).get("reason")
        return self._answer(
            "".join(b.get("text") or "" for b in blocks if b.get("type") == "output_text"),
            truncated=reason == "max_output_tokens",
            blocked=reason == "content_filter" or any(b.get("type") == "refusal" for b in blocks),
        )


    async def _search(self, system: str, user: str, max_tokens: int) -> List[Any]:
        body: Dict[str, Any] = {
            "model": self.model,
            "instructions": system,
            "input": user,
            "max_output_tokens": max_tokens,
            "store": False,
            "tools": [{"type": "web_search"}],
        }
        if self.info.id == "openai":
            body.update(tool_choice="required", max_tool_calls=4, include=["web_search_call.action.sources"])
        data = await self._send("POST", "/responses", json=body)
        output = data.get("output") or []
        cited = [
            note.get("url")
            for item in output if item.get("type") == "message"
            for block in item.get("content") or []
            for note in block.get("annotations") or [] if note.get("type") == "url_citation"
        ]
        read = [s.get("url") for item in output for s in (item.get("action") or {}).get("sources") or []]
        return cited + read + list(data.get("citations") or [])  # xAI adds `citations`


class ChatClient(_OpenAIStyleClient):
    """The Chat Completions API: everyone else."""

    async def _search(self, system: str, user: str, max_tokens: int) -> List[Any]:
        """OpenRouter adds search results to any model. Other services with this API have no common way to search."""
        body = {
            "model": self.model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "max_tokens": max_tokens,
            "plugins": [{"id": "web", "engine": "exa", "max_results": 6}],
        }
        data = await self._send("POST", "/chat/completions", json=body)
        message = ((data.get("choices") or [{}])[0]).get("message") or {}
        return [(note.get("url_citation") or {}).get("url") for note in message.get("annotations") or []]

    async def _generate(
        self, system: str, user: str, schema: Optional[Dict[str, Any]], images: Sequence[ImageInput],
        max_tokens: int, json_mode: bool = False,
    ) -> str:
        content: Any = user
        if images:
            content = [{"type": "text", "text": user}]
            content += [{"type": "image_url", "image_url": {"url": _data_url(i)}} for i in images]
        body: Dict[str, Any] = {
            "model": self._model_for(images),
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": content}],
            self.info.max_tokens_field: max_tokens,
        }
        if schema:
            body["response_format"] = {
                "type": "json_schema", "json_schema": {"name": "result", "schema": schema, "strict": True},
            }
        elif json_mode and not self.info.json_schema:
            body["response_format"] = {"type": "json_object"}

        data = await self._send("POST", "/chat/completions", images=bool(images), json=body)
        choice = (data.get("choices") or [{}])[0]
        # OpenRouter can report a failure inside a 200 answer.
        error = data.get("error") or choice.get("error")
        if error:
            code = error.get("code") if isinstance(error, dict) else None
            raise error_for(self.info.name, code if isinstance(code, int) else 502, error, images=bool(images))

        message = choice.get("message") or {}
        text = message.get("content") or ""
        if isinstance(text, list):  # Mistral's reasoning models send a list of blocks
            text = "".join(b.get("text") or "" for b in text if b.get("type") == "text")
        reason = choice.get("finish_reason")
        return self._answer(
            _THINKING.sub("", text),
            truncated=reason == "length",
            blocked=reason == "content_filter" or bool(message.get("refusal")),
        )
