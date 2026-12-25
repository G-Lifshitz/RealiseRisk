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
    metadata: Optional[AnalyzeMetadata] = None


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


class ManipulationSignals(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language_cues: List[StrictStr]
    structure_cues: List[StrictStr]
    source_cues: List[StrictStr]
    media_cues: List[StrictStr]
    engagement_cues: List[StrictStr]


class Transparency(BaseModel):
    model_config = ConfigDict(extra="forbid")

    byline_present: StrictBool
    date_present: StrictBool
    primary_sources_cited: PrimarySourcesCited
    evidence_quality_notes: List[StrictStr]


class WebSourceEntry(BaseModel):
    claim: StrictStr
    snippets: List[StrictStr]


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
    web_sources: Optional[List[WebSourceEntry]] = None
