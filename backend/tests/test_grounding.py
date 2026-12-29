"""Finding quotes at whole words and numbers, and showing the sentence they come from."""
from __future__ import annotations

import json
from pathlib import Path

import pytest

from backend.grounding import MAX_CONTEXT, QuoteFinder

BOUNDARIES = json.loads((Path(__file__).parents[2] / "tests" / "word_boundaries.json").read_text(encoding="utf-8"))
MISQUOTED = "There is no evidence that this supplement cures diabetes in seven days, the agency said."


def context(source: str, quote: str) -> tuple:
    finder = QuoteFinder(source)
    return finder.around(*finder.locate(quote))


@pytest.mark.parametrize("case", BOUNDARIES, ids=lambda case: f"{case['quote']} in {case['text']}")
def test_quotes_start_and_end_at_whole_words_and_numbers(case):
    finder = QuoteFinder(case["text"])
    assert finder.find(case["quote"]) == case["found"]
    if "at" in case:
        assert finder.locate(case["quote"])[0] == case["at"]


def test_a_vowel_sign_belongs_to_its_word():
    assert QuoteFinder("यह दवा की कीमत है").find("यह दवा क") is None


def test_words_left_out_are_not_hidden():
    finder = QuoteFinder(MISQUOTED)
    assert finder.locate("There is ... evidence that this supplement cures diabetes") is None
    assert finder.find("Doctors agree ... this supplement cures diabetes in seven days") is None
    assert finder.locate("this supplement cures diabetes in seven days\u2026") is None


def test_an_ellipsis_of_the_source_can_be_quoted():
    assert QuoteFinder("Well\u2026 it might work.").find("Well... it might") == "Well\u2026 it might"


def test_the_rest_of_the_sentence_comes_with_a_quote():
    source = f"It is sold online. {MISQUOTED} Ask your doctor."
    assert context(source, "this supplement cures diabetes in seven days") == (
        "There is no evidence that ", ", the agency said."
    )
    assert context(source, MISQUOTED) == ("", "")


@pytest.mark.parametrize("source, quote, before", [
    ("Dr. Lee of the U.S. agency denied that tea cures flu.", "tea cures flu", "Dr. Lee of the U.S. agency denied that "),
    ("There is no proof\nthat tea cures flu.", "tea cures flu", "There is no proof that "),
    ("Tea news\nIt is false that tea cures flu.", "tea cures flu", "It is false that "),
    ("Nothing shows that tea:\n- tastes good\n- cures the flu", "cures the flu", "Nothing shows that tea: \u2026 - "),
    ("Tea is old. Is it true? No! He said tea cures flu.", "tea cures flu", "He said "),
    ("喝茶很好。没有证据表明茶可以治疗流感。", "茶可以治疗流感", "没有证据表明"),
])
def test_a_sentence_starts_where_a_reader_would_say_it_does(source, quote, before):
    assert context(source, quote)[0] == before


def test_long_sentences_are_shortened_far_from_the_quote():
    before, after = context(f"{'a word ' * 200}tea cures flu {'or not ' * 200}", "tea cures flu")
    assert before.startswith("\u2026") and before.endswith("a word ") and len(before) <= MAX_CONTEXT + 1
    assert after.startswith(" or not") and after.endswith("\u2026")
