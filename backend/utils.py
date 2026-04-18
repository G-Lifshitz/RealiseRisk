# backend/utils.py
from __future__ import annotations

import hashlib
import json
from typing import Any, Dict, Optional

from fastapi import Request


def client_ip(request: Request) -> str:
    """
    Extract client IP from request, respecting common reverse-proxy headers.
    Falls back to the direct connection IP.
    """
    # Check forwarded headers first (set by nginx, cloudflare, etc.)
    forwarded_for = request.headers.get("X-Forwarded-For")
    if forwarded_for:
        # X-Forwarded-For can be a comma-separated list; first is the real client
        return forwarded_for.split(",")[0].strip()

    real_ip = request.headers.get("X-Real-IP")
    if real_ip:
        return real_ip.strip()

    # Fall back to direct connection
    if request.client:
        return request.client.host

    return "unknown"


def error_envelope(
    code: str,
    message: str,
    details: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Standardized error response envelope.
    Shape: { "error": { "code": str, "message": str, "details": dict|null } }
    """
    return {
        "error": {
            "code": code,
            "message": message,
            "details": details or {},
        }
    }


def sha256_hex(data: bytes) -> str:
    """Return the SHA-256 hex digest of raw bytes."""
    return hashlib.sha256(data).hexdigest()


def stable_json_dumps(obj: Any) -> str:
    """
    JSON-serialize an object with sorted keys so the output is
    deterministic regardless of dict insertion order.
    Used for cache key generation.
    """
    return json.dumps(obj, sort_keys=True, ensure_ascii=False, separators=(",", ":"))


def truncate(text: str, max_chars: int) -> str:
    """
    Truncate text to at most max_chars characters, appending a notice
    so the LLM knows the content was cut.
    """
    if len(text) <= max_chars:
        return text
    cutoff = max_chars - 80
    notice = f"\n\n[... content truncated at {max_chars} characters for processing ...]"
    return text[:cutoff] + notice