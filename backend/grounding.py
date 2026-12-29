"""Checks that a quote really occurs in the source, and returns the source's own spelling of it."""
from __future__ import annotations

import re
import unicodedata
from bisect import bisect_left
from functools import cached_property
from typing import List, Optional, Tuple

_SAME = str.maketrans({
    **dict.fromkeys("\u2018\u2019\u201a\u201b\u2032\u00b4`\u05f3", "'"),
    **dict.fromkeys("\u201c\u201d\u201e\u201f\u2033\u00ab\u00bb\u05f4", '"'),
    **dict.fromkeys("\u2010\u2011\u2012\u2013\u2014\u2015\u2212\u05be", "-"),
})
_MIN_CHARS = 4  # shorter matches prove nothing
_ELLIPSIS = re.compile(r"\.{3,}")

# In Thai, Hindi and other scripts with roots in India, marks are vowels and the like, and in Japanese they tell "ga" from
# "ka", so without them different words look the same. Marks of other scripts are accents, which people often leave out.
_SIGNS = (
    "[\u07a6-\u07b0\u0900-\u0950\u0955-\u180a\u1810-\u1aaf\u1b00-\u1ccf\u3099\u309a\ua800-\uabff\U00011000-\U00011fff]"
)
_IS_SIGN = re.compile(_SIGNS)
_SIGNS_TOGETHER = re.compile(f"{_SIGNS}{{2,}}")
_MARKS = "".join(ch for ch in map(chr, range(0x0300, 0x12000)) if unicodedata.category(ch) in ("Mn", "Mc"))
WORD_CHAR = f"[\\w{_MARKS}]"  # in normalized text

# --- Whole words and numbers. web/ui/words.js has the same rules, and tests/word_boundaries.json tests both. ---

# Thai, Lao, Tibetan, Burmese, Khmer, Japanese and Chinese are written without spaces, so any place can start a word.
_UNSPACED = (
    "\u0e00-\u109f\u1780-\u17ff\u3005-\u3007\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\U00020000-\U0003ffff"
)
_WORD = f"(?:(?![{_UNSPACED}]){WORD_CHAR})+"
_LARGE = "百千万萬亿億"
_JOIN = "|".join([
    "-",  # non-toxic, 10-20
    r"(?<=\d)[.,'/:](?=\d)",  # 3.5 and 15,000
    r"(?:(?<=\D\d)|(?<=\D\d\d)|(?<=\D\d\d\d)) (?=\d{3}(?!\d))",  # 15 000
    r"'(?!s(?!\w))",  # can't, but not the wall's
    '(?<=[א-ת])"(?=[א-ת])',
])
_TOKEN = re.compile(
    f"\\d[\\d.,]{{0,15}}[{_LARGE}]+|[〇零一二三四五六七八九十兩两{_LARGE}]{{2,}}"  # Chinese numbers: 5万, 十五万
    f"|(?:(?<!\\w)-(?=\\d))?{_WORD}(?:(?:{_JOIN}){_WORD})*(?:(?<=\\d)%)?"
)
# These separate words, although a quote may write them as a hyphen or a comma.
_SEPARATORS = "\u2014\u2015\uff0c\uff1a"
# Short words that are written onto the next one. A quote may start after them, and is then shown with them.
_ATTACHED = re.compile(
    r"[משהוכלב]{1,3}[-\"]?|[وف]?[بكلس]?(?:ال|لل)?"
    r"|(?:[cdjlmnst]|qu|lorsqu|puisqu|jusqu|un|all|dall|dell|nell|sull)'"
)

# --- Sentences ---

MAX_CONTEXT = 400  # characters on each side of a quote
_SENTENCE_END = re.compile(
    r"[.!?\u2026\u061f\u0964][\"'\u201d\u2019)\]]*(?:\s+|$)|[\u3002\uff01\uff1f][\"'\u201d\u2019\u300d\u300f)\]]*\s*|\n\s*"
)
_ABBREVIATION = re.compile(
    r"\b(?:\w|dr|mr|mrs|ms|prof|st|vs|gen|sen|rep|gov|lt|col|sgt|jr|sr|al|approx|dept"
    r"|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.\s+$", re.IGNORECASE
)
_LIST_ITEM = re.compile(r"\s*(?:[-*\u2022]|\d+[.)])\s")


def _normalize(text: str) -> Tuple[str, List[int]]:
    """Fold case, accents, quote marks, dashes and spacing. Also returns where each character came from."""
    chars: List[str] = []
    origin: List[int] = []
    for i, original in enumerate(text):
        for ch in unicodedata.normalize("NFKD", original.translate(_SAME)).casefold():
            if ch.isspace():
                if not chars or chars[-1] == " ":
                    continue
                ch = " "
            elif unicodedata.category(ch) in ("Mn", "Cf") and not _IS_SIGN.match(ch):  # accents, zero-width characters
                continue
            chars.append(ch)
            origin.append(i)
    # Two signs on one letter can be typed in either order.
    return _SIGNS_TOGETHER.sub(lambda signs: unicodedata.normalize("NFD", signs[0]), "".join(chars)), origin


