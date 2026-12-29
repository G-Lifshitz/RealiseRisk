"""
Compares one claim with what other sources say.

Search for pages, open them, let the AI model pick quotes for and against the claim, then verify every quote on
its page. The finding is counted from the verified quotes by the code below. It is never the model's own opinion.

Model calls: 1 to read the sources, plus 1 to search the web when the AI provider has its own search. No reading
call is made when no page was found.
"""
from __future__ import annotations

import asyncio
import re
from datetime import date
from typing import Dict, List, NamedTuple, Optional, Set
from urllib.parse import unquote, urlsplit

from .cutoffs import language_of, stands
from .grounding import QuoteFinder, is_unspaced, normalize
from .models import CheckResponse, ClaimToCheck, Evidence, Finding, SourceKind, SourceReading
from .pages import Page, cited_links, coverage, excerpt, is_about, is_wikipedia, key_terms, read_page, site_of
from .prompts import READING_SYSTEM, reading_message, retry_message
from .providers.base import LLMClient, ProviderError
from .search import Hit, find_pages
from .structured import parse_json
from .utils import matching_domain

MAX_OPENED = 12
MAX_SOURCES = 8
MAX_PER_SITE = 2
MAX_ARTICLES = 3  # from Wikipedia, whose articles each cover something else
MAX_CITED = 6  # original sources to open per Wikipedia article
SOURCE_CHARS = 14_000  # for all sources together
MAX_EXCERPT_CHARS = 3500
MIN_QUOTE_CHARS = 20
MAX_QUOTE_CHARS = 500
NEARBY_CHARS = 1500  # on each side of a quote, to see what language it is in
MIN_COPIED_CHARS = 20  # a claim with fewer, such as "opened in 1962", is easily worded the same by chance
MIN_COPIED_CHARS_UNSPACED = 8  # in Chinese and the like, where a character says more

# Anyone can post here under the site's own name, so a page says nothing about whether a claim holds up.
_POSTS = (
    # social networks, forums and videos
    "x.com", "twitter.com", "facebook.com", "fb.com", "instagram.com", "tiktok.com", "threads.net", "threads.com",
    "bsky.app", "reddit.com", "quora.com", "pinterest.com", "linkedin.com", "truthsocial.com", "gab.com", "gettr.com",
    "parler.com", "minds.com", "vk.com", "vk.ru", "ok.ru", "weibo.com", "weibo.cn", "t.me", "telegram.me", "discord.com",
    "4chan.org", "youtube.com", "youtu.be", "rumble.com", "bitchute.com", "odysee.com", "dailymotion.com", "twitch.tv",
    # blogs, newsletters and free websites
    "medium.com", "tumblr.com", "substack.com", "wordpress.com", "blogspot.com", "blogger.com", "livejournal.com",
    "beehiiv.com", "ghost.io", "steemit.com", "wixsite.com", "weebly.com", "patreon.com", "blog.naver.com",
    "sites.google.com", "docs.google.com", "notion.site", "github.io", "fandom.com",
)
# One person's page or post, such as /@name/123. Every Mastodon server uses these, and each has an address of its own.
_PERSONAL = re.compile(r"/(?:web/)?@[^/]+(?:/|$)|/users/[^/]+/statuses/")
_FACT_CHECKERS = (
    "snopes.com", "politifact.com", "factcheck.org", "fullfact.org", "leadstories.com", "factcheck.afp.com",
    "factuel.afp.com", "science.feedback.org", "healthfeedback.org", "climatefeedback.org", "africacheck.org",
    "correctiv.org", "maldita.es", "newtral.es", "chequeado.com", "aosfatos.org", "boomlive.in", "altnews.in",
    "teyit.org", "pagellapolitica.it", "demagog.org.pl", "vistinomer.mk",
)
_OFFICIAL = (
    "gov", "mil", "int", "europa.eu", "un.org", "nhs.uk", "gc.ca", "canada.ca", "gouv.fr", "bund.de", "admin.ch",
    "worldbank.org", "oecd.org", "imf.org", "unesco.org", "unicef.org",
)
_RESEARCH = (
    "europepmc.org", "ncbi.nlm.nih.gov", "doi.org", "nature.com", "science.org", "thelancet.com", "nejm.org", "bmj.com", "jamanetwork.com",
    "cochranelibrary.com", "cochrane.org", "cell.com", "pnas.org", "plos.org", "nationalacademies.org",
)
_REFERENCE = ("wikipedia.org", "britannica.com")
# These can raise a rating alone. A university can't: students, staff and press offices all publish on its site.
_STRONG = ("fact_check", "official", "research")

_NOTHING = {
    "nothing_found": "No page we could open says anything about this claim. That does not make it true or false.",
    "unsettled": "The sources touch on this subject but don't settle the claim.",
}
_CUT_OFF = "Not counted: the rest of its sentence may deny this, leave it open or only report it."
_ONLY_COPIES = "The pages that say this repeat it word for word, so they may be where it was copied from. That does not confirm it."


