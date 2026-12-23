"""Garment analysis that needs no ML weights: dominant colors (k-means on foreground) + aspect heuristics.
Background removal is pluggable: BiRefNet (MIT) when adopted, otherwise border-color keying fallback."""
from __future__ import annotations
import io
import os
import numpy as np
from PIL import Image, ImageOps

Image.MAX_IMAGE_PIXELS = 40_000_000  # decompression-bomb guard (PIL errors above 2x this)

NAMED = {
    "black": (20, 20, 20), "white": (240, 240, 240), "grey": (128, 128, 128), "navy": (25, 35, 80), "blue": (40, 90, 200),
    "light blue": (150, 190, 230), "red": (200, 30, 30), "burgundy": (110, 20, 40), "pink": (240, 150, 180),
    "orange": (240, 130, 30), "yellow": (240, 220, 60), "green": (40, 140, 60), "olive": (110, 110, 40),
    "beige": (220, 200, 160), "brown": (120, 75, 40), "purple": (110, 50, 150),
}


def name_color(rgb) -> str:
    return min(NAMED, key=lambda n: sum((a - b) ** 2 for a, b in zip(rgb, NAMED[n])))


def load(data: bytes) -> Image.Image:
    img = Image.open(io.BytesIO(data))
    img.load()
    # Phone photos store rotation in EXIF: without this a portrait photo is analysed and redrawn sideways.
    return ImageOps.exif_transpose(img).convert("RGB")


def border_mask(img: Image.Image, tol: int = 40) -> np.ndarray:
    """Foreground = pixels far from the median border color. Works for flat-lay / studio shots only."""
    a = np.asarray(img).astype(np.int32)
    border = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]])
    bg = np.median(border, axis=0)
    return np.abs(a - bg).sum(axis=2) > tol


def dominant_colors(img: Image.Image, mask: np.ndarray, k: int = 3) -> list[str]:
    px = np.asarray(img)[mask].astype(np.float32)
    if len(px) < 50:
        px = np.asarray(img).reshape(-1, 3).astype(np.float32)
    rng = np.random.default_rng(0)
    px = px[rng.choice(len(px), size=min(len(px), 5000), replace=False)]
    centers = px[rng.choice(len(px), size=k, replace=False)]
    for _ in range(15):
        lab = np.argmin(((px[:, None] - centers[None]) ** 2).sum(-1), axis=1)
        centers = np.array([px[lab == i].mean(0) if (lab == i).any() else centers[i] for i in range(k)])
    counts = np.bincount(lab, minlength=k)
    out: list[str] = []
    for i in np.argsort(-counts):
        if counts[i] / len(px) < 0.15:
            continue
        n = name_color(centers[i])
        if n not in out:
            out.append(n)
    return out[:2]


def pattern_guess(img: Image.Image, mask: np.ndarray) -> str:
    g = np.asarray(img.convert("L")).astype(np.float32)
    std = g[mask].std() if mask.sum() > 50 else g.std()
    return "solid" if std < 18 else "patterned"


def analyze(data: bytes) -> dict:
    return analyze_image(load(data))


def analyze_image(img: Image.Image) -> dict:
    img = img.convert("RGB").copy()
    img.thumbnail((512, 512))
    mask = border_mask(img)
    ys, xs = np.nonzero(mask) if mask.any() else (np.array([0, img.height]), np.array([0, img.width]))
    h, w = (ys.max() - ys.min() + 1), (xs.max() - xs.min() + 1)
    ratio = h / max(w, 1)
    category = "dresses" if ratio > 1.7 else "bottoms" if ratio > 1.2 else "tops"
    return {
        "category": category,
        "colors": dominant_colors(img, mask),
        "pattern": pattern_guess(img, mask),
        "attributes": {"source": "local-heuristic", "aspect": f"{ratio:.2f}"},
        "confidence": 0.35,
    }


_seg = None


def birefnet_mask(img: Image.Image) -> np.ndarray:
    """Soft BiRefNet mask (0..1). Loaded lazily, once; cleaned to the main garment."""
    global _seg
    from . import cutout, studio
    if _seg is None:
        _seg = cutout.build()
    return np.asarray(studio.clean_mask(cutout.mask(_seg, img))).astype(np.float32) / 255.0


def default_mask_fn():
    """BiRefNet when its reviewed local weights exist and not disabled; else the border-colour heuristic."""
    from . import cutout
    if os.environ.get("ISTYLES_CUTOUT", "birefnet") == "birefnet" and os.path.exists(os.path.join(cutout.DIR, "config.json")):
        return birefnet_mask
    return None


def catalog(data: bytes, mask_fn=None, transparent: bool = True) -> bytes:
    """Cut out the garment and crop tightly (long side 1024, small even margin). PNG; transparent by default."""
    img = load(data)
    img.thumbnail((1600, 1600))
    mask = mask_fn(img) if mask_fn else border_mask(img)
    alpha = Image.fromarray((np.clip(mask, 0, 1) * 255).astype(np.uint8))
    rgba = img.copy()
    rgba.putalpha(alpha)
    bbox = alpha.point(lambda v: 255 if v > 24 else 0).getbbox() or (0, 0, img.width, img.height)
    cut = rgba.crop(bbox)
    # Tight crop: long side 1024, ~3% breathing room, so the piece fills tiles and boards instead of floating in a square.
    k = 994 / max(cut.size)
    cut = cut.resize((max(1, round(cut.width * k)), max(1, round(cut.height * k))), Image.LANCZOS)
    pad = 15
    canvas = Image.new("RGBA", (cut.width + pad * 2, cut.height + pad * 2), (245, 245, 245, 0 if transparent else 255))
    canvas.alpha_composite(cut, (pad, pad))
    out = io.BytesIO()
    (canvas if transparent else canvas.convert("RGB")).save(out, "PNG", optimize=True)
    return out.getvalue()
