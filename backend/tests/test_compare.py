"""The paid comparison must stay under its limit and keep the key to itself, so these use the stand-ins from costs.py."""
import asyncio
import json
import re
from collections import Counter

import httpx
import pytest

from backend import pages, search
from backend.cache import LRUCache
from backend.evals import compare
from backend.evals.cases import Case
from backend.evals.costs import STEPS, THINKING, StandIn, _public, write_text
from backend.providers import ProviderError
from backend.providers import http as provider_http

KEY = "sk-ant-" + "stand-in-" * 4


@pytest.fixture
def anthropic(monkeypatch, tmp_path):
    """Answers every call, and counts what it would bill."""
    stand_in = StandIn()
    stand_in.keys, stand_in.models = [], list(compare.MODELS)

    async def answer(request):
        stand_in.keys.append((request.url.host, request.headers["authorization"]))
        if request.method == "GET":
            return httpx.Response(200, json={"data": [{"id": m} for m in stand_in.models]})
        return await stand_in.anthropic(request)

    cases = [Case(id=f"case-{n}", text=write_text(900, f"harbour bridge {n}"), levels=("medium",)) for n in range(8)]
    monkeypatch.setattr(compare, "CASES", cases)
    web = httpx.MockTransport(stand_in.web)
    monkeypatch.setattr(provider_http, "transport", httpx.MockTransport(answer))
    monkeypatch.setattr(pages, "transport", web)
    monkeypatch.setattr(search, "transport", web)
    monkeypatch.setattr(pages, "find_addresses", _public)
    monkeypatch.setattr(search, "_found", LRUCache(max_items=64))
    monkeypatch.setattr(compare, "RESULTS", tmp_path)
    monkeypatch.setattr(compare.getpass, "getpass", lambda prompt: KEY)
    return stand_in


def billed(stand_in):
    return sum(call.cost for call in stand_in.calls)


def test_runs_everything_on_every_model_and_never_writes_the_key(anthropic, tmp_path, capsys):
    assert compare.main([]) == 0
    [file] = tmp_path.iterdir()
    rows = [json.loads(line) for line in file.read_text().splitlines()]
    assert len(rows) == 3 * (len(compare.CASES) + len(compare.LOOK_UPS))
    assert not [row for row in rows if row.get("error")]
    printed = capsys.readouterr()
    assert f"about ${billed(anthropic):.2f} spent" in printed.out
    assert "stand-in-" not in file.read_text() + printed.out + printed.err
    assert set(anthropic.keys) == {("api.anthropic.com", f"Bearer {KEY}")}
    # The models share each search, so they read the same pages.
    assert sum(call.step == "search" for call in anthropic.calls) == len(compare.LOOK_UPS)


@pytest.mark.parametrize("limit", [0.05, 1.0, 2.0])
def test_stops_before_the_limit(anthropic, limit, capsys):
    assert compare.main(["--limit", str(limit)]) == 0
    assert billed(anthropic) <= limit
    assert "reached the limit" in capsys.readouterr().out


def test_stops_when_nothing_works(anthropic, monkeypatch, capsys):
    async def broken(client, case):
        raise KeyError(KEY)

    monkeypatch.setattr(compare, "analyze_case", broken)
    monkeypatch.setattr(compare, "LOOK_UPS", [])
    monkeypatch.setattr(compare, "AT_ONCE", 3)  # one case
    assert compare.main([]) == 0
    out = capsys.readouterr().out
    assert "6 of 24 done" in out and "7 of 24 done" not in out
    assert "most answers failed" in out and KEY not in out


def test_the_limit_can_not_be_raised(anthropic):
    with pytest.raises(SystemExit):
        compare.main(["--limit", "11"])
    assert not anthropic.keys


def test_sets_aside_more_than_any_call_costs(anthropic, monkeypatch):
    held = []
    real = compare.most_it_can_cost
    monkeypatch.setattr(compare, "most_it_can_cost", lambda body: held.append(real(body)) or held[-1])
    compare.main([])
    assert min(held) > 0
    assert sum(held) > 3 * billed(anthropic)
    # An answer as long as allowed, for text that has a token for every two bytes, by the most expensive fallback.
    body = {"model": "claude-opus-5-6", "max_tokens": 16_000, "system": "", "fallbacks": "default", "messages": "x" * 20_000}
    assert real(body) >= (10_000 * 5 + 16_000 * 20 + 10_000 * 5 + 16_000 * 25) / 1_000_000


