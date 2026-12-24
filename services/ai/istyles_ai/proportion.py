"""Undo a phone camera's foreshortening before the studio photo is drawn (lab-tested 2026-12-24, services/ai/lab). A phone held at chest height (or a mirror
selfie) makes the legs look short: legs/torso (hip joints to ankles over shoulders to hip joints) measured 1.2-1.4 on
phone photos, against about 1.55-1.7 for a standing adult. The image model copies what image 1 shows, so the part of
the photo below the hip line is stretched back (never above it: the face and torso stay untouched), with a smooth
ramp around the hips. Children: their legs are shorter, so a lower target."""
from __future__ import annotations

import numpy as np
from PIL import Image

# hip-joint height over standing height (silhouette top to soles) asked of image 1. A standing adult measures about
# 0.52; the model's own results come out ~0.02-0.03 shorter than their image 1, so image 1 is set a little longer.
TARGET = {"adult": 0.55, "child": 0.50}
MAX_STRETCH = 1.4


def legs_torso(img: Image.Image):
    from . import pose as P
    lm = P.landmarks(img)
    if not lm:
        return None
    a = lm[0]
    vis = lambda i: a[i, 2] > 0.5 and 0 <= a[i, 1] < img.height   # noqa: E731
    if not all(vis(i) for i in (P.L_SH, P.R_SH, P.L_HIP, P.R_HIP)) or not (vis(P.L_AN) or vis(P.R_AN)):
        return None
    sh = (a[P.L_SH, 1] + a[P.R_SH, 1]) / 2
    hip = (a[P.L_HIP, 1] + a[P.R_HIP, 1]) / 2
    an = max(a[i, 1] for i in (P.L_AN, P.R_AN) if vis(i))
    if hip - sh < 20 or an - hip < 20:
        return None
    return {"shoulder_y": float(sh), "hip_y": float(hip), "ankle_y": float(an), "ratio": float((an - hip) / (hip - sh))}


def measure(img: Image.Image):
    from . import person_prep
    m = legs_torso(img)
    if m is None:
        return None
    mask = person_prep._mask(img)
    ys = np.where(mask.max(axis=1) > 128)[0]
    if len(ys) < 50:
        return None
    top, sole = float(ys.min()), float(ys.max())
    if not top < m["hip_y"] < sole:
        return None
    return {**m, "top": top, "sole": sole, "hip_frac": (sole - m["hip_y"]) / (sole - top)}


def correct(img: Image.Image, child: bool = False) -> tuple[Image.Image, dict]:
    """The photo with the legs stretched to a natural length, or the photo itself when no correction is needed."""
    import cv2
    m = measure(img)
    if m is None:
        return img, {"stretched": 1.0, "why": "no full body"}
    t = TARGET["child" if child else "adult"]
    legs, upper = m["sole"] - m["hip_y"], m["hip_y"] - m["top"]
    f = min(MAX_STRETCH, t * upper / (legs * (1 - t)))
    if f <= 1.02:
        return img, {"stretched": 1.0, "hip_frac": round(m["hip_frac"], 3)}
    a = np.asarray(img.convert("RGB"))
    h, w = a.shape[:2]
    hip = m["hip_y"]
    ramp = 0.25 * (m["hip_y"] - m["shoulder_y"])              # the stretch fades in over a quarter torso above the hips
    new_h = int(round(hip + (h - hip) * f + ramp * (f - 1) * 0.5))
    # output row y -> source row: identity above hip-ramp, then the scale grows smoothly from 1 to f
    y = np.arange(new_h, dtype=np.float64)
    y0 = hip - ramp
    src = y.copy()
    # inverse of the forward map: forward(s) = s for s<y0; s + (f-1)*(s-y0)^2/(2*ramp) in the ramp; linear with slope f after
    in_ramp_end = y0 + ramp + (f - 1) * ramp / 2                # forward(hip)
    r = (y > y0) & (y <= in_ramp_end)
    # solve s + k (s-y0)^2 = y for s in the ramp, k = (f-1)/(2 ramp)
    k = (f - 1) / (2 * ramp)
    t = y[r] - y0
    src[r] = y0 + (-1 + np.sqrt(1 + 4 * k * t)) / (2 * k)
    after = y > in_ramp_end
    src[after] = hip + (y[after] - in_ramp_end) / f
    map_y = np.repeat(src[:, None], w, axis=1).astype(np.float32)
    map_x = np.repeat(np.arange(w, dtype=np.float32)[None, :], new_h, axis=0)
    out = cv2.remap(a, map_x, map_y, interpolation=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    return Image.fromarray(out), {"stretched": round(f, 3), "hip_frac": round(m["hip_frac"], 3)}
