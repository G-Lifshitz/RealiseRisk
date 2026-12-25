"""The instructions RiskLens gives to AI models. See docs/prompts.md."""
from .instructions import ANALYSIS_SYSTEM, EXAMPLE_NAMES, REVIEW_SYSTEM, VISION_SYSTEM, VISION_USER
from .request import Request, retry_message

# Raise this whenever the wording changes, so results and eval runs can be compared.
PROMPT_VERSION = "2.1"

__all__ = [
    "ANALYSIS_SYSTEM",
    "EXAMPLE_NAMES",
    "PROMPT_VERSION",
    "REVIEW_SYSTEM",
    "Request",
    "VISION_SYSTEM",
    "VISION_USER",
    "retry_message",
]
