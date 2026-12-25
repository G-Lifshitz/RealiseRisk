# backend/llm.py
from __future__ import annotations

import json
import os
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

import ssl

import httpx
from pydantic import ValidationError

try:
    import truststore
    _SSL_CTX = truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
except Exception:
    _SSL_CTX = True

from .models import AiGenerated, AnalyzeResponse, WebSourceEntry
from .search import search_claims
from .utils import truncate


ANALYSIS_SYSTEM_PROMPT = """You are an expert misinformation analyst. Analyze content for risk signals and AI-generation patterns.
Output STRICT JSON only — no markdown, no extra keys, no comments. Claims MUST be directly grounded in the input text.

RISK LEVEL — pick one decisively, don't default to "medium":
  high:    Makes specific unverifiable factual claims; fabricates/omits critical context; uses fear, urgency, or identity-threat tactics; attributes fake quotes or statistics
  medium:  Contains checkable claims without sources; uses emotional framing that could mislead; notable selection bias or framing
  low:     Claims are clearly opinionated or well-sourced; balanced tone; no deception tactics detected
  unknown: Too short, no discernible claims, or non-text content

AI GENERATION — require strong concrete evidence; default to "unclear" when in doubt:
  likely_ai:    3+ specific signals: em-dash overuse (>1 per 80 words), rare AI phrases (delve, pivotal, seamlessly, "in the realm of", "it is worth noting that"), zero contractions across 150+ words of conversational text, AND robotic colon-then-bullet structure throughout
  possibly_ai:  2 strong signals clearly present; formal or academic human writing does NOT qualify — contractions absent in journalism/news is normal
  unclear:      1–2 weak signals or content is formal/journalistic (absence of contractions alone is NOT a signal for news/academic text)
  likely_human: Natural voice, contractions, personal anecdotes, imperfect phrasing, varied sentence rhythm

Be specific in all signal descriptions — name the exact phrase, statistic, or pattern."""

ANALYSIS_USER_PROMPT_TEMPLATE = """Analyze this content. Return JSON only.

{
  "summary": "2-3 sentences: what this content is and your overall assessment",
  "overall_risk": {"level": "low"|"medium"|"high"|"unknown", "confidence": 0.0-1.0, "rationale": ["specific reason — name the exact claim, tactic, or phrase"]},
  "claims": [{
    "claim_id": "C1",
    "claim_text": "exact or close paraphrase from the text",
    "claim_type": "verifiable_fact"|"causal_claim"|"numerical_claim"|"quote_claim"|"identity_claim"|"medical_claim"|"legal_claim"|"financial_claim"|"prediction"|"opinion_or_value"|"call_to_action"|"other",
    "topic": "public_health"|"politics"|"conflict"|"crime"|"finance"|"climate"|"science"|"tech"|"entertainment"|"other",
    "specificity": "low"|"medium"|"high",
    "checkability": "low"|"medium"|"high",
    "time_sensitivity": "low"|"medium"|"high",
    "potential_harm": "low"|"medium"|"high",
    "risk_signals": ["e.g. 'no source cited for this statistic'", "e.g. 'contradicts CDC data'"],
    "missing_context": ["e.g. 'no comparison group mentioned'"],
    "recommended_verification_steps": ["e.g. 'Search PubMed for the cited study title'", "e.g. 'Check WHO for official figures'"]
  }],
  "manipulation_signals": {
    "language_cues": ["e.g. fear framing: 'they don't want you to know'"],
    "structure_cues": ["e.g. headline overstates findings"],
    "source_cues": ["e.g. no author or institution listed"],
    "media_cues": ["e.g. image unrelated to story"],
    "engagement_cues": ["e.g. 'share before it's deleted'"]
  },
  "transparency": {"byline_present": bool, "date_present": bool, "primary_sources_cited": "none"|"weak"|"moderate"|"strong"|"unknown", "evidence_quality_notes": ["note"]},
  "uncertainty_and_limits": ["e.g. 'content is too short to assess fully'"],
  "notes": "anything not captured above",
  "ai_generated": {"verdict": "likely_ai"|"possibly_ai"|"unclear"|"likely_human", "confidence": 0.0-1.0, "signals": ["name specific phrase or pattern observed"]}
}

Metadata: {metadata_json}

Content:
{content}
"""

SELFCHECK_SYSTEM_PROMPT = """You are a JSON validator and fact-checker. Review this analysis of content.

Check only:
1) Every claim.claim_text must be directly present in the original content — remove any that are invented.
2) risk_signals and recommended_verification_steps must be specific (not generic like "consult an expert").
3) overall_risk.level must match the evidence in rationale — if rationale is weak, lower the confidence.
4) JSON must exactly match the schema with correct types.

Return STRICT JSON: {"ok": true} if no issues, or {"ok": false, "corrected": <full corrected object>}.
No markdown, no explanation outside the JSON."""

