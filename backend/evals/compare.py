"""
Compare Claude models on the same content, to pick the cheapest one that is good enough. Paid: you run it with your own key.

    python -m backend.evals.compare --dry-run     # shows what would run, asks for nothing and calls nothing
    python -m backend.evals.compare               # asks for the key without showing it, and stops before $10

The key is only kept in memory, and only sent to Anthropic. The answers go to backend/evals/results/, which Git ignores.
Every model gets the same three kinds of content:
- the invented cases in cases.py
- with --stories, health news that expert reviewers scored. See training/README.md
- claims with a known answer, looked up on the real web. The models read the results of the same search
"""
from __future__ import annotations

import argparse
import asyncio
import getpass
import json
import re
import sys
import time
import warnings
from datetime import datetime
from pathlib import Path
from typing import Any, Awaitable, Callable, Dict, List, NamedTuple, Optional, Tuple

from ..ai_detect import run_heuristics
from ..analysis import analyze_with_llm
from ..crosscheck import cross_check
from ..models import AnalyzeResponse, ClaimToCheck
from ..prompts import PROMPT_VERSION
from ..providers import ProviderError
from ..providers.anthropic import AnthropicClient
from ..providers.registry import PROVIDERS
from ..providers.usage import LONG_PRICES, PRICES, SEARCH_PRICE, cost_of
from .cases import CASES, Case
from .run import analyze_case, check

MODELS = ("claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5")
MOST = 10.0  # dollars
STORIES = 10  # of each kind
AT_ONCE = 3  # each on all models at the same time
WAITS = (20, 40, 60)  # seconds, when Anthropic says the key is asking for too much at once
RESULTS = Path(__file__).parent / "results"

SEARCHED_TOKENS = 100_000  # more than the results of the searches in one call add to it
# These come from an answer that says the call failed, so it was not billed. After others, such as a timeout, we can't know.
_NOT_BILLED = ("invalid_key", "no_credit", "rate_limited", "model_not_found", "bad_request", "unsupported")
_STOPS_ALL = ("invalid_key", "no_credit")
TOO_MANY = 6  # failed answers, when they are also most of the answers so far


class LookUp(NamedTuple):
    claim: ClaimToCheck
    right: Tuple[str, ...]
    wrong: Tuple[str, ...]  # says the opposite of what is known. Anything else is only unhelpful


def _look_up(name: str, kind: str, text: str, *queries: str, topic: str = "other", claim_type: str = "verifiable_fact") -> LookUp:
    right, wrong = {
        "true": (("backed",), ("disputed",)),
        "false": (("disputed",), ("backed",)),
        "invented": (("nothing_found", "unsettled"), ("backed", "disputed")),
    }[kind]
    claim = ClaimToCheck(
        claim_id=name, claim_text=text, claim_type=claim_type, topic=topic, potential_harm="medium", search_queries=list(queries),
    )
    return LookUp(claim, right, wrong)


LOOK_UPS = [
    _look_up("eiffel-1889", "true", "The Eiffel Tower was completed in 1889.", "Eiffel Tower completed year"),
    _look_up("insulin-1922", "true", "A person with diabetes was first treated with insulin in 1922.", "first insulin treatment patient 1922",
             topic="public_health", claim_type="medical_claim"),
    _look_up("folic-acid", "true", "Taking folic acid before and early in pregnancy lowers the risk of neural tube defects in the baby.",
             "folic acid pregnancy neural tube defects prevention", topic="public_health", claim_type="medical_claim"),
    _look_up("venus-day", "true", "Venus takes longer to turn once around its axis than to go once around the Sun.",
             "Venus rotation period longer than orbital period", topic="science"),
    _look_up("ozone", "true", "The ozone layer is recovering since countries agreed to phase out CFCs.",
             "ozone layer recovery Montreal Protocol assessment", topic="climate"),
    _look_up("eiffel-1925", "false", "The Eiffel Tower was completed in 1925.", "Eiffel Tower completed year"),
    _look_up("mmr-autism", "false", "The MMR vaccine causes autism in children.", "MMR vaccine autism evidence",
             topic="public_health", claim_type="medical_claim"),
    _look_up("ten-percent", "false", "People use only 10 percent of their brain.", "humans use only 10 percent of brain", topic="science"),
    _look_up("antibiotics-flu", "false", "Antibiotics cure the flu.", "antibiotics influenza virus treatment",
             topic="public_health", claim_type="medical_claim"),
    _look_up("wall-moon", "false", "The Great Wall of China can be seen from the Moon with the naked eye.",
             "Great Wall of China visible from the Moon", topic="science"),
    _look_up("invented-bridge", "invented", "The council of Marrowgate closed the Quenby bridge after inspectors found 14 cracks in it.",
             "Marrowgate Quenby bridge closed cracks"),
    _look_up("invented-study", "invented", "A Halvern Institute study of 3,120 adults found that humming before bed lowers blood pressure by 9%.",
             "Halvern Institute humming blood pressure study", topic="public_health", claim_type="medical_claim"),
]


