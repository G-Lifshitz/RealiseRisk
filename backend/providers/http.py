"""HTTP calls to AI providers. Provider error bodies stay in here: they can contain parts of a key."""
from __future__ import annotations

import asyncio
import json
import ssl
from typing import Any, Dict, Optional

import httpx

from .base import ProviderError

try:
    import truststore
    SSL_CTX: Any = truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
except Exception:
    SSL_CTX = True  # httpx default

# Long, because reasoning models can think for a while before they answer.
TIMEOUT = httpx.Timeout(180.0, connect=10.0)
RETRY_DELAY_S = 2.0
MAX_RETRY_DELAY_S = 20.0

transport: Optional[httpx.AsyncBaseTransport] = None  # tests put a mock here

_NO_CREDIT = (
    "insufficient_quota", "credit_balance", "credit balance", "spend_limit", "usage_limit_exceeded",
    "billing_error", "insufficient balance",
)
_BAD_KEY = ("api_key_invalid", "invalid_api_key", "incorrect api key", "invalid api key", "api key not valid")
_NO_MODEL = ("model_not_found", "unknown model", "invalid model", "not a valid model")
_BLOCKED = ("moderation", "content_policy", "flagged")


def error_for(name: str, status: int, body: Any, *, images: bool = False) -> ProviderError:
    """Turn a provider's error into a stable code and our own words. `body` is searched but never quoted."""
    text = (body if isinstance(body, str) else json.dumps(body)).lower()

    def has(markers: tuple) -> bool:
        return any(m in text for m in markers)

    if status == 402 or (status < 500 and has(_NO_CREDIT)):
        return ProviderError(
            "no_credit", f"Your {name} account is out of credit or has reached its spending limit.", 402
        )
    if status == 401 or (status in (400, 403) and has(_BAD_KEY)):
        return ProviderError("invalid_key", f"{name} did not accept this API key. Check it in Settings.", 401)
    if status == 403 and has(_BLOCKED):
        return refused(name)
    if status == 403:
        return ProviderError(
            "invalid_key", f"This API key is not allowed to do that on {name}. Check its permissions and region.", 401
        )
    if status == 404 or (status in (400, 422) and has(_NO_MODEL)):
        return ProviderError(
            "model_not_found", f"{name} does not offer this model to your key. Pick another one in Settings.", 404
        )
    if status == 429 or (status == 413 and "rate_limit" in text):
        return ProviderError(
            "rate_limited", f"{name} is limiting how much this key can do right now. Try again in a minute.", 429
        )
    if status == 413:
        return ProviderError("unsupported", f"This content is too large for {name}.", 413)
    if status in (408, 504):
        return timed_out(name)
    if status >= 500:
        return ProviderError("provider_unavailable", f"{name} is having problems right now. Try again later.")
    if status in (400, 415, 422) and images:
        return ProviderError(
            "unsupported", f"{name} could not read this image. Pick a model that accepts images in Settings.", 422
        )
    if status in (400, 422):
        return ProviderError("bad_request", f"{name} rejected the request. Try another model in Settings.")
    return ProviderError("provider_unavailable", f"{name} sent an unexpected answer (HTTP {status}).")


def refused(name: str) -> ProviderError:
    return ProviderError("refused", f"{name} declined to analyze this content.", 422)


def timed_out(name: str) -> ProviderError:
    return ProviderError("timeout", f"{name} took too long to answer. Try again.", 504)


def _retry_delay(response: httpx.Response) -> float:
    try:
        return max(0.0, float(response.headers["retry-after"]))
    except (KeyError, ValueError):
        return RETRY_DELAY_S


async def request_json(
    name: str, method: str, url: str, *, headers: Dict[str, str], images: bool = False, **body: Any
) -> Dict[str, Any]:
    """Send a request and return the JSON object. Retries once when the provider is busy."""
    failure: Optional[ProviderError] = None
    # Redirects stay off, so a key is only ever sent to the host it was meant for.
    async with httpx.AsyncClient(timeout=TIMEOUT, verify=SSL_CTX, transport=transport, follow_redirects=False) as http:
        for attempt in (0, 1):
            try:
                response = await http.request(method, url, headers=headers, **body)
            except httpx.TimeoutException:
                failure = timed_out(name)
            except (httpx.HTTPError, httpx.InvalidURL):
                failure = ProviderError("provider_unavailable", f"Could not connect to {name}.")
            if failure:
                break  # raised below, outside `except`, so the original exception is not attached

            try:
                data = response.json()
            except ValueError:
                data = response.text if response.status_code >= 300 else None
            if response.status_code < 300:
                if isinstance(data, dict):
                    return data
                failure = ProviderError(
                    "provider_unavailable",
                    f"{name} sent an answer that is not JSON. Try again, or pick another model in Settings.",
                )
                break

            failure = error_for(name, response.status_code, data, images=images)
            busy = response.status_code == 429 or response.status_code >= 500
            delay = _retry_delay(response)
            if attempt or not busy or failure.code == "no_credit" or response.headers.get("x-should-retry") == "false":
                break
            if delay > MAX_RETRY_DELAY_S:
                if failure.code == "rate_limited":
                    failure = ProviderError(
                        "rate_limited", f"{name} asks you to wait {round(delay)} seconds before trying again.", 429
                    )
                break
            await asyncio.sleep(delay)
            failure = None
    assert failure is not None
    raise failure
