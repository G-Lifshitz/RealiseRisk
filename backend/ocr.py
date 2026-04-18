# backend/ocr.py
from __future__ import annotations

from dataclasses import dataclass
from io import BytesIO
from typing import Optional, Tuple

from PIL import Image

try:
    import pytesseract  # type: ignore
except Exception:  # pragma: no cover
    pytesseract = None


@dataclass
class OcrResult:
    text: str
    ok: bool
    error: Optional[str] = None


def ocr_image_bytes(image_bytes: bytes, lang_hint: Optional[str] = None) -> OcrResult:
    """
    OCR via Tesseract (pytesseract). Gracefully handles missing deps.
    """
    if pytesseract is None:
        return OcrResult(
            text="",
            ok=False,
            error="pytesseract not available. Install pytesseract and system tesseract binary.",
        )

    try:
        img = Image.open(BytesIO(image_bytes))
    except Exception as e:
        return OcrResult(text="", ok=False, error=f"Unable to decode image: {e}")

    config = ""
    # Best-effort language selection. If unsupported, Tesseract will error; catch below.
    lang = None
    if lang_hint:
        # Common extension languages: "en", "es", etc.
        lang = lang_hint

    try:
        if lang:
            text = pytesseract.image_to_string(img, lang=lang, config=config)
        else:
            text = pytesseract.image_to_string(img, config=config)
        text = (text or "").strip()
        if not text:
            return OcrResult(text="", ok=False, error="OCR produced empty text.")
        return OcrResult(text=text, ok=True)
    except Exception as e:
        return OcrResult(text="", ok=False, error=f"OCR failed: {e}")
