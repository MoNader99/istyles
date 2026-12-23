"""Local image composition for catalogue shots and studio portraits. No network, no external models.

Colours of the garment are never altered (no white balance / recolouring): fidelity beats prettiness.
"""
from __future__ import annotations

import numpy as np
from PIL import Image, ImageFilter, ImageOps

CANVAS = (1600, 2000)  # 4:5 catalogue ratio
CREAM = (255, 250, 242)  # palette "coconut cream" #FFFAF2-ish, product background
OAT = (220, 212, 193)  # palette "oat latte" #DCD4C1, studio wall
FLOOR = (129, 130, 99)  # palette "savory sage" #818263, studio floor


def load(data_or_path, max_edge: int = 2048) -> Image.Image:
    img = Image.open(data_or_path)
    img = ImageOps.exif_transpose(img).convert("RGB")
    img.thumbnail((max_edge, max_edge), Image.LANCZOS)
    return img


def clean_mask(mask: Image.Image, threshold: int = 128) -> Image.Image:
    """Binarise, keep the largest connected component (drops detached straps/clutter), soften the edge slightly."""
    import cv2
    m = (np.asarray(mask) >= threshold).astype(np.uint8)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(m, connectivity=8)
    if n > 1:
        biggest = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
        m = (labels == biggest).astype(np.uint8)
    # pull the edge in ~2 px so background colours fringing the outline are dropped (edge decontamination)
    m = cv2.erode(m, np.ones((5, 5), np.uint8), iterations=1)
    soft = Image.fromarray(m * 255).filter(ImageFilter.GaussianBlur(1.2))
    # keep the soft edge only where the model was already unsure; inside stays opaque
    return Image.fromarray(np.minimum(np.asarray(soft), np.asarray(mask).astype(np.uint16) + 80).astype(np.uint8))


def crop_box(img: Image.Image, box, margin: float = 0.04) -> tuple[Image.Image, tuple[int, int, int, int]]:
    x0, y0, x1, y1 = box
    w, h = img.size
    mx, my = (x1 - x0) * margin, (y1 - y0) * margin
    b = (max(0, int(x0 - mx)), max(0, int(y0 - my)), min(w, int(x1 + mx)), min(h, int(y1 + my)))
    return img.crop(b), b


def erase_boxes(mask: Image.Image, boxes, offset=(0, 0)) -> Image.Image:
    """Zero the mask inside contaminant boxes (only used for boxes Claude marked as NOT overlapping the garment)."""
    a = np.asarray(mask).copy()
    ox, oy = offset
    for x0, y0, x1, y1 in boxes:
        a[max(0, int(y0 - oy)):max(0, int(y1 - oy)), max(0, int(x0 - ox)):max(0, int(x1 - ox))] = 0
    return Image.fromarray(a)


def packshot(img: Image.Image, mask: Image.Image, bg=CREAM, fill: float = 0.84) -> Image.Image:
    """Centre the cut-out garment on a 4:5 canvas with a soft contact shadow."""
    bbox = mask.point(lambda v: 255 if v > 20 else 0).getbbox()
    if not bbox:
        raise ValueError("empty mask")
    g, m = img.crop(bbox), mask.crop(bbox)
    W, H = CANVAS
    s = min(W * fill / g.width, H * fill / g.height)
    size = (max(1, int(g.width * s)), max(1, int(g.height * s)))
    g, m = g.resize(size, Image.LANCZOS), m.resize(size, Image.LANCZOS)
    canvas = Image.new("RGB", CANVAS, bg)
    x, y = (W - size[0]) // 2, (H - size[1]) // 2
    shadow = Image.new("L", CANVAS, 0)
    shadow.paste(m.point(lambda v: int(v * 0.22)), (x + int(W * 0.008), y + int(H * 0.012)))
    shadow = shadow.filter(ImageFilter.GaussianBlur(W * 0.012))
    canvas.paste(Image.new("RGB", CANVAS, (60, 55, 45)), (0, 0), shadow)
    canvas.paste(g, (x, y), m)
    return canvas


def studio_portrait(person: Image.Image, mask: Image.Image, size=(864, 1296)) -> Image.Image:
    """Place a cut-out person in a minimal studio (oat wall, sage floor), full body, feet on the floor line."""
    bbox = mask.point(lambda v: 255 if v > 20 else 0).getbbox()
    p, m = person.crop(bbox), mask.crop(bbox)
    W, H = size
    floor_y = int(H * 0.90)
    s = (floor_y - H * 0.06) / p.height
    ps = (int(p.width * s), int(p.height * s))
    p, m = p.resize(ps, Image.LANCZOS), m.resize(ps, Image.LANCZOS)
    bg = Image.new("RGB", size, OAT)
    floor = Image.new("RGB", (W, H - floor_y), FLOOR)
    bg.paste(floor, (0, floor_y))
    # wall falloff for depth
    grad = Image.linear_gradient("L").resize((W, floor_y)).point(lambda v: int(v * 0.10))
    bg.paste(Image.new("RGB", (W, floor_y), (120, 110, 90)), (0, 0), grad)
    x, y = (W - ps[0]) // 2, floor_y - ps[1] + int(H * 0.01)
    sh = Image.new("L", size, 0)
    ell = Image.new("L", (int(ps[0] * 0.9), int(H * 0.03)), 0)
    from PIL import ImageDraw
    ImageDraw.Draw(ell).ellipse((0, 0, ell.width - 1, ell.height - 1), fill=90)
    sh.paste(ell, ((W - ell.width) // 2, floor_y - ell.height // 2))
    bg.paste(Image.new("RGB", size, (40, 38, 30)), (0, 0), sh.filter(ImageFilter.GaussianBlur(12)))
    bg.paste(p, (x, y), m)
    return bg
