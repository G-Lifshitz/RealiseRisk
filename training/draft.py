"""
Let a local open model draft an answer for every collected text, through the app's own analysis and second check.

    python -m training.draft --limit 5     # try a few first
    python -m training.draft               # continues where it stopped

A draft that fails a check in `problems` is kept but marked, so the review can show what goes wrong.
"""
from __future__ import annotations

import argparse
import asyncio
import re
import time
from typing import Any, Dict, List, Tuple

from backend import bylines
from backend.ai_detect import run_heuristics
from backend.analysis import analyze_with_llm
from backend.grounding import QuoteFinder
from backend.models import AnalyzeResponse, ModelAnalysis
from backend.prompts import EXAMPLE_NAMES, PROMPT_VERSION
from backend.providers.base import LLMClient, ProviderError

from . import store
from .ollama import OllamaClient

TEACHER = "gemma4:26b"
ATTEMPTS = 3  # an answer that never ends is chance, and usually fine the next time

# Lines that analysis.py adds for readers. They describe the run, so a model must not learn to write them.
_ADDED = {
    "Some possible claims were left out": "a claim was not in the text",
    "Only the first ": "the text was cut",
    "The second check failed": "no second check",
    "Two checks of this content disagreed strongly": "the two checks disagreed",
}
# Quoted words in a signal, in any of the styles that the app highlights (see quotedIn in web/ui/marks.js).
_QUOTED = re.compile(r"\"([^\"]+)\"|\u201c([^\u201d]+)\u201d|(?:(?<=[\s:(])|^)'([^']+)'(?=$|[\s,.;)])")
MAX_CONFIDENCE = 0.95  # the instructions define nothing above it
_LEVEL_NAMED = re.compile(r"\b(low|medium|high)[ -]risk\b", re.IGNORECASE)

# The second check sometimes explains itself to the first one, which means nothing to someone reading the report.
_BEHIND_THE_SCENES = re.compile(r"\b(?:first|second) (?:reader|check|analysis)\b", re.IGNORECASE)


def quoted(signal: str) -> List[str]:
    return ["".join(parts) for parts in _QUOTED.findall(signal)]


def exact_quotes(signal: str, finder: QuoteFinder) -> str:
    """Put the text's own words in double quotes, as the instructions ask. Words that aren't in the text stay as they are."""
    def fix(match: re.Match[str]) -> str:
        found = finder.find("".join(match.groups("")))
        return f'"{found}"' if found and '"' not in found else match[0]

    return _QUOTED.sub(fix, signal)


def to_answer(result: AnalyzeResponse, heuristic_signals: List[str]) -> Tuple[Dict[str, Any], List[str]]:
    """The part of a result that a model should write, and what the pipeline had to repair."""
    data = result.model_dump()
    repaired = []
    limits = []
    for line in data["uncertainty_and_limits"]:
        reason = next((why for start, why in _ADDED.items() if line.startswith(start)), None)
        if reason:
            repaired.append(reason)
        else:
            limits.append(line)
    data["uncertainty_and_limits"] = limits
    data["notes"] = "\n".join(line for line in data["notes"].split("\n") if not line.startswith("Second check: "))
    data["ai_generated"]["signals"] = [s for s in data["ai_generated"]["signals"] if s not in heuristic_signals]
    for name in ("byline_present", "date_present"):
        del data["transparency"][name]
    del data["source_text"]
    finder = QuoteFinder(result.source_text or "")
    data["manipulation_signals"] = {
        name: [exact_quotes(signal, finder) for signal in signals] for name, signals in data["manipulation_signals"].items()
    }
    for part in ("overall_risk", "ai_generated"):
        data[part]["confidence"] = min(data[part]["confidence"], MAX_CONFIDENCE)
    for number, claim in enumerate(data["claims"], start=1):
        claim["claim_id"] = f"C{number}"  # the second check may have removed one
    return ModelAnalysis.model_validate(data).model_dump(), repaired


def find_problems(answer: Dict[str, Any], text: str) -> List[str]:
    """Mistakes that code can see. Whether the judgment is right is for the person who reviews it."""
    problems = []
    finder = QuoteFinder(text)
    cues = [cue for group in answer["manipulation_signals"].values() for cue in group]
    if any(not finder.find(quote) for cue in cues for quote in quoted(cue)):
        problems.append("a manipulation signal quotes words that are not in the text")
    if any(not claim["quote"] or claim["quote"] not in text for claim in answer["claims"]):
        problems.append("a claim quote is not in the text")
    if _LEVEL_NAMED.search(answer["summary"]):
        problems.append("the summary names the risk level")
    if len(re.findall(r"[a-zA-Z]", answer["summary"])) < len(answer["summary"]) // 2:
        problems.append("the summary is not in English")
    everything = str(answer)
    if _BEHIND_THE_SCENES.search(everything) and not _BEHIND_THE_SCENES.search(text):
        problems.append("it talks about the first reader")
    if any(name in everything and name not in text for name in EXAMPLE_NAMES):
        problems.append("something was copied from the examples in the instructions")
    if len(answer["claims"]) > 8:
        problems.append("more than 8 claims")
    return problems


async def draft(llm: LLMClient, text: Dict[str, Any]) -> Dict[str, Any]:
    row = {"id": text["id"], "model": llm.model, "prompt_version": PROMPT_VERSION}
    signals = run_heuristics(text["text"])[1]
    byline_present, date_present = bylines.in_text(text["text"])  # as the app does for pasted text
    started = time.monotonic()
    for attempt in range(1, ATTEMPTS + 1):
        try:
            result = await analyze_with_llm(
                llm=llm, content=text["text"], metadata={}, byline_present=byline_present, date_present=date_present,
                source_type=text["source_type"], heuristic_signals=signals,
            )
            break
        except ProviderError as e:
            if e.code != "truncated" or attempt == ATTEMPTS:
                return {**row, "answer": None, "problems": [e.message], "seconds": round(time.monotonic() - started, 1)}
    row["seconds"] = round(time.monotonic() - started, 1)
    if result.ai_generated is None:  # only when analysis.py gave up
        return {**row, "answer": None, "problems": [f"no usable answer: {result.notes}"]}
    answer, repaired = to_answer(result, signals)
    return {**row, "answer": answer, "problems": repaired + find_problems(answer, text["text"])}


async def run(texts: List[Dict[str, Any]], llm: OllamaClient) -> None:
    for number, text in enumerate(texts, start=1):
        row = await draft(llm, text)
        store.append(store.DRAFTS, row)
        level = row["answer"]["overall_risk"]["level"] if row["answer"] else "failed"
        note = f"  [{'; '.join(row['problems'])}]" if row["problems"] else ""
        print(f"{number}/{len(texts)} {text['id']:28} {level:8} {row['seconds']:6.1f}s{note}", flush=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Draft answers for the collected texts with a local model.")
    parser.add_argument("--model", default=TEACHER)
    parser.add_argument("--think", action="store_true", help="let the model reason first, which is slower")
    parser.add_argument("--limit", type=int, help="stop after this many")
    parser.add_argument("--only", action="append", metavar="ID", help="draft one text again; repeat for more")
    args = parser.parse_args()

    done = {key for key, row in store.latest(store.DRAFTS).items() if row["answer"]}
    texts = [t for t in store.read(store.TEXTS) if (t["id"] in args.only if args.only else t["id"] not in done)]
    if not texts:
        print("Nothing to draft. Run training.collect first, or see --only.")
        return
    asyncio.run(run(texts[: args.limit], OllamaClient(args.model, args.think)))


if __name__ == "__main__":
    main()
