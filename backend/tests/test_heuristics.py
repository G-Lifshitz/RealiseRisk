from backend.ai_detect import run_heuristics


def test_plain_human_text_has_no_signals():
    score, signals = run_heuristics("I don't think it's going to rain, but let's bring a jacket anyway.")
    assert score == 0.0
    assert signals == []


def test_flags_em_dashes_and_stock_phrases():
    text = "Let us delve into this pivotal topic \u2014 a seamless journey \u2014 in the realm of data."
    score, signals = run_heuristics(text)
    assert score > 0.4
    assert any("em-dash" in s for s in signals)
    assert any("delve" in s for s in signals)


def test_single_stock_phrase_is_not_reported():
    score, signals = run_heuristics("The pivotal game went to extra time and we couldn't watch.")
    assert 0 < score <= 0.05
    assert signals == []


def test_empty_text_is_safe():
    assert run_heuristics("") == (0.0, [])
