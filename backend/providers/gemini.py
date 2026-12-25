from __future__ import annotations

import base64
from typing import Any, Dict, List, Optional, Sequence
from urllib.parse import quote

from .base import ImageInput
from .client import ProviderClient

_BLOCKED = {"SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY"}


class GeminiClient(ProviderClient):
    _models_path = "/models?pageSize=1000"

    def _headers(self) -> Dict[str, str]:
        return {"x-goog-api-key": self._key or ""}  # Google also accepts ?key=, but URLs end up in logs

    def _read_models(self, data: Dict[str, Any]) -> List[Dict[str, str]]:
        models = []
        for m in data.get("models") or []:
            if "generateContent" in (m.get("supportedGenerationMethods") or []):
                model_id = m["name"].removeprefix("models/")
                models.append({"id": model_id, "name": m.get("displayName") or model_id})
        return models

    async def _generate(
        self, system: str, user: str, schema: Optional[Dict[str, Any]], images: Sequence[ImageInput],
        max_tokens: int, json_mode: bool = False,
    ) -> str:
        parts = [_inline(i.data, i.mime) for i in images] + [{"text": user}]
        config: Dict[str, Any] = {"maxOutputTokens": max_tokens}
        if schema:
            config["responseFormat"] = {"text": {"mimeType": "APPLICATION_JSON", "schema": schema}}
        body = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": parts}],
            "generationConfig": config,
        }
        return await self._run(self.model, body, images=bool(images))

    async def transcribe(self, data: bytes, filename: str, mime: str) -> str:
        prompt = "Transcribe the speech in this recording word for word. Reply with the transcript only."
        body = {
            "contents": [{"role": "user", "parts": [_inline(data, mime), {"text": prompt}]}],
            "generationConfig": {"maxOutputTokens": 32000},
        }
        return await self._run(self.info.transcribe_model or self.model, body)

    async def _run(self, model: str, body: Dict[str, Any], *, images: bool = False) -> str:
        path = f"/models/{quote(model.removeprefix('models/'), safe='')}:generateContent"
        data = await self._send("POST", path, images=images, json=body)
        candidate = (data.get("candidates") or [{}])[0]
        reason = candidate.get("finishReason")
        parts = (candidate.get("content") or {}).get("parts") or []
        return self._answer(
            "".join(p.get("text") or "" for p in parts if not p.get("thought")),
            truncated=reason == "MAX_TOKENS",
            blocked=reason in _BLOCKED or bool((data.get("promptFeedback") or {}).get("blockReason")),
        )


def _inline(data: bytes, mime: str) -> Dict[str, Any]:
    return {"inlineData": {"mimeType": mime, "data": base64.b64encode(data).decode()}}