SELFCHECK_USER_TEMPLATE = """Original content:
{content}

Candidate analysis:
{candidate}
{web_context}
Validate and return JSON now."""


class NotConfiguredError(RuntimeError):
    """The server is missing a setting it needs to call the LLM."""


@dataclass
class LlmConfig:
    api_key: str
    base_url: str
    model: str
    timeout_s: float = 30.0


class OpenAICompatClient:
    def __init__(self, cfg: LlmConfig) -> None:
        self.cfg = cfg

    async def chat(self, system: str, user: str, temperature: float = 0.2) -> str:
        url = self.cfg.base_url.rstrip("/") + "/v1/chat/completions"
        headers = {
            "Authorization": f"Bearer {self.cfg.api_key}",
            "Content-Type": "application/json",
        }
        payload = {
            "model": self.cfg.model,
            "temperature": temperature,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
        }

        async with httpx.AsyncClient(timeout=self.cfg.timeout_s, verify=_SSL_CTX) as client:
            resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code >= 400:
                raise RuntimeError(
                    f"LLM HTTP {resp.status_code}: {resp.text[:1000]!r}"
                )
            data = resp.json()
            try:
                return data["choices"][0]["message"]["content"]
            except Exception as e:
                raise RuntimeError(f"Unexpected LLM response format: {e}")


def load_llm_config() -> LlmConfig:
    api_key = os.getenv("OPENAI_API_KEY", "").strip()
    base_url = os.getenv("OPENAI_BASE_URL", "https://api.openai.com").strip()
    # OPENAI_ANALYSIS_MODEL overrides OPENAI_MODEL for analysis calls — use gpt-4o for best accuracy
    model = (os.getenv("OPENAI_ANALYSIS_MODEL") or os.getenv("OPENAI_MODEL") or "gpt-4o-mini").strip()
    if not api_key:
        raise NotConfiguredError("OPENAI_API_KEY is not set.")
    return LlmConfig(api_key=api_key, base_url=base_url, model=model)


def _safe_unknown_result(byline_present: bool, date_present: bool, note: str) -> AnalyzeResponse:
    return AnalyzeResponse(
        summary="Unable to confidently analyze this content with the current system constraints.",
        overall_risk={"level": "unknown", "confidence": 0.0, "rationale": ["Analysis failed schema/self-check requirements."]},
        claims=[],
        manipulation_signals={
            "language_cues": [],
            "structure_cues": [],
            "source_cues": [],
            "media_cues": [],
            "engagement_cues": [],
        },
        transparency={
            "byline_present": bool(byline_present),
            "date_present": bool(date_present),
            "primary_sources_cited": "unknown",
            "evidence_quality_notes": [note],
        },
        uncertainty_and_limits=[
            "The system could not produce a schema-valid, self-consistent JSON result.",
            "No truth/falsehood determination is made. Use manual verification with trusted sources.",
        ],
        notes=note,
    )


def _merge_heuristic_signals(result: AnalyzeResponse, heuristic_signals: Optional[List[str]]) -> None:
    """Prepend heuristic signals to ai_generated.signals if not already present."""
    if not heuristic_signals:
        return
    if result.ai_generated is None:
        result.ai_generated = AiGenerated(verdict="unclear", confidence=0.0, signals=list(heuristic_signals))
        return
    existing = set(result.ai_generated.signals)
    extras = [s for s in heuristic_signals if s not in existing]
    if extras:
        result.ai_generated.signals = extras + result.ai_generated.signals


def _parse_and_validate(candidate_text: str) -> Tuple[Optional[AnalyzeResponse], Optional[str]]:
    # Strip markdown code fences if the LLM wrapped the JSON anyway
    text = candidate_text.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        lines = lines[1:] if lines[0].startswith("```") else lines
        lines = lines[:-1] if lines and lines[-1].strip() == "```" else lines
        text = "\n".join(lines).strip()
    try:
        obj = json.loads(text)
    except Exception as e:
        return None, f"JSON parse error: {e}"

    try:
        validated = AnalyzeResponse.model_validate(obj)
        return validated, None
    except ValidationError as e:
        return None, f"Schema validation error: {e}"


