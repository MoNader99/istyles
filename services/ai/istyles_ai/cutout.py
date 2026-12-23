"""Garment/person cutout with BiRefNet (MIT, ZhengPeng7). Weights + code pinned in weights/birefnet (REVISION file).

The model ships custom code. We load the locally reviewed copy only (local_files_only, no hub download at runtime).
Review notes (2026-12-23, revision in REVISION): build_backbone's eval() only sees the constant backbone name from the
code's own Config; config.json sets bb_pretrained=false so the pickle torch.load() path never runs; weights are safetensors.
"""
from __future__ import annotations
import os

import numpy as np
import torch
from PIL import Image

DIR = os.environ.get("BIREFNET_DIR", os.path.join(os.path.dirname(__file__), "..", "weights", "birefnet"))
SIZE = 1024
_MEAN = torch.tensor([0.485, 0.456, 0.406]).view(1, 3, 1, 1)
_STD = torch.tensor([0.229, 0.224, 0.225]).view(1, 3, 1, 1)


def build(device: str | None = None):
    from transformers import AutoModelForImageSegmentation
    dev = device or ("mps" if torch.backends.mps.is_available() else "cpu")
    m = AutoModelForImageSegmentation.from_pretrained(DIR, trust_remote_code=True, local_files_only=True)
    m.to(dev).eval()
    if dev != "cpu":
        m.half()
    m._istyles_device = dev
    return m


@torch.inference_mode()
def mask(model, img: Image.Image) -> Image.Image:
    """Soft foreground mask (L, same size as img)."""
    dev = model._istyles_device
    x = torch.from_numpy(np.asarray(img.convert("RGB").resize((SIZE, SIZE), Image.BILINEAR))).float().permute(2, 0, 1)[None] / 255.0
    x = ((x - _MEAN) / _STD).to(dev)
    if dev != "cpu":
        x = x.half()
    pred = model(x)[-1].sigmoid()[0, 0].float().cpu().numpy()
    return Image.fromarray((pred * 255).clip(0, 255).astype(np.uint8)).resize(img.size, Image.BILINEAR)