def normalize(text: str) -> str:
    """The text without differences in case, accents, spacing and quote marks."""
    return _normalize(text)[0].strip()


def is_unspaced(text: str) -> bool:
    """Whether some of the text is in a language that is written without spaces, such as Chinese."""
    return re.search(f"[{_UNSPACED}]", text) is not None


class QuoteFinder:
    def __init__(self, source: str) -> None:
        self.source = source
        self._text, self._origin = _normalize(source)

    def find(self, quote: str) -> Optional[str]:
        """The part of the source that matches `quote`, or None. If it joins passages with "...", the longest of them."""
        at = self.locate(quote) or self._locate_longest_part(quote)
        return self.source[at[0] : at[1]] if at else None

    def locate(self, quote: str) -> Optional[Tuple[int, int]]:
        """Where the source has all of `quote`, starting and ending at whole words and numbers."""
        wanted = normalize(quote)
        return self._search(wanted) or self._search(wanted.strip(" \"'"))  # models may wrap a quote in quote marks

    def around(self, start: int, end: int) -> Tuple[str, str]:
        """The rest of the sentence before and after a passage, so readers can see what a quote leaves out."""
        first, last = 0, len(self.source)
        for mark in _SENTENCE_END.finditer(self.source):
            if not self._ends_sentence(mark):
                continue
            if mark.end() <= start:
                first = mark.end()
            elif mark.end() >= end:
                last = mark.end()
                break
        before, after = self.source[first:start], self.source[end:last]
        if len(before) > MAX_CONTEXT:
            before = "\u2026" + before[-MAX_CONTEXT:]
        if len(after) > MAX_CONTEXT:
            after = after[:MAX_CONTEXT] + "\u2026"
        before = self._list_lead(first) + before
        return re.sub(r"\s+", " ", before).lstrip(), re.sub(r"\s+", " ", after).rstrip()

    def _locate_longest_part(self, quote: str) -> Optional[Tuple[int, int]]:
        parts = [part.strip(" \"'[]()") for part in _ELLIPSIS.split(normalize(quote))]
        parts = sorted(filter(None, parts), key=len, reverse=True)
        found = [self._search(part) for part in parts]
        # If one part is not in the source, the rest does not say what the quote says.
        return found[0] if found and None not in found and len(parts[0]) >= _MIN_CHARS else None

    def _search(self, wanted: str) -> Optional[Tuple[int, int]]:
        at = self._text.find(wanted) if len(wanted) >= _MIN_CHARS else -1
        while at >= 0:
            stop = at + len(wanted)
            start = self._word_start(at)
            is_whole = start is not None and self._token_around(stop) is None
            if is_whole and not self._splits_letter(at) and not self._splits_letter(stop):
                end = self._origin[stop - 1] + 1
                while end < len(self.source) and unicodedata.combining(self.source[end]):
                    end += 1
                return self._origin[start], end
            at = self._text.find(wanted, at + 1)
        return None

    @cached_property
    def _tokens(self) -> List[Tuple[int, int]]:
        text = "".join("|" if self.source[i] in _SEPARATORS else ch for ch, i in zip(self._text, self._origin))
        return [(m.start() - 1, m.end() - 1) for m in _TOKEN.finditer(" " + text)]  # the space is for the look-behinds

    def _token_around(self, at: int) -> Optional[int]:
        """The start of the word or number that a cut at `at` would split."""
        i = bisect_left(self._tokens, (at, 0)) - 1
        return self._tokens[i][0] if i >= 0 and at < self._tokens[i][1] else None

    def _splits_letter(self, at: int) -> bool:
        """Whether a cut at `at` would part a letter from its signs."""
        return unicodedata.category(self._text[at : at + 1] or " ") in ("Mn", "Mc")

    def _word_start(self, at: int) -> Optional[int]:
        start = self._token_around(at)
        if start is None:
            return at
        return start if _ATTACHED.fullmatch(self._text, start, at) else None

    def _ends_sentence(self, mark: re.Match[str]) -> bool:
        if self.source[mark.end() : mark.end() + 1].islower():
            return False
        return not _ABBREVIATION.search(self.source[max(0, mark.start() - 12) : mark.end()])

    def _list_lead(self, start: int) -> str:
        """For an item in a list, the line above the list, such as "There is no evidence that it:"."""
        if not _LIST_ITEM.match(self.source, start):
            return ""
        lines = self.source[:start].split("\n")
        above = next((line.strip() for line in reversed(lines) if line.strip() and not _LIST_ITEM.match(line)), "")
        return f"{above[-MAX_CONTEXT:]} \u2026 " if above.endswith(":") else ""
