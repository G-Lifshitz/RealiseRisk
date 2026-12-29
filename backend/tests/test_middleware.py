"""What every request can count on: a readable answer when something breaks, and no work for nobody."""
from __future__ import annotations

import asyncio
import json

import httpx
import pytest

from backend import app as app_module
from backend import search
from backend.providers import http as provider_http

ORIGIN = "http://localhost:5500"
AI = {"Origin": ORIGIN, "X-AI-Provider": "openai", "X-AI-Key": "user-key"}


@pytest.mark.parametrize("path, body, reply", [
    ("/providers/test", None, {"data": ["gpt-x"]}),
    ("/analyze/text", {"text": "secret words"}, {"output": [{"type": "message"}]}),
])
def test_an_answer_in_an_unknown_form_is_explained(client, provider, caplog, path, body, reply):
    provider.reply(reply)
    r = client.post(path, json=body, headers=AI)
    assert r.status_code == 502
    assert r.headers["access-control-allow-origin"] == ORIGIN
    assert r.json()["error"]["code"] == "bad_answer"
    assert "AI provider sent an answer" in r.json()["error"]["message"]
    assert "user-key" not in r.text + caplog.text and "secret words" not in r.text + caplog.text


def test_our_own_errors_are_not_blamed_on_the_provider(client, monkeypatch):
    async def broken(*args, **kwargs):
        raise KeyError("secret words")

    monkeypatch.setattr(app_module, "cross_check", broken)
    r = client.post("/check", json={"claim": {"claim_text": "secret words"}}, headers=AI)
    assert r.status_code == 500
    assert r.headers["access-control-allow-origin"] == ORIGIN
    assert r.json()["error"]["code"] == "internal_error"
    assert "secret words" not in r.text


@pytest.mark.parametrize("path, body", [
    ("/analyze/text", {"text": "A claim to check."}),
    ("/check", {"claim": {"claim_text": "A claim to check."}}),
])
def test_ai_calls_stop_when_the_reader_is_gone(client, monkeypatch, path, body):
    calls = []

    async def run():
        asked, dropped = asyncio.Event(), asyncio.Event()

        async def slow(request: httpx.Request) -> httpx.Response:
            calls.append(request.url.host)
            asked.set()
            try:
                await asyncio.sleep(30)
            except asyncio.CancelledError:
                dropped.set()
                raise
            raise AssertionError("not reached")

        async def no_hits(queries):
            return []

        monkeypatch.setattr(provider_http, "transport", httpx.MockTransport(slow))
        monkeypatch.setattr(search, "search_wikipedia", no_hits)
        parts = iter([{"type": "http.request", "body": json.dumps(body).encode()}])

        async def receive():
            for part in parts:
                return part
            await asked.wait()
            return {"type": "http.disconnect"}

        sent = []

        async def send(message):
            sent.append(message)

        scope = {
            "type": "http", "method": "POST", "path": path, "raw_path": path.encode(), "query_string": b"",
            "headers": [(b"content-type", b"application/json")], "client": ("127.0.0.1", 1), "server": ("test", 80),
            "scheme": "http", "http_version": "1.1", "asgi": {"version": "3.0"}, "root_path": "",
        }
        await asyncio.wait_for(app_module.app(scope, receive, send), 5)
        assert dropped.is_set() and sent == []

    asyncio.run(run())
    assert calls == ["api.openai.com"]  # and no second or third call after it


def test_a_request_can_be_stopped_by_its_id(client, monkeypatch):
    """Chrome 161 keeps the connection of a request that an extension cancelled, so the extension says it."""
    async def run():
        asked, dropped = asyncio.Event(), asyncio.Event()

        async def slow(request: httpx.Request) -> httpx.Response:
            asked.set()
            try:
                await asyncio.sleep(30)
            except asyncio.CancelledError:
                dropped.set()
                raise
            raise AssertionError("not reached")

        monkeypatch.setattr(provider_http, "transport", httpx.MockTransport(slow))
        server = httpx.ASGITransport(app=app_module.app, client=("127.0.0.1", 50000))
        async with httpx.AsyncClient(transport=server, base_url="http://127.0.0.1", headers=AI) as http:
            check = asyncio.ensure_future(http.post("/analyze/text", json={"text": "A claim."}, headers={"X-Request-Id": "abc"}))
            await asyncio.wait_for(asked.wait(), 5)
            assert (await http.post("/stop", json={"id": "another"})).status_code == 200
            assert not dropped.is_set()
            await http.post("/stop", json={"id": "abc"})
            answer = await asyncio.wait_for(check, 5)
            assert dropped.is_set() and answer.json()["error"]["code"] == "stopped"
            assert (await http.post("/stop", json={"id": "abc"})).status_code == 200  # it is over, which is fine

    asyncio.run(run())
