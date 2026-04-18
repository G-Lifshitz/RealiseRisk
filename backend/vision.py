# backend/vision.py
from __future__ import annotations

import base64
from typing import Optional, Tuple

import httpx

from .llm import LlmConfig, _SSL_CTX

_VISION_PROMPT = """Analyze this image for misinformation and AI-generation risk. Provide two sections:

1. CONTENT: Describe all visible text, headlines, captions, statistics, claims, dates, names, and the apparent format (screenshot, meme, news article, social post, photo, etc.).

2. AI GENERATION ASSESSMENT: Look for these artifacts and report what you observe (even if inconclusive):
- Hands/fingers: wrong count, fused, deformed
- Eyes: asymmetric, glassy, iris artifacts
- Teeth/hair: unnatural texture, melting, merging strands
- Background: blurry, incoherent, repeating patterns, floating objects
- Lighting/shadows: inconsistent direction or missing
- Skin: over-smooth, plastic-looking, texture artifacts
- Text in image: garbled, misspelled, nonsensical letters
- Ears/jewelry: asymmetric, morphed
- Watermarks: Midjourney, DALL-E, Stable Diffusion, Firefly, etc.
- Overall feel: hyperrealistic yet uncanny, compositionally impossible

State your confidence that the image is AI-generated: high / medium / low / unlikely, and list the specific artifacts that led to that assessment. If no artifacts are found, say so explicitly."""


async def describe_image(cfg: LlmConfig, image_bytes: bytes) -> Tuple[str, Optional[str]]:
    """Use vision model to describe image content. Returns (description, error)."""
    # Detect mime type from magic bytes
    mime = "image/jpeg"
    if image_bytes[:8] == b"\x89PNG\r\n\x1a\n":
        mime = "image/png"
    elif image_bytes[:6] in (b"GIF87a", b"GIF89a"):
        mime = "image/gif"
    elif image_bytes[:4] == b"RIFF" and image_bytes[8:12] == b"WEBP":
        mime = "image/webp"

    b64 = base64.b64encode(image_bytes).decode()
    url = cfg.base_url.rstrip("/") + "/v1/chat/completions"
    headers = {
        "Authorization": f"Bearer {cfg.api_key}",
        "Content-Type": "application/json",
    }
    vision_model = cfg.model
    payload = {
        "model": vision_model,
        "max_tokens": 1024,
        "messages": [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": _VISION_PROMPT},
                    {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}},
                ],
            }
        ],
    }

    try:
        async with httpx.AsyncClient(timeout=30.0, verify=_SSL_CTX) as client:
            resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code >= 400:
                return "", f"Vision API error {resp.status_code}: {resp.text[:400]}"
            data = resp.json()
            description = data["choices"][0]["message"]["content"]
            return description.strip(), None
    except Exception as e:
        return "", f"Vision API exception: {e}"