async def analyze_with_llm(
    llm: OpenAICompatClient,
    content: str,
    metadata: Dict[str, Any],
    byline_present: bool,
    date_present: bool,
    enable_selfcheck: bool = True,
    serpapi_key: Optional[str] = None,
    heuristic_signals: Optional[List[str]] = None,
) -> AnalyzeResponse:
    content = truncate(content, 5_000)
    user_prompt = (
        ANALYSIS_USER_PROMPT_TEMPLATE
        .replace("{metadata_json}", json.dumps(metadata or {}, ensure_ascii=False))
        .replace("{content}", content)
    )
    if heuristic_signals:
        signals_block = "\n".join(f"- {s}" for s in heuristic_signals)
        user_prompt += f"\n\nPre-analysis AI-writing heuristic signals detected:\n{signals_block}"

    # 1) Primary attempt
    raw = await llm.chat(ANALYSIS_SYSTEM_PROMPT, user_prompt, temperature=0.2)
    parsed, err = _parse_and_validate(raw)

    # 2) Retry once at temperature=0.0 if parsing/validation failed
    if parsed is None:
        raw2 = await llm.chat(ANALYSIS_SYSTEM_PROMPT, user_prompt, temperature=0.0)
        parsed, err = _parse_and_validate(raw2)

    if parsed is None:
        return _safe_unknown_result(byline_present, date_present, note=f"LLM output invalid: {err or 'unknown error'}")

    parsed.transparency.byline_present = bool(byline_present)
    parsed.transparency.date_present = bool(date_present)

    if not enable_selfcheck:
        return parsed

    # 3) Optionally search high-checkability claims via SerpAPI for web grounding
    web_context = ""
    web_sources_list: list[WebSourceEntry] = []
    if serpapi_key:
        high_check_claims = [
            c.claim_text for c in parsed.claims
            if c.checkability in ("high", "medium")
        ]
        if high_check_claims:
            search_results = await search_claims(high_check_claims, serpapi_key, max_claims=3)
            if search_results:
                web_sources_list = [
                    WebSourceEntry(claim=k, snippets=v)
                    for k, v in search_results.items()
                ]
                lines = ["\nWeb search results for key claims (use to verify factual accuracy):"]
                for entry in web_sources_list:
                    lines.append(f'\nClaim: "{entry.claim}"')
                    for s in entry.snippets:
                        lines.append(f"  - {s}")
                web_context = "\n".join(lines) + "\n"

    # 4) Self-check pass
    candidate_json = json.dumps(parsed.model_dump(), ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    sc_user = (
        SELFCHECK_USER_TEMPLATE
        .replace("{content}", content)
        .replace("{candidate}", candidate_json)
        .replace("{web_context}", web_context)
    )
    sc_raw = await llm.chat(SELFCHECK_SYSTEM_PROMPT, sc_user, temperature=0.0)

    try:
        sc = json.loads(sc_raw)
        ok = bool(sc.get("ok", False))
        corrected = sc.get("corrected")
    except Exception:
        ok = False
        corrected = None

    if ok:
        parsed.web_sources = web_sources_list or None
        _merge_heuristic_signals(parsed, heuristic_signals)
        return parsed

    # 4) If self-check provides corrected analysis, validate and return it
    if isinstance(corrected, dict):
        try:
            corrected_model = AnalyzeResponse.model_validate(corrected)
            corrected_model.transparency.byline_present = bool(byline_present)
            corrected_model.transparency.date_present = bool(date_present)
            corrected_model.web_sources = web_sources_list or None
            _merge_heuristic_signals(corrected_model, heuristic_signals)
            return corrected_model
        except ValidationError:
            pass

    # 5) Redo once with corrective instruction
    corrective_user = (
        user_prompt
        + "\n\nCORRECTIVE INSTRUCTION: Ensure every claim is grounded in the input content; remove any claim not directly supported. "
        "Ensure the JSON matches the schema exactly with no extra keys."
    )
    redo_raw = await llm.chat(ANALYSIS_SYSTEM_PROMPT, corrective_user, temperature=0.0)
    redo_parsed, redo_err = _parse_and_validate(redo_raw)
    if redo_parsed is None:
        return _safe_unknown_result(byline_present, date_present, note=f"Self-check failed and redo invalid: {redo_err or 'unknown error'}")

    redo_parsed.transparency.byline_present = bool(byline_present)
    redo_parsed.transparency.date_present = bool(date_present)

    # 6) Final self-check; if still fails, safe unknown
    candidate_json2 = json.dumps(redo_parsed.model_dump(), ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    sc_user2 = (
        SELFCHECK_USER_TEMPLATE
        .replace("{content}", content)
        .replace("{candidate}", candidate_json2)
        .replace("{web_context}", web_context)
    )
    sc_raw2 = await llm.chat(SELFCHECK_SYSTEM_PROMPT, sc_user2, temperature=0.0)
    try:
        sc2 = json.loads(sc_raw2)
        if bool(sc2.get("ok", False)):
            redo_parsed.web_sources = web_sources_list or None
            _merge_heuristic_signals(redo_parsed, heuristic_signals)
            return redo_parsed
    except Exception:
        pass

    return _safe_unknown_result(byline_present, date_present, note="Self-check failed after one corrective retry.")