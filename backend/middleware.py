"""What happens around every request, whatever its endpoint does."""
from __future__ import annotations

import asyncio
import logging
import traceback
from pathlib import Path
from typing import Callable, Dict

from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .utils import error_envelope

log = logging.getLogger("realiserisk")
BACKEND = Path(__file__).parent


ID_HEADER = "X-Request-Id"
_working: Dict[str, Callable[[], None]] = {}  # request id -> how to stop it


def stop(request_id: str) -> None:
    """Stop a request that has not been answered yet."""
    if request_id in _working:
        _working[request_id]()


class StopWhenGone:
    """
    Cancel the work for a request when whoever sent it is gone, for example after "Stop" or when a page is closed.
    The AI calls it is waiting for are dropped with it, so nobody pays for an answer that has no reader.
    The extension says so through `stop`, because Chrome 161 keeps the connection of a request that an extension cancelled.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        inbox: asyncio.Queue[Message] = asyncio.Queue(maxsize=1)  # small, so a large upload still waits for its reader
        answered = gone = stopped = False
        request_id = Headers(scope=scope).get(ID_HEADER)

        async def watched(message: Message) -> None:
            nonlocal answered
            answered = True
            await send(message)

        def stop_working() -> None:
            nonlocal stopped
            if not answered:
                stopped = True
                work.cancel()

        async def listen() -> None:
            nonlocal gone
            while True:
                message = await receive()
                if message["type"] == "http.disconnect" and not answered:
                    gone = True
                    work.cancel()
                await inbox.put(message)
                if message["type"] == "http.disconnect":
                    return

        work = asyncio.ensure_future(self.app(scope, inbox.get, watched))
        listener = asyncio.ensure_future(listen())
        if request_id:
            _working[request_id] = stop_working
        try:
            await work
        except asyncio.CancelledError:
            if stopped:
                body = error_envelope(code="stopped", message="This check was stopped.")
                await JSONResponse(body, status_code=409)(scope, receive, send)
            elif not gone:
                raise  # the server itself is stopping
        finally:
            _working.pop(request_id, None)
            work.cancel()
            listener.cancel()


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
