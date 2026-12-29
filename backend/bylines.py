"""
Whether a text names its author and date. Each answer is True, False or None.

False means that a whole page was searched and has no sign of one. None means that nobody can tell from what we have: a pasted
text may be only a part, and a page may name its author in a way we don't recognize. Apps say nothing about None.
"""
from __future__ import annotations

import json
import re
from typing import Any, Iterator, Optional, Tuple

from bs4 import BeautifulSoup

Found = Optional[bool]

_MONTH = (
    r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?"
    r"|nov(?:ember)?|dec(?:ember)?)"
)
_DATE = re.compile(
    rf"(?i:\b(?:\d{{1,2}}(?:st|nd|rd|th)?\.? {_MONTH}\.?,? \d{{4}}|{_MONTH}\.? \d{{1,2}}(?:st|nd|rd|th)?,? \d{{4}}"
    r"|\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{4})\b)"
)
# Two to four words that start with a capital, with small words such as "van der" between them. In Hebrew, any words.
_NAME_WORD = r"[^\W\d_a-z][\w'\u2019.-]*"
_NAME = rf"{_NAME_WORD}(?: (?:(?:da|de|del|den|der|di|al|el|bin|la|le|van|von) )*{_NAME_WORD}){{1,3}}"
# A line that holds a byline and nothing else but a date or a role after a clear separator.
_BYLINE = re.compile(
    rf"(?:(?:Written|Reported|Story|Text|Words|Posted|Published) )?(?:[Bb]y|BY|מאת):? (?P<name>{_NAME})"
    rf"(?:(?:,| and| &) {_NAME})*(?P<rest>\s*(?:$|[|\u2022\u00b7\u2013\u2014].*|,? (?:on )?{_DATE.pattern}.*))",
)
# "By The Numbers", "By Popular Demand" and "By Monday Evening" look like names.
_NOT_NAMES = frozenset(
    "a all an any every his her its law my next no our popular royal some that the their these this your default design demand "
    "monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october "
    "november december".split()
)
_ACCOUNTS = frozenset(("admin", "administrator", "author", "editor", "guest", "root", "staff", "user", "webmaster"))
_MAY_BE_BYLINE = re.compile(r"\b(?:[Bb]y|BY) [A-Z]|מאת ")

_AUTHOR_META = ("author", "article:author", "parsely-author", "dc.creator", "sailthru.author", "citation_author")
_DATE_META = (
    "article:published_time", "date", "pubdate", "publish-date", "parsely-pub-date", "dc.date", "datepublished",
    "citation_publication_date", "sailthru.date",
)
_ASIDE = ("aside", "footer", "nav")
_ARTICLE = re.compile(r"(?:Article|Posting|Report)$")
_TOP = 5000  # characters; further down, a name or date often belongs to a comment or another article


def _byline(line: str) -> Optional[re.Match[str]]:
    match = _BYLINE.fullmatch(" ".join(line.split()))
    return match if match and match["name"].split()[0].lower() not in _NOT_NAMES else None


def in_text(text: str) -> Tuple[Found, Found]:
    """Author and date of a pasted text, if it starts with a byline. A missing one shows nothing, so this never says False."""
    lines = [line for line in text[:_TOP].split("\n") if line.strip()][:6]
    match = next(filter(None, map(_byline, lines)), None)
    return (True, True if _DATE.search(match["rest"]) else None) if match else (None, None)


def _is_author(name: Any) -> bool:
    """Not a link to the publisher's Facebook page or the name of an account, which many sites put there."""
    name = str(name or "").strip()
    return bool(re.search(r"[^\W\d_]{2}", name)) and "://" not in name and name.lower() not in _ACCOUNTS


def _items(data: Any) -> Iterator[dict]:
    """Every object in a page's structured data, up to a sensible depth."""
    level = [data]
    for _ in range(4):
        level = [child for item in level for child in (item if isinstance(item, list) else [item])]
        yield from (item for item in level if isinstance(item, dict))
        level = [item["@graph"] for item in level if isinstance(item, dict) and "@graph" in item]


def _structured(soup: BeautifulSoup) -> Tuple[bool, bool]:
    author = date = False
    for script in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(script.string or "")
        except (ValueError, RecursionError):
            continue
        for item in _items(data):
            kinds = item.get("@type")
            if not any(_ARTICLE.search(str(kind)) for kind in (kinds if isinstance(kinds, list) else [kinds])):
                continue
            people = item.get("author")
            for person in people if isinstance(people, list) else [people]:
                author = author or _is_author(person.get("name") if isinstance(person, dict) else person)
            date = date or bool(item.get("datePublished"))
    return author, date


def in_page(html: str) -> Tuple[Found, Found]:
    """Author and date of a web page, from its metadata or a real byline."""
    soup = BeautifulSoup(html, "lxml")
    author, date = _structured(soup)
    for tag in soup.find_all("meta"):
        name = str(tag.get("name") or tag.get("property") or tag.get("itemprop") or "").lower()
        content = str(tag.get("content") or "").strip()
        author = author or name in _AUTHOR_META and _is_author(content)
        date = date or name in _DATE_META and bool(re.search(r"\d", content))

    for tag in soup(["script", "style", "noscript", "template", *_ASIDE]):
        tag.decompose()
    may_be_author = bool(soup.select_one("[class*=byline], [class*=author], [data-testid*=byline], [rel~=author]"))
    may_be_date = bool(soup.find("time"))
    for tag in soup.select("[itemprop~=author], [rel~=author]"):
        author = author or _is_author(tag.get("content") or tag.get_text(" ", strip=True))
    for tag in soup.select("[itemprop~=datePublished], time[pubdate], article time, main time"):
        date = date or bool(re.search(r"\d", str(tag.get("datetime") or tag.get("content") or tag.get_text())))

    read = 0
    for line in soup.find_all(string=re.compile(r"\S")):
        if read > _TOP or author and date:
            break
        read += len(line)
        # The name is often a link of its own, after "By".
        whole = line.parent.get_text(" ", strip=True) if re.fullmatch(r"\s*(?:[Bb]y|BY|מאת):?\s*", line) else str(line)
        match = _byline(whole[:200])
        author = author or bool(match)
        date = date or bool(match and _DATE.search(match["rest"]))
        may_be_author = may_be_author or bool(_MAY_BE_BYLINE.search(line))
        may_be_date = may_be_date or bool(_DATE.search(line))
    return author or (None if may_be_author else False), date or (None if may_be_date else False)
