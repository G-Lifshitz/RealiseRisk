"""Builds the user message: today's facts first, then outside content inside marked data blocks."""
from __future__ import annotations

import json
import secrets
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Dict, List, Optional, Sequence

from .definitions import SOURCE_TYPE

_MAX_METADATA_CHARS = 500


def new_boundary(*untrusted: str) -> str:
    """A random ID that the content cannot know, and does not contain."""
    while True:
        boundary = secrets.token_hex(8)
        if not any(boundary in text for text in untrusted):
            return boundary


def _clean_metadata(value: Any) -> Any:
    """Drop empty values and shorten long ones."""
    if isinstance(value, dict):
        cleaned = {str(k)[:50]: _clean_metadata(v) for k, v in list(value.items())[:20]}
        return {k: v for k, v in cleaned.items() if v not in (None, "", {})}
    return str(value)[:_MAX_METADATA_CHARS] if value is not None else None


def _found(present: Optional[bool]) -> str:
    return "unknown" if present is None else "found" if present else "not found"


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

    def _facts(self) -> List[str]:
        lines = [
            f"Today's date: {self.today.isoformat()}",
            f"Source type: {self.source_type}. This is {SOURCE_TYPE[self.source_type]}",
        ]
        if self.original_length:
            lines.append(
                f"Length: cut. You have the first {len(self.content):,} of {self.original_length:,} characters, "
                "so do not count a missing ending or missing sources against the author."
            )
        else:
            lines.append("Length: complete, as far as we received it.")
        return lines

    def _message(self, facts: List[str], extra_blocks: Dict[str, str], task: str) -> str:
        metadata = json.dumps(_clean_metadata(self.metadata), ensure_ascii=False)
        blocks = {"Metadata": metadata, "Content": self.content, **extra_blocks}
        boundary = new_boundary(*blocks.values())
        return "\n\n".join([
            "\n".join([f"Data block ID: {boundary}", *self._facts(), *facts]),
            *(f"{name}:\n<data_{boundary}>\n{text}\n</data_{boundary}>" for name, text in blocks.items()),
            f"The data ends here. {task} by your instructions and return the JSON object.",
        ])

    def analysis_message(self) -> str:
        facts: List[str] = []
        blocks: Dict[str, str] = {}
        if self.source_type in ("text", "article", "social_post"):
            facts.append(
                f"Automatic page check: author name {_found(self.byline_present)}, publication date "
                f"{_found(self.date_present)}. The check can miss things, so trust the content if it shows them."
            )
            if None in (self.byline_present, self.date_present):
                facts.append("Unknown means that nobody could tell, so do not say or suggest that it is missing.")
        if self.heuristic_signals:
            facts.append("Automatic style check: weak evidence about AI writing. The user already sees it, so do not repeat it.")
            blocks["Automatic style check"] = "\n".join(self.heuristic_signals)  # may quote the content
        return self._message(facts, blocks, "Analyze the content")

    def review_message(self, analysis_json: str) -> str:
        return self._message([], {"First analysis": analysis_json}, "Check the first analysis")


def retry_message(user_message: str, problem: str) -> str:
    return (
        f"{user_message}\n\nA previous answer to this request could not be used. Problem: {problem}\n"
        "Return the complete JSON object again with this fixed."
    )


def search_message(claim: str, queries: Sequence[str]) -> str:
    """Kept short, because some search engines use the whole message as the query."""
    return "\n".join([f"Claim: {claim}", *(f"Suggested search: {q}" for q in queries)])


def reading_message(claim: str, sources: Dict[str, str], today: date) -> str:
    """The claim and the pages found for it. `sources` maps S1, S2... to the page's details and text."""
    blocks = {"Claim": claim, **sources}
    boundary = new_boundary(*blocks.values())
    return "\n\n".join([
        f"Data block ID: {boundary}\nToday's date: {today.isoformat()}",
        *(f"{name}:\n<data_{boundary}>\n{text}\n</data_{boundary}>" for name, text in blocks.items()),
        "The data ends here. Compare the claim with the sources by your instructions and return the JSON object.",
    ])
