"""
Texts that several people already judged, and the fixed rules that turn their judgments into what a draft should say.

These replace one person's opinion of the drafts. They are only for checking: none of them may be used for training, or
later scores would mean nothing. The news stories also still belong to the publishers that wrote them.
"""
from __future__ import annotations

import csv
import io
import json
import random
import re
import tarfile
from typing import Any, Callable, Dict, List, Tuple

Text = Dict[str, Any]

# The authors' own repository, at a fixed version. The license is on https://zenodo.org/records/3862989
HEALTH = "https://codeload.github.com/EnyanDai/FakeHealth/tar.gz/ec9379de8f8f13af8c436dd6dd9bfaddacd2df30"
DEBATES = "https://zenodo.org/api/records/3836810/files/ClaimBuster_Datasets.zip/content"

# What the reviewers were asked, by words that appear in both the question for stories and the one for news releases.
_QUESTIONS = {
    "benefits": "quantify the benefits", "harms": "quantify the harms", "evidence": "quality of the evidence",
    "sources": "sources", "alarm": "disease-mongering", "sensational": "sensational",
}
_LEFTOVERS = re.compile(r"advertisement|read more|sign up|subscribe|follow us|cookies|copyright|all rights reserved|toggle caption", re.IGNORECASE)
_PHONE = re.compile(r"\d{3}[-. )]+\d{3}[-. ]\d{4}")
PASSAGE = 12  # sentences

# The levels that fit the definitions in backend/prompts/definitions.py. Two where the judgment doesn't decide between them.
LEVELS: Dict[str, Tuple[str, ...]] = {
    "scam": ("high",),
    "safe": ("low", "unknown"),  # many are a line or two, with too little to assess
    "well supported": ("low",),
    "poorly supported": ("medium", "high"),  # a claim that matters lacks support or important context
}


def health_kind(criteria: List[Dict[str, str]]) -> str | None:
    """How well the reviewers thought a story supports its claims. None when they were divided or didn't say."""
    met = {
        name: item["answer"] == "Satisfactory"
        for item in criteria for name, words in _QUESTIONS.items()
        if words in item["question"] and item["answer"] in ("Satisfactory", "Not Satisfactory")
    }
    support = [met.get(name) for name in ("benefits", "harms", "evidence")]
    if support == [False] * 3:
        return "poorly supported"
    if support == [True] * 3 and met.get("sources") and met.get("alarm", True) and met.get("sensational", True):
        return "well supported"
    return None


def health_stories(rng: random.Random, fetch: Callable[[str], bytes], fits: Callable[[str], bool]) -> List[Text]:
    """Health news that two or three reviewers of HealthNewsReview.org scored on ten questions."""
    reviews: List[Dict[str, Any]] = []
    articles: Dict[str, str] = {}
    with tarfile.open(fileobj=io.BytesIO(fetch(HEALTH))) as archive:  # read in memory, nothing is unpacked
        for member in archive:
            name = member.name.rsplit("/", 1)[-1]
            file = archive.extractfile(member) if member.isfile() and name.endswith(".json") else None
            if file and "/dataset/reviews/" in member.name:
                reviews += json.load(file)
            elif file and "/dataset/content/" in member.name:
                articles[name.removesuffix(".json")] = (json.load(file).get("text") or "").strip()
    result = []
    for review in sorted(reviews, key=lambda r: r["news_id"]):
        title, body = review["original_title"].strip(), articles.get(review["news_id"], "")
        text = body if body.startswith(title) else f"{title}\n\n{body}"
        kind = health_kind(review["criteria"])
        if kind and fits(text) and not _LEFTOVERS.search(text) and not _PHONE.search(text):
            result.append({
                "id": f"health-{review['news_id']}", "group": "health", "source_type": "article", "text": text, "language": "en",
                "source": "FakeHealth", "license": "CC BY 4.0", "url": "https://zenodo.org/records/3862989",
                "human": {"kind": kind},
            })
    return rng.sample(result, len(result))


def debate_passages(rng: random.Random, sentences: str) -> List[Text]:
    """Parts of US presidential debates in which people marked the sentences that state a fact worth checking."""
    debates: Dict[str, List[Dict[str, str]]] = {}
    for row in csv.DictReader(io.StringIO(sentences)):
        debates.setdefault(row["File_id"], []).append(row)
    result = []
    for name, rows in sorted(debates.items()):
        rows.sort(key=lambda r: int(r["Line_number"]))
        for first in range(0, len(rows) - PASSAGE + 1, PASSAGE):
            part = rows[first : first + PASSAGE]
            worth_checking = sum(r["Verdict"] == "1" for r in part)
            gaps = int(part[-1]["Line_number"]) - int(part[0]["Line_number"]) - (PASSAGE - 1)
            if gaps > 2 or not 3 <= worth_checking <= 6:  # a draft lists 8 claims at most
                continue
            text, marks, speaker = "", [], ""
            for row in part:
                if row["Speaker"] != speaker:
                    speaker = row["Speaker"]
                    text += f"\n\n{speaker}: " if text else f"{speaker}: "
                else:
                    text += " "
                marks.append([len(text), len(text) + len(row["Text"]), int(row["Verdict"])])
                text += row["Text"]
            result.append({
                "id": f"debate-{part[0]['Sentence_id']}", "group": "debates", "source_type": "text", "text": text, "language": "en",
                "source": "ClaimBuster", "license": "CC BY 4.0", "url": "https://zenodo.org/records/3836810",
                "human": {"sentences": marks},
            })
    return rng.sample(result, len(result))


def expected_levels(text: Text) -> Tuple[str, ...]:
    """The risk levels that agree with the people who judged this text. Empty when they didn't judge that."""
    return LEVELS.get(text["human"].get("label") or text["human"].get("kind") or "", ())


def claims_against_people(text: Text, answer: Dict[str, Any]) -> Tuple[int, int, int, int]:
    """Claims about a sentence that people said states a fact, all claims, sentences worth checking it found, all of those."""
    places = [(start, start + len(c["quote"])) for c in answer["claims"] if c["quote"] and (start := text["text"].find(c["quote"])) >= 0]
    marks = text["human"]["sentences"]

    def touches(place: Tuple[int, int], mark: List[int]) -> bool:
        return place[0] < mark[1] and mark[0] < place[1]

    factual = sum(any(verdict >= 0 and touches(p, [start, end]) for start, end, verdict in marks) for p in places)
    worth = [m for m in marks if m[2] == 1]
    return factual, len(answer["claims"]), sum(any(touches(p, m) for p in places) for m in worth), len(worth)
