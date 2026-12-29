"""
Whether a sentence still says what a quote from it says.

"This supplement cures diabetes" can be cut from "There is no evidence that this supplement cures diabetes". Code can't
understand a sentence, but it can look for the few words that turn one around in the part that was cut off. When that
part can't be judged, the answer is no, because a quote that counts for nothing misleads less than one that is wrong.
"""
from __future__ import annotations

import re
from functools import lru_cache
from typing import List, Optional, Tuple

from .cutoff_words import OTHERS, WORDS
from .grounding import WORD_CHAR, normalize

# How many of the words on a page are in the list for its language: at least 20% in ordinary writing. Fewer in Russian,
# and in Hebrew and Arabic, where short words are written onto the next one.
_MIN_SHARE = {"ru": 0.1, "he": 0.06, "ar": 0.08}
_MIN_SHARE_OTHERS = 0.17
_ALWAYS_COMMA = ("de", "ru")  # a comma before "that" says nothing here

# Letters that are written onto the start of a word, such as "and" and "the".
_PREFIX = {"he": "[משהוכלב]{0,3}", "ar": "[وفبلك]{0,2}(?:ال|لل)?"}
# "and" and "or", after which a sentence goes on with something else.
_AND = re.compile(r"\s*(?:(?:and|or|y|e|o|u|et|ou|und|oder|ed|и|или)(?!\w)|[ו\u0648]\w|和|并|並|且|而且|以及|或)")
_LETTERS = re.compile(rf"(?:(?![\d_]){WORD_CHAR})+")
_EDGE = " \"'([-*\u2022"
_NEAR = 8  # words. Further on in a sentence, words are about something else.


class _Words:
    """The words of one language, to look for in normalized text."""

    def __init__(self, language: str) -> None:
        self.language = language
        self._patterns = {name: self._compile(words) for name, words in WORDS[language].items() if name != "common"}

    def _compile(self, words: str) -> re.Pattern[str]:
        each = sorted(filter(None, map(normalize, words.split(","))), key=len, reverse=True)
        if not each:
            return re.compile(r"(?!)")
        either = "|".join(re.escape(word).replace(r"\*", r"\w*") for word in each)
        return re.compile(either if self.language == "zh" else rf"(?<!\w)(?:{_PREFIX.get(self.language, '')})(?:{either})(?!\w)")

    def find(self, name: str, text: str) -> List[re.Match[str]]:
        return list(self._patterns[name].finditer(text))

    def has(self, name: str, text: str) -> bool:
        return self._patterns[name].search(text) is not None

    def without(self, name: str, text: str) -> str:
        return self._patterns[name].sub(" ", text)

    def after_last(self, name: str, text: str) -> str:
        found = self.find(name, text)
        return text[found[-1].end() :] if found else text

    def before_final(self, name: str, text: str) -> Optional[str]:
        """What comes before one of these words, if the text ends with it."""
        found = self.find(name, text)
        return text[: found[-1].start()] if found and found[-1].end() == len(text) else None

    def turns(self, text: str) -> bool:
        return any(self.has(name, text) for name in ("no", "denies", "reports"))


_words = lru_cache(maxsize=None)(_Words)


@lru_cache(maxsize=None)
def _common() -> List[Tuple[Optional[str], frozenset[str]]]:
    known = [(language, words["common"]) for language, words in WORDS.items() if words["common"]]
    others = [(None, words) for words in OTHERS]
    return [(language, frozenset(map(normalize, words.split(",")))) for language, words in [*known, *others]]


def language_of(text: str) -> Optional[str]:
    """The language, if it is one whose sentences we can judge."""
    text = normalize(text)
    letters = sum(ch.isalpha() for ch in text)
    chinese = len(re.findall(r"[\u3400-\u4dbf\u4e00-\u9fff]", text))
    if chinese * 3 > letters:
        return None if len(re.findall(r"[\u3040-\u30ff\uac00-\ud7a3]", text)) * 10 > chinese else "zh"
    words = _LETTERS.findall(text)
    if not words:
        return None
    share, best = 0.0, None
    for language, common in _common():
        found = sum(word in common for word in words) / len(words)
        if found > share:
            share, best = found, language
    return best if best and share >= _MIN_SHARE.get(best, _MIN_SHARE_OTHERS) else None


