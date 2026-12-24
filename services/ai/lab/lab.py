"""Image-quality lab: fictional test people (SCENARIO-*), the studio/try-on pipeline on them, and measured scores.

Everything runs on the free local stack: FLUX.2 klein 4B (Apache-2.0) on the home PC through /render/raw, and the
Mac's own checks (YuNet, SFace, MediaPipe, BiRefNet). Outputs go to .local/lab/ (never committed: synthetic, but big).
Use: PYTHONPATH=. .venv/bin/python -m lab.<experiment>
"""
from __future__ import annotations

import io
import json
import os
import time
import urllib.request
import uuid

import numpy as np
from PIL import Image, ImageDraw, ImageFont

AI = os.environ.get("LAB_AI", "http://127.0.0.1:8100")
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", ".local", "lab"))


def out_dir(*parts: str) -> str:
    d = os.path.join(ROOT, *parts)
    os.makedirs(d, exist_ok=True)
    return d


def _multipart(fields: dict, files: list[tuple[str, str, bytes]]) -> tuple[bytes, str]:
    b = "----lab" + uuid.uuid4().hex
    out = io.BytesIO()
    for k, v in fields.items():
        out.write(f"--{b}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode())
    for name, fn, data in files:
        out.write(f"--{b}\r\nContent-Disposition: form-data; name=\"{name}\"; filename=\"{fn}\"\r\n"
                  f"Content-Type: application/octet-stream\r\n\r\n".encode())
        out.write(data)
        out.write(b"\r\n")
    out.write(f"--{b}--\r\n".encode())
    return out.getvalue(), f"multipart/form-data; boundary={b}"


def post(path: str, fields: dict, files: list[tuple[str, str, bytes]] = (), timeout: float = 600) -> tuple[bytes, dict]:
    body, ctype = _multipart({k: str(v) for k, v in fields.items()}, list(files))
    req = urllib.request.Request(AI + path, data=body, method="POST", headers={"Content-Type": ctype})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(), dict(r.headers)


def png(im: Image.Image, q: int = 95) -> bytes:
    buf = io.BytesIO()
    im.convert("RGB").save(buf, "PNG")
    return buf.getvalue()


def gen(prompt: str, refs: list[Image.Image] = (), w: int = 768, h: int = 1152, steps: int = 4, seed: int = 1,
        ref_max_side: int = 1024) -> tuple[Image.Image, float]:
    """One FLUX image on the PC (no refs = text to image)."""
    t = time.time()
    data, hdr = post("/render/raw", {"prompt": prompt, "width": w, "height": h, "steps": steps, "seeds": seed,
                                     "ref_max_side": ref_max_side, "format": "png"},
                     [("images", f"r{i}.png", png(r)) for i, r in enumerate(refs)])
    return Image.open(io.BytesIO(data)).convert("RGB"), round(time.time() - t, 1)


# ---------- measurements ----------

def describe(im: Image.Image, prompt: str, max_tokens: int = 120) -> str | None:
    body, _ = post("/lab/describe", {"prompt": prompt, "max_tokens": str(max_tokens)}, [("image", "i.jpg", png(im))], 300)
    return json.loads(body).get("text")


def face_box(im: Image.Image):
    from istyles_ai import person_prep
    faces = person_prep.detect_faces(im, 0.6)
    return max(faces, key=lambda f: f[2] * f[3]) if faces else None


def figure(im: Image.Image):
    """Person silhouette box (BiRefNet on the PC, else the Mac)."""
    from istyles_ai import person_prep
    m = person_prep._mask(im)
    ys, xs = np.where(m > 128)
    if len(ys) < 500:
        return None
    return int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())


def sharpness(im: Image.Image, f) -> float | None:
    """Detail in the face: variance of the Laplacian on the face resized to 160 px tall (comparable across sizes),
    divided by the same after a 2x down-up resize (how much fine detail there is beyond a soft copy)."""
    import cv2
    if f is None:
        return None
    x, y, w, h = [int(v) for v in f[:4]]
    crop = im.crop((x, y, x + w, y + h)).convert("L")
    if crop.height < 24:
        return None
    k = 160 / crop.height
    c = np.asarray(crop.resize((max(8, round(crop.width * k)), 160), Image.LANCZOS)).astype(np.float32)
    return round(float(cv2.Laplacian(c, cv2.CV_32F).var()), 1)


def skeleton(im: Image.Image, f) -> dict:
    """Clothing-independent proportions from MediaPipe joints, relative to the face box width (same depth, so a
    phone's perspective barely changes them) and legs/torso (perspective does change this one)."""
    from istyles_ai import pose as P
    lm = P.landmarks(im)
    if not lm or f is None:
        return {}
    a = lm[0]
    sh = float(np.linalg.norm(a[P.L_SH, :2] - a[P.R_SH, :2]))
    hp = float(np.linalg.norm(a[P.L_HIP, :2] - a[P.R_HIP, :2]))
    mid_sh, mid_hp = (a[P.L_SH, :2] + a[P.R_SH, :2]) / 2, (a[P.L_HIP, :2] + a[P.R_HIP, :2]) / 2
    mid_an = (a[P.L_AN, :2] + a[P.R_AN, :2]) / 2
    torso = float(np.linalg.norm(mid_sh - mid_hp))
    legs = float(np.linalg.norm(mid_hp - mid_an))
    fw = f[2]
    return {"sh_face": round(sh / fw, 2), "hip_face": round(hp / fw, 2), "legs_torso": round(legs / max(torso, 1), 2),
            "torso_face": round(torso / f[3], 2)}


