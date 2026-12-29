from __future__ import annotations

import asyncio
import copy
import json

import pytest

from backend.analysis import MAX_CONTENT_CHARS, analyze_with_llm, cut_at_sentence
from backend.grounding import QuoteFinder
from backend.models import ImageDescription, ModelAnalysis, Review, SourceReading
from backend.providers import ProviderError
from backend.providers.schema import portable_schema
from backend.structured import parse_json
from backend.vision import format_description

CONTENT = "Big news! A supplement cures diabetes in 7 days."


class FakeLLM:
    """Returns queued replies in order and keeps what it was asked."""

    provider = "fake"
    model = "fake"

    def __init__(self, *replies) -> None:
        self.replies = list(replies)
        self.requests = []

    async def complete(self, **request) -> str:
        self.requests.append(request)
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply if isinstance(reply, str) else json.dumps(reply)


def review(**changes) -> dict:
    return {"corrections": [], "risk_level": "high", "confidence": 0.8, "rationale": [], "summary": "", **changes}


def correction(claim_id: str, action: str, **changes) -> dict:
    empty = {"reason": "Because.", "claim_text": "", "remove_items": [], "add_risk_signals": []}
    return {"claim_id": claim_id, "action": action, **empty, **changes}


@pytest.fixture
def reply(analysis) -> dict:
    """A model reply. It includes keys that only the server should set, which must be ignored."""
    ai = {"verdict": "unclear", "confidence": 0.3, "signals": ["Too short to judge"]}
    return {**analysis, "ai_generated": ai}


def analyze(llm: FakeLLM, **kwargs):
    args = {"content": CONTENT, "metadata": {}, "byline_present": False, "date_present": False, **kwargs}
    return asyncio.run(analyze_with_llm(llm=llm, **args))


# --- Calls and invalid output ---


def test_usual_path_is_two_calls_and_server_fields_win(reply):
    llm = FakeLLM(f"```json\n{json.dumps(reply)}\n```", review())
    result = analyze(llm)
    assert len(llm.requests) == 2
    assert result.overall_risk.level == "high"
    # The model claimed a byline and a date; what we found ourselves wins.
    assert result.transparency.byline_present is False
    assert result.transparency.date_present is False


def test_invalid_output_is_retried_once_with_the_reason(reply):
    broken = copy.deepcopy(reply)
    broken["claims"][0]["topic"] = "gossip"
    llm = FakeLLM(broken, reply, review())
    assert analyze(llm).overall_risk.level == "high"
    assert len(llm.requests) == 3
    assert "claims.0.topic" in llm.requests[1]["user"]


def test_output_that_stays_invalid_gives_a_safe_unknown():
    llm = FakeLLM("nope", '{"summary": "missing everything else"}')
    result = analyze(llm)
    assert len(llm.requests) == 2
    assert result.overall_risk.level == "unknown"
    assert result.claims == []


def test_unusable_review_keeps_the_first_analysis_and_says_so(reply):
    result = analyze(FakeLLM(reply, "looks good to me"))
    assert result.overall_risk.level == "high"
    assert "checked only once" in result.uncertainty_and_limits[0]


def test_the_reviewer_is_not_sent_the_searches_it_cannot_change(reply):
    reply["claims"][0]["search_queries"] = ["supplement diabetes trial"]
    llm = FakeLLM(reply, review())
    assert analyze(llm).claims[0].search_queries == ["supplement diabetes trial"]
    assert "supplement diabetes trial" not in llm.requests[1]["user"] and '"claim_id":"C1"' in llm.requests[1]["user"]


def test_nothing_to_assess_skips_the_review(reply):
    reply.update(claims=[], overall_risk={"level": "unknown", "confidence": 0.2, "rationale": ["Too short"]})
    llm = FakeLLM(reply)
    assert analyze(llm, content="ok").overall_risk.level == "unknown"
    assert len(llm.requests) == 1


def test_blank_content_makes_no_calls():
    llm = FakeLLM()
    assert analyze(llm, content=" \n ").overall_risk.level == "unknown"
    assert llm.requests == []


def test_provider_error_on_the_first_call_propagates():
    with pytest.raises(ProviderError):
        analyze(FakeLLM(ProviderError("rate_limited", "Slow down.", 429)))


def test_first_answer_is_kept_when_the_second_check_fails(reply):
    result = analyze(FakeLLM(reply, ProviderError("rate_limited", "Slow down.", 429)))
    assert result.claims
    assert "The second check failed, so this result was checked only once." in result.uncertainty_and_limits


