"""FASHN VTON v1.5 wrapper, restricted to Apache-2.0 components.

The upstream pipeline always loads FASHN Human Parser (NVIDIA SegFormer license, non-commercial, §3.3).
For garment_photo_type="flat-lay" with segmentation_free=True its outputs are computed and discarded
(see vendor/fashn-vton-1.5 pipeline.py + preprocessing/agnostic.py @194a30d). We therefore replace it with a
stub that never loads those weights, and ONLY allow flat-lay mode. Do not enable "model" garment photos
without a commercially licensed parser.
"""
from __future__ import annotations
import os
import numpy as np
import torch

WEIGHTS = os.environ.get("FASHN_WEIGHTS", os.path.join(os.path.dirname(__file__), "..", "weights", "fashn-vton-1.5"))
# Only unambiguous mappings. activewear/modestwear/sleepwear can be tops, bottoms or one-pieces, so they are
# rejected rather than guessed; shoes/bags/accessories are not supported by the model.
CATEGORY = {"tops": "tops", "outerwear": "tops", "bottoms": "bottoms", "dresses": "one-pieces"}
STEPS = int(os.environ.get("TRYON_STEPS", "20"))
MODEL_ID = "fashn-vton-1.5 (Apache-2.0, flat-lay, no human parser)"


class UnsupportedCategory(ValueError):
    pass


class _NoParser:
    """Returns an empty label map. Valid only because flat-lay + segmentation_free ignore parser output."""
    def predict(self, img: np.ndarray) -> np.ndarray:
        return np.zeros(img.shape[:2], dtype=np.int64)


def _install_parser_stub() -> None:
    """Clean-room stand-in for the `fashn_human_parser` import so its NC package is never installed."""
    import sys, types
    if "fashn_human_parser" in sys.modules:
        return
    m = types.ModuleType("fashn_human_parser")
    m.CATEGORY_TO_BODY_COVERAGE = {"tops": "upper", "bottoms": "lower", "one-pieces": "full"}
    # Minimal invented vocabulary: only needs to be self-consistent, because with masking disabled
    # the label ids are looked up but never applied to any pixels.
    m.LABELS_TO_IDS = {"background": 0, "upper": 1, "lower": 2, "full": 3}
    m.BODY_COVERAGE_TO_LABELS = {"upper": ["upper"], "lower": ["lower"], "full": ["full"]}
    m.IDENTITY_LABELS = ["background"]

    class FashnHumanParser:  # never instantiated (see ApacheOnlyPipeline)
        def __init__(self, *a, **k):
            raise RuntimeError("non-commercial parser disabled in I Styles")

    m.FashnHumanParser = FashnHumanParser
    sys.modules["fashn_human_parser"] = m


def _patch_rope_for_mps() -> None:
    """MPS has no float64. Compute RoPE tables in float64 on CPU (same numerics as upstream), then move them."""
    from fashn_vton import tryon_mmdit as mm
    if getattr(mm.rope, "_istyles", False):
        return
    orig = mm.rope

    def rope(pos, dim, theta):
        if pos.device.type != "mps":
            return orig(pos, dim, theta)
        return orig(pos.cpu(), dim, theta).to(pos.device)

    rope._istyles = True
    mm.rope = rope


def build(device: str | None = None, dtype: str | None = None):
    _install_parser_stub()
    _patch_rope_for_mps()
    from fashn_vton import TryOnPipeline

    class ApacheOnlyPipeline(TryOnPipeline):
        def _setup_hp_model(self):  # never import/download the non-commercial parser
            self.hp_model = _NoParser()

    dev = device or ("mps" if torch.backends.mps.is_available() else "cpu")
    pipe = ApacheOnlyPipeline(weights_dir=WEIGHTS, device=dev)
    dtype = dtype or os.environ.get("TRYON_DTYPE")
    if dtype == "bf16" and dev != "cpu":  # upstream enables bf16 only on CUDA; opt-in for MPS
        pipe.inference_dtype = torch.bfloat16
        pipe.tryon_model.to(dtype=torch.bfloat16)
    return pipe


def run(pipe, person, garment, category: str | None, steps: int = STEPS, seed: int = 42):
    cat = CATEGORY.get(category or "")
    if cat is None:
        raise UnsupportedCategory(f"try-on supports {sorted(CATEGORY)}; got {category!r}")
    return pipe(person_image=person, garment_image=garment, category=cat, garment_photo_type="flat-lay",
                segmentation_free=True, num_timesteps=steps, seed=seed, num_samples=1).images
