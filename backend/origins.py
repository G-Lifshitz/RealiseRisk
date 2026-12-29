"""Decide which web pages may call the API."""
from __future__ import annotations

import os
import re

from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from .utils import error_envelope

_LOCAL = r"https?://(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?"
_EXTENSION = r"chrome-extension://[a-p]{32}"


def allowed_origins() -> re.Pattern[str]:
    """This computer and Chrome extensions, unless ALLOWED_ORIGINS lists something else."""
    custom = [o.strip().rstrip("/") for o in os.getenv("ALLOWED_ORIGINS", "").split(",") if o.strip()]
    return re.compile("|".join(map(re.escape, custom)) if custom else f"{_LOCAL}|{_EXTENSION}")


class OriginGuard:
    """
    Refuse requests from other websites before anything runs. CORS alone only hides the answer: a multipart
    post would still reach the API and spend the owner's credit. Apps that aren't browsers send no Origin.
    """

    def __init__(self, app: ASGIApp, allowed: re.Pattern[str]) -> None:
        self.app = app
        self.allowed = allowed

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        origins = Headers(scope=scope).getlist("origin") if scope["type"] in ("http", "websocket") else []
        if all(self.allowed.fullmatch(o) for o in origins):
            await self.app(scope, receive, send)
            return
        body = error_envelope(code="origin_not_allowed", message="This website is not allowed to use RealiseRisk.")
        await JSONResponse(body, status_code=403)(scope, receive, send)
