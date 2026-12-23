"""Small GPU jobs on the PC worker (segmentation with BiRefNet, image description with Qwen3-VL-2B), callable from
worker threads. Each returns None when the worker is offline or lacks the capability, so callers can fall back."""
from __future__ import annotations
import base64
import io
import secrets

import numpy as np
from PIL import Image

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
    try:
        res = BROKER.run_sync(Job(secrets.token_hex(8), "segment", "", [_jpeg(img, 2048)]), 60)
    except Exception:
        return None
    m = Image.open(io.BytesIO(base64.b64decode(res["masks"][0]))).convert("L").resize(img.size, Image.BILINEAR)
    return np.asarray(m).copy()


def describe(img: Image.Image, prompt: str, max_tokens: int = 300) -> str | None:
    if not available("describe"):
        return None
    try:
        res = BROKER.run_sync(Job(secrets.token_hex(8), "describe", prompt, [_jpeg(img, 1024)],
                                  extra={"max_new_tokens": max_tokens}), 120)
    except Exception:
        return None
    return res.get("text")
