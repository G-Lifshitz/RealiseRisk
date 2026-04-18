# backend/ratelimit.py
from __future__ import annotations

import time
from dataclasses import dataclass
from threading import Lock
from typing import Dict, Tuple


@dataclass
class Bucket:
    tokens: float
    last_ts: float


class TokenBucketLimiter:
    """
    Simple per-IP token bucket in memory.

    rate_per_sec: how many tokens refill per second
    burst: max tokens
    cost: tokens consumed per request
    """
    def __init__(self, rate_per_sec: float = 0.5, burst: float = 10.0, cost: float = 1.0) -> None:
        self.rate_per_sec = rate_per_sec
        self.burst = burst
        self.cost = cost
        self._lock = Lock()
        self._buckets: Dict[str, Bucket] = {}

    def allow(self, key: str) -> Tuple[bool, float]:
        """
        Returns (allowed, retry_after_seconds).
        """
        now = time.time()
        with self._lock:
            b = self._buckets.get(key)
            if b is None:
                b = Bucket(tokens=self.burst, last_ts=now)
                self._buckets[key] = b

            elapsed = max(0.0, now - b.last_ts)
            b.tokens = min(self.burst, b.tokens + elapsed * self.rate_per_sec)
            b.last_ts = now

            if b.tokens >= self.cost:
                b.tokens -= self.cost
                return True, 0.0

            needed = self.cost - b.tokens
            retry_after = needed / max(self.rate_per_sec, 1e-9)
            return False, retry_after
