from __future__ import annotations

import copy

import pytest
from fastapi.testclient import TestClient

from backend import app as app_module
from backend.cache import LRUCache
from backend.ratelimit import TokenBucketLimiter

ANALYSIS = {
    "summary": "A miracle-cure advert.",
    "overall_risk": {"level": "high", "confidence": 0.9, "rationale": ["Unsupported medical claim"]},
    "claims": [
        {
            "claim_id": "C1",
            "claim_text": "A supplement cures diabetes in 7 days",
            "claim_type": "medical_claim",
            "topic": "public_health",
            "specificity": "high",
            "checkability": "high",
            "time_sensitivity": "low",
            "potential_harm": "high",
            "risk_signals": ["No study cited"],
            "missing_context": [],
            "recommended_verification_steps": ["Search PubMed for the supplement name"],
        }
    ],
    "manipulation_signals": {
        "language_cues": [],
        "structure_cues": [],
        "source_cues": [],
        "media_cues": [],
        "engagement_cues": [],
    },
    "transparency": {
        "byline_present": True,
        "date_present": True,
        "primary_sources_cited": "none",
        "evidence_quality_notes": [],
    },
    "uncertainty_and_limits": [],
    "notes": "",
}


@pytest.fixture
def analysis() -> dict:
    return copy.deepcopy(ANALYSIS)


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    """API client with a fresh cache and rate limiter, and no real credentials."""
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setattr(app_module, "_SERPAPI_KEY", None)
    monkeypatch.setattr(app_module, "cache", LRUCache(max_items=16))
    monkeypatch.setattr(app_module, "limiter", TokenBucketLimiter(rate_per_sec=0.5, burst=10.0))
    return TestClient(app_module.app)