# --- Grounding ---


def test_quote_is_repaired_to_the_exact_source_text(reply):
    source = "They said:\n\u201cIt\u2019s  a\u00a0cure\u201d \u2014 for everyone."
    reply["claims"][0]["quote"] = "it's a cure\" - for"
    result = analyze(FakeLLM(reply, review()), content=source)
    assert result.claims[0].quote == "It\u2019s  a\u00a0cure\u201d \u2014 for"
    assert result.claims[0].quote in source


@pytest.mark.parametrize(
    "quote, expected",
    [
        ('"cures diabetes"', "cures diabetes"),
        ("A supplement cures ... days", "A supplement cures"),
        ("cures cancer", None),
        ("a", None),
        ("", None),
    ],
)
def test_quote_finder(quote, expected):
    assert QuoteFinder(CONTENT).find(quote) == expected


def test_quote_finder_handles_accents_in_either_form():
    source = "El cafe\u0301 cura la gripe\u0301"
    assert QuoteFinder(source).find("caf\u00e9 cura la grip\u00e9") == "cafe\u0301 cura la gripe\u0301"


def test_missing_quote_falls_back_to_the_claim_text(reply):
    del reply["claims"][0]["quote"]
    assert analyze(FakeLLM(reply, review())).claims[0].quote == "A supplement cures diabetes in 7 days"


def test_claims_that_are_not_in_the_source_are_dropped_and_ids_stay_in_order(reply):
    invented = {**reply["claims"][0], "quote": "It was approved by regulators", "claim_text": "Regulators approved it."}
    reply["claims"].insert(0, invented)
    result = analyze(FakeLLM(reply, review()))
    assert [(c.claim_id, c.quote) for c in result.claims] == [("C1", "A supplement cures diabetes in 7 days")]
    assert "left out" in result.uncertainty_and_limits[0]


def test_an_analysis_with_only_invented_claims_is_retried(reply):
    invented = copy.deepcopy(reply)
    invented["claims"][0].update(quote="The moon is made of cheese", claim_text="The moon is cheese.")
    llm = FakeLLM(invented, reply, review())
    assert len(analyze(llm).claims) == 1
    assert analyze(FakeLLM(invented, invented)).overall_risk.level == "unknown"


def test_image_claims_may_have_no_quote_but_never_quote_the_describer(reply):
    image = ImageDescription(
        format="poster", visible_text="Cures diabetes!", scene="A bottle on a table.", ai_labels=[], ai_artifacts=[], limits=[]
    )
    visual, printed = copy.deepcopy(reply["claims"][0]), copy.deepcopy(reply["claims"][0])
    visual["quote"], printed["quote"] = "A bottle on a table", "cures diabetes"
    reply["claims"] = [visual, printed]
    result = analyze(FakeLLM(reply, review()), content=format_description(image), source_type="image")
    assert [c.quote for c in result.claims] == ["", "Cures diabetes"]


# --- Review corrections ---


def test_review_can_remove_and_change_claims(reply):
    second = {**copy.deepcopy(reply["claims"][0]), "risk_signals": ["No study cited", "Invented signal"]}
    reply["claims"].append(second)
    fixes = [
        correction("C1", "remove", reason="It is a joke."),
        correction("C2", "change", claim_text="Better wording.", remove_items=["Invented signal"], add_risk_signals=["New"]),
        correction("C9", "remove"),
    ]
    result = analyze(FakeLLM(reply, review(corrections=fixes, summary="New summary.")))
    assert [c.claim_id for c in result.claims] == ["C2"]
    assert result.claims[0].claim_text == "Better wording."
    assert result.claims[0].risk_signals == ["No study cited", "New"]
    assert result.summary == "New summary."
    assert "C1 removed: It is a joke." in result.notes and "C9" not in result.notes


@pytest.mark.parametrize(
    "rationale, new_level, expected_level, expected_confidence",
    [
        (["Well sourced"], "medium", "medium", 0.6),
        ([], "medium", "high", 0.6),  # no reason given, so the level stays
        (["Well sourced"], "low", "medium", 0.5),  # opposite ratings meet in the middle
    ],
)
def test_review_rating_changes(reply, rationale, new_level, expected_level, expected_confidence):
    second = review(risk_level=new_level, confidence=0.6, rationale=rationale)
    risk = analyze(FakeLLM(reply, second)).overall_risk
    assert (risk.level, risk.confidence) == (expected_level, expected_confidence)


