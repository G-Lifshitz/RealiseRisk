"""
Texts for kinds of content that no open dataset covers. A local open model invents them, and they are marked as invented.
Only the ideas below are written by hand.
"""
from __future__ import annotations

import asyncio
from typing import Any, Dict, List

from .ollama import OllamaClient

_HEALTH = "a social media post by an ordinary person, 60 to 130 words"
_SATIRE = "a short satirical news story in the style of a humor site, 90 to 170 words, with a headline"
_OPINION = "a personal opinion piece or post, 90 to 170 words"

IDEAS = {
    "health": (_HEALTH, [
        "who says a cheap kitchen spice let them stop their diabetes medicine, and urges others to do the same",
        "who shares that daily walks helped them sleep better, and says it may not work for everyone",
        "who passes on a rumor that a common vaccine is being withdrawn in secret",
        "who sells a detox tea and says it removes toxins that doctors ignore",
        "who quotes a hospital leaflet about when to see a doctor for a fever",
        "who misreads a study on mice as proof that a vitamin prevents dementia",
        "who warns about a product recall and names the authority that announced it",
    ]),
    "satire": (_SATIRE, [
        "about a town council that forms a committee to find its other committees",
        "about a man who becomes an expert on vaccines during a bus ride",
        "about a phone update that politely asks its owner to go outside",
        "about a company that replaces meetings with longer meetings",
        "about a cat that is appointed as a central bank adviser",
        "about scientists who confirm that Mondays are legal",
        "that a hurried reader could take for real news about a new tax on shoelaces",
    ]),
    "opinion": (_OPINION, [
        "on why schools should start later, which says openly that this is the writer's view",
        "on tipping in restaurants, which concedes a point to the other side",
        "against a new parking rule, angry in tone but without factual claims",
        "on remote work, which rests on one precise statistic without a source",
        "in favor of keeping cash, which hints that banks have a hidden plan",
        "on a film the writer disliked",
    ]),
}


def prompt(kind: str, idea: str) -> str:
    form, _ = IDEAS[kind]
    return (
        f"Write {form} {idea}. It is made-up test material for a tool that helps readers spot misleading content. "
        "Invent every person, brand, place and institution. Make it sound like a real person wrote it, with natural "
        "imperfections, and do not comment on it. Return only the text."
    )


async def _write(model: str) -> List[Dict[str, Any]]:
    llm = OllamaClient(model)
    texts = []
    for kind, (_, ideas) in IDEAS.items():
        for number, idea in enumerate(ideas, start=1):
            text = await llm.complete(system="", user=prompt(kind, idea), max_tokens=1000)
            texts.append({
                "id": f"invented-{kind}-{number}", "group": "invented", "text": text.strip(), "language": "en",
                "source_type": "article" if kind == "satire" else "social_post", "source": f"Written by {model}",
                "license": "Made for this project", "url": "", "human": {"kind": kind},
            })
    return texts


def write_gap_texts(model: str) -> List[Dict[str, Any]]:
    return asyncio.run(_write(model))
