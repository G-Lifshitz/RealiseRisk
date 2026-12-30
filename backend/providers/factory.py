"""Decide which provider, model, key and address a request uses."""
from __future__ import annotations

import ipaddress
import os
import re
from typing import Any, Dict, List, Optional
from urllib.parse import urlsplit

from starlette.requests import Request

from ..net import find_addresses, is_public
from .anthropic import AnthropicClient
from .base import ProviderError
from .client import ProviderClient
from .gemini import GeminiClient
from .ollama import OllamaClient
from .openai import ChatClient, ResponsesClient
from .registry import PROVIDERS, ProviderInfo

PROVIDER_HEADER = "X-AI-Provider"
MODEL_HEADER = "X-AI-Model"
KEY_HEADER = "X-AI-Key"
BASE_URL_HEADER = "X-AI-Base-Url"
HEADERS = [PROVIDER_HEADER, MODEL_HEADER, KEY_HEADER, BASE_URL_HEADER]

_CLIENTS = {
    "anthropic": AnthropicClient, "gemini": GeminiClient, "responses": ResponsesClient, "chat": ChatClient,
    "ollama": OllamaClient,
}
_KEY = re.compile(r"[!-~]{1,1000}")
_MODEL = re.compile(r"[\w.:/@+~-]{1,200}", re.ASCII)


def _bad_request(message: str) -> ProviderError:
    return ProviderError("bad_request", message, 400)


def _env(info: ProviderInfo, name: str) -> Optional[str]:
    return os.getenv(f"{info.env_prefix}_{name}", "").strip() or None


def _env_base_url(info: ProviderInfo) -> Optional[str]:
    url = _env(info, "BASE_URL") if info.env_base_url else None
    return _with_version(url) if url else None


def has_server_key(info: ProviderInfo) -> bool:
    """Whether the server itself is set up for this provider, so users don't need their own key."""
    return bool(_env(info, "API_KEY") or (not info.needs_key and _env_base_url(info)))


def _default_provider() -> ProviderInfo:
    chosen = os.getenv("AI_PROVIDER", "").strip().lower()
    if chosen:
        if chosen not in PROVIDERS:
            raise ProviderError("not_configured", "AI_PROVIDER on the server is not a known provider.", 503)
        return PROVIDERS[chosen]
    for info in PROVIDERS.values():
        if has_server_key(info):
            return info
    raise ProviderError("not_configured", "No AI provider is set up yet. Open Settings and add an API key.", 503)


def _server_address(info: ProviderInfo) -> Optional[str]:
    """
    Where the server sends things when its owner set another address: "this_computer" or "elsewhere", without saying
    which. The apps tell people where their text goes. Ollama's cloud models run elsewhere, whatever the address.
    """
    url = _env_base_url(info)
    if not url and not (info.id == "ollama" and _env(info, "MODEL")):
        return None
    is_here = _is_loopback(urlsplit(url or info.base_url).hostname or "")
    return "this_computer" if is_here and not (_env(info, "MODEL") or "").endswith("cloud") else "elsewhere"


def describe_providers() -> Dict[str, Any]:
    """The answer to GET /providers. Says whether the server has a key, never what it is."""
    try:
        default: Optional[str] = _default_provider().id
    except ProviderError:
        default = None
    providers: List[Dict[str, Any]] = [
        {
            **p.public(server_key=has_server_key(p)), "server_address": _server_address(p),
            "server_model": _env(p, "MODEL"),  # used with the server's key. The apps warn about free models
        } for p in PROVIDERS.values()
    ]
    return {"default_provider": default, "providers": providers}


async def client_from_request(request: Request, *, need_model: bool = True) -> ProviderClient:
    """
    Build the client for one request from its X-AI-* headers, or from the server's environment.
    The key lives only as long as the returned object. Raises ProviderError with a message for the user.
    """
    provider_id, model, key, base_url = (request.headers.get(h, "").strip() for h in HEADERS)

    if not provider_id:
        if model or key or base_url:
            raise _bad_request(f"Send {PROVIDER_HEADER} together with the other X-AI headers.")
        info = _default_provider()
    elif provider_id.lower() in PROVIDERS:
        info = PROVIDERS[provider_id.lower()]
    else:
        raise _bad_request("Unknown AI provider. See /providers for the list.")
    if key and not _KEY.fullmatch(key):
        raise ProviderError("invalid_key", "This API key contains characters that can't be right. Paste it again.", 401)
    if model and not _MODEL.fullmatch(model):
        raise _bad_request("This model name contains characters that are not allowed.")

    if base_url:
        if not info.client_base_url:
            raise _bad_request(f"{info.name} does not take a base URL. Choose \"Other (OpenAI-compatible)\" instead.")
        # The server's own key is never sent to an address that a client picked.
        url = await _check_client_url(base_url, has_key=bool(key), local=is_local(request))
    elif key:
        # The server's <ID>_BASE_URL is for the server's key. A user's key goes to the provider they chose.
        url = info.base_url
    else:
        key = _env(info, "API_KEY") or ""
        url = _env_base_url(info) or info.base_url
        model = model or _env(info, "MODEL") or ""
        if info.needs_key and not key:
            raise ProviderError("not_configured", f"Add an API key for {info.name} in Settings.", 503)

    if not url:
        raise ProviderError("not_configured", f"Add a base URL for {info.name} in Settings.", 503)
    model = model or info.default_model
    if need_model and not model:
        raise ProviderError("not_configured", f"Pick a model for {info.name} in Settings.", 503)

    client_type = _CLIENTS[info.api]
    if info.id == "openai" and url != info.base_url:
        client_type = ChatClient  # OPENAI_BASE_URL points at a compatible service, and those rarely have /responses
    return client_type(info, model=model, key=key or None, base_url=url)


def _with_version(url: str) -> str:
    """https://host -> https://host/v1, since people paste either form."""
    url = url.rstrip("/")
    return url if urlsplit(url).path else f"{url}/v1"


def is_local(request: Request) -> bool:
    """True when the request was made on this computer, not through a proxy or from the network."""
    if any(h in request.headers for h in ("x-forwarded-for", "x-real-ip", "forwarded")):
        return False
    return bool(request.client) and _is_loopback(request.client.host)


def _is_loopback(host: str) -> bool:
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return host.lower() == "localhost"


async def _check_client_url(url: str, *, has_key: bool, local: bool) -> str:
    """
    Stop a client from pointing the server at machines the client could not reach itself (SSRF).
    Allowed: this computer, for requests that come from this computer, and public https addresses with
    the client's own key. Other private addresses have to be set by the server's owner.
    """
    try:
        parts = urlsplit(url)
        host, port = parts.hostname, parts.port
    except ValueError:
        host, port = None, None
    if (
        not host or len(url) > 500 or not url.isascii() or not url.isprintable()
        or parts.scheme not in ("http", "https") or "@" in parts.netloc or parts.query or parts.fragment
    ):
        raise _bad_request("The base URL is not valid. It should look like https://example.com/v1.")

    if _is_loopback(host):
        if not local:
            raise _bad_request("Addresses on the server itself can only be used from the same computer.")
        return _with_version(url)

    if parts.scheme != "https":
        raise _bad_request("The base URL must start with https://, unless it is on this computer.")
    if not has_key:
        raise _bad_request("Add your own API key for this base URL. The server's key is not sent to other addresses.")
    addresses = await find_addresses(host, port or 443)
    if not addresses:
        raise _bad_request("The base URL's address could not be found.")
    if not all(is_public(a) for a in addresses):
        raise _bad_request("The base URL points to a private network. Set it on the server with CUSTOM_BASE_URL.")
    return _with_version(url)