def kind_of(url: str) -> SourceKind:
    # Two-part public endings, such as .gov.uk and .ac.jp, are matched on their first part.
    endings = site_of(url).split(".")[1:]
    if matching_domain(url, _FACT_CHECKERS):
        return "fact_check"
    if matching_domain(url, _RESEARCH):
        return "research"
    if endings == ["edu"] or (len(endings) == 2 and endings[0] in ("ac", "edu")):
        return "university"
    if matching_domain(url, _OFFICIAL) or (len(endings) == 2 and endings[0] in ("gov", "gob", "go", "govt")):
        return "official"
    return "reference" if matching_domain(url, _REFERENCE) else "other"


def is_post(url: str) -> bool:
    """Whether anyone could have published this page."""
    return matching_domain(url, _POSTS) is not None or bool(_PERSONAL.match(unquote(urlsplit(url).path)))


def pick_hits(hits: List[Hit], source_url: Optional[str]) -> List[Hit]:
    """Leave out the site the claim came from, places where anyone can post, and repeats."""
    own_site = site_of(source_url) if source_url else ""
    seen: Set[str] = set()
    per_site: Dict[str, int] = {}
    picked = []
    for hit in hits:
        site = site_of(hit.url)
        address = hit.url.split("#")[0].rstrip("/")
        if not site or site == own_site or address in seen or is_post(hit.url):
            continue
        if per_site.get(site, 0) >= (MAX_ARTICLES if is_wikipedia(hit.url) else MAX_PER_SITE):
            continue
        seen.add(address)
        per_site[site] = per_site.get(site, 0) + 1
        picked.append(hit)
    return picked[:MAX_OPENED]


def repeats(finder: QuoteFinder, claim_quote: str) -> bool:
    """Whether a page has the claim word for word, whatever punctuation it ends with."""
    wording = normalize(claim_quote).strip(" .,;:!?\u3002\uff01\uff1f\"'")
    shortest = MIN_COPIED_CHARS_UNSPACED if is_unspaced(wording) else MIN_COPIED_CHARS
    return len(wording) >= shortest and finder.locate(wording) is not None


class Verified(NamedTuple):
    evidence: List[Evidence]
    invented: int  # quotes that are not on their page
    copies: int  # pages that repeat the claim word for word
    cut_off: int  # quotes that say something else than the sentence they are from


def verify(reading: SourceReading, pages: Dict[str, Page], claim_quote: str = "") -> Verified:
    """
    Keep only quotes that are on their page from the first word to the last, in the page's own spelling, with the rest
    of the sentence around them. If the sentence doesn't stand behind a quote, it is only context.
    A page that repeats the claim word for word can't support it. It can still dispute it, as a fact-check that quotes
    a rumor does. The same words on two sites are one source that was copied, so only the first counts.
    """
    finders = {name: QuoteFinder(page.text) for name, page in pages.items()}
    evidence: List[Evidence] = []
    wordings: List[str] = []
    invented = cut_off = 0
    copies: Set[str] = set()
    for item in reading.quotes:
        page = pages.get(item.source.strip())
        finder = finders.get(item.source.strip())
        at = finder.locate(item.quote) if finder else None
        quote = page.text[at[0] : at[1]] if page and at else ""
        if not page or not finder or not at or not MIN_QUOTE_CHARS <= len(quote) <= MAX_QUOTE_CHARS:
            invented += 1
            continue
        if item.stance == "supports" and repeats(finder, claim_quote):
            copies.add(page.url)
            continue
        wording = normalize(quote)
        if any(wording in other or other in wording for other in wordings):
            continue
        before, after = finder.around(*at)
        stance, note = item.stance, item.note
        language = language_of(page.text[max(0, at[0] - NEARBY_CHARS) : at[1] + NEARBY_CHARS])
        if stance != "context" and not stands(before, quote, after, language):
            cut_off += 1
            # The AI's note says what it wrongly took the quote for. In other languages, it also says what the quote means.
            stance, note = "context", _CUT_OFF if language == "en" else f"{_CUT_OFF} The AI's note: {note}"
        else:
            wordings.append(wording)
        evidence.append(Evidence(
            url=page.url, title=page.title, site=site_of(page.url), kind=kind_of(page.url), date=page.date,
            before=before, quote=quote, after=after, stance=stance, note=note,
        ))
    return Verified(evidence, invented, len(copies), cut_off)


def weigh(evidence: List[Evidence]) -> Finding:
    """Count sites, not quotes. A site that says both things counts for neither side."""
    if not evidence:
        return "nothing_found"
    backing = {e.site for e in evidence if e.stance == "supports"}
    disputing = {e.site for e in evidence if e.stance == "contradicts"}
    if backing & disputing and backing == disputing:
        return "mixed"
    backing, disputing = backing - disputing, disputing - backing
    if backing and disputing:
        return "mixed"
    return "backed" if backing else "disputed" if disputing else "unsettled"


