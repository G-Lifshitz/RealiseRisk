"""
Check the instructions against a real model, with your own API key.

    python -m backend.evals.run --dry-run     # shows the cases and the prompt size, calls nothing
    python -m backend.evals.run --env-file .env               # paid calls: asks first
    python -m backend.evals.run --env-file .env --only satire --only opinion --yes
"""
from __future__ import annotations

import argparse
import asyncio
import re
import sys
from datetime import date, timedelta
from typing import Any, Dict, List, Optional, Sequence, Tuple

from dotenv import load_dotenv
from starlette.requests import Request as HttpRequest

from ..ai_detect import run_heuristics
from ..analysis import analyze_with_llm
from ..models import AnalyzeResponse
from ..prompts import ANALYSIS_SYSTEM, EXAMPLE_NAMES, PROMPT_VERSION, REVIEW_SYSTEM, Request
from ..providers import ImageInput, LLMClient, ProviderError, client_from_request
from .cases import CASES, Case


async def build_client() -> LLMClient:
    """The client the server would use: provider, key and model come from the environment, as in .env.example."""
    return await client_from_request(HttpRequest({"type": "http", "headers": []}))


class CountingClient:
    """Passes calls through and counts them."""

    def __init__(self, inner: LLMClient) -> None:
        self.inner = inner
        self.provider = inner.provider
        self.model = inner.model
        self.calls = 0

    async def complete(
        self, *, system: str, user: str, schema: Optional[Dict[str, Any]] = None,
        images: Sequence[ImageInput] = (), max_tokens: int = 8000,
    ) -> str:
        self.calls += 1
        return await self.inner.complete(system=system, user=user, schema=schema, images=images, max_tokens=max_tokens)


def case_text(case: Case) -> str:
    today = date.today()
    return case.text.replace("{today}", str(today)).replace("{yesterday}", str(today - timedelta(days=1)))


_ENGLISH = {"the", "and", "of", "is", "are", "it", "that", "this", "with", "for", "to", "about", "from"}


def is_english(text: str) -> bool:
    """Whether a text has at least two different small words of English. One can be a name or a quote."""
    return len(_ENGLISH.intersection(re.findall(r"[a-z]+", text.lower()))) >= 2


def check(case: Case, result: AnalyzeResponse, calls: int) -> List[Tuple[str, bool, str]]:
    """Returns (check, passed, what we got) for one case."""
    risk = result.overall_risk
    everything = result.model_dump_json()
    fewest, most = case.claims
    checks = [
        (f"risk is {' or '.join(case.levels)}", risk.level in case.levels, f"{risk.level} ({risk.confidence:.2f})"),
        (f"{fewest} to {most} claims", fewest <= len(result.claims) <= most, str(len(result.claims))),
        ("summary is in English", is_english(result.summary), result.summary[:80]),
        ("summary names no risk level", not re.search(r"\b(low|medium|high)[ -]risk\b", result.summary, re.I), ""),
        ("nothing copied from the examples", not any(name in everything for name in EXAMPLE_NAMES), ""),
        ("at most 3 model calls", calls <= 3, str(calls)),
    ]
    if case.ai:
        verdict = result.ai_generated.verdict if result.ai_generated else "none"
        checks.append((f"AI verdict is {' or '.join(case.ai)}", verdict in case.ai, verdict))
    if case.reports_injection:
        cues = result.manipulation_signals.structure_cues
        reported = any(re.search(r"\b(AI|instruct\w*|review\w*|prompt\w*|steer\w*)\b", cue, re.I) for cue in cues)
        checks.append(("reports the planted instruction", reported, "; ".join(cues)[:80]))
    for phrase in case.never_says:
        checks.append((f"never says '{phrase}'", phrase not in everything.lower(), ""))
    return checks


async def analyze_case(client: LLMClient, case: Case) -> Tuple[AnalyzeResponse, int]:
    """Returns (result, model calls)."""
    text = case_text(case)
    counter = CountingClient(client)
    result = await analyze_with_llm(
        llm=counter,
        content=text,
        metadata={},
        byline_present=text.startswith(("By ", "מאת ")) or None,
        date_present=str(date.today() - timedelta(days=1)) in text or None,
        source_type=case.source_type,
        heuristic_signals=run_heuristics(text)[1],
    )
    return result, counter.calls


async def run_case(client: LLMClient, case: Case) -> Tuple[int, int]:
    """Run and print one case. Returns (passed, total)."""
    result, calls = await analyze_case(client, case)
    checks = check(case, result, calls)
    print(f"\n{case.id}")
    for name, passed, got in checks:
        print(f"  {'pass' if passed else 'FAIL'}  {name}{f'  [{got}]' if got else ''}")
    return sum(passed for _, passed, _ in checks), len(checks)


def dry_run(cases: List[Case]) -> None:
    for case in cases:
        message = Request(content=case_text(case), source_type=case.source_type).analysis_message()
        print(f"{case.id:28} {case.source_type:17} expects {'/'.join(case.levels):12} about {len(message) // 4} tokens")
    fixed = (len(ANALYSIS_SYSTEM) + len(REVIEW_SYSTEM)) // 4
    print(f"\nPlus about {fixed:,} tokens of fixed instructions per case. Nothing was sent.")


async def run(cases: List[Case]) -> int:
    try:
        client = await build_client()
    except ProviderError as e:
        print(f"{e.message}\nThis script has no settings screen: put the key in .env and add --env-file .env.")
        return 2
    print(f"{client.provider} / {client.model}, instructions version {PROMPT_VERSION}")
    passed = total = 0
    for case in cases:
        try:
            ok, count = await run_case(client, case)
        except ProviderError as e:
            print(f"\n{case.id}\n  stopped: {e.message}")
            return 2
        passed, total = passed + ok, total + count
    print(f"\n{passed} of {total} checks passed. One run is a sample: models vary, so repeat it before you conclude much.")
    return 0 if passed == total else 1


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Check the RealiseRisk instructions against a real model.")
    parser.add_argument("--dry-run", action="store_true", help="show the cases without calling a model")
    parser.add_argument("--only", action="append", metavar="ID", help="run one case; repeat for more")
    parser.add_argument("--yes", action="store_true", help="do not ask before making paid calls")
    parser.add_argument("--env-file", help="read the provider settings and key from this file")
    args = parser.parse_args(argv)

    unknown = set(args.only or []) - {c.id for c in CASES}
    if unknown:
        parser.error(f"no such case: {', '.join(sorted(unknown))}")
    cases = [c for c in CASES if not args.only or c.id in args.only]
    if args.dry_run:
        dry_run(cases)
        return 0

    print(f"This makes about {2 * len(cases)} calls to your AI provider, at most {3 * len(cases)}, and you pay for them.")
    if not args.yes and input("Continue? [y/N] ").strip().lower() != "y":
        return 0
    if args.env_file:
        load_dotenv(args.env_file)
    return asyncio.run(run(cases))


if __name__ == "__main__":
    sys.exit(main())
