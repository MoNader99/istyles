"""Person photo preparation (before generation) and identity restore (after). Runs on this machine.

frame(): cut the person out (BiRefNet, MIT) and place them, unscaled in shape, on a plain studio backdrop so the
generator edits clothes instead of redrawing the scene. Geometry is recorded in meta for the restore step.
"""
from __future__ import annotations
import base64
import io
import os

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from . import cutout, models

W, H = 832, 1248
WALL_TOP, WALL_BOTTOM, FLOOR = (234, 231, 226), (224, 220, 214), (206, 201, 194)


def _mask(img: Image.Image) -> Image.Image:
    m = models.get("birefnet", cutout.build)
    return cutout.mask(m, img)


def backdrop(floor_y: int) -> Image.Image:
    y = np.arange(H, dtype=np.float32)[:, None]
    t = np.clip(y / max(floor_y, 1), 0, 1)
    wall = np.array(WALL_TOP)[None, None] * (1 - t[..., None]) + np.array(WALL_BOTTOM)[None, None] * t[..., None]
    f = np.clip((y - floor_y) / 40.0, 0, 1)[..., None]
    arr = wall * (1 - f) + np.array(FLOOR)[None, None] * f
    arr = np.broadcast_to(arr, (H, W, 3)).astype(np.uint8)
    return Image.fromarray(arr).filter(ImageFilter.GaussianBlur(6))


def frame(person: Image.Image, framing: str = "studio") -> tuple[Image.Image, dict]:
    m = _mask(person)
    a = np.asarray(m) > 128
    ys, xs = np.where(a)
    if len(ys) < 1000:
        raise ValueError("no person found in the photo")
    x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
    crop = person.crop((x0, y0, x1 + 1, y1 + 1))
    cm = m.crop((x0, y0, x1 + 1, y1 + 1))
    target_h = int(H * 0.88)
    s = min(target_h / crop.height, (W * 0.92) / crop.width)
    cw, ch = max(1, round(crop.width * s)), max(1, round(crop.height * s))
    crop, cm = crop.resize((cw, ch), Image.LANCZOS), cm.resize((cw, ch), Image.LANCZOS)
    top = int(H * 0.05)
    left = (W - cw) // 2
    feet = top + ch
    if framing != "studio":
        raise ValueError(f"unsupported framing {framing!r}")
    bg = backdrop(int(feet - H * 0.10))
    bg.paste(crop, (left, top), cm)
    full = Image.new("L", (W, H), 0)
    full.paste(cm, (left, top))
    meta = {"box": (left, top, cw, ch), "scale": s, "mask": np.asarray(full).copy(), "face": detect_face(bg)}
    return bg, meta


YUNET = os.environ.get("YUNET_ONNX", os.path.join(os.path.dirname(__file__), "..", "weights", "yunet",
                                                  "face_detection_yunet_2023mar.onnx"))


def detect_face(img: Image.Image):
    """Largest face as (x, y, w, h) with YuNet (MIT, OpenCV zoo), or None."""
    if not os.path.exists(YUNET):
        return None
    a = cv2.cvtColor(np.asarray(img.convert("RGB")), cv2.COLOR_RGB2BGR)
    det = cv2.FaceDetectorYN.create(YUNET, "", (a.shape[1], a.shape[0]), 0.7)
    _, faces = det.detect(a)
    if faces is None or len(faces) == 0:
        return None
    f = max(faces, key=lambda r: r[2] * r[3])
    return tuple(float(v) for v in f[:4])


def _zone(face, shape):
    x, y, w, h = face
    x0, x1 = int(max(0, x - 0.45 * w)), int(min(shape[1], x + 1.45 * w))
    y0, y1 = int(max(0, y - 0.9 * h)), int(min(shape[0], y + 1.25 * h))
    return x0, y0, x1, y1