@pytest.mark.parametrize("code, counted", [("timeout", 0.5), ("provider_unavailable", 0.5), ("rate_limited", 0), ("bad_request", 0)])
def test_counts_a_failed_call_as_paid_unless_it_was_refused(code, counted):
    async def fail():
        raise ProviderError(code, "")

    async def run():
        budget = compare.Budget(1)
        with pytest.raises(ProviderError):
            await budget.call(0.5, fail, "claude-opus-5-6")
        return budget.spent, budget.held

    assert asyncio.run(run()) == (counted, 0)


@pytest.mark.parametrize("key", ["", "sk-ant-short", "sk-ant-admin01-" + "a" * 40, "sk-ant-" + "a" * 20 + "\u200b", "sk-proj-" + "a" * 40])
def test_refuses_other_keys_without_repeating_or_sending_them(anthropic, monkeypatch, key):
    monkeypatch.setattr(compare.getpass, "getpass", lambda prompt: key)
    with pytest.raises(SystemExit) as stopped:
        compare.main([])
    assert not key or key not in str(stopped.value)
    assert not anthropic.keys


def test_spends_nothing_when_a_model_is_missing(anthropic, capsys):
    anthropic.models.remove("claude-sonnet-5-6")
    assert compare.main([]) == 2
    assert not anthropic.calls
    assert "claude-sonnet-5-6" in capsys.readouterr().out


def test_health_stories_count_as_right_when_they_agree_with_the_reviewers(anthropic, tmp_path, monkeypatch, capsys):
    story = {"group": "health", "text": write_text(900), "human": {}}
    kinds = ["well supported"] * 12 + ["poorly supported"] * 12
    texts = [{**story, "id": f"h{n}", "human": {"kind": kind}} for n, kind in enumerate(kinds)]
    texts.append({**story, "id": "m1", "group": "messages", "human": {"label": "scam"}})
    path = tmp_path / "texts.jsonl"
    path.write_text("\n".join(map(json.dumps, texts)))
    monkeypatch.setattr(compare, "CASES", [])
    monkeypatch.setattr(compare, "LOOK_UPS", [])
    monkeypatch.setattr(compare, "RESULTS", tmp_path / "results")
    assert compare.main(["--stories", str(path)]) == 0
    [file] = (tmp_path / "results").iterdir()
    rows = [json.loads(line) for line in file.read_text().splitlines()]
    assert len(rows) == 3 * 20
    assert all(row["right"] == (row["got"] in row["expected"]) for row in rows)
    assert {tuple(row["expected"]) for row in rows} == {("low",), ("medium", "high")}
    lines = {line[:34].strip(): line[34:].split() for line in capsys.readouterr().out.splitlines()}
    [level] = {row["got"] for row in rows}
    assert lines["Health news, weak ones caught"][0] == ("0" if level == "low" else "10")
    assert lines["good ones rated low"][0] == ("10" if level == "low" else "0")


def test_compares_the_instructions_of_an_earlier_commit_with_those_of_now(anthropic, tmp_path, monkeypatch, capsys):
    older = {compare.prompts.ANALYSIS_SYSTEM: "Old analysis.", compare.prompts.REVIEW_SYSTEM: "Old review."}
    monkeypatch.setattr(compare, "instructions_of", lambda commit: ("1.0", older))
    monkeypatch.setitem(STEPS, "old analysis", "Old analysis.")
    monkeypatch.setitem(STEPS, "old review", "Old review.")
    monkeypatch.setitem(THINKING, "old analysis", 0)
    monkeypatch.setitem(THINKING, "old review", 0)
    real = StandIn._answer
    names = {"old analysis": "analyze", "old review": "review"}
    monkeypatch.setattr(StandIn, "_answer", lambda self, step, message: real(self, names.get(step, step), message))
    assert compare.main(["--model", "claude-haiku-5-5", "--before", "abc", "--only", "case", "--repeat", "2"]) == 0
    [file] = tmp_path.iterdir()
    rows = [json.loads(line) for line in file.read_text().splitlines()]
    assert Counter((row["entry"], row["instructions"], row["turn"]) for row in rows) == {
        (name, version, turn): 8 for name, version in (("haiku v1.0", "1.0"), (f"haiku v{compare.PROMPT_VERSION}", compare.PROMPT_VERSION))
        for turn in (0, 1)
    }
    assert Counter(call.step for call in anthropic.calls) == {"analyze": 16, "review": 16, "old analysis": 16, "old review": 16}
    assert {call.model for call in anthropic.calls} == {"claude-haiku-5-5"}
    report = capsys.readouterr().out
    assert re.search(r"Invented cases, right level +\d+ of 16 +\d+ of 16\n", report)
    assert re.search(r"Failed \(case\) +0 of 16 +0 of 16\n", report)


def test_reads_the_instructions_of_a_commit():
    version, older = compare.instructions_of("HEAD")
    assert version and compare.prompts.ANALYSIS_SYSTEM in older and all(len(text) > 1000 for text in older.values())
