# backend/models.py
from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field, ConfigDict, StrictBool, StrictStr, field_validator


class ErrorEnvelope(BaseModel):
    model_config = ConfigDict(extra="forbid")

    error: Dict[str, Any]


RiskLevel = Literal["low", "medium", "high", "unknown"]
ClaimType = Literal[
    "verifiable_fact",
    "causal_claim",
    "numerical_claim",
    "quote_claim",
    "identity_claim",
    "medical_claim",
    "legal_claim",
    "financial_claim",
    "prediction",
    "opinion_or_value",
    "call_to_action",
    "other",
]
Topic = Literal[
    "public_health",
    "politics",
    "conflict",
    "crime",
    "finance",
    "climate",
    "science",
    "tech",
    "entertainment",
    "other",
]
Specificity = Literal["low", "medium", "high"]
Checkability = Literal["low", "medium", "high"]
TimeSensitivity = Literal["low", "medium", "high"]
PotentialHarm = Literal["low", "medium", "high"]
PrimarySourcesCited = Literal["none", "weak", "moderate", "strong", "unknown"]
AiGeneratedVerdict = Literal["likely_ai", "possibly_ai", "unclear", "likely_human"]
SourceType = Literal["text", "article", "social_post", "image", "video_transcript"]
CorrectionAction = Literal["remove", "change"]
Stance = Literal["supports", "contradicts", "context"]
SourceKind = Literal["fact_check", "official", "research", "university", "reference", "other"]
Finding = Literal["backed", "disputed", "mixed", "unsettled", "nothing_found"]


class AiGenerated(BaseModel):
    model_config = ConfigDict(extra="forbid")
    verdict: AiGeneratedVerdict
    confidence: float = Field(..., ge=0.0, le=1.0)
    signals: List[StrictStr]


class AnalyzeMetadata(BaseModel):
    model_config = ConfigDict(extra="forbid")

    platform: Optional[StrictStr] = None
    url: Optional[StrictStr] = None
    content_type: Optional[StrictStr] = None
    language: Optional[StrictStr] = None


class AnalyzeTextRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: StrictStr = Field(..., min_length=1, max_length=200_000)
    metadata: Optional[AnalyzeMetadata] = None


class AnalyzeUrlRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    url: StrictStr = Field(..., min_length=5, max_length=2048)
    # The page as the reader's browser shows it. Without it, the backend opens the link itself.
    html: Optional[StrictStr] = Field(None, max_length=5_000_000)
    # False: only read the page's text, and never download a video.
    video: StrictBool = True
    metadata: Optional[AnalyzeMetadata] = None


class PageRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    url: StrictStr = Field(..., min_length=5, max_length=2048)
    html: Optional[StrictStr] = Field(None, max_length=5_000_000)
    video: StrictBool = True  # as in AnalyzeUrlRequest


class PageResponse(BaseModel):
    title: Optional[str] = None
    # None when the text comes later, as for a video that has to be transcribed first.
    text: Optional[str] = None


class ImageRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    url: StrictStr = Field(..., min_length=5, max_length=8192)


class StopRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: StrictStr = Field(..., min_length=1, max_length=100)


class AnalyzeImageBytesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    base64: StrictStr = Field(..., min_length=1, max_length=28_000_000)  # about 20 MB decoded
    filename: Optional[StrictStr] = Field(None, max_length=255)
    metadata: Optional[AnalyzeMetadata] = None


class OverallRisk(BaseModel):
    model_config = ConfigDict(extra="forbid")

    level: RiskLevel
    confidence: float = Field(..., ge=0.0, le=1.0)
    rationale: List[StrictStr]


class Claim(BaseModel):
    model_config = ConfigDict(extra="forbid")

    claim_id: StrictStr

    @field_validator("claim_id", mode="before")
    @classmethod
    def coerce_claim_id(cls, v: object) -> str:
        return str(v)
    # The exact words in the source, so apps can highlight them. Empty when there is nothing to highlight.
    quote: StrictStr = ""
    claim_text: StrictStr
    claim_type: ClaimType
    topic: Topic
    specificity: Specificity
    checkability: Checkability
    time_sensitivity: TimeSensitivity
    potential_harm: PotentialHarm
    risk_signals: List[StrictStr]
    missing_context: List[StrictStr]
    recommended_verification_steps: List[StrictStr]
    # What to type into a search engine to check the claim. Used by POST /check.
    search_queries: List[StrictStr] = []