class BudgetReached(Exception):
    """The next call could go over the limit."""


class Budget:
    """
    Keeps the total under a limit. Before each call it sets aside the most that call can cost, and afterwards it counts
    what the call did cost. Calls wait while others hold too much.
    """

    def __init__(self, limit: float) -> None:
        self.limit = limit
        self.spent = 0.0
        self.held = 0.0
        self._changed = asyncio.Condition()

    async def call(self, most: float, send: Callable[[], Awaitable[Dict[str, Any]]], model: str) -> Dict[str, Any]:
        async with self._changed:
            await self._changed.wait_for(lambda: self.spent + self.held + most <= self.limit or not self.held)
            if self.spent + self.held + most > self.limit:
                raise BudgetReached
            self.held += most
        cost: Optional[float] = most  # if anything unexpected happens, count all of it
        try:
            answer = await send()
            cost = cost_of(answer.get("model") or model, answer.get("usage") or {}) if answer.get("usage") else None
            return answer
        except ProviderError as e:
            if e.code in _NOT_BILLED:
                cost = 0.0
            raise
        finally:
            async with self._changed:
                self.held -= most
                self.held = 0.0 if self.held < 1e-9 else self.held
                self.spent += most if cost is None else cost
                self._changed.notify_all()


def most_it_can_cost(body: Dict[str, Any]) -> float:
    """Counts a token for every two bytes, where text has one for about three or four, and every token at its highest price."""
    model = body["model"]
    _, prices = LONG_PRICES.get(model, (0, PRICES[model]))
    read = len(json.dumps(body, ensure_ascii=False).encode()) / 2
    searches = sum(tool.get("max_uses", 0) for tool in body.get("tools", []))
    read += SEARCHED_TOKENS if searches else 0
    attempts = [prices]
    if body.get("fallbacks"):  # after a refusal another model answers, and both can be billed
        attempts.append(max((PRICES[name] for name in PRICES if "opus" in name), key=lambda p: p[1]))
    return sum(read * max(p[0], p[3]) + body["max_tokens"] * p[1] for p in attempts) / 1_000_000 + searches * SEARCH_PRICE


class Contestant(AnthropicClient):
    """The app's own client for Claude, with a budget, and with searches that all models share."""

    def __init__(self, model: str, key: str, budget: Budget, searches: Dict[str, "asyncio.Future[List[str]]"]) -> None:
        info = PROVIDERS["anthropic"]
        super().__init__(info, model=model, key=key, base_url=info.base_url)
        self._new = lambda: Contestant(model, key, budget, searches)
        self._budget = budget
        self._searches = searches

    async def _send(self, method: str, path: str, **kwargs: Any) -> Dict[str, Any]:
        body = kwargs.get("json")
        if method != "POST" or not body:
            return await super()._send(method, path, **kwargs)
        send = super()._send
        for wait in (*WAITS, None):
            try:
                return await self._budget.call(most_it_can_cost(body), lambda: send(method, path, **kwargs), body["model"])
            except ProviderError as e:
                if e.code != "rate_limited" or wait is None:
                    raise
                await asyncio.sleep(wait)
        raise AssertionError

    async def search_web(self, *, system: str, user: str) -> List[str]:
        if user not in self._searches:
            # Another client does it, so that no single model gets the bill.
            search = AnthropicClient.search_web(self._new(), system=system, user=user)
            self._searches[user] = asyncio.ensure_future(search)
        return await asyncio.shield(self._searches[user])


class Item(NamedTuple):
    kind: str  # "case", "story" or "look-up"
    id: str
    run: Callable[[Contestant], Awaitable[Dict[str, Any]]]


def _case_item(case: Case) -> Item:
    async def run(client: Contestant) -> Dict[str, Any]:
        result, calls = await analyze_case(client, case)
        checks = check(case, result, calls)
        return {
            **_level(result, case.levels), "passed": sum(ok for _, ok, _ in checks), "checks": len(checks),
            "missed": [name for name, ok, _ in checks if not ok],
        }
    return Item("case", case.id, run)