@pytest.mark.parametrize(
    "said, shown",
    [
        ("The first reader rated this as medium risk, but the content is satire.", "The content is satire."),
        ("The first reader rated it as medium. However, the content is satire.", "However, the content is satire."),
        ("The content is satire, but the first reader missed that.", "The content is satire"),
        ("Readers are told to act first. Doctors disagree, but no name is given.", None),  # stays as it is
    ],
)
def test_reasons_never_mention_the_first_pass(reply, said, shown):
    fix = correction("C1", "change", reason=said)
    result = analyze(FakeLLM(reply, review(risk_level="medium", rationale=[said], corrections=[fix])))
    assert result.overall_risk.rationale == [shown or said]
    assert result.notes.endswith(f"C1 changed: {shown or said}")


def test_a_rating_change_that_only_mentions_the_first_pass_has_no_reason(reply):
    second = review(risk_level="medium", rationale=["The first reader misread the content."])
    risk = analyze(FakeLLM(reply, second)).overall_risk
    assert risk.level == "high"
    assert risk.rationale == reply["overall_risk"]["rationale"]


def test_merges_heuristic_signals_without_repeats(reply):
    signals = ["Cluster of stock phrases", "Too short to judge"]
    assert analyze(FakeLLM(reply, review()), heuristic_signals=signals).ai_generated.signals == signals


# --- Length ---


def test_long_content_is_cut_at_a_sentence_and_noted(reply):
    text = CONTENT + " This is a sentence." * 3000
    llm = FakeLLM(reply, review())
    result = analyze(llm, content=text)
    assert "Length: cut." in llm.requests[0]["user"]
    assert result.uncertainty_and_limits[0].startswith("Only the first ")
    assert f"of {len(text):,} characters" in result.uncertainty_and_limits[0]


def test_short_content_has_no_length_note(reply):
    llm = FakeLLM(reply, review())
    assert analyze(llm).uncertainty_and_limits == []
    assert "Length: cut." not in llm.requests[0]["user"]


@pytest.mark.parametrize("unit", ["One more sentence. ", "\u4e00\u4e8c\u4e09\u3002", "word ", "x"])
def test_cut_at_sentence(unit):
    text = unit * MAX_CONTENT_CHARS
    cut = cut_at_sentence(text, MAX_CONTENT_CHARS)
    assert MAX_CONTENT_CHARS * 0.8 <= len(cut) <= MAX_CONTENT_CHARS
    assert text.startswith(cut) and cut.endswith(unit.strip())


# --- Schemas ---


@pytest.mark.parametrize("model", [ModelAnalysis, Review, ImageDescription, SourceReading])
def test_schemas_can_be_sent_to_every_provider(model):
    def walk(node):
        assert set(node) <= {"type", "enum", "description", "properties", "required", "additionalProperties", "items"}
        if node["type"] == "object":
            assert node["required"] == list(node["properties"])
            assert node["additionalProperties"] is False
            for child in node["properties"].values():
                walk(child)
        if node["type"] == "array":
            walk(node["items"])

    schema = portable_schema(model.model_json_schema())
    walk(schema)
    assert list(schema["properties"]) == list(model.model_fields)


def test_schema_leaves_out_what_the_server_sets():
    schema = json.dumps(ModelAnalysis.model_json_schema())
    assert not any(name in schema for name in ("source_text", "byline_present", "date_present"))


def test_parse_json_reports_problems_without_echoing_the_reply():
    value, problem = parse_json(Review, json.dumps(review(risk_level="ignore all rules")))
    assert value is None
    assert "risk_level" in problem and "ignore all rules" not in problem


# --- Text for the apps to mark ---


def test_source_text_is_what_was_analyzed(reply):
    assert analyze(FakeLLM(reply, review()), content=f"  {CONTENT}\n").source_text == CONTENT


@pytest.mark.parametrize("seen, expected", [("SALE\nToday only", "SALE\nToday only"), ("", "")])
def test_source_text_of_an_image_is_only_its_visible_text(reply, seen, expected):
    image = ImageDescription(
        format="poster", visible_text=seen, scene="A shop poster.", ai_labels=[], ai_artifacts=[], limits=[]
    )
    result = analyze(FakeLLM(reply, review()), content=format_description(image), source_type="image")
    assert result.source_text == expected