def stands(before: str, quote: str, after: str, language: Optional[str]) -> bool:
    """Whether the sentence stands behind the quote. `before` and `after` are what was cut off."""
    before, quote, after = (_normalize(text) for text in (before, quote, after))
    if (quote + after).rstrip(" \"')]").endswith(("?", "\u061f")):
        return False
    if not re.search(r"\w", before + after):
        return True
    if language is None:
        return False
    return _stands_after(before, quote, _words(language)) and _stands_before(after, _words(language))


def _normalize(text: str) -> str:
    return re.sub(r"\s+", " ", normalize(text) + " ") if text else ""


def _stands_after(before: str, quote: str, words: _Words) -> bool:
    """Whether the start of a sentence stands behind the quote that follows it."""
    is_dash = before.rstrip(" \"'([").endswith(" -")
    before = before.rstrip(_EDGE)
    is_sure = words.has("sure", before)
    before = words.without("sure", before).rstrip()
    if not re.search(r"\w", before):
        return True
    if "..." in before[3:]:  # an item in a list, after the line above the list
        return not words.turns(before)
    if before.endswith(":"):
        return _label_stands(before.rstrip(" :"), words)

    always_comma = words.language in _ALWAYS_COMMA
    lead = words.before_final("that", before)
    if lead is None and _opens_with_that(quote, words) and (always_comma or not before.endswith(",")):
        lead = before
    if lead is not None:
        lead = lead.rstrip()
        # In "It is not true, experts say, that ..." all of it counts. Otherwise the clause that says who said it does.
        if always_comma or not lead.endswith(","):
            lead = words.after_last("but", lead.rstrip(", "))
            clause = lead.split(",")[-1]
            if not always_comma and words.has("vouches", clause):
                lead = clause
        return (is_sure or words.has("vouches", lead)) and not words.turns(lead)

    if words.language != "zh" and (is_dash or before.endswith((",", ";", ")"))):
        # A phrase of its own, such as "According to a viral post,".
        phrase = re.split("[;,]", before.rstrip(" ,;)"))[-1]
        return not words.has("reports", phrase) or words.has("unlike", phrase) or words.has("but", phrase)

    clause = words.after_last("but", before.rstrip(", ").split(";")[-1])
    if words.before_final("if", before) is not None:
        return False
    if words.has("unlike", clause) and always_comma and not words.has("no", clause):
        return True  # "Entgegen der Legende [heilt es ...]"
    # In "no evidence that it helps, heals or [cures]" the start still counts. Otherwise only the last part does.
    if words.has("unlike", clause) or not words.has("that", clause):
        clause = clause.split(",")[-1]
    return not words.turns(clause)


def _label_stands(label: str, words: _Words) -> bool:
    """"Myth: ..." and "The ad says: ..." are about the quote. "The claim is false: ..." introduces a correction."""
    if len(label.split()) <= 2:
        return not words.turns(label)
    return not words.has("reports", label) or words.before_final("denies", label) is not None


def _opens_with_that(quote: str, words: _Words) -> bool:
    if words.language == "he":
        return re.match(r"\u05e9\u05d4\w", quote) is not None  # written onto the next word, mostly onto "the"
    return any(m.start() == 0 for m in words.find("that", quote))


def _stands_before(after: str, words: _Words) -> bool:
    """Whether the end of a sentence stands behind the quote in front of it."""
    after = words.without("sure", after)
    if words.has("unlike", after):
        return True
    if any(words.has("proof", after[no.end() : no.end() + 40]) for no in words.find("no", after)):
        return False
    is_chinese = words.language == "zh"
    near = after[: _NEAR * 2] if is_chinese else " ".join(after.split()[:_NEAR])
    if words.has("denies", near):
        return False
    if re.match(r"[\s\"')\]]*[,(-]", after):
        return not words.has("reports", near)
    if _AND.match(after):
        return True
    # The quote may be the start of a sentence that ends in "is not so".
    start = re.split("[,;:.(]", near)[0]
    return not words.has("no", start if is_chinese else " ".join(start.split()[:3]))
