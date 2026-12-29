"""
The analysis pipeline: analyze, ground the quotes, review. crosscheck.py compares claims with other sources.

Model calls per analysis, which users pay for: 2 normally, 3 at most (one retry when the first answer is
unusable), 1 when there was nothing to assess, 0 for blank content. An image needs one more, for the
description in vision.py.
"""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

from .grounding import QuoteFinder
from .models import AnalyzeResponse, Claim, ModelAnalysis, Review, SourceType
from .prompts import ANALYSIS_SYSTEM, REVIEW_SYSTEM, Request, retry_message
from .providers.base import LLMClient, ProviderError
from .structured import parse_json
from .vision import NO_TEXT, VISIBLE_TEXT_HEADING

# About 4,000 English words or 6,000 tokens, which covers most articles. The content is sent twice.
MAX_CONTENT_CHARS = 24_000

_SENTENCE_END = re.compile(r"[.!?\u2026][\"'\u201d\u2019)\]]*(?=\s)|[\u3002\uff01\uff1f\u061f\u0964]|\n")
_FIRST_READER = re.compile(r"\bfirst reader\b", re.IGNORECASE)  # what the review instructions call the first pass


def cut_at_sentence(text: str, limit: int) -> str:
    """The start of `text`, at most `limit` characters, ending at a sentence or at least a word if possible."""
    if len(text) <= limit:
        return text
    ends = [m.end() for m in _SENTENCE_END.finditer(text, limit * 4 // 5, limit)]
    end = ends[-1] if ends else text.rfind(" ", limit * 4 // 5, limit)
    return text[: end if end > 0 else limit].rstrip()


def visible_text(content: str, source_type: SourceType) -> str:
    """What a reader sees: the content itself, or for images only the text read from the picture."""
    if source_type != "image":
        return content
    text = content.partition(VISIBLE_TEXT_HEADING)[2].strip()
    return "" if text == NO_TEXT else text


def ground_claims(claims: List[Claim], content: str, source_type: SourceType) -> List[Claim]:
    """
    Replace each quote with the exact source text, and drop claims that are not in the source.
    Image claims are kept without a quote, because a picture can make a claim without words.
    """
    is_image = source_type == "image"
    finder = QuoteFinder(visible_text(content, source_type))
    grounded = []
    for claim in claims:
        quote = finder.find(claim.quote) or finder.find(claim.claim_text)
        if quote or is_image:
            grounded.append(claim.model_copy(update={"quote": quote or ""}))
    return grounded


def _unknown_result(byline_present: Optional[bool], date_present: Optional[bool], reason: str, notes: str = "") -> AnalyzeResponse:
    return AnalyzeResponse(
        summary="This content could not be analyzed.",
        overall_risk={"level": "unknown", "confidence": 0.0, "rationale": [reason]},
        claims=[],
        manipulation_signals={
            "language_cues": [], "structure_cues": [], "source_cues": [], "media_cues": [], "engagement_cues": [],
        },
        transparency={
            "byline_present": byline_present,
            "date_present": date_present,
            "primary_sources_cited": "unknown",
            "evidence_quality_notes": [],
        },
        uncertainty_and_limits=["No assessment was made. This says nothing about whether the content is reliable."],
        notes=notes,
    )


async def _first_analysis(llm: LLMClient, request: Request) -> Tuple[Optional[ModelAnalysis], str]:
    """Returns (analysis with grounded claims, note about dropped claims) or (None, why it failed)."""
    user = message = request.analysis_message()
    problem = ""
    for _ in range(2):
        reply = await llm.complete(system=ANALYSIS_SYSTEM, user=message, schema=ModelAnalysis.model_json_schema())
        parsed, problem = parse_json(ModelAnalysis, reply)
        if parsed:
            found = len(parsed.claims)
            parsed.claims = ground_claims(parsed.claims, request.content, request.source_type)
            if parsed.claims or not found:
                dropped = found > len(parsed.claims)
                return parsed, "Some possible claims were left out because they did not match the source." if dropped else ""
            problem = "None of the claim quotes occur in the content. Copy each quote exactly from the content block."
        message = retry_message(user, problem)
    return None, problem


def _about_the_content(reason: str) -> str:
    """
    Models sometimes explain what the first reader got wrong, which means nothing to people who read the report. Of
    "The first reader rated this as medium, but it is satire." this keeps "It is satire."
    """
    kept = []
    for sentence in re.split(r"(?<=[.!?])\s+", reason.strip()):
        if _FIRST_READER.search(sentence):
            parts = re.split(r"[,;]? (?:but|however),? ", sentence, maxsplit=1)
            sentence = next((part for part in parts if not _FIRST_READER.search(part)), "")
        if sentence:
            kept.append(sentence[0].upper() + sentence[1:])
    return " ".join(kept)


def apply_review(result: AnalyzeResponse, review: Review) -> None:
    """Apply the reviewer's corrections. Unknown claim ids and unexplained rating changes are ignored."""
    rationale = list(filter(None, map(_about_the_content, review.rationale)))
    corrections = {c.claim_id: c for c in review.corrections}
    changes = []
    kept = []
    for claim in result.claims:
        fix = corrections.get(claim.claim_id)
        if fix:
            reason = _about_the_content(fix.reason)
            changes.append(f"{claim.claim_id} {fix.action}d: {reason}" if reason else f"{claim.claim_id} {fix.action}d.")
            if fix.action == "remove":
                continue
            claim.claim_text = fix.claim_text.strip() or claim.claim_text
            for name in ("risk_signals", "missing_context", "recommended_verification_steps"):
                setattr(claim, name, [item for item in getattr(claim, name) if item not in fix.remove_items])
            claim.risk_signals += [s for s in fix.add_risk_signals if s not in claim.risk_signals]
        kept.append(claim)
    result.claims = kept
    if changes:
        result.notes = "\n".join(filter(None, [result.notes, "Second check: " + " ".join(changes)]))

    result.summary = review.summary.strip() or result.summary
    risk = result.overall_risk
    if review.risk_level != risk.level and not rationale:
        risk.confidence = min(risk.confidence, review.confidence)
        return
    if {review.risk_level, risk.level} == {"high", "low"}:
        # Opposite ratings mean the content is hard to judge, or that it misled one of the two passes.
        risk.level = "medium"
        risk.confidence = min(risk.confidence, review.confidence, 0.5)
        risk.rationale = risk.rationale[:2] + rationale[:2]
        result.uncertainty_and_limits.insert(0, "Two checks of this content disagreed strongly. Treat the rating as tentative.")
        return
    risk.level = review.risk_level
    risk.confidence = review.confidence
    risk.rationale = rationale or risk.rationale


async def analyze_with_llm(
    *,
    llm: LLMClient,
    content: str,
    metadata: Dict[str, Any],
    byline_present: Optional[bool],
    date_present: Optional[bool],
    source_type: SourceType = "text",
    heuristic_signals: Optional[List[str]] = None,
) -> AnalyzeResponse:
    """Analyze one piece of content. Raises ProviderError when the AI provider fails."""
    full_text = content.strip()
    if not full_text:
        return _unknown_result(byline_present, date_present, "There was no text to analyze.")
    content = cut_at_sentence(full_text, MAX_CONTENT_CHARS)
    was_cut = len(content) < len(full_text)
    request = Request(
        content=content,
        source_type=source_type,
        metadata=metadata or {},
        byline_present=byline_present,
        date_present=date_present,
        original_length=len(full_text) if was_cut else 0,
        heuristic_signals=heuristic_signals or [],
    )

    analysis, note = await _first_analysis(llm, request)
    if analysis is None:
        reason = "The AI model did not return a usable answer. Try again or pick another model."
        return _unknown_result(byline_present, date_present, reason, notes=note)
    for number, claim in enumerate(analysis.claims, start=1):
        claim.claim_id = f"C{number}"

    data = analysis.model_dump()
    data["transparency"].update(byline_present=byline_present, date_present=date_present)
    result = AnalyzeResponse.model_validate(data)
    result.source_text = visible_text(content, source_type)

    limits = [note] if note else []
    if was_cut:
        limits.insert(0, f"Only the first {len(content):,} of {len(full_text):,} characters were analyzed.")

    if result.claims or result.overall_risk.level != "unknown":
        try:
            reply = await llm.complete(
                system=REVIEW_SYSTEM,
                # The reviewer can't change the searches, so it doesn't need them.
                user=request.review_message(analysis.model_dump_json(exclude={"claims": {"__all__": {"search_queries"}}})),
                schema=Review.model_json_schema(),
            )
            review, _ = parse_json(Review, reply)
        except ProviderError:
            review = None  # the first answer is already paid for, so keep it
        if review:
            apply_review(result, review)
        else:
            limits.append("The second check failed, so this result was checked only once.")

    result.uncertainty_and_limits = limits + result.uncertainty_and_limits
    if heuristic_signals:
        ai = result.ai_generated
        ai.signals = heuristic_signals + [s for s in ai.signals if s not in heuristic_signals]
    return result
