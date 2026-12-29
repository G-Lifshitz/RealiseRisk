"""
How good are the drafts?

    python -m training.report

Compares them with the labels people made for the original datasets, and with your reviews once there are any.
"""
from __future__ import annotations

from collections import Counter
from typing import Any, Dict, List, Tuple

from backend.grounding import QuoteFinder

from . import store
from .draft import find_problems, quoted
from .review import same_draft

# Decided before any draft was reviewed. Below this, better drafts matter more than more of them.
ENOUGH_GOOD = 0.8  # share of reviewed drafts that are usable, as they are or after small fixes
ENOUGH_SAME_LEVEL = 0.8  # share with the risk level the reviewer chose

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

    reviews = [r for k, r in store.latest(store.REVIEWS).items() if k in drafts and drafts[k]["answer"] and same_draft(r, drafts[k])]
    if not reviews:
        print("\nNo reviews yet. Run training.review.")
        return
    count = len(reviews)
    good = sum(r["verdict"] != "bad" for r in reviews)
    same = sum(r["level"] == drafts[r["id"]]["answer"]["overall_risk"]["level"] for r in reviews)
    claims = sum(len(drafts[r["id"]]["answer"]["claims"]) for r in reviews)
    print(f"\nYour reviews: {count}")
    print(f"  usable: {share(good, count)}, {sum(r['verdict'] == 'good' for r in reviews)} of them as they are")
    print(f"  same risk level as you: {share(same, count)}")
    print(f"  wrong claims: {share(sum(len(r['wrong_claims']) for r in reviews), claims)}")
    print(f"  missed an important claim: {share(sum(r['missing_claim'] for r in reviews), count)}")
    enough = good / count >= ENOUGH_GOOD and same / count >= ENOUGH_SAME_LEVEL
    print("\n" + ("Good enough to draft more." if enough else "Not good enough yet: improve the drafts before making more."))


if __name__ == "__main__":
    main()
