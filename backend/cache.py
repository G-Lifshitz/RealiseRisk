# backend/cache.py
from __future__ import annotations

from collections import OrderedDict
from dataclasses import dataclass
from threading import Lock
from typing import Any, Optional


@dataclass
class CacheItem:
    value: Any


class LRUCache:
    def __init__(self, max_items: int = 256) -> None:
        self.max_items = max_items
        self._lock = Lock()
        self._od: OrderedDict[str, CacheItem] = OrderedDict()

    def get(self, key: str) -> Optional[Any]:
        with self._lock:
            item = self._od.get(key)
            if item is None:
                return None
            self._od.move_to_end(key)
            return item.value

    def set(self, key: str, value: Any) -> None:
        with self._lock:
            if key in self._od:
                self._od.move_to_end(key)
            self._od[key] = CacheItem(value=value)
            while len(self._od) > self.max_items:
                self._od.popitem(last=False)
