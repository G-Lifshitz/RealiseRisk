from __future__ import annotations

import asyncio
import json

from backend.llm import analyze_with_llm

CONTENT = "A supplement cures diabetes in 7 days."


class FakeLLM:
    """Returns queued replies in order and records how many were used."""

    def __init__(self, *replies: str) -> None:
        self.replies = list(replies)
        self.calls = 0

    async def chat(self, system: str, user: str, temperature: float = 0.2) -> str:
        self.calls += 1
        return self.replies.pop(0)


def analyze(llm: FakeLLM, **kwargs):
    args = {"content": CONTENT, "metadata": {}, "byline_present": False, "date_present": False, **kwargs}
    return asyncio.run(analyze_with_llm(llm=llm, **args))


def test_accepts_fenced_json_and_overrides_transparency(analysis):
    llm = FakeLLM(f"```json\n{json.dumps(analysis)}\n```", '{"ok": true}')
    result = analyze(llm)
    assert result.overall_risk.level == "high"
    # The model claimed a byline and date; what we detected ourselves wins.
    assert result.transparency.byline_present is False
    assert result.transparency.date_present is False


def test_retries_once_when_output_is_not_json(analysis):
    llm = FakeLLM("sorry, I can't", json.dumps(analysis), '{"ok": true}')
    assert analyze(llm).overall_risk.level == "high"
    assert llm.calls == 3


def test_returns_unknown_when_output_stays_invalid():
    result = analyze(FakeLLM("nope", '{"summary": "missing everything else"}'))
    assert result.overall_risk.level == "unknown"
    assert result.claims == []


def test_uses_corrected_analysis_from_selfcheck(analysis):
    corrected = {**analysis, "claims": []}
    llm = FakeLLM(json.dumps(analysis), json.dumps({"ok": False, "corrected": corrected}))
    assert analyze(llm).claims == []


def test_merges_heuristic_signals(analysis):
    llm = FakeLLM(json.dumps(analysis), '{"ok": true}')
    result = analyze(llm, heuristic_signals=["High em-dash density"])
    assert result.ai_generated.verdict == "unclear"
    assert result.ai_generated.signals == ["High em-dash density"]
