"""Lazy, single-resident model registry. Only one heavy model is kept in memory at a time (16 GB machine)."""
from __future__ import annotations
import gc
import threading
import time
from typing import Callable, Any

import torch

_lock = threading.Lock()
_current: dict[str, Any] = {"name": None, "model": None, "last_used": 0.0}


def device() -> torch.device:
    return torch.device("mps") if torch.backends.mps.is_available() else torch.device("cpu")


def get(name: str, loader: Callable[[], Any]) -> Any:
    with _lock:
        if _current["name"] != name:
            unload_locked()
            _current["model"] = loader()
            _current["name"] = name
        _current["last_used"] = time.time()
        return _current["model"]


def unload_locked() -> None:
    _current.update(name=None, model=None)
    gc.collect()
    if torch.backends.mps.is_available():
        torch.mps.empty_cache()


def unload_if_idle(idle_s: float) -> None:
    with _lock:
        if _current["name"] and time.time() - _current["last_used"] > idle_s:
            unload_locked()


def status() -> dict:
    return {"loaded": _current["name"], "device": str(device())}
