"""The instructions RealiseRisk gives to AI models. See docs/prompts.md."""
from .instructions import (
    ANALYSIS_SYSTEM, EXAMPLE_NAMES, READING_SYSTEM, REVIEW_SYSTEM, SEARCH_SYSTEM, VISION_SYSTEM, VISION_USER,
)
from .request import Request, reading_message, retry_message, search_message

# Raise this whenever the wording changes, so results and eval runs can be compared.
PROMPT_VERSION = "3.2"

__all__ = [
    "ANALYSIS_SYSTEM",
    "EXAMPLE_NAMES",
    "PROMPT_VERSION",
    "READING_SYSTEM",
    "REVIEW_SYSTEM",
    "Request",
    "SEARCH_SYSTEM",
    "VISION_SYSTEM",
    "VISION_USER",
    "reading_message",
    "retry_message",
    "search_message",
]
