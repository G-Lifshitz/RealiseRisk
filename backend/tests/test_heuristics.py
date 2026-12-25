import pytest

from backend.ai_detect import run_heuristics
from backend.evals.cases import CASES

EVAL_TEXTS = {c.id: c.text for c in CASES}


def test_plain_human_text_has_no_signals():
    assert run_heuristics("I don't think it's going to rain, but let's bring a jacket anyway.") == (0.0, [])


def test_flags_a_cluster_of_stock_phrases_with_em_dashes():
    text = "Let us delve into this pivotal topic \u2014 a seamless journey \u2014 in the realm of data \u2014 today."
    score, signals = run_heuristics(text)
    assert 0 < score < 0.5  # style alone stays weak
    assert "'delve'" in signals[0] and "weak evidence" in signals[0]
    assert "em dashes" in signals[1]


def test_flags_leftover_chatbot_text():
    score, signals = run_heuristics("As an AI language model, I can't say. Call [insert phone number].")
    assert score >= 0.6
    assert "'as an ai language model'" in signals[0] and "'[insert phone number]'" in signals[0]


@pytest.mark.parametrize(
    "text",
    [
        "We ran \u2014 all of us \u2014 to the shore \u2014 and swam.",
        "The pivotal game went to extra time, and we delve into it below.",
        EVAL_TEXTS["formal-second-language"],
        EVAL_TEXTS["formal-second-language"] * 5,
    ],
    ids=["em dashes only", "two stock phrases", "formal second-language letter", "long text without contractions"],
)
def test_ordinary_human_habits_are_not_reported(text):
    assert run_heuristics(text) == (0.0, [])


def test_empty_text_is_safe():
    assert run_heuristics("") == (0.0, [])
