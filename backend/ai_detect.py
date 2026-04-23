from __future__ import annotations

import re
from typing import List, Tuple

# Only phrases that are genuinely rare in human writing and strongly associated with LLMs.
# Excluded: furthermore, moreover, additionally, notably, comprehensive, robust, leverage,
# nuanced, intricate, certainly, absolutely — all common in journalism/formal writing.
_AI_PHRASES = [
    r"\bdelve(?:s|d|ing)?\b",
    r"\bpivotal\b",
    r"\bseamless(?:ly)?\b",
    r"\bin the realm of\b",
    r"\bin today's (?:digital|fast-paced|complex|interconnected)\b",
    r"\bas an ai\b",
    r"\bas a language model\b",
    r"\bi(?:'d| would) be happy to\b",
    r"\bit is (?:worth noting|important to note) that\b",
    r"\bfirstly\b",
    r"\bsecondly\b",
    r"\bthirdly\b",
    r"\bfoster(?:ing)? (?:a |an |the )?\b",
    r"\bgame.changer\b",
    r"\binvaluable insights?\b",
    r"\btailored (?:to|for) (?:your|the)\b",
    r"\bembark on\b",
]

_CONTRACTION_RE = re.compile(
    r"\b(it's|don't|won't|can't|isn't|aren't|wasn't|weren't|"
    r"I've|I'm|I'll|you're|they're|we're|he's|she's|that's|"
    r"there's|here's|let's|who's|what's)\b",
    re.IGNORECASE,
)


def run_heuristics(text: str) -> Tuple[float, List[str]]:
    """
    Returns (score 0-1, signal descriptions). Higher score = more likely AI-generated.
    Only fires high-confidence signals to avoid false positives on formal/journalistic text.
    """
    signals: List[str] = []
    score = 0.0
    word_count = max(len(text.split()), 1)
    text_lower = text.lower()

    # Em-dash density — ChatGPT uses — far more than human writers
    em_dashes = text.count("\u2014")
    em_rate = em_dashes / word_count
    if em_rate > 0.012:
        signals.append(
            f"Very high em-dash density ({em_dashes} em-dashes / {word_count} words)"
            " — strong LLM writing marker"
        )
        score += 0.25
    elif em_rate > 0.006:
        signals.append(
            f"Elevated em-dash usage ({em_dashes} occurrences)"
            " — sometimes seen in LLM output"
        )
        score += 0.10

    # High-confidence AI vocabulary (narrow list, genuinely rare in human writing)
    found: List[str] = []
    for pat in _AI_PHRASES:
        m = re.search(pat, text_lower)
        if m:
            found.append(m.group())
    if len(found) >= 2:
        # Require at least 2 hits to reduce noise from single coincidental matches
        unique = list(dict.fromkeys(found))[:6]
        signals.append(
            f"AI-characteristic phrasing: {', '.join(repr(w) for w in unique)}"
        )
        score += min(len(found) * 0.07, 0.30)
    elif len(found) == 1:
        # Single hit is weak signal only — add to score but no signal text
        score += 0.05

    # Contraction scarcity — only meaningful for conversational/personal text,
    # not for journalism or academic writing. Raise threshold significantly.
    contractions = len(_CONTRACTION_RE.findall(text))
    contraction_rate = contractions / word_count
    if word_count > 150 and contraction_rate < 0.001:
        signals.append(
            f"Zero contractions in {word_count}-word text"
            " — notable in personal or conversational contexts"
        )
        score += 0.10

    # Heavy structured list formatting (only when combined with other signals)
    bullet_count = len(re.findall(r"^[ \t]*[-•*]\s", text, re.MULTILINE))
    num_count    = len(re.findall(r"^[ \t]*\d+[.)]\s", text, re.MULTILINE))
    list_lines   = bullet_count + num_count
    colon_list   = len(re.findall(r":\s*\n\s*[-•*\d]", text))

    if list_lines >= 6 and colon_list >= 2:
        signals.append(
            f"Repeated colon-then-list structure ({colon_list} instances, {list_lines} items)"
            " — dominant LLM formatting pattern"
        )
        score += 0.12

    return min(score, 1.0), signals