class ManipulationSignals(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language_cues: List[StrictStr]
    structure_cues: List[StrictStr]
    source_cues: List[StrictStr]
    media_cues: List[StrictStr]
    engagement_cues: List[StrictStr]


# The part of the transparency section that the AI model judges.
class SourceEvidence(BaseModel):
    model_config = ConfigDict(extra="forbid")

    primary_sources_cited: PrimarySourcesCited
    evidence_quality_notes: List[StrictStr]


class Transparency(SourceEvidence):
    # Detected by our own code, never by the model. None means that nobody can tell, so apps say nothing about it.
    byline_present: Optional[StrictBool]
    date_present: Optional[StrictBool]


# What the AI calls behind one answer used. Only numbers, never content or keys.
class Usage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    calls: int = 0
    input_tokens: int = 0  # all of them, reused ones too
    reused_tokens: int = 0  # read from the provider's cache, at a lower price
    output_tokens: int = 0
    searches: int = 0  # web searches the provider charges for
    cost_usd: Optional[float] = None  # an estimate. None when the price is not known, 0 for a local model
    from_earlier: bool = False  # the answer was saved from an earlier check, so nothing was used now


class AnalyzeResponse(BaseModel):
    """
    MUST match the required output schema exactly.
    """
    model_config = ConfigDict(extra="forbid")

    summary: StrictStr
    overall_risk: OverallRisk
    claims: List[Claim]
    manipulation_signals: ManipulationSignals
    transparency: Transparency
    uncertainty_and_limits: List[StrictStr]
    notes: StrictStr
    ai_generated: Optional[AiGenerated] = None
    # The text that was analyzed, so apps can mark claims in it. For images, the text read from the picture.
    source_text: Optional[StrictStr] = None


# What the API sends. analysis.py doesn't know about costs, and training/ uses its answers without them.
class AnalyzeReply(AnalyzeResponse):
    usage: Optional[Usage] = None


# --- Checking one claim against other sources (POST /check) ---


# The claim as /analyze returned it. Its other fields are accepted and ignored.
class ClaimToCheck(BaseModel):
    claim_id: StrictStr = Field("", max_length=20)
    # The words of the checked text. A page that repeats them may be where the text was copied from.
    quote: StrictStr = Field("", max_length=24_000)
    claim_text: StrictStr = Field(..., min_length=5, max_length=1000)
    claim_type: ClaimType = "other"
    topic: Topic = "other"
    potential_harm: PotentialHarm = "low"
    search_queries: List[StrictStr] = Field([], max_length=5)


class CheckRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    claim: ClaimToCheck
    # Where the claim was found, because a page can't back itself up.
    source_url: Optional[StrictStr] = Field(None, max_length=2048)


class Evidence(BaseModel):
    model_config = ConfigDict(extra="forbid")

    url: StrictStr
    title: StrictStr
    site: StrictStr
    kind: SourceKind
    date: Optional[StrictStr] = None
    quote: StrictStr  # exact words from the page, found there by our own code
    # The rest of the sentence the quote is from, so apps can show words such as "There is no evidence that".
    before: StrictStr = ""
    after: StrictStr = ""
    stance: Stance
    note: StrictStr


class CheckResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    claim_id: StrictStr
    finding: Finding
    summary: StrictStr
    evidence: List[Evidence]
    pages_read: int
    searched: List[StrictStr]  # names of the places that were searched
    limits: List[StrictStr]
    checked_on: StrictStr
    # A strongly disputed claim should not sit under a lower rating than this.
    minimum_risk: Optional[Literal["medium", "high"]] = None
    usage: Optional[Usage] = None


# --- What we ask the AI model for. The JSON schemas are made from these, and docstrings would end up in them. ---


# AnalyzeResponse without the fields the server sets.
# Models write keys in this order, so the evidence comes before the rating that rests on it.
class ModelAnalysis(BaseModel):
    model_config = ConfigDict(extra="forbid")

    claims: List[Claim]
    manipulation_signals: ManipulationSignals
    transparency: SourceEvidence
    ai_generated: AiGenerated
    uncertainty_and_limits: List[StrictStr]
    overall_risk: OverallRisk
    summary: StrictStr
    notes: StrictStr


class ClaimCorrection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    claim_id: StrictStr
    action: CorrectionAction
    reason: StrictStr
    claim_text: StrictStr  # new wording, or "" to keep the current one
    remove_items: List[StrictStr]
    add_risk_signals: List[StrictStr]


# Corrections from the second model call. analysis.py applies them.
class Review(BaseModel):
    model_config = ConfigDict(extra="forbid")

    corrections: List[ClaimCorrection]
    risk_level: RiskLevel
    confidence: float = Field(..., ge=0.0, le=1.0)
    rationale: List[StrictStr]
    summary: StrictStr  # new summary, or "" to keep the current one


# What the vision call reports. vision.py turns it into text for the analysis.
class ImageDescription(BaseModel):
    model_config = ConfigDict(extra="forbid")

    format: StrictStr
    visible_text: StrictStr
    scene: StrictStr
    ai_labels: List[StrictStr]
    ai_artifacts: List[StrictStr]
    limits: List[StrictStr]


class SourceQuote(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: StrictStr
    quote: StrictStr
    note: StrictStr
    stance: Stance


# What the model read in the sources. crosscheck.py verifies the quotes and decides the finding.
class SourceReading(BaseModel):
    model_config = ConfigDict(extra="forbid")

    quotes: List[SourceQuote]
    summary: StrictStr
    gaps: List[StrictStr]
