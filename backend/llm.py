# backend/llm.py
from __future__ import annotations

import json
import os
from dataclasses import dataclass
from typing import Any, Dict, Optional, Tuple

import ssl

import httpx
from pydantic import ValidationError

try:
    import truststore
    _SSL_CTX = truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
except Exception:
    _SSL_CTX = True

from .models import AnalyzeResponse, WebSourceEntry
from .search import search_claims
from .utils import truncate


ANALYSIS_SYSTEM_PROMPT = """You are a careful assistant that analyzes content for (1) AI-generated text signals and (2) misinformation-risk signals.
You MUST NOT claim definitive truth or falsehood. You only surface risk signals, uncertainties, and concrete verification steps.
You MUST output STRICT JSON matching the provided schema. No markdown. No extra keys. No trailing commentary.
All claims you extract MUST be grounded in the input text exactly as written (paraphrase allowed but no new facts).
If the input has no clear claims, return an empty claims list and explain limits in uncertainty_and_limits.
"""

ANALYSIS_USER_PROMPT_TEMPLATE = """Analyze the content below. Return JSON only — no markdown, no extra keys.

Schema:
{
  "summary": str,
  "overall_risk": {"level": "low"|"medium"|"high"|"unknown", "confidence": float 0-1, "rationale": [str]},
  "claims": [{
    "claim_id": str (e.g. "C1", "C2"),
    "claim_text": str,
    "claim_type": "verifiable_fact"|"causal_claim"|"numerical_claim"|"quote_claim"|"identity_claim"|"medical_claim"|"legal_claim"|"financial_claim"|"prediction"|"opinion_or_value"|"call_to_action"|"other",
    "topic": "public_health"|"politics"|"conflict"|"crime"|"finance"|"climate"|"science"|"tech"|"entertainment"|"other",
    "specificity": "low"|"medium"|"high",
    "checkability": "low"|"medium"|"high",
    "time_sensitivity": "low"|"medium"|"high",
    "potential_harm": "low"|"medium"|"high",
    "risk_signals": [str],
    "missing_context": [str],
    "recommended_verification_steps": [str]
  }],
  "manipulation_signals": {"language_cues": [str], "structure_cues": [str], "source_cues": [str], "media_cues": [str], "engagement_cues": [str]},
  "transparency": {"byline_present": bool, "date_present": bool, "primary_sources_cited": "none"|"weak"|"moderate"|"strong"|"unknown", "evidence_quality_notes": [str]},
  "uncertainty_and_limits": [str],
  "notes": str
}

Rules: claims must be grounded in the input; use cautious language; overall_risk reflects misleading/unverified risk not truth.

Metadata: {metadata_json}

Content:
{content}
"""

SELFCHECK_SYSTEM_PROMPT = """You are a strict fact-checker, adversarial reviewer, and JSON schema validator.
You will be given (A) the original input content and (B) a candidate JSON analysis.

Check ALL of the following:
1) Every extracted claim is directly grounded in the input content — no invented facts allowed.
2) Using your own knowledge, flag any claims that appear factually incorrect, outdated, or misleading. Add these as risk_signals or missing_context in the corrected output.
3) Check that recommended_verification_steps are concrete and specific (not generic like "consult an expert"). Improve them if vague.
4) Ensure manipulation_signals are thorough — emotional language, urgency framing, false balance, loaded terms.
5) The JSON output contains ONLY keys from the schema with correct types.

Be adversarial: assume the content is trying to mislead and look for what the first-pass analysis missed.
If ANY issues found, produce a fully corrected analysis JSON.
Return STRICT JSON only: {"ok": boolean, "issues": [string], "corrected": object|null}.
Do not include markdown."""

SELFCHECK_USER_TEMPLATE = """Original content:
{content}

Candidate analysis JSON:
{candidate}
{web_context}
Return the self-check JSON now.
"""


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
    model = os.getenv("OPENAI_MODEL", "gpt-4o-mini").strip()
    if not api_key:
        raise RuntimeError("OPENAI_API_KEY is not set.")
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
) -> AnalyzeResponse:
    content = truncate(content, 5_000)
    user_prompt = (
        ANALYSIS_USER_PROMPT_TEMPLATE
        .replace("{metadata_json}", json.dumps(metadata or {}, ensure_ascii=False))
        .replace("{content}", content)
    )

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
            c.claim_text for c in parsed.claims if c.checkability == "high"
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
        return parsed

    # 4) If self-check provides corrected analysis, validate and return it
    if isinstance(corrected, dict):
        try:
            corrected_model = AnalyzeResponse.model_validate(corrected)
            corrected_model.transparency.byline_present = bool(byline_present)
            corrected_model.transparency.date_present = bool(date_present)
            corrected_model.web_sources = web_sources_list or None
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
            return redo_parsed
    except Exception:
        pass

    return _safe_unknown_result(byline_present, date_present, note="Self-check failed after one corrective retry.")