def hip_frac(im: Image.Image, fig) -> float | None:
    """Hip-joint height over standing height (silhouette top to soles): about 0.50-0.53 for an adult; short-legged
    renders score lower. Uses only the hip landmarks (ankles are guessed under wide trousers)."""
    from istyles_ai import pose as P
    lm = P.landmarks(im)
    if not lm or fig is None:
        return None
    a = lm[0]
    hip = (a[P.L_HIP, 1] + a[P.R_HIP, 1]) / 2
    top, sole = fig[1], fig[3]
    if not top < hip < sole:
        return None
    return round(float((sole - hip) / (sole - top)), 3)


def widths(im: Image.Image) -> dict:
    """How wide the body is (fitted clothes in a studio photo): the silhouette's width at the waist and at the hips,
    over the standing height; only the run through the body's middle counts (an arm apart from the body does not)."""
    from istyles_ai import person_prep, pose as P
    lm = P.landmarks(im)
    if not lm:
        return {}
    a = lm[0]
    m = person_prep._mask(im) > 128
    ys = np.where(m.any(axis=1))[0]
    if len(ys) < 50:
        return {}
    height = float(ys.max() - ys.min())
    sh = (a[P.L_SH, 1] + a[P.R_SH, 1]) / 2
    hip = (a[P.L_HIP, 1] + a[P.R_HIP, 1]) / 2
    cx = int(round((a[P.L_HIP, 0] + a[P.R_HIP, 0]) / 2))
    out = {}
    for name, y in (("waist_w", sh + 0.7 * (hip - sh)), ("hip_w", hip + 0.03 * height)):
        y = int(round(y))
        if not (0 <= y < m.shape[0] and 0 <= cx < m.shape[1]) or not m[y, cx]:
            continue
        row = m[y]
        l = cx
        while l > 0 and row[l - 1]:
            l -= 1
        r = cx
        while r < len(row) - 1 and row[r + 1]:
            r += 1
        out[name] = round((r - l) / height, 4)
    return out


def build_of(im: Image.Image) -> dict:
    """The build the local vision model reads from an image (physique.BUILD_PROMPT)."""
    from istyles_ai import physique
    return physique.parse(describe(im, physique.BUILD_PROMPT, 80))


def score(src: Image.Image | None, out: Image.Image) -> dict:
    from istyles_ai import pose
    f, fig = face_box(out), figure(out)
    d = pose.detect(out)
    r = {"face_px": None if f is None else round(f[3]), "sharp": sharpness(out, f),
         "heads": None if (f is None or fig is None) else round((fig[3] - fig[1]) / f[3], 2),
         "full_body": d.get("full_body"), "facing": d.get("facing"), "arms": d.get("arms")}
    if fig is not None:
        r["fig_h_frac"] = round((fig[3] - fig[1]) / out.height, 3)
    r.update(skeleton(out, f))
    r["hip_frac"] = hip_frac(out, fig)
    r.update(widths(out))
    r["legs"] = pose.legs_seen(out)
    if src is not None:
        r["identity"] = pose.same_person(src, out).get("score")
    return r


# ---------- contact sheets ----------

def sheet(items: list[tuple[Image.Image, str]], path: str, cell_h: int = 640, cols: int = 6):
    cells = []
    for im, label in items:
        k = cell_h / im.height
        c = im.resize((round(im.width * k), cell_h), Image.LANCZOS)
        cells.append((c, label))
    cw = max(c.width for c, _ in cells)
    rows = (len(cells) + cols - 1) // cols
    S = Image.new("RGB", (cols * (cw + 8), rows * (cell_h + 44)), "white")
    dr = ImageDraw.Draw(S)
    try:
        font = ImageFont.truetype("/System/Library/Fonts/Helvetica.ttc", 15)
    except OSError:
        font = ImageFont.load_default()
    for i, (c, label) in enumerate(cells):
        x, y = (i % cols) * (cw + 8), (i // cols) * (cell_h + 44)
        S.paste(c, (x, y))
        for j, line in enumerate(label.split("\n")[:2]):
            dr.text((x + 2, y + cell_h + 3 + j * 19), line, fill="black", font=font)
    S.save(path, quality=88)
    os.chmod(path, 0o600)
    return path


def save(im: Image.Image, path: str):
    im.save(path)
    os.chmod(path, 0o600)


def dump(obj, path: str):
    json.dump(obj, open(path, "w"), indent=1, default=str)