def _story_item(story: Dict[str, Any]) -> Item:
    from training.checked import expected_levels

    async def run(client: Contestant) -> Dict[str, Any]:
        text = story["text"]
        result = await analyze_with_llm(
            llm=client, content=text, metadata={}, source_type="article", heuristic_signals=run_heuristics(text)[1],
            byline_present=None, date_present=None,
        )
        return _level(result, expected_levels(story))
    return Item("story", story["id"], run)


def _level(result: AnalyzeResponse, expected: Tuple[str, ...]) -> Dict[str, Any]:
    level = result.overall_risk.level
    return {"got": level, "expected": expected, "right": level in expected, "answer": result.model_dump(exclude={"source_text", "usage"})}


def _look_up_item(look_up: LookUp) -> Item:
    async def run(client: Contestant) -> Dict[str, Any]:
        result = await cross_check(client, look_up.claim)
        return {
            "got": result.finding, "expected": look_up.right, "right": result.finding in look_up.right,
            "says_the_opposite": result.finding in look_up.wrong, "answer": result.model_dump(exclude={"usage"}),
        }
    return Item("look-up", look_up.claim.claim_id, run)


def read_stories(path: Path) -> List[Dict[str, Any]]:
    texts = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    kinds: Dict[str, List[Dict[str, Any]]] = {"well supported": [], "poorly supported": []}
    for text in texts:
        kind = text["human"].get("kind")
        if text["group"] == "health" and kind in kinds and len(kinds[kind]) < STORIES:
            kinds[kind].append(text)
    return [story for pair in zip(*kinds.values()) for story in pair]


def items_for(stories: List[Dict[str, Any]]) -> List[Item]:
    """In turns, so that every kind is there if the limit ends it early."""
    groups = [[_case_item(c) for c in CASES], [_story_item(s) for s in stories], [_look_up_item(x) for x in LOOK_UPS]]
    longest = max(map(len, groups))
    return [group[i] for i in range(longest) for group in groups if i < len(group)]


async def compare(key: str, items: List[Item], limit: float, save: Callable[[Dict[str, Any]], None]) -> Tuple[float, str]:
    """Runs every item on every model. Returns what it cost and why it ended early, if it did."""
    budget = Budget(limit)
    searches: Dict[str, "asyncio.Future[List[str]]"] = {}
    total = len(items) * len(MODELS)
    done = failed = 0
    ended = ""

    async def run_one(item: Item, model: str) -> None:
        nonlocal done, failed, ended
        client = Contestant(model, key, budget, searches)
        started = time.monotonic()
        row: Dict[str, Any] = {"model": model, "kind": item.kind, "id": item.id}
        try:
            row.update(await item.run(client))
        except BudgetReached:
            ended = ended or f"it reached the limit of ${limit:.2f}"
            return
        except ProviderError as e:
            if e.code in _STOPS_ALL:
                ended = ended or e.message
                return
            row.update(right=False, error=e.message)
        except Exception as e:  # one broken answer must not lose the paid ones. Only the kind of error, never its text
            row.update(right=False, error=type(e).__name__)
        row.update(cost=client.meter.used.cost_usd, calls=client.meter.used.calls, seconds=round(time.monotonic() - started, 1))
        save(row)
        done += 1
        failed += "error" in row
        if failed >= TOO_MANY and failed > done / 2:
            ended = ended or f"most answers failed, the last one with: {row.get('error', 'no error')}"
        print(f"\r{done} of {total} done, about ${budget.spent:.2f} spent ", end="", flush=True)

    turns = asyncio.Semaphore(AT_ONCE)

    async def run_item(item: Item) -> None:
        async with turns:
            if not ended:
                await asyncio.gather(*(run_one(item, model) for model in MODELS))

    await asyncio.gather(*(run_item(item) for item in items))
    print()
    return budget.spent, ended


