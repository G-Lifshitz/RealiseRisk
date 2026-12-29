"""
The sentences of the user message. request.py puts them together, and extension/messages.js does the same with a copy
that scripts/export_prompts.py makes. A name in braces is filled in, once: braces inside what is filled in stay as they are.
"""
from __future__ import annotations

from typing import Dict

WORDING: Dict[str, str] = {
    # What we know ourselves, above the data blocks
    "block_id": "Data block ID: {id}",
    "today": "Today's date: {today}",
    "source": "Source type: {type}. This is {meaning}",
    "complete": "Length: complete, as far as we received it.",
    "cut": (
        "Length: cut. You have the first {kept} of {total} characters, "
        "so do not count a missing ending or missing sources against the author."
    ),
    "page_check": (
        "Automatic page check: author name {author}, publication date {date}. "
        "The check can miss things, so trust the content if it shows them."
    ),
    "found": "found",
    "not_found": "not found",
    "unknown": "unknown",
    "about_unknown": "Unknown means that nobody could tell, so do not say or suggest that it is missing.",
    "about_style": (
        "Automatic style check: weak evidence about AI writing. The user already sees it, so do not repeat it."
    ),
    # The data blocks and their names
    "block": "{name}:\n<data_{id}>\n{text}\n</data_{id}>",
    "metadata": "Metadata",
    "content": "Content",
    "style": "Automatic style check",
    "first_analysis": "First analysis",
    "claim": "Claim",
    # Below the data blocks
    "end": "The data ends here. {task} by your instructions and return the JSON object.",
    "analyze": "Analyze the content",
    "review": "Check the first analysis",
    "read": "Compare the claim with the sources",
    # Another try after an answer that could not be used
    "retry": (
        "{message}\n\nA previous answer to this request could not be used. Problem: {problem}\n"
        "Return the complete JSON object again with this fixed."
    ),
    # A web search. Kept short, because some search engines use the whole message as the query.
    "search_claim": "Claim: {claim}",
    "search_query": "Suggested search: {query}",
}


def say(sentence: str, /, **values: str) -> str:
    return WORDING[sentence].format(**values)
