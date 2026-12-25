"""
Rule-based hints that a text may be AI-generated.

Style is weak evidence. Formal, fluent, translated or second-language writing must not trigger anything here,
so there is no rule for missing contractions, "firstly", connecting words or any single phrase.
"""
from __future__ import annotations

import re
from typing import List, Tuple

# Text that chatbots leave behind when output is pasted without reading it.
_LEFTOVERS = re.compile(
    r"\bas an ai (?:language )?model\b|\bas a large language model\b|\bas of my last (?:knowledge )?update\b"
    r"|\[(?:insert|your) [^\]\n]{2,40}\]",
    re.IGNORECASE,
)

# Each of these is ordinary on its own. Only a cluster is reported.
_STOCK_PHRASES = re.compile(
    r"\bdelv(?:e|es|ed|ing)\b|\bpivotal\b|\bseamless(?:ly)?\b|\bin the realm of\b|\bgame.changer\b|\bembark on\b"
    r"|\bin today's (?:digital|fast-paced|complex|interconnected)\b|\bit is (?:worth noting|important to note) that\b"
    r"|\binvaluable insights?\b|\btailored (?:to|for) your\b|\ba testament to\b|\brich tapestry\b",
    re.IGNORECASE,
)
_MIN_STOCK_PHRASES = 3


def _distinct(pattern: re.Pattern[str], text: str) -> List[str]:
    return list(dict.fromkeys(m.lower() for m in pattern.findall(text)))


def run_heuristics(text: str) -> Tuple[float, List[str]]:
    """Returns (score 0-1, signal descriptions). Higher score = more hints of AI generation."""
    text = text.replace("\u2019", "'")
    word_count = max(len(text.split()), 1)
    signals: List[str] = []
    score = 0.0

    leftovers = _distinct(_LEFTOVERS, text)
    if leftovers:
        signals.append(f"Contains text that chatbots leave behind, unless it is quoted: {', '.join(map(repr, leftovers[:3]))}")
        score += 0.6

    phrases = _distinct(_STOCK_PHRASES, text)
    if len(phrases) >= _MIN_STOCK_PHRASES:
        signals.append(f"Cluster of stock phrases often seen in AI text (weak evidence): {', '.join(map(repr, phrases[:6]))}")
        score += min(len(phrases) * 0.06, 0.3)

    # Many careful writers like em dashes, so they only add weight to another hint.
    em_dashes = text.count("\u2014")
    if signals and em_dashes >= 3 and em_dashes / word_count > 0.012:
        signals.append(f"Frequent em dashes as well: {em_dashes} in {word_count} words (weak evidence)")
        score += 0.1

    return min(score, 1.0), signals