def restore_identity(framed: Image.Image, meta: dict, out: Image.Image) -> tuple[Image.Image, dict]:
    """Paste the real head (face, beard, hair) from the input back onto the generated image.

    Works because the edit keeps the pose: the head is aligned (ECC affine), colour-matched to the new lighting
    (LAB mean/std on the face), and blended with a feathered mask that stops at the chin, so new collars stay."""
    face = meta.get("face")
    if face is None or out.size != framed.size:
        return out, {"restored": False, "reason": "no face found" if face is None else "size mismatch"}
    src = np.asarray(framed.convert("RGB")).astype(np.float32)
    dst = np.asarray(out.convert("RGB")).astype(np.float32)
    x0, y0, x1, y1 = _zone(face, src.shape)
    ya = int(min(y1, face[1] + 0.95 * face[3]))   # align on the head only: clothes below the chin change
    g_src = cv2.cvtColor(src[y0:ya, x0:x1].astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32)
    g_dst = cv2.cvtColor(dst[y0:ya, x0:x1].astype(np.uint8), cv2.COLOR_RGB2GRAY).astype(np.float32)
    warp = np.eye(2, 3, dtype=np.float32)
    try:
        cc, warp = cv2.findTransformECC(g_dst, g_src, warp, cv2.MOTION_AFFINE,
                                        (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 100, 1e-5), None, 5)
    except cv2.error:
        return out, {"restored": False, "reason": "head could not be aligned (pose changed)"}
    shift = float(np.hypot(warp[0, 2], warp[1, 2]))
    if cc < 0.6 or shift > 0.25 * face[2] or abs(warp[0, 0] - 1) > 0.15 or abs(warp[1, 1] - 1) > 0.15:
        return out, {"restored": False, "reason": f"head moved too much (cc {cc:.2f}, shift {shift:.0f}px)"}
    # warp is defined on zone crops: convert to full-image coordinates
    T = np.array([[1, 0, x0], [0, 1, y0], [0, 0, 1]], np.float32)
    A = T @ np.vstack([warp, [0, 0, 1]]) @ np.linalg.inv(T)
    A_inv = cv2.invertAffineTransform(A[:2])
    hgt, wid = dst.shape[:2]
    src_w = cv2.warpAffine(src, A_inv, (wid, hgt), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
    m_w = cv2.warpAffine(meta["mask"].astype(np.float32) / 255.0, A_inv, (wid, hgt), flags=cv2.INTER_LINEAR)
    fx, fy, fw, fh = face
    # head mask: person silhouette inside the zone, fading out across the chin line
    mask = np.zeros((hgt, wid), np.float32)
    mask[y0:y1, x0:x1] = m_w[y0:y1, x0:x1]
    yy = np.arange(hgt, dtype=np.float32)[:, None]
    chin, fade = fy + 1.02 * fh, 0.12 * fh
    mask *= np.clip((chin - yy) / fade, 0, 1)
    mask = cv2.erode(mask, np.ones((3, 3), np.uint8), iterations=2)
    mask = cv2.GaussianBlur(mask, (0, 0), 3)
    # colour match the real head to the generated lighting (face core only)
    core = np.zeros((hgt, wid), np.uint8)
    cv2.ellipse(core, (int(fx + fw / 2), int(fy + fh / 2)), (int(fw * 0.35), int(fh * 0.42)), 0, 0, 360, 1, -1)
    lab_s = cv2.cvtColor(src_w.astype(np.uint8), cv2.COLOR_RGB2LAB).astype(np.float32)
    lab_d = cv2.cvtColor(dst.astype(np.uint8), cv2.COLOR_RGB2LAB).astype(np.float32)
    sel = core.astype(bool)
    ms, ss = lab_s[sel].mean(0), lab_s[sel].std(0) + 1e-3
    md, sd = lab_d[sel].mean(0), lab_d[sel].std(0) + 1e-3
    gain = np.clip(sd / ss, 0.7, 1.4)
    lab_t = (lab_s - ms) * gain + md
    src_t = cv2.cvtColor(np.clip(lab_t, 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB).astype(np.float32)
    src_t = np.clip(src_t * 1.4 - cv2.GaussianBlur(src_t, (0, 0), 1.2) * 0.4, 0, 255)  # mild unsharp: warp softens
    res = dst * (1 - mask[..., None]) + src_t * mask[..., None]
    return Image.fromarray(np.clip(res, 0, 255).astype(np.uint8)), {"restored": True, "align_cc": round(float(cc), 3),
                                                                      "shift_px": round(shift, 1)}


def restore_identity_all(framed: Image.Image, meta: dict, images: list[dict]) -> list[dict]:
    out = []
    for it in images:
        im = Image.open(io.BytesIO(base64.b64decode(it["png_b64"]))).convert("RGB")
        fixed, info = restore_identity(framed, meta, im)
        out.append({**it, "png_b64": b64png(fixed), "identity": info,
                    "raw_png_b64": it["png_b64"] if os.environ.get("RENDER_KEEP_RAW") == "1" else None})
    return out


def b64png(im: Image.Image) -> str:
    buf = io.BytesIO()
    im.save(buf, "PNG")
    return base64.b64encode(buf.getvalue()).decode()
