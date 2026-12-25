from backend import ratelimit
from backend.cache import LRUCache
from backend.ratelimit import TokenBucketLimiter
from backend.utils import stable_json_dumps, truncate


def test_cache_evicts_least_recently_used():
    cache = LRUCache(max_items=2)
    cache.set("a", 1)
    cache.set("b", 2)
    cache.get("a")
    cache.set("c", 3)
    assert cache.get("a") == 1
    assert cache.get("b") is None


def test_limiter_blocks_then_refills(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(ratelimit.time, "time", lambda: now[0])
    limiter = TokenBucketLimiter(rate_per_sec=0.5, burst=2.0)
    assert limiter.allow("ip")[0] and limiter.allow("ip")[0]
    assert limiter.allow("ip") == (False, 2.0)
    assert limiter.allow("other")[0]
    now[0] += 2.0
    assert limiter.allow("ip")[0]


def test_cache_key_json_ignores_key_order():
    assert stable_json_dumps({"b": 1, "a": 2}) == stable_json_dumps({"a": 2, "b": 1})


def test_truncate_respects_limit():
    assert truncate("short", 100) == "short"
    assert len(truncate("x" * 500, 200)) <= 200
