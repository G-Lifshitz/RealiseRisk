import pytest

from backend.extract import _is_twitter_url
from backend.video import is_video_url, platform_from_url


@pytest.mark.parametrize("url", ["https://x.com/a/status/1", "https://mobile.twitter.com/a/status/1", "X.com/a"])
def test_detects_tweets(url):
    assert _is_twitter_url(url)


@pytest.mark.parametrize(
    "url", ["https://www.vox.com/politics", "https://netflix.com/title/1", "https://news.site/?via=x.com"]
)
def test_other_sites_are_not_tweets(url):
    assert not _is_twitter_url(url)


def test_video_hosts_match_exactly():
    assert is_video_url("https://www.youtube.com/watch?v=1")
    assert platform_from_url("https://vm.tiktok.com/abc") == "tiktok"
    assert not is_video_url("https://notyoutube.com/watch")
    assert not is_video_url("https://example.com/why-youtube.com-changed")
    assert platform_from_url("https://example.com") == "video"


def test_malformed_url_is_not_matched():
    assert not is_video_url("http://[broken")
