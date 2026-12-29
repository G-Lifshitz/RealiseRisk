"""What happens around every request, whatever its endpoint does."""
from __future__ import annotations

import logging
import traceback
from pathlib import Path

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .utils import error_envelope

log = logging.getLogger("realiserisk")
BACKEND = Path(__file__).parent


class AnswerErrors:
    """
    Turn an unexpected error into an answer. FastAPI's own catch-all sits outside the CORS layer, so browsers can't
    read it, and the apps would say that the backend isn't running.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        started = False

        async def watched(message: Message) -> None:
            nonlocal started
            started = True
            await send(message)

        try:
            await self.app(scope, receive, watched)
        except Exception as e:
            # The error's text could quote a request, so only its type and location are logged, and neither is sent.
            log.error("%s failed: %s\n%s", scope.get("path"), type(e).__name__, "".join(traceback.format_tb(e.__traceback__)))
            if started or scope["type"] != "http":
                raise
            status, body = _explain(e)
            await JSONResponse(body, status_code=status)(scope, receive, send)


def _explain(error: Exception) -> tuple[int, dict]:
    files = [Path(frame.filename) for frame in traceback.extract_tb(error.__traceback__)]
    ours = [file for file in files if BACKEND in file.parents]
    if ours and ours[-1].parent == BACKEND / "providers" and ours[-1].name != "http.py":
        # Known problems are ProviderErrors with their own message, so this is code that reads an answer and
        # found something else in it. http.py only sends requests.
        return 502, error_envelope(
            code="bad_answer",
            message="The AI provider sent an answer that RealiseRisk can't read. Try again, or pick another model in Settings.",
        )
    return 500, error_envelope(
        code="internal_error",
        message="Something went wrong inside the RealiseRisk backend. Try again. Its terminal shows where it happened.",
    )
