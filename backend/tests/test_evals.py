import pytest

from backend.evals.run import is_english


@pytest.mark.parametrize(
    "text, expected",
    [
        ("A satirical story about a mayor and a goose.", True),  # has no "the"
        ("The post claims that vaccines contain chips.", True),
        ("Una historia sobre un alcalde que cita The Lancet.", False),
        ("Eine Satire über einen Bürgermeister.", False),
        ("סיפור סאטירי על ראש עיר.", False),
        ("", False),
    ],
)
def test_is_english(text, expected):
    assert is_english(text) is expected
