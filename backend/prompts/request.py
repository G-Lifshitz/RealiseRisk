"""Builds the user message: today's facts first, then outside content inside marked data blocks."""
from __future__ import annotations

import json
import secrets
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Callable, Dict, List, Optional, Sequence

from .definitions import SOURCE_TYPE
from .wording import say

_MAX_METADATA_CHARS = 500


def random_id() -> str:
    return secrets.token_hex(8)


def _with_blocks(blocks: Dict[str, str], facts: List[str], task: str, new_id: Callable[[], str]) -> str:
    """The facts, then everything untrusted in blocks with a random ID that it cannot know and does not contain."""
    block_id = new_id()
    while any(block_id in text for text in blocks.values()):
        block_id = new_id()
    return "\n\n".join([
        "\n".join([say("block_id", id=block_id), *facts]),
        *(say("block", name=name, id=block_id, text=text) for name, text in blocks.items()),
        say("end", task=say(task)),
    ])


def _clean_metadata(value: Any) -> Any:
    """Drop empty values and shorten long ones."""
    if isinstance(value, dict):
        cleaned = {str(k)[:50]: _clean_metadata(v) for k, v in list(value.items())[:20]}
        return {k: v for k, v in cleaned.items() if v not in (None, "", {})}
    return str(value)[:_MAX_METADATA_CHARS] if value is not None else None


def _found(present: Optional[bool]) -> str:
    return say("unknown" if present is None else "found" if present else "not_found")


@dataclass
class Request:
    """One piece of content to analyze, and what we know about it."""

    content: str
    source_type: str
    metadata: Dict[str, Any] = field(default_factory=dict)
    byline_present: Optional[bool] = False
    date_present: Optional[bool] = False
    original_length: int = 0  # before cutting; 0 means the content is complete
    heuristic_signals: Sequence[str] = ()
    today: date = field(default_factory=date.today)
    new_id: Callable[[], str] = random_id  # tests set this, to know the message in advance

    def _facts(self) -> List[str]:
        length = say("complete")
        if self.original_length:
            length = say("cut", kept=f"{len(self.content):,}", total=f"{self.original_length:,}")
        return [
            say("today", today=self.today.isoformat()),
            say("source", type=self.source_type, meaning=SOURCE_TYPE[self.source_type]),
            length,
        ]

    def _message(self, facts: List[str], extra_blocks: Dict[str, str], task: str) -> str:
        metadata = json.dumps(_clean_metadata(self.metadata), ensure_ascii=False)
        blocks = {say("metadata"): metadata, say("content"): self.content, **extra_blocks}
        return _with_blocks(blocks, [*self._facts(), *facts], task, self.new_id)

    def analysis_message(self) -> str:
        facts: List[str] = []
        blocks: Dict[str, str] = {}
        if self.source_type in ("text", "article", "social_post"):
            facts.append(say("page_check", author=_found(self.byline_present), date=_found(self.date_present)))
            if None in (self.byline_present, self.date_present):
                facts.append(say("about_unknown"))
        if self.heuristic_signals:
            facts.append(say("about_style"))
            blocks[say("style")] = "\n".join(self.heuristic_signals)  # may quote the content
        return self._message(facts, blocks, "analyze")

    def review_message(self, analysis_json: str) -> str:
        return self._message([], {say("first_analysis"): analysis_json}, "review")


def retry_message(user_message: str, problem: str) -> str:
    return say("retry", message=user_message, problem=problem)


def search_message(claim: str, queries: Sequence[str]) -> str:
    return "\n".join([say("search_claim", claim=claim), *(say("search_query", query=q) for q in queries)])


def reading_message(
    claim: str, sources: Dict[str, str], today: date, new_id: Callable[[], str] = random_id
) -> str:
    """The claim and the pages found for it. `sources` maps S1, S2... to the page's details and text."""
    return _with_blocks({say("claim"): claim, **sources}, [say("today", today=today.isoformat())], "read", new_id)