def minimum_risk(claim: ClaimToCheck, evidence: List[Evidence], finding: Finding) -> Optional[str]:
    """One weak page is not enough to change a rating."""
    against = [e for e in evidence if e.stance == "contradicts"]
    is_solid = len({e.site for e in against}) >= 2 or any(e.kind in _STRONG for e in against)
    if finding != "disputed" or not is_solid or claim.potential_harm == "low":
        return None
    return claim.potential_harm


async def _read_sources(llm: LLMClient, claim: ClaimToCheck, pages: Dict[str, Page], terms: Set[str], today: date) -> Optional[SourceReading]:
    sources = {}
    room = min(MAX_EXCERPT_CHARS, SOURCE_CHARS // len(pages))
    for name, page in pages.items():
        details = f"Title: {page.title}\nSite: {site_of(page.url)}\nDate: {page.date or 'unknown'}"
        sources[name] = f"{details}\n\n{excerpt(page.text, terms, room)}"
    user = message = reading_message(claim.claim_text, sources, today)
    for _ in range(2):
        reply = await llm.complete(system=READING_SYSTEM, user=message, schema=SourceReading.model_json_schema())
        reading, problem = parse_json(SourceReading, reply)
        if reading:
            return reading
        message = retry_message(user, problem)
    return None


async def cross_check(
    llm: LLMClient, claim: ClaimToCheck, *, source_url: Optional[str] = None, serpapi_key: Optional[str] = None
) -> CheckResponse:
    """Look one claim up. Raises ProviderError when the AI provider can't read the sources."""
    today = date.today()
    found = await find_pages(llm, claim, serpapi_key)
    hits = pick_hits(found.hits, source_url)
    opened = await asyncio.gather(*(_open(hit) for hit in hits))
    subjects = [claim.claim_text, *claim.search_queries]
    terms = key_terms(subjects)
    limits = found.limits
    if not found.wider_web:
        # Wikipedia names its sources, which leads to the agencies, papers and news reports it rests on.
        articles = [page for page in opened if page and is_wikipedia(page.url)]
        cited = [Hit(link) for page in articles for link in cited_links(page, terms, MAX_CITED)]
        cited = [hit for hit in pick_hits([*hits, *cited], source_url) if hit not in hits]
        if cited:
            found.searched.append("Sources cited on Wikipedia")
            opened += await asyncio.gather(*(_open(hit) for hit in cited))
        limits.append("The wider web was not searched, so news and official pages may be missing.")
    about = [page for page in opened if page and is_about(page.text, subjects)]
    # A redirect can lead to the site the claim came from, or to a page we already have.
    pages = {f"S{i}": page for i, page in enumerate(_best_first(_distinct(about, source_url), claim)[:MAX_SOURCES], start=1)}
    closed = sum(page is None for page in opened)
    if closed:
        limits.append(f"{closed} of the {len(opened)} pages found could not be opened.")

    evidence: List[Evidence] = []
    summary = ""
    copies = 0
    if pages:
        reading = await _read_sources(llm, claim, pages, terms, today)
        if reading is None:
            raise ProviderError("empty", "The AI model could not compare the sources. Try again or pick another model.")
        evidence, invented, copies, cut_off = verify(reading, pages, claim.quote)
        limits += reading.gaps
        if invented:
            limits.append("Some quotes were left out because they are not on the page they were said to come from.")
        if copies:
            limits.append(
                f"{copies} {'page repeats' if copies == 1 else 'pages repeat'} this claim word for word and may be where it "
                "was copied from, so that does not count as support."
            )
        if not invented and not copies and not cut_off:
            summary = reading.summary.strip()  # rests only on quotes that count
    finding = weigh(evidence)
    if finding == "nothing_found":
        summary = _ONLY_COPIES if copies else ""
    return CheckResponse(
        claim_id=claim.claim_id,
        finding=finding,
        summary=summary or _NOTHING.get(finding, ""),
        evidence=evidence,
        pages_read=len(pages),
        searched=found.searched,
        limits=limits,
        checked_on=today.isoformat(),
        minimum_risk=minimum_risk(claim, evidence, finding),
    )


async def _open(hit: Hit) -> Optional[Page]:
    return hit.page or await read_page(hit.url)


def _distinct(pages: List[Page], source_url: Optional[str]) -> List[Page]:
    allowed = {hit.url for hit in pick_hits([Hit(page.url) for page in pages], source_url)}
    distinct = {page.url: page for page in pages if page.url in allowed}
    return list(distinct.values())


def _best_first(pages: List[Page], claim: ClaimToCheck) -> List[Page]:
    """Pages that cover most of the claim first, and every site once before any site twice."""
    ranked = sorted(pages, key=lambda page: -coverage(page.text, claim.claim_text))
    first = list({site_of(page.url): page for page in reversed(ranked)}.values())[::-1]
    return [page for page in ranked if page in first] + [page for page in ranked if page not in first]
