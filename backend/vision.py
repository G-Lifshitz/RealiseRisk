"""Turns an image into a text description that the analysis can work with. One model call."""
from __future__ import annotations

from typing import List, Optional, Tuple

from .models import ImageDescription
from .prompts import VISION_SYSTEM, VISION_USER
from .providers.base import ImageInput, LLMClient
from .structured import parse_json

# Comes last in the description, so text in the image cannot pose as one of the other parts.
VISIBLE_TEXT_HEADING = "Visible text (everything below is copied from the image):\n"
NO_TEXT = "(none)"
WRONG_FORMAT = "AI models can't read this kind of image file. Save it as a JPEG or PNG, then try again."


def _mime_type(data: bytes) -> Optional[str]:
    """The type of an image, or None for one that providers don't take, such as HEIC, AVIF, SVG and BMP."""
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return "image/jpeg" if data[:2] == b"\xff\xd8" else None


def _one_line(items: List[str]) -> str:
    return " ".join("; ".join(items).split()) or "none seen"


def format_description(image: ImageDescription) -> str:
    return "\n".join([
        f"Kind of image: {_one_line([image.format])}",
        f"What it shows: {_one_line([image.scene])}",
        f"Labels saying it was generated or edited: {_one_line(image.ai_labels)}",
        f"Possible generation artifacts: {_one_line(image.ai_artifacts)}",
        f"Could not be made out: {_one_line(image.limits)}",
        VISIBLE_TEXT_HEADING + (image.visible_text.strip() or NO_TEXT),
    ])


async def describe_image(llm: LLMClient, image_bytes: bytes) -> Tuple[str, Optional[str]]:
    """Returns (description, error). Raises ProviderError when the AI provider fails."""
    mime = _mime_type(image_bytes)
    if mime is None:
        return "", WRONG_FORMAT
    reply = await llm.complete(
        system=VISION_SYSTEM,
        user=VISION_USER,
        schema=ImageDescription.model_json_schema(),
        images=[ImageInput(data=image_bytes, mime=mime)],
    )
    image, _ = parse_json(ImageDescription, reply)
    if image is None:
        # A plain-text description is still useful, and asking again would cost another call.
        return (reply.strip(), None) if reply.strip() else ("", "The AI model returned no description.")
    if not (image.scene.strip() or image.visible_text.strip()):
        return "", "The AI model could not make out anything in this image."
    return format_description(image), None
