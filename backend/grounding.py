"""Checks that a quote really occurs in the source, and returns the source's own spelling of it."""
from __future__ import annotations

import re
import unicodedata
from typing import List, Optional, Tuple

_SAME = str.maketrans({
    **dict.fromkeys("\u2018\u2019\u201a\u201b\u2032\u00b4`", "'"),
    **dict.fromkeys("\u201c\u201d\u201e\u201f\u2033\u00ab\u00bb", '"'),
    **dict.fromkeys("\u2010\u2011\u2012\u2013\u2014\u2015\u2212", "-"),
})
_MIN_CHARS = 4  # shorter matches prove nothing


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
            elif unicodedata.category(ch) in ("Mn", "Cf"):  # combining marks, zero-width characters
                continue
            chars.append(ch)
            origin.append(i)
    return "".join(chars), origin


def normalize(text: str) -> str:
    """The text without differences in case, accents, spacing and quote marks."""
    return _normalize(text)[0].strip()


class QuoteFinder:
    def __init__(self, source: str) -> None:
        self.source = source
        self._text, self._origin = _normalize(source)

    def find(self, quote: str) -> Optional[str]:
        """The exact part of the source that matches `quote`, or None."""
        wanted = _normalize(quote)[0].strip()
        # Models sometimes wrap a quote in quote marks or join passages with "...". Then the longest part counts.
        longest_part = max(re.split(r"\.{3,}", wanted), key=len).strip(" \"'")
        for needle in (wanted, longest_part):
            start = self._text.find(needle) if len(needle) >= _MIN_CHARS else -1
            if start >= 0:
                end = self._origin[start + len(needle) - 1] + 1
                while end < len(self.source) and unicodedata.combining(self.source[end]):
                    end += 1
                return self.source[self._origin[start] : end]
        return None
