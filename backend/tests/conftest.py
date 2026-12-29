from __future__ import annotations

import copy
import json
from typing import Any, Dict, List, Optional

import httpx
import pytest
from fastapi.testclient import TestClient

from backend import app as app_module
from backend.cache import LRUCache
from backend.providers import http as provider_http
from backend.providers.registry import PROVIDERS
from backend.ratelimit import TokenBucketLimiter

ANALYSIS = {
    "summary": "A miracle-cure advert.",
    "overall_risk": {"level": "high", "confidence": 0.9, "rationale": ["Unsupported medical claim"]},
    "claims": [
        {
            "claim_id": "C1",
            "quote": "A supplement cures diabetes in 7 days",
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
    """API client on this computer with a fresh cache and rate limiter, and no real credentials."""
    for info in PROVIDERS.values():
        for name in ("API_KEY", "MODEL", "BASE_URL"):
            monkeypatch.delenv(f"{info.env_prefix}_{name}", raising=False)
    monkeypatch.delenv("AI_PROVIDER", raising=False)
    monkeypatch.setenv("OPENAI_API_KEY", "server-key")
    monkeypatch.setattr(app_module, "_SERPAPI_KEY", None)
    monkeypatch.setattr(app_module, "cache", LRUCache(max_items=16))
    monkeypatch.setattr(app_module, "pages", LRUCache(max_items=16))
    monkeypatch.setattr(app_module, "limiter", TokenBucketLimiter(rate_per_sec=0.5, burst=10.0))
    return TestClient(app_module.app, client=("127.0.0.1", 50000))


class FakeProvider:
    """Stands in for the internet: answers queued replies and records what was sent."""

    def __init__(self) -> None:
        self.requests: List[httpx.Request] = []
        self.replies: List[httpx.Response] = []

    def reply(self, json: Any, status: int = 200, headers: Optional[Dict[str, str]] = None) -> None:
        self.replies.append(httpx.Response(status, json=json, headers=headers))

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return self.replies.pop(0)

    def body(self, index: int = -1) -> Dict[str, Any]:
        return json.loads(self.requests[index].content)


@pytest.fixture
def provider(monkeypatch: pytest.MonkeyPatch) -> FakeProvider:
    fake = FakeProvider()
    monkeypatch.setattr(provider_http, "transport", httpx.MockTransport(fake.handle))
    monkeypatch.setattr(provider_http, "RETRY_DELAY_S", 0)
    return fake
