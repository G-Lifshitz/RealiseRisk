import json
from pathlib import Path

import pytest

from backend import bylines
from backend.ai_detect import run_heuristics
from backend.crosscheck import kind_of, minimum_risk, weigh
from backend.models import AnalyzeResponse, CheckResponse, ClaimToCheck
from backend.pages import site_of

SAMPLES = json.loads((Path(__file__).parents[2] / "web" / "samples.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("sample", SAMPLES, ids=lambda s: s["id"])
def test_sample_matches_api_schema_and_real_heuristics(sample):
    result = AnalyzeResponse.model_validate(sample["result"])
    _, signals = run_heuristics(sample["text"])
    assert result.ai_generated.signals[: len(signals)] == signals
    assert (result.transparency.byline_present, result.transparency.date_present) == bylines.in_text(sample["text"])


@pytest.mark.parametrize("sample", SAMPLES, ids=lambda s: s["id"])
def test_sample_quotes_are_exact(sample):
    for claim in sample["result"]["claims"]:
        assert claim["quote"] and claim["quote"] in sample["text"]


@pytest.mark.parametrize("sample", SAMPLES, ids=lambda s: s["id"])
def test_sample_checks_follow_the_same_rules_as_real_ones(sample):
    claims = {claim["claim_id"]: claim for claim in sample["result"]["claims"]}
    assert sample["checks"]
    for claim_id, saved in sample["checks"].items():
        check = CheckResponse.model_validate(saved)
        claim = ClaimToCheck.model_validate(claims[claim_id])
        assert check.claim_id == claim_id
        assert check.finding == weigh(check.evidence)
        assert check.minimum_risk == minimum_risk(claim, check.evidence, check.finding)
        assert all((e.site, e.kind) == (site_of(e.url), kind_of(e.url)) for e in check.evidence)
