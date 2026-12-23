"""Small GPU jobs on the PC worker (segmentation with BiRefNet, image description with Qwen3-VL-2B), callable from
worker threads. Each returns None when the worker is offline or lacks the capability, so callers can fall back."""
from __future__ import annotations
import base64
import io
import secrets

import numpy as np
from PIL import Image

from . import cache
from .render import BROKER, Job


def available(cap: str) -> bool:
    return BROKER.online() and cap in (BROKER.worker_info.get("caps") or [])


def _jpeg(img: Image.Image, side: int, q: int = 92) -> bytes:
    im = img.convert("RGB").copy()
    im.thumbnail((side, side), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=q)
    return buf.getvalue()


def segment(img: Image.Image) -> np.ndarray | None:
    """Foreground mask (uint8 0..255, same size as img) from BiRefNet on the PC GPU."""
    if not available("segment"):
        return None
    data = _jpeg(img, 1024)   # BiRefNet works at 1024x1024: a larger upload only costs transfer time
    k = cache.key("segment", data)
    small = cache.MASKS.get(k)
    if small is None:
        try:
            res = BROKER.run_sync(Job(secrets.token_hex(8), "segment", "", [data]), 60)
        except Exception:
            return None
        small = np.asarray(Image.open(io.BytesIO(base64.b64decode(res["masks"][0]))).convert("L")).copy()
        cache.MASKS.put(k, small)
    return np.asarray(Image.fromarray(small).resize(img.size, Image.BILINEAR)).copy()


def describe(img: Image.Image, prompt: str, max_tokens: int = 300) -> str | None:
    if not available("describe"):
        return None
    data = _jpeg(img, 1024)
    k = cache.key("describe", data, prompt, max_tokens)
    text = cache.TEXT.get(k)
    if text is None:
        try:
            res = BROKER.run_sync(Job(secrets.token_hex(8), "describe", prompt, [data],
                                      extra={"max_new_tokens": max_tokens}), 120)
        except Exception:
            return None
        text = res.get("text")
        if text:
            cache.TEXT.put(k, text)
    return text


def chat(prompt: str, max_tokens: int = 300) -> str | None:
    """Text-only answer from the local Qwen3-VL-2B on the PC (cached per prompt). None when unavailable."""
    if not available("chat"):
        return None
    k = cache.key("chat", prompt, max_tokens)
    text = cache.TEXT.get(k)
    if text is None:
        try:
            res = BROKER.run_sync(Job(secrets.token_hex(8), "chat", prompt, [], extra={"max_new_tokens": max_tokens}), 120)
        except Exception:
            return None
        text = res.get("text")
        if text:
            cache.TEXT.put(k, text)
    return text
