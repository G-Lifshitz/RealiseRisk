import json
from pathlib import Path

import pytest

from backend.ai_detect import run_heuristics
from backend.models import AnalyzeResponse

SAMPLES = json.loads((Path(__file__).parents[2] / "web" / "samples.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("sample", SAMPLES, ids=lambda s: s["id"])
def test_sample_matches_api_schema_and_real_heuristics(sample):
    result = AnalyzeResponse.model_validate(sample["result"])
    _, signals = run_heuristics(sample["text"])
    assert result.ai_generated.signals[: len(signals)] == signals


@pytest.mark.parametrize("sample", SAMPLES, ids=lambda s: s["id"])
def test_sample_quotes_are_exact(sample):
    for claim in sample["result"]["claims"]:
        assert claim["quote"] and claim["quote"] in sample["text"]
