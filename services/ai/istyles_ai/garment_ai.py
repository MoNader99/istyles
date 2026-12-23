"""Garment analysis: name, category, colours and details, detected automatically.

On the PC GPU: BiRefNet isolates the item, Qwen3-VL-2B-Instruct (Apache-2.0) names and classifies it.
Measured colours (k-means on the item's own pixels) back up the model's colour words with exact hex values.
When the PC is offline the old local heuristics answer, clearly marked as such (lower confidence).
"""
from __future__ import annotations
import json
import re

import cv2
import numpy as np
from PIL import Image

from . import cutout, garment, gpu, models

CATEGORIES = ["tops", "bottoms", "dresses", "outerwear", "shoes", "bags", "accessories", "activewear", "sleepwear",
              "modestwear"]
PATTERNS = ["solid", "striped", "checked", "printed", "graphic", "textured", "floral", "colour-block"]
FORMALITY = ["casual", "smart casual", "formal", "sport", "lounge"]

PROMPT = (
    "You are a fashion catalogue editor. The photo shows one clothing item or accessory. Describe only that item. "
    "Reply with one JSON object and nothing else, with these keys:\n"
    '"name": a short shop-style product name in Title Case, 2 to 5 words, like "Burgundy Half-Zip Knit Jumper" or '
    '"Light Wash Straight Leg Jeans";\n'
    f'"category": exactly one of {json.dumps(CATEGORIES)} (jackets, coats, overshirts worn open over other clothes '
    'and blazers are "outerwear"; shirts, t-shirts, polos, jumpers and hoodies are "tops"; trousers, jeans, shorts '
    'and skirts are "bottoms");\n'
    '"type": the garment type in a few lowercase words, like "half-zip jumper";\n'
    '"colors": a list of 1 or 2 everyday fashion colour names, main colour first, like ["burgundy"] or '
    '["cream", "brown"];\n'
    f'"pattern": one of {json.dumps(PATTERNS)};\n'
    '"material": your best guess, like "knit", "denim", "cotton twill", "leather", "suede", "fleece";\n'
    '"details": up to 15 words about visible construction: collar, closures, pockets, length, fit;\n'
    f'"formality": one of {json.dumps(FORMALITY)}.'
)


def _clean(s, n: int) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s\-/&',.()]", "", str(s)))[:n].strip()


def parse(text: str) -> dict | None:
    """Strict reader for the model's JSON: unknown values are dropped, never guessed."""
    if not text:
        return None
    m = re.search(r"\{.*\}", text, re.S)
    if not m:
        return None
    try:
        d = json.loads(m.group(0))
    except ValueError:
        return None
    if not isinstance(d, dict):
        return None
    out = {}
    name = _clean(d.get("name", ""), 60)
    if name:
        out["name"] = name
    cat = str(d.get("category", "")).strip().lower()
    if cat in CATEGORIES:
        out["category"] = cat
    cols = d.get("colors") or []
    if isinstance(cols, str):
        cols = [cols]
    out["colors"] = [c for c in (_clean(c, 24).lower() for c in cols[:2]) if c]
    pat = str(d.get("pattern", "")).strip().lower()
    if pat in PATTERNS:
        out["pattern"] = pat
    for k, n in (("type", 40), ("material", 30), ("details", 140)):
        v = _clean(d.get(k, ""), n)
        if v:
            out[k] = v
    f = str(d.get("formality", "")).strip().lower()
    if f in FORMALITY:
        out["formality"] = f
    return out


def item_mask(img: Image.Image) -> tuple[np.ndarray, str]:
    m = gpu.segment(img)
    if m is not None:
        return m, "birefnet (PC GPU)"
    return np.asarray(cutout.mask(models.get("birefnet", cutout.build), img)), "birefnet (Mac)"


def isolate(img: Image.Image, mask: np.ndarray) -> Image.Image:
    """The largest item on plain white, cropped with a margin: what the describer sees."""
    b = (mask > 128).astype(np.uint8)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(b, 8)
    if n > 1:
        k = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
        b = (lab == k).astype(np.uint8)
    ys, xs = np.where(b)
    if len(ys) == 0:
        return img
    alpha = Image.fromarray(np.where(b, mask, 0).astype(np.uint8))
    white = Image.new("RGB", img.size, (255, 255, 255))
    white.paste(img, (0, 0), alpha)
    pad = int(0.06 * max(np.ptp(xs), np.ptp(ys)))
    return white.crop((max(0, xs.min() - pad), max(0, ys.min() - pad), min(img.width, xs.max() + pad),
                       min(img.height, ys.max() + pad)))


def measured_colours(img: Image.Image, mask: np.ndarray, k: int = 3) -> list[dict]:
    """Main colours of the item's own pixels: hex, share of the item, nearest simple name."""
    a = np.asarray(img.convert("RGB"))
    px = a[mask > 160].astype(np.float32)
    if len(px) < 200:
        return []
    rng = np.random.default_rng(0)
    px = px[rng.choice(len(px), size=min(len(px), 8000), replace=False)]
    lab = cv2.cvtColor(px.reshape(-1, 1, 3).astype(np.uint8), cv2.COLOR_RGB2LAB).reshape(-1, 3).astype(np.float32)
    _, labels, centers = cv2.kmeans(lab, k, None, (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 30, 0.5), 3,
                                    cv2.KMEANS_PP_CENTERS)
    out = []
    for i in np.argsort(-np.bincount(labels.ravel(), minlength=k)):
        share = float((labels.ravel() == i).mean())
        if share < 0.12:
            continue
        rgb = cv2.cvtColor(centers[i].reshape(1, 1, 3).astype(np.uint8), cv2.COLOR_LAB2RGB).reshape(3)
        out.append({"hex": "#%02x%02x%02x" % tuple(int(v) for v in rgb), "share": round(share, 2),
                    "name": garment.name_color(tuple(int(v) for v in rgb))})
    return out


def analyze(img: Image.Image) -> dict:
    img = img.convert("RGB")
    img.thumbnail((2048, 2048), Image.LANCZOS)
    mask, seg_src = item_mask(img)
    measured = measured_colours(img, mask)
    item = isolate(img, mask)
    d = parse(gpu.describe(item, PROMPT))
    attrs = {"segmentation": seg_src}
    if measured:
        attrs["color_hex"] = measured[0]["hex"]
        attrs["measured_colors"] = ", ".join(f"{c['hex']} {int(c['share'] * 100)}%" for c in measured)
    if d:
        for k in ("name", "type", "material", "details", "formality"):
            if k in d:
                attrs[k] = d[k]
        attrs["source"] = "qwen3-vl-2b-instruct (PC GPU)"
        colors = d.get("colors") or [c["name"] for c in measured[:2]]
        conf = 0.85 if "category" in d else 0.6
        return {"name": d.get("name"), "category": d.get("category"), "colors": colors,
                "pattern": d.get("pattern"), "attributes": attrs, "confidence": conf}
    # PC offline or unreadable answer: heuristics, clearly marked
    h = garment.analyze_image(item)
    attrs["source"] = "local heuristics (PC offline)"
    return {"name": None, "category": h.get("category"), "colors": [c["name"] for c in measured[:2]] or h.get("colors", []),
            "pattern": h.get("pattern"), "attributes": attrs, "confidence": 0.35}
