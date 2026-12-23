"""Local garment photo check (no GPU, nothing leaves this machine): is this photo good enough for a product shot?"""
from __future__ import annotations

import cv2
import numpy as np
from PIL import Image

from . import cutout, models

ADVICE = {
    "no_item": "No clothing item found. Place the item on a plain background and fill most of the frame.",
    "cut_off": "Part of the item is outside the photo. Step back so the whole item fits with a small margin.",
    "multiple_items": "More than one item is in the photo. Photograph one item at a time.",
    "too_small": "The item is small in the photo. Move closer so it fills most of the frame.",
    "dark": "The photo is dark. Use daylight or a bright room, without flash.",
    "blurry": "The photo is blurry. Hold the phone still and tap to focus on the item.",
    "busy_background": "The background is busy. Lay the item on a plain bed, floor or door.",
    "low_resolution": "The photo is small. Use the original camera photo, not a screenshot.",
}
BLOCKING = {"no_item"}   # everything else is a "retake for a better result" warning: generation copes


def check(img: Image.Image, mask_fn=None) -> dict:
    img = img.convert("RGB")
    if max(img.size) > 2048:   # same working size as garment_ai.prepare: shares its cached GPU mask
        img = img.copy()
        img.thumbnail((2048, 2048), Image.LANCZOS)
    m = mask_fn(img) if mask_fn else np.asarray(cutout.mask(models.get("birefnet", cutout.build), img))
    m = (np.asarray(m) > 128).astype(np.uint8)
    h, w = m.shape
    issues = []
    n, lab, stats, _ = cv2.connectedComponentsWithStats(m, 8)
    areas = stats[1:, cv2.CC_STAT_AREA] if n > 1 else np.array([])
    if areas.size == 0 or areas.max() < 0.02 * h * w:
        issues.append("no_item")
        return _result(issues)
    big = int(np.argmax(areas)) + 1
    if int((areas > 0.25 * areas.max()).sum()) > 1:
        issues.append("multiple_items")
    item = lab == big
    edge = max(2, min(h, w) // 150)
    if item[:edge].any() or item[-edge:].any() or item[:, :edge].any() or item[:, -edge:].any():
        issues.append("cut_off")
    if item.sum() < 0.12 * h * w:
        issues.append("too_small")
    a = np.asarray(img)
    gray = cv2.cvtColor(a, cv2.COLOR_RGB2GRAY)
    if float(np.median(gray[item])) < 55 and float(np.median(gray)) < 70:
        issues.append("dark")
    ys, xs = np.where(item)
    crop = gray[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    if crop.size and cv2.Laplacian(cv2.resize(crop, (256, 256)), cv2.CV_64F).var() < 25:
        issues.append("blurry")
    bg = gray[(m == 0)]
    if bg.size > 0.1 * h * w:
        edges = cv2.Canny(gray, 60, 160)
        if float((edges[m == 0] > 0).mean()) > 0.08:
            issues.append("busy_background")
    if max(h, w) < 700:
        issues.append("low_resolution")
    return _result(issues)


def _result(issues):
    return {"usable": not (BLOCKING & set(issues)), "reasons": issues, "retake_advice": [ADVICE[i] for i in issues]}
