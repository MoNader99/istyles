"""In-process caches (no Redis: one service, one machine). Memory only, so personal photos never touch disk,
size-bounded (least recently used entries go first) and keyed by a SHA-256 of the exact inputs.

- framed person photos: every try-on reuses the same body photo, so its cutout/framing runs once
- GPU segment masks and item descriptions: analyse + catalogue of the same item photo share them
- finished try-on / product responses: an identical request (same photos, outfit, seed) is answered instantly
"""
from __future__ import annotations
import hashlib
import sys
import threading
from collections import OrderedDict

import numpy as np


def key(*parts) -> str:
    h = hashlib.sha256()
    for p in parts:
        b = p if isinstance(p, (bytes, bytearray)) else repr(p).encode()
        h.update(len(b).to_bytes(8, "little"))
        h.update(b)
    return h.hexdigest()


def _size(v, seen=None) -> int:
    seen = seen if seen is not None else set()
    if id(v) in seen:
        return 0
    seen.add(id(v))
    if isinstance(v, (bytes, bytearray, str)):
        return len(v)
    if isinstance(v, np.ndarray):
        return v.nbytes
    if hasattr(v, "size") and hasattr(v, "mode") and hasattr(v, "getbands"):   # PIL image
        return v.size[0] * v.size[1] * len(v.getbands())
    if isinstance(v, dict):
        return sum(_size(k, seen) + _size(x, seen) for k, x in v.items())
    if isinstance(v, (list, tuple)):
        return sum(_size(x, seen) for x in v)
    return sys.getsizeof(v)


class LRU:
    def __init__(self, name: str, max_mb: int):
        self.name, self.max = name, max_mb * 2**20
        self.d: OrderedDict[str, tuple[object, int]] = OrderedDict()
        self.used = self.hits = self.misses = 0
        self.lock = threading.Lock()

    def get(self, k: str):
        with self.lock:
            if k in self.d:
                self.d.move_to_end(k)
                self.hits += 1
                return self.d[k][0]
            self.misses += 1
            return None

    def put(self, k: str, v) -> None:
        n = _size(v)
        if n > self.max:
            return
        with self.lock:
            if k in self.d:
                self.used -= self.d.pop(k)[1]
            self.d[k] = (v, n)
            self.used += n
            while self.used > self.max:
                self.used -= self.d.popitem(last=False)[1][1]

    def stats(self) -> dict:
        return {"entries": len(self.d), "mb": round(self.used / 2**20, 1), "hits": self.hits, "misses": self.misses}


FRAMES = LRU("frames", 400)
MASKS = LRU("masks", 64)
TEXT = LRU("descriptions", 8)
RESULTS = LRU("results", 300)


def stats() -> dict:
    return {c.name: c.stats() for c in (FRAMES, MASKS, TEXT, RESULTS)}
