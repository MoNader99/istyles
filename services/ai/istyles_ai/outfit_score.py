"""Local, image-only check that ranks generated outfit images by garment colour fidelity. Nothing leaves this machine.

Each garment's true colour is the median LAB colour of its product photo (background removed by border colour).
In the generated image, because the edit keeps the pose, each slot sits in a known part of the original silhouette.
The score is the mean colour distance (CIE76 delta E) over garments: lower is better.
"""
from __future__ import annotations

import cv2
import numpy as np
from PIL import Image

# (y0, y1) as a fraction of the person's height, and which part of the width is used
REGIONS = {
    "bottom": ((0.56, 0.86), "full"),
    "shoes": ((0.955, 0.995), "full"),
    "outer": ((0.22, 0.42), "sides"),
    "mid": ((0.22, 0.40), "centre"),
    "base": ((0.20, 0.36), "centre"),
    "full": ((0.25, 0.70), "full"),
}


# shoes are small and often multi-coloured, trousers are large and colour errors there are the most visible
WEIGHT = {"bottom": 1.5, "shoes": 0.3}


def scorable_slots(items) -> list[str | None]:
    """Inner layers are only visible down the chest when the outer layer is worn open."""
    outer_open = all(it.wear in ("open", "half-zip") for it in items if it.slot == "outer")
    return [None if it.slot in ("base", "mid") and not outer_open else it.slot for it in items]


def _lab(rgb: np.ndarray) -> np.ndarray:
    return cv2.cvtColor(rgb.astype(np.uint8).reshape(-1, 1, 3), cv2.COLOR_RGB2LAB).reshape(-1, 3).astype(np.float32) \
        * np.array([100 / 255, 1, 1], np.float32) - np.array([0, 128, 128], np.float32)


def garment_colour(img: Image.Image) -> np.ndarray | None:
    a = np.asarray(img.convert("RGB").resize((256, 256))).astype(np.float32)
    border = np.concatenate([a[:4].reshape(-1, 3), a[-4:].reshape(-1, 3), a[:, :4].reshape(-1, 3), a[:, -4:].reshape(-1, 3)])
    bg = np.median(border, 0)
    fg = np.linalg.norm(a - bg, axis=2) > 30
    fg = cv2.erode(fg.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool)
    if fg.sum() < 500:
        return None
    return np.median(_lab(a[fg]), 0)


def region_colour(out: Image.Image, meta: dict, slot: str) -> np.ndarray | None:
    if slot not in REGIONS:
        return None
    (fy0, fy1), part = REGIONS[slot]
    left, top, cw, ch = meta["box"]
    a = np.asarray(out.convert("RGB")).astype(np.float32)
    m = meta["mask"] > 128
    y0, y1 = int(top + fy0 * ch), int(top + fy1 * ch)
    sel = np.zeros_like(m)
    sel[y0:y1] = m[y0:y1]
    if part != "full":
        xs = np.where(sel.any(0))[0]
        if len(xs) == 0:
            return None
        xa, xb = xs.min(), xs.max()
        w = xb - xa
        keep = np.zeros(sel.shape[1], bool)
        if part == "centre":
            keep[int(xa + 0.42 * w):int(xa + 0.58 * w)] = True
        else:
            keep[int(xa + 0.08 * w):int(xa + 0.26 * w)] = True
            keep[int(xb - 0.26 * w):int(xb - 0.08 * w)] = True
        sel &= keep[None, :]
    sel = cv2.erode(sel.astype(np.uint8), np.ones((7, 7), np.uint8)).astype(bool)
    if sel.sum() < 200:
        return None
    return np.median(_lab(a[sel]), 0)


def score(out: Image.Image, meta: dict, slots: list[str], garments: list[Image.Image]) -> dict:
    per = []
    for slot, g in zip(slots, garments):
        if slot is None:
            continue
        want, got = garment_colour(g), region_colour(out, meta, slot)
        if want is None or got is None:
            continue
        per.append({"slot": slot, "delta_e": round(float(np.linalg.norm(want - got)), 1)})
    w = [WEIGHT.get(p["slot"], 1.0) for p in per]
    mean = float(np.average([p["delta_e"] for p in per], weights=w)) if per else None
    return {"colour_delta_e": None if mean is None else round(mean, 1), "per_garment": per}
