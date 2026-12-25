"""Person photo preparation (before generation) and identity restore (after). Runs on this machine.

frame(): fix exposure/noise, pick the right person, cut them out (BiRefNet, MIT) and place them on a plain studio
backdrop so the generator edits clothes instead of redrawing the scene. The same layout is also built at UP x
resolution straight from the original photo, so the real face can be restored at full detail afterwards.
assess(): lists photo problems with advice; rendering still goes ahead whenever a person is found.
"""
from __future__ import annotations
import base64
import io
import os

import cv2
import numpy as np
from PIL import Image, ImageFilter

from . import cutout, models

W, H = int(os.environ.get("TRYON_W", 768)), int(os.environ.get("TRYON_H", 1152))   # generation size (2:3, /16); 832x1248 measured same quality, 20% slower
UP = 2                      # final images are UP x the generation size
MAX_SIDE = 3000             # larger inputs are reduced first (speed; no visible loss at UP x 832 wide)
STAGE = (0xEC, 0xE7, 0xDF)   # the app's one studio colour #ECE7DF: every person image sits on it, flat
YUNET = os.environ.get("YUNET_ONNX", os.path.join(os.path.dirname(__file__), "..", "weights", "yunet",
                                                  "face_detection_yunet_2023mar.onnx"))

ADVICE = {
    "no_person": "No person found. Take a photo of yourself standing, facing the camera.",
    "no_face": "Your face was not found, so it cannot be kept exactly. Face the camera with your face uncovered.",
    "small_face": "You are far from the camera, so your face has little detail. Stand closer (head to shoes still in frame).",
    "dark": "The photo is dark. It was brightened automatically, but daylight or a bright room gives a truer result.",
    "blurry": "The photo is blurry. Hold the phone still or use the timer.",
    "multiple_people": "More than one person is in the photo; the most prominent one was used. A solo photo is best.",
    "feet_cut": "Your feet are not in the photo, so shoes cannot be shown. Include your whole body.",
    "head_cut": "The top of your head is cut off. Leave some space above your head.",
    "low_resolution": "The photo is small. Use the original photo from your camera, not a screenshot.",
}


def _mask(img: Image.Image) -> np.ndarray:
    from . import gpu
    g = gpu.segment(img)                 # PC GPU when available
    if g is not None:
        return g
    m = models.get("birefnet", cutout.build)
    return np.asarray(cutout.mask(m, img))