def report(rows: List[Dict[str, Any]]) -> str:
    """Counts only what all models finished."""
    finished = {}
    for row in rows:
        finished.setdefault((row["kind"], row["id"]), {})[row["model"]] = row
    whole = [answers for answers in finished.values() if len(answers) == len(MODELS)]
    lines = [f"{'':<34}" + "".join(f"{m.removeprefix('claude-'):>13}" for m in MODELS)]

    def line(name: str, value: Callable[[List[Dict[str, Any]]], str], kind: str) -> None:
        columns = [[answers[m] for answers in whole if answers[m]["kind"] == kind] for m in MODELS]
        if columns[0]:
            lines.append(f"{name:<34}" + "".join(f"{value(column):>13}" for column in columns))

    def share(field: str) -> Callable[[List[Dict[str, Any]]], str]:
        return lambda column: f"{sum(bool(r.get(field)) for r in column)} of {len(column)}"

    def average(field: str, form: str) -> Callable[[List[Dict[str, Any]]], str]:
        def value(column: List[Dict[str, Any]]) -> str:
            known = [r[field] for r in column if r.get(field) is not None]
            return form.format(sum(known) / len(known)) if known else "unknown"
        return value

    line("Invented cases, right level", share("right"), "case")
    line("  checks passed", lambda column: f"{sum(r.get('passed', 0) for r in column)} of {max(sum(r.get('checks', 0) for r in column), 1)}", "case")
    line("Health news, as the reviewers", share("right"), "story")
    line("Look-ups, right finding", share("right"), "look-up")
    line("  said the opposite", share("says_the_opposite"), "look-up")
    for kind, name in (("case", "case"), ("story", "story"), ("look-up", "look-up, without the search")):
        line(f"Cost per {name}", average("cost", "${:.4f}"), kind)
        line("  seconds", average("seconds", "{:.0f}"), kind)
    for kind in ("case", "story", "look-up"):
        line(f"Failed ({kind})", share("error"), kind)
    return "\n".join(lines)


def ask_for_key() -> str:
    """Never shows the key. If the terminal can't hide it, this stops instead."""
    with warnings.catch_warnings():
        warnings.simplefilter("error", getpass.GetPassWarning)
        try:
            key = getpass.getpass("Paste your Anthropic key and press Enter (nothing will appear): ").strip()
        except getpass.GetPassWarning:
            sys.exit("This terminal can't hide what you type. Run this in the Terminal app.")
    if key.startswith("sk-ant-admin"):
        sys.exit("That is an admin key, which can manage your whole account. Make a normal API key instead.")
    if not re.fullmatch(r"sk-ant-[\w-]{20,}", key, re.ASCII):
        sys.exit("That doesn't look like a complete Anthropic key. It starts with sk-ant-. Nothing was sent.")
    return key


async def missing_models(key: str) -> List[str]:
    """Free, and fails when the key is wrong."""
    offered = {m["id"] for m in await Contestant(MODELS[0], key, Budget(0), {}).list_models()}
    return [model for model in MODELS if model not in offered]


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Compare Claude models on the same content, with your own key.")
    parser.add_argument("--dry-run", action="store_true", help="show what would run, and call nothing")
    parser.add_argument("--stories", type=Path, help="texts.jsonl from training.collect, for the health news")
    parser.add_argument("--limit", type=float, default=MOST, help=f"dollars, at most {MOST:.0f}")
    args = parser.parse_args(argv)
    if not 0 < args.limit <= MOST:
        parser.error(f"the limit must be above 0 and at most {MOST:.0f}")

    items = items_for(read_stories(args.stories) if args.stories else [])
    counts = {kind: sum(item.kind == kind for item in items) for kind in ("case", "story", "look-up")}
    print(f"{counts['case']} invented cases, {counts['story']} health stories and {counts['look-up']} look-ups on {', '.join(MODELS)}.")
    if args.dry_run:
        print("Nothing was sent.")
        return 0
    print(f"This costs real money. It stops before ${args.limit:.2f}.")
    key = ask_for_key()

    try:
        if missing := asyncio.run(missing_models(key)):
            print(f"Your key can't use {', '.join(missing)}. Nothing was spent.")
            return 2
        RESULTS.mkdir(exist_ok=True)
        path = RESULTS / f"compare-{datetime.now():%Y-%m-%d-%H%M%S}.jsonl"
        rows: List[Dict[str, Any]] = []
        with path.open("w", encoding="utf-8") as file:
            def save(row: Dict[str, Any]) -> None:
                rows.append(row)
                file.write(json.dumps({**row, "instructions": PROMPT_VERSION}, ensure_ascii=False) + "\n")
                file.flush()

            spent, ended = asyncio.run(compare(key, items, args.limit, save))
    except ProviderError as e:
        print(e.message)
        return 2
    except KeyboardInterrupt:
        print(f"\nStopped. Finished answers are in {RESULTS}")
        return 130
    if ended:
        print(f"Ended early: {ended}")
    print(f"\n{report(rows)}\n\nAbout ${spent:.2f} spent. The answers are in {path}")
    print(f"You can delete the key now: {PROVIDERS['anthropic'].key_url}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
