"""Face detail pass: a full-body image draws the face small (about 150 px tall at 1536). Crop the head, redraw it
at 1024 px from the crop plus the real face close-up, and blend it back with a soft edge."""
from __future__ import annotations

import numpy as np
from PIL import Image, ImageFilter

from . import lab

HEAD_PROMPT = {
    False: ("Image 1 is a close-up of a person's head and shoulders from a studio photo. Show exactly the same close-up "
            "as a sharp high-detail studio portrait: the identical face, expression, head angle, hairstyle, lighting, "
            "colours and framing. {ref}Crisp natural skin texture, clear bright eyes, fine hair strands. Photorealistic, "
            "sharp, no text, no watermark."),
    True: ("Image 1 is a close-up of a person's head and shoulders from a studio photo, wearing a head covering. Show "
           "exactly the same close-up as a sharp high-detail studio portrait: the identical face, expression, head angle, "
           "the same head covering worn exactly the same way over all of the hair and the neck, lighting, colours and "
           "framing. {ref}Crisp natural skin texture, clear bright eyes, fine fabric detail. Photorealistic, sharp, no "
           "text, no watermark."),
}
REF = "Image 2 is the same person's real face: match the eyes, eyebrows, nose, lips and jawline to it exactly. "


def head_box(im: Image.Image, f, k: float = 2.3):
    x, y, w, h = f[:4]
    cx, cy = x + w / 2, y + h * 0.5
    r = max(w, h) * k / 2
    box = [cx - r, cy - r * 1.05, cx + r, cy + r * 0.95]
    box = [int(max(0, box[0])), int(max(0, box[1])), int(min(im.width, box[2])), int(min(im.height, box[3]))]
    return box


def _match_colour(src: np.ndarray, ref: np.ndarray) -> np.ndarray:
    """Keep the original crop's overall colour (per-channel mean/std in LAB) so the patch never shows."""
    import cv2
    a = cv2.cvtColor(src, cv2.COLOR_RGB2LAB).astype(np.float32)
    b = cv2.cvtColor(ref, cv2.COLOR_RGB2LAB).astype(np.float32)
    for c in range(3):
        a[..., c] = (a[..., c] - a[..., c].mean()) / (a[..., c].std() + 1e-6) * b[..., c].std() + b[..., c].mean()
    return cv2.cvtColor(np.clip(a, 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB)


def refine_face(im: Image.Image, face_ref: Image.Image | None, hijab: bool = False, seed: int = 3, side: int = 1024,
                steps: int = 4) -> tuple[Image.Image, dict]:
    f = lab.face_box(im)
    if f is None:
        return im, {"refined": False, "why": "no face"}
    box = head_box(im, f)
    crop = im.crop(box)
    w, h = crop.size
    k = side / max(w, h)
    gw, gh = max(256, round(w * k / 16) * 16), max(256, round(h * k / 16) * 16)
    up = crop.resize((gw, gh), Image.LANCZOS)
    prompt = HEAD_PROMPT[hijab].format(ref=REF if face_ref is not None else "")
    refs = [up] + ([face_ref] if face_ref is not None else [])
    out, secs = lab.gen(prompt, refs, gw, gh, steps, seed)
    down = np.asarray(out.resize((w, h), Image.LANCZOS))
    down = _match_colour(down, np.asarray(crop))
    # soft elliptical mask around the face, fully original at the crop border
    yy, xx = np.mgrid[0:h, 0:w]
    fx, fy = f[0] - box[0] + f[2] / 2, f[1] - box[1] + f[3] * 0.45
    rx, ry = f[2] * 0.95, f[3] * 1.05
    d = ((xx - fx) / rx) ** 2 + ((yy - fy) / ry) ** 2
    m = np.clip((1.6 - d) / 0.6, 0, 1)
    mask = Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(max(2, w / 60)))
    patched = Image.composite(Image.fromarray(down), crop, mask)
    res = im.copy()
    res.paste(patched, box[:2])
    return res, {"refined": True, "seconds": secs, "box": box}