def detect_faces(img: Image.Image, min_score: float = 0.7) -> list[tuple[float, float, float, float, float]]:
    """Faces as (x, y, w, h, score) with YuNet (MIT, OpenCV zoo)."""
    if not os.path.exists(YUNET):
        return []
    a = cv2.cvtColor(np.asarray(img.convert("RGB")), cv2.COLOR_RGB2BGR)
    s = min(1.0, 1600 / max(a.shape[:2]))       # YuNet is fastest and most reliable at moderate sizes
    if s < 1:
        a = cv2.resize(a, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    det = cv2.FaceDetectorYN.create(YUNET, "", (a.shape[1], a.shape[0]), min_score)
    _, faces = det.detect(a)
    if faces is None:
        return []
    return [tuple(float(v) / s for v in f[:4]) + (float(f[-1]),) for f in faces]


def detect_face(img: Image.Image):
    f = detect_faces(img)
    return tuple(max(f, key=lambda r: r[2] * r[3])[:4]) if f else None


def enhance(img: Image.Image, face=None) -> tuple[Image.Image, list[str]]:
    """Gentle automatic fixes for poor photos: exposure (face-weighted), colour cast and noise."""
    notes = []
    a = np.asarray(img.convert("RGB"))
    lab = cv2.cvtColor(a, cv2.COLOR_RGB2LAB).astype(np.float32)
    L = lab[..., 0] / 255.0
    if face is not None:
        x, y, w, h = (int(v) for v in face[:4])
        region = L[max(0, y):y + h, max(0, x):x + w]
        level = float(np.median(region)) if region.size else float(np.median(L))
    else:
        level = float(np.median(L))
    if level < 0.40:                                  # dark: lift mid-tones toward a natural skin level
        hi = float(np.percentile(L, 99.5))
        if hi < 0.85:                                 # underexposed overall: stretch first
            L = np.clip(L / max(hi, 0.05) * 0.92, 0, 1)
            level = min(1.0, level / max(hi, 0.05) * 0.92)
        g = float(np.clip(np.log(0.45) / np.log(max(level, 0.02)), 0.3, 1.0))
        L = np.clip(L, 1e-4, 1) ** g
        boost = float(np.clip((0.45 / max(level, 0.02)) ** 0.5, 1.0, 1.7))   # brighter light also means more colour
        lab[..., 1:] = 128 + (lab[..., 1:] - 128) * boost
        notes.append("dark")
    if notes:   # local contrast only for dark photos: on normal photos it makes faces look over-processed
        clahe = cv2.createCLAHE(clipLimit=1.2, tileGridSize=(8, 8))
        L = clahe.apply((L * 255).astype(np.uint8)).astype(np.float32) / 255.0
    lab[..., 0] = L * 255.0
    # colour cast: pull a/b means halfway to neutral when the whole frame leans strongly one way
    for c in (1, 2):
        mean = lab[..., c].mean() - 128
        if abs(mean) > 6:
            lab[..., c] -= 0.5 * mean
    out = cv2.cvtColor(np.clip(lab, 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB)
    if "dark" in notes:                               # brightening amplifies sensor noise
        h = 4 if level > 0.25 else 7
        out = cv2.fastNlMeansDenoisingColored(out, None, h, h, 7, 21)
    return Image.fromarray(out), notes


def blur_score(img: Image.Image, face) -> float | None:
    if face is None:
        return None
    x, y, w, h = (int(v) for v in face[:4])
    g = cv2.cvtColor(np.asarray(img.convert("RGB"))[max(0, y):y + h, max(0, x):x + w], cv2.COLOR_RGB2GRAY)
    if g.size == 0:
        return None
    g = cv2.resize(g, (128, 128))
    return float(cv2.Laplacian(g, cv2.CV_64F).var())


def _choose_person(mask: np.ndarray, faces) -> tuple[np.ndarray, tuple | None, bool]:
    """Keep only the most prominent person: the silhouette that holds the largest face."""
    binm = (mask > 128).astype(np.uint8)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(binm, 8)
    if n <= 1:
        return mask, None, False
    face = max(faces, key=lambda f: f[2] * f[3]) if faces else None
    if face is not None:
        cx, cy = int(face[0] + face[2] / 2), int(face[1] + face[3] / 2)
        cy, cx = min(cy, mask.shape[0] - 1), min(cx, mask.shape[1] - 1)
        keep = lab[cy, cx] or 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    else:
        keep = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    big = [i for i in range(1, n) if stats[i, cv2.CC_STAT_AREA] > 0.15 * stats[keep, cv2.CC_STAT_AREA]]
    out = np.where(lab == keep, mask, 0).astype(np.float32)
    rivals = [f for f in faces if face is not None and f is not face and f[2] > 0.5 * face[2]]
    others = len(big) > 1 or bool(rivals)
    if face is not None:
        # people touching each other share one silhouette: cut it between the faces, in proportion to face size
        xs = np.arange(mask.shape[1], dtype=np.float32)
        me = face[0] + face[2] / 2
        for r in rivals:
            other = r[0] + r[2] / 2
            cut = me + (other - me) * face[2] / (face[2] + r[2])
            side = 1.0 if other > me else -1.0
            out *= np.clip((cut - xs) * side / (0.15 * face[2]) + 0.5, 0, 1)[None, :]
        if rivals:          # the cut can leave slivers of the other person: keep only the part joined to the face
            n2, lab2 = cv2.connectedComponents((out > 128).astype(np.uint8), connectivity=8)
            k2 = lab2[min(int(face[1] + face[3] / 2), out.shape[0] - 1), min(int(me), out.shape[1] - 1)]
            if k2:
                out = np.where(lab2 == k2, out, 0)
    return out.astype(np.uint8), face, others


def backdrop(floor_y: int, w: int = W, h: int = H) -> Image.Image:
    """Flat #ECE7DF stage (no vignette, no floor gradient), matching the app. floor_y is kept for callers."""
    return Image.new("RGB", (w, h), STAGE)


def restage(im: Image.Image) -> Image.Image:
    """Put a generated image's person back on the exact stage colour: the image model drifts the background
    (greyer, a floor line, a vignette). Mask from BiRefNet (PC GPU, else the Mac)."""
    m = Image.fromarray(_mask(im)).convert("L")
    if m.size != im.size:
        m = m.resize(im.size, Image.BILINEAR)
    m = m.filter(ImageFilter.GaussianBlur(max(0.6, im.width / 1500)))
    return Image.composite(im.convert("RGB"), Image.new("RGB", im.size, STAGE), m)


def _place(photo: Image.Image, mask: np.ndarray, box, k: int, layout) -> tuple[Image.Image, np.ndarray]:
    x0, y0, x1, y1 = box
    s, left, top, floor_y = layout
    cw, ch = max(1, round((x1 - x0) * s * k)), max(1, round((y1 - y0) * s * k))
    crop = photo.crop(box).resize((cw, ch), Image.LANCZOS)
    cm = Image.fromarray(mask[y0:y1, x0:x1]).resize((cw, ch), Image.LANCZOS)
    bg = backdrop(floor_y * k, W * k, H * k)
    bg.paste(crop, (left * k, top * k), cm)
    full = Image.new("L", (W * k, H * k), 0)
    full.paste(cm, (left * k, top * k))
    return bg, np.asarray(full).copy()


def frame(person: Image.Image, framing: str = "studio") -> tuple[Image.Image, dict]:
    if framing != "studio":
        raise ValueError(f"unsupported framing {framing!r}")
    if max(person.size) > MAX_SIDE:
        person = person.copy()
        person.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
    issues = []
    faces = detect_faces(person)
    face0 = max(faces, key=lambda f: f[2] * f[3]) if faces else None
    photo, notes = enhance(person, face0)
    issues += notes
    if face0 is None:                                 # a brighter image may reveal the face
        faces = detect_faces(photo, 0.6)
    mask, face, multiple = _choose_person(_mask(photo), faces)
    if multiple:
        issues.append("multiple_people")
    ys, xs = np.where(mask > 128)
    if len(ys) < 1000:
        raise ValueError(ADVICE["no_person"])
    x0, x1, y0, y1 = int(xs.min()), int(xs.max()) + 1, int(ys.min()), int(ys.max()) + 1
    touches_bottom = y1 >= mask.shape[0] - max(3, mask.shape[0] // 100)
    # a silhouette that touches the bottom edge can still include the shoes: a whole body is about 10 face-box
    # heights tall (head to sole), cut at the shins about 7.3, so only call the feet cut when it is short
    body_in_faces = (y1 - y0) / face[3] if face is not None else None
    feet_cut = touches_bottom and (body_in_faces is None or body_in_faces < 7.7)   # measured: shoes in 8.1, shins 7.3
    if feet_cut:
        issues.append("feet_cut")
    if y0 <= max(2, mask.shape[0] // 200):
        issues.append("head_cut")
    if (y1 - y0) < 700:
        issues.append("low_resolution")
    if face is None:
        issues.append("no_face")
    elif face[2] < 60 or min(H * 0.88 / (y1 - y0), (W * 0.92) / (x1 - x0)) * UP > 1.6:
        issues.append("small_face")      # tiny in pixels, or much smaller than the final image needs
    b = blur_score(photo, face)
    if b is not None and b < 40:
        issues.append("blurry")
    # layout: full body standing on the floor, or (feet cut) the body running off the bottom edge
    top = int(H * 0.05)
    if feet_cut:
        s = min((H - top) / (y1 - y0), (W * 0.92) / (x1 - x0))
        floor_y = H * 2
    else:
        s = min(H * 0.88 / (y1 - y0), (W * 0.92) / (x1 - x0))
        floor_y = None
    cw, ch = round((x1 - x0) * s), round((y1 - y0) * s)
    left = (W - cw) // 2
    if floor_y is None:
        floor_y = int(top + ch - H * 0.10)
    layout = (s, left, top, floor_y)
    framed, m1 = _place(photo, mask, (x0, y0, x1, y1), 1, layout)
    hires, mk = _place(photo, mask, (x0, y0, x1, y1), UP, layout)
    f1 = None if face is None else ((face[0] - x0) * s + left, (face[1] - y0) * s + top, face[2] * s, face[3] * s)
    meta = {"box": (left, top, cw, ch), "scale": s, "mask": m1, "face": f1, "hires": hires, "hires_mask": mk,
            "face_px_in_photo": None if face is None else round(face[2]), "feet_visible": not feet_cut,
            # the photo's face has less detail than the final image needs: keep its shape, take texture from the model
            "face_soft": ("blurry" in issues) or ("dark" in issues and face is not None and _noisy(photo, face))
                         or (face is not None and s * UP > 1.6),   # face is much enlarged for the final image
            "quality": {"issues": issues, "advice": [ADVICE[i] for i in issues if i in ADVICE]}}
    return framed, meta


def _noisy(img: Image.Image, face) -> bool:
    x, y, w, h = (int(v) for v in face[:4])
    g = cv2.cvtColor(np.asarray(img.convert("RGB"))[max(0, y):y + h, max(0, x):x + w], cv2.COLOR_RGB2GRAY).astype(np.float32)
    if g.size == 0:
        return False
    return float(np.std(g - cv2.medianBlur(g.astype(np.uint8), 3).astype(np.float32))) > 6.0


def _zone(face, shape):
    x, y, w, h = face
    x0, x1 = int(max(0, x - 0.45 * w)), int(min(shape[1], x + 1.45 * w))
    y0, y1 = int(max(0, y - 0.9 * h)), int(min(shape[0], y + 1.25 * h))
    return x0, y0, x1, y1


def _align(framed: Image.Image, out: Image.Image, face):
    src = np.asarray(framed.convert("RGB"))
    dst = np.asarray(out.convert("RGB"))
    x0, y0, x1, y1 = _zone(face, src.shape)
    ya = int(min(y1, face[1] + 0.95 * face[3]))   # align on the head only: clothes below the chin change
    g_src = cv2.cvtColor(src[y0:ya, x0:x1], cv2.COLOR_RGB2GRAY).astype(np.float32)
    g_dst = cv2.cvtColor(dst[y0:ya, x0:x1], cv2.COLOR_RGB2GRAY).astype(np.float32)
    warp = np.eye(2, 3, dtype=np.float32)
    try:   # coarse start: the generator sometimes moves the head by more than ECC can find on its own
        win = cv2.createHanningWindow(g_src.shape[::-1], cv2.CV_32F)
        (dx, dy), resp = cv2.phaseCorrelate(g_src, g_dst, win)
        if resp > 0.05:
            warp[0, 2], warp[1, 2] = -dx, -dy     # ECC maps generated -> photo: the opposite of the measured move
    except cv2.error:
        pass
    cc, warp = cv2.findTransformECC(g_dst, g_src, warp, cv2.MOTION_AFFINE,
                                    (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 100, 1e-5), None, 5)
    T = np.array([[1, 0, x0], [0, 1, y0], [0, 0, 1]], np.float32)
    A = (T @ np.vstack([warp, [0, 0, 1]]) @ np.linalg.inv(T))[:2]
    return float(cc), warp, A


def _ok(cc, A, face):
    sx, sy = float(np.hypot(A[0, 0], A[1, 0])), float(np.hypot(A[0, 1], A[1, 1]))
    return cc >= 0.6 and 0.6 < sx < 1.6 and 0.6 < sy < 1.6 and abs(sx - sy) < 0.15


def _locate(framed, out, face):
    """Affine (generated -> photo) for the head. ECC first; if the generator moved or rescaled the head beyond
    that, find the face in the generated image, undo the move, and refine with ECC again."""
    try:
        cc, _, A = _align(framed, out, face)
        if _ok(cc, A, face):
            return cc, A
    except cv2.error:
        pass
    cx, cy = face[0] + face[2] / 2, face[1] + face[3] / 2
    cands = [f for f in detect_faces(out, 0.6) if 0.6 < f[2] / face[2] < 1.6]
    if not cands:
        return None
    g = min(cands, key=lambda f: np.hypot(f[0] + f[2] / 2 - cx, f[1] + f[3] / 2 - cy))
    a = face[2] / g[2]                                     # generated -> photo similarity from the two face boxes
    S = np.array([[a, 0, cx - a * (g[0] + g[2] / 2)], [0, a, cy - a * (g[1] + g[3] / 2)]], np.float32)
    moved = Image.fromarray(cv2.warpAffine(np.asarray(out.convert("RGB")), S, out.size, flags=cv2.INTER_LINEAR,
                                           borderMode=cv2.BORDER_REPLICATE))
    try:
        cc, _, A2 = _align(framed, moved, face)
    except cv2.error:
        return None
    A = (np.vstack([A2, [0, 0, 1]]) @ np.vstack([S, [0, 0, 1]]))[:2].astype(np.float32)
    return (cc, A) if _ok(cc, A, face) else None


def upscale(out: Image.Image, k: int = UP) -> Image.Image:
    big = out.resize((out.width * k, out.height * k), Image.LANCZOS)
    return big.filter(ImageFilter.UnsharpMask(radius=1.6, percent=60, threshold=2))


def restore_identity(framed: Image.Image, meta: dict, out: Image.Image) -> tuple[Image.Image, dict]:
    """Return the final (UP x) image with the real head (face, beard, hair) from the photo.

    Works because the edit keeps the pose: the head is aligned (ECC affine at generation size, applied at UP x),
    colour-matched to the new lighting (LAB mean/std on the face) and blended with a feathered mask that stops at
    the chin, so new collars stay. The face pixels come from the original photo, not from the generator."""
    k = UP if meta.get("hires") is not None else 1
    final = upscale(out, k) if k > 1 else out
    face = meta.get("face")
    if face is None or out.size != framed.size:
        return final, {"restored": False, "reason": "no face found" if face is None else "size mismatch"}
    if (meta.get("face_px_in_photo") or 999) < 28:
        return final, {"restored": False, "reason": "face too small in the photo"}
    found = _locate(framed, out, face)
    if found is None:
        return final, {"restored": False, "reason": "head could not be aligned (pose changed)"}
    cc, A = found
    c = np.array([face[0] + face[2] / 2, face[1] + face[3] / 2, 1.0])
    shift = float(np.hypot(*(cv2.invertAffineTransform(A) @ c - c[:2])))
    Ak = A.copy()
    Ak[:, 2] *= k                                         # same affine, at UP x
    A_inv = cv2.invertAffineTransform(Ak)
    src_img = meta["hires"] if k > 1 else framed
    src_mask = meta["hires_mask"] if k > 1 else meta["mask"]
    dst = np.asarray(final.convert("RGB")).astype(np.float32)
    hgt, wid = dst.shape[:2]
    src_w = cv2.warpAffine(np.asarray(src_img.convert("RGB")).astype(np.float32), A_inv, (wid, hgt),
                           flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT)
    m_w = cv2.warpAffine(src_mask.astype(np.float32) / 255.0, A_inv, (wid, hgt), flags=cv2.INTER_LINEAR)
    # the face box where the head is in the generated image (it may have moved or been rescaled)
    inv1 = cv2.invertAffineTransform(A)
    cxd, cyd = inv1 @ c
    sc = float(np.hypot(inv1[0, 0], inv1[1, 0]))
    fw, fh = face[2] * sc * k, face[3] * sc * k
    fx, fy = cxd * k - fw / 2, cyd * k - fh / 2
    zx0, zy0, zx1, zy1 = _zone((fx, fy, fw, fh), dst.shape)
    mask = np.zeros((hgt, wid), np.float32)
    mask[zy0:zy1, zx0:zx1] = m_w[zy0:zy1, zx0:zx1]
    # only a soft oval around the head: a rectangle also carried hood and collar edges from the photo, which showed
    # as a grey block at the neck once the clothes changed (2026-12-23)
    head = np.zeros((hgt, wid), np.float32)
    cv2.ellipse(head, (int(fx + fw / 2), int(fy + fh * 0.42)), (int(fw * 0.66), int(fh * 0.80)), 0, 0, 360, 1.0, -1)
    mask *= cv2.GaussianBlur(head, (0, 0), max(1.0, 0.07 * fw))
    yy = np.arange(hgt, dtype=np.float32)[:, None]
    chin, fade = fy + 1.02 * fh, 0.12 * fh
    mask *= np.clip((chin - yy) / fade, 0, 1)
    # trim the outline: it carries the old background (e.g. a night sky) as a dark rim around the hair
    mask = cv2.erode(mask, np.ones((3, 3), np.uint8), iterations=max(2 * k, int(0.03 * fw)))
    mask = cv2.GaussianBlur(mask, (0, 0), 3 * k)
    core = np.zeros((hgt, wid), np.uint8)
    cv2.ellipse(core, (int(fx + fw / 2), int(fy + fh / 2)), (int(fw * 0.35), int(fh * 0.42)), 0, 0, 360, 1, -1)
    lab_s = cv2.cvtColor(np.clip(src_w, 0, 255).astype(np.uint8), cv2.COLOR_RGB2LAB).astype(np.float32)
    lab_d = cv2.cvtColor(dst.astype(np.uint8), cv2.COLOR_RGB2LAB).astype(np.float32)
    sel = core.astype(bool)
    ms, ss = lab_s[sel].mean(0), lab_s[sel].std(0) + 1e-3
    md, sd = lab_d[sel].mean(0), lab_d[sel].std(0) + 1e-3
    # gentle match to the new light: a full transfer (gain up to 1.4, the whole mean shift) made faces harsh and dark
    gain = np.clip(sd / ss, 0.9, 1.1)
    lab_t = (lab_s - ms) * gain + ms + 0.6 * (md - ms)
    src_t = cv2.cvtColor(np.clip(lab_t, 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB).astype(np.float32)
    mode = "full"
    if meta.get("face_soft"):
        # blurry or noisy photo: real face shape, tone and features (low frequencies) + the generator's fine texture
        sig = 0.012 * fw
        src_t = cv2.GaussianBlur(src_t, (0, 0), sig) + (dst - cv2.GaussianBlur(dst, (0, 0), sig))
        mode = "structure"
    res = dst * (1 - mask[..., None]) + src_t * mask[..., None]
    info = {"restored": True, "mode": mode, "align_cc": round(cc, 3), "shift_px": round(shift, 1), "scale": k}
    return Image.fromarray(np.clip(res, 0, 255).astype(np.uint8)), info


def natural_or_restored(framed: Image.Image, meta: dict, out: Image.Image, eyewear: bool = False,
                        beard_possible: bool = False) -> tuple[Image.Image, dict]:
    """The generated face, kept whole when it is verifiably the same person with the same facial hair: the model drew
    it from a close-up of the face (face_reference), so it fits the new light and wears the outfit's glasses
    naturally. Pasting the photo's face is the fallback only; a pasted face cannot wear glasses, so with eyewear it is
    marked and ranked last. (A paste around generated glasses was tried and looked stitched, 2026-12-23.)"""
    from . import pose
    ref = meta.get("hires") if meta.get("hires") is not None else framed
    if out.size == framed.size:
        k = UP if meta.get("hires") is not None else 1
        whole = upscale(out, k) if k > 1 else out
    else:
        # drawn at another size (the studio photo, 1024x1536): brought to the layout of ref, the same 2:3 frame
        whole = out.resize(ref.size, Image.LANCZOS) if out.size != ref.size else out
        out = out.resize(framed.size, Image.LANCZOS)          # what restore_identity expects
    ident = pose.same_person(ref, whole)
    hair = pose.facial_hair_kept(ref, whole, beard_possible)
    if ident.get("same") is True and hair.get("ok") is True:
        return whole, {"restored": False, "natural": True, "identity_score": ident.get("score")}
    fixed, info = restore_identity(framed, meta, out)
    return fixed, {**info, "natural_rejected": {"identity": ident.get("score"), "facial_hair": hair.get("ok")},
                   **({"glasses_lost": True} if eyewear and info.get("restored") else {})}


def face_reference(meta: dict, framed: Image.Image, side: int = 512) -> Image.Image | None:
    """A sharp close-up of the face (from the full-size photo) for the generator to copy the face from."""
    face = meta.get("face")
    if face is None:
        return None
    x, y, w, h = face
    k = UP if meta.get("hires") is not None else 1
    src = meta["hires"] if k > 1 else framed
    cx, cy, r = (x + w / 2) * k, (y + h * 0.45) * k, max(w, h) * 0.95 * k
    box = (int(max(0, cx - r)), int(max(0, cy - r)), int(min(src.width, cx + r)), int(min(src.height, cy + r)))
    crop = src.crop(box).convert("RGB")
    if min(crop.size) < 48:
        return None
    crop.thumbnail((side, side), Image.LANCZOS)
    return crop


def face_crop(img: Image.Image, face, side: int = 512) -> Image.Image | None:
    """The close-up face_reference makes, from any photo and face box (x, y, w, h)."""
    x, y, w, h = face[:4]
    cx, cy, r = x + w / 2, y + h * 0.45, max(w, h) * 0.95
    crop = img.crop((int(max(0, cx - r)), int(max(0, cy - r)), int(min(img.width, cx + r)), int(min(img.height, cy + r))))
    if min(crop.size) < 48:
        return None
    crop = crop.convert("RGB")
    crop.thumbnail((side, side), Image.LANCZOS)
    return crop


def best_faces(images: list[Image.Image], k: int = 2) -> list[Image.Image]:
    """The clearest front-on face close-ups among the person's photos (big and sharp first). One dark 512 px night
    photo gave a studio face that matched that photo (0.52) but not his three other photos (0.24-0.38), while his
    real photos match each other at 0.54-0.66 (2026-12-25). Only front-on faces with both cheeks in view: given his
    mirror selfies (head turned, phone over the face), FLUX copied the selfie, phone and all."""
    from . import pose
    ranked = []
    for im in images:
        face = detect_face(im)
        reading = pose._chin_reading(im) if face is not None else None
        if face is None or not (reading and reading[1]):
            continue
        crop = face_crop(im, face)
        if crop is None:
            continue
        sharp = blur_score(im, face) or 0.0
        ranked.append((min(face[2], face[3], 200.0) * (1.0 if sharp >= 40 else 0.7), crop))
    ranked.sort(key=lambda t: -t[0])
    return [c for _, c in ranked[:k]]


def restore_identity_all(framed: Image.Image, meta: dict, images: list[dict], image_format: str = "png",
                         max_side: int = 0, stage: bool = True, eyewear: bool = False) -> list[dict]:
    """Worker images (JPEG or PNG in "png_b64") -> face restored, encoded as asked (image_b64 + mime)."""
    out = []
    for it in images:
        im = Image.open(io.BytesIO(base64.b64decode(it["png_b64"]))).convert("RGB")
        fixed, info = natural_or_restored(framed, meta, im, eyewear)
        if stage:
            fixed = restage(fixed)
        if max_side and max(fixed.size) > max_side:
            fixed.thumbnail((max_side, max_side), Image.LANCZOS)
        b64, mime = encode(fixed, image_format)
        rec = {k: v for k, v in it.items() if k != "png_b64"}
        rec.update({"image_b64": b64, "mime": mime, "identity": info, "width": fixed.width, "height": fixed.height})
        if image_format == "png":
            rec["png_b64"] = b64   # older clients read png_b64
        out.append(rec)
    return out


def encode(im: Image.Image, image_format: str = "png") -> tuple[str, str]:
    buf = io.BytesIO()
    if image_format == "jpeg":
        im.save(buf, "JPEG", quality=90, optimize=True, progressive=True)
    elif image_format == "webp":
        im.save(buf, "WEBP", quality=88, method=4)
    else:
        im.save(buf, "PNG", optimize=False, compress_level=3)
    return base64.b64encode(buf.getvalue()).decode(), f"image/{image_format}"


def b64png(im: Image.Image) -> str:
    buf = io.BytesIO()
    im.save(buf, "PNG", optimize=False, compress_level=3)
    return base64.b64encode(buf.getvalue()).decode()
