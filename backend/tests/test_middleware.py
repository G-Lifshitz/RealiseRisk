"""What every request can count on: a readable answer when something breaks."""
from __future__ import annotations

import pytest

from backend import app as app_module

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
