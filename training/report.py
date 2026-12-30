"""
How good are the drafts?

    python -m training.report

Compares them with the judgments of the people who labeled the original datasets, using the fixed rules in checked.py.
Reviews of your own are shown too, but don't decide anything: they are one person's opinion.
"""
from __future__ import annotations

from collections import Counter
from typing import Any, Dict, List, Tuple

from backend.grounding import QuoteFinder

from . import store
from .checked import LEVELS, claims_against_people, expected_levels
from .draft import find_problems, quoted
from .review import same_draft

# Decided before any of these texts was drafted, except the messages. Below this, better drafts matter more than more of them.
ENOUGH = 0.8  # for each kind of text on its own, so that easy scams can't make up for bad judgment of news
ENOUGH_FOUND = 0.6  # of the sentences worth checking. A draft may leave out some: it lists only what matters most

Pair = Tuple[Dict[str, Any], Dict[str, Any]]


def share(part: int, whole: int) -> str:
    return f"{part} of {whole} ({part / whole:.0%})" if whole else "none"


def marked(text: str, answer: Dict[str, Any]) -> List[Tuple[int, int]]:
    """Where the phrases that the draft calls manipulative are in the text."""
    finder = QuoteFinder(text)
    found = []
    for cue in (c for group in answer["manipulation_signals"].values() for c in group):
        for quote in quoted(cue):
            exact = finder.find(quote)
            if exact:
                start = text.index(exact)
                found.append((start, start + len(exact)))
    return found


def span_agreement(pairs: List[Pair]) -> Tuple[int, int]:
    """How many phrases marked by the draft overlap with one that people tagged. Drafts list 5 at most, so recall says little."""
    hits = total = 0
    for text, answer in pairs:
        for start, end in marked(text["text"], answer):
            total += 1
            hits += any(start < e and s < end for s, e, _ in text["human"]["spans"])
    return hits, total


def against_people(pairs: List[Pair]) -> Dict[str, Tuple[int, int, float]]:
    """How many drafts agree with people, out of how many, and the share that is enough."""
    levels = {name: [0, 0] for name in LEVELS}
    counts = [0, 0, 0, 0]
    for text, answer in pairs:
        if expected := expected_levels(text):
            tally = levels[text["human"].get("label") or text["human"]["kind"]]
            tally[0] += answer["overall_risk"]["level"] in expected
            tally[1] += 1
        if "sentences" in text["human"]:
            counts = [a + b for a, b in zip(counts, claims_against_people(text, answer))]
    return {
        **{f"risk level, {name}: {' or '.join(LEVELS[name])}": (right, total, ENOUGH) for name, (right, total) in levels.items()},
        "claims that people also call factual": (counts[0], counts[1], ENOUGH),
        "sentences worth checking that it found": (counts[2], counts[3], ENOUGH_FOUND),
    }


def main() -> None:
    texts = {t["id"]: t for t in store.read(store.TEXTS)}
    drafts = {k: d for k, d in store.latest(store.DRAFTS).items() if k in texts}
    for key, row in drafts.items():  # drafts from before a check was added get it too
        if row["answer"]:
            row["problems"] = sorted({*row["problems"], *find_problems(row["answer"], texts[key]["text"])})
    pairs = [(texts[k], d["answer"]) for k, d in drafts.items() if d["answer"]]
    print(f"Drafts: {share(len(pairs), len(texts))} texts have one")
    print(f"Passed every automatic check: {share(sum(not d['problems'] for d in drafts.values()), len(drafts))}")
    for problem, count in Counter(p for d in drafts.values() for p in set(d["problems"])).most_common():
        print(f"  {count:3} {problem}")

    print("\nRisk levels by group")
    groups: Dict[str, Counter[str]] = {}
    for text, answer in pairs:
        human = text["human"]
        name = f"{text['group']}: {human.get('label') or human.get('kind') or text['language']}"
        groups.setdefault(name, Counter())[answer["overall_risk"]["level"]] += 1
    for name, levels in sorted(groups.items()):
        print(f"  {name:20} " + ", ".join(f"{levels[v]} {v}" for v in ("high", "medium", "low", "unknown") if levels[v]))

    hits, total = span_agreement([p for p in pairs if "spans" in p[0]["human"]])
    print(f"\nPhrases marked as manipulative that people also tagged: {share(hits, total)}")

    print("\nAgainst the people who judged these texts")
    results = against_people(pairs)
    for name, (part, whole, needed) in results.items():
        print(f"  {name:45} {share(part, whole):18} needs {needed:.0%}")
    if any(not whole for _, whole, _ in results.values()):
        print("Some of these have no drafts yet. Run training.collect and training.draft.")
    elif all(part / whole >= needed for part, whole, needed in results.values()):
        print("Good enough to draft more.")
    else:
        print("Not good enough yet: improve the drafts before making more.")

    reviews = [r for k, r in store.latest(store.REVIEWS).items() if k in drafts and drafts[k]["answer"] and same_draft(r, drafts[k])]
    if reviews:
        good = sum(r["verdict"] != "bad" for r in reviews)
        same = sum(r["level"] == drafts[r["id"]]["answer"]["overall_risk"]["level"] for r in reviews)
        print(f"\nYour own reviews: usable {share(good, len(reviews))}, same risk level as you {share(same, len(reviews))}")


if __name__ == "__main__":
    main()
