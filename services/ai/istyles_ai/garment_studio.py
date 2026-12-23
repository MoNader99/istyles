"""Garment studio: phone photo -> analysed, cleaned catalogue photo + clean product illustration, with Claude QA.

Claude (via claude_code.run, or the API later) does the seeing and judging; all pixels are produced locally.
Garment colours are only nudged toward the colour Claude judged true, never repainted.
"""
from __future__ import annotations

import os
import subprocess
import tempfile

import cv2
import numpy as np
from PIL import Image, ImageEnhance, ImageFilter

from . import claude_code as cc
from . import studio

CATEGORIES = ["tops", "bottoms", "dresses", "outerwear", "shoes", "bags", "accessories", "activewear", "sleepwear", "modestwear"]


def _box():
    return {"type": "object", "additionalProperties": False, "required": ["x0", "y0", "x1", "y1"],
            "properties": {k: {"type": "integer"} for k in ["x0", "y0", "x1", "y1"]}}


ANALYSIS_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["is_single_garment", "garment", "box", "fully_in_frame", "cut_off_edges", "other_objects",
                 "photo_issues", "retake_advice", "true_color_hex", "lighting_cast", "enhance", "confidence"],
    "properties": {
        "is_single_garment": {"type": "boolean"},
        "garment": {
            "type": "object", "additionalProperties": False,
            "required": ["category", "subcategory", "title", "colors", "pattern", "material", "details", "fit",
                         "formality", "seasons", "style_tags"],
            "properties": {
                "category": {"type": "string", "enum": CATEGORIES},
                "subcategory": {"type": "string"},
                "title": {"type": "string"},
                "colors": {"type": "array", "items": {"type": "object", "additionalProperties": False,
                                                      "required": ["name", "hex"],
                                                      "properties": {"name": {"type": "string"}, "hex": {"type": "string"}}}},
                "pattern": {"type": "string"},
                "material": {"type": "string"},
                "details": {"type": "array", "items": {"type": "string"}},
                "fit": {"type": "string"},
                "formality": {"type": "string", "enum": ["casual", "smart-casual", "business", "formal", "sport"]},
                "seasons": {"type": "array", "items": {"type": "string", "enum": ["spring", "summer", "autumn", "winter"]}},
                "style_tags": {"type": "array", "items": {"type": "string"}},
            },
        },
        "box": _box(),
        "fully_in_frame": {"type": "boolean"},
        "cut_off_edges": {"type": "array", "items": {"type": "string", "enum": ["top", "bottom", "left", "right"]}},
        "other_objects": {"type": "array", "items": {
            "type": "object", "additionalProperties": False, "required": ["label", "touches_garment", "box"],
            "properties": {"label": {"type": "string"}, "touches_garment": {"type": "boolean"}, "box": _box()}}},
        "photo_issues": {"type": "array", "items": {"type": "string"}},
        "retake_advice": {"type": ["string", "null"]},
        "true_color_hex": {"type": "string"},
        "lighting_cast": {"type": "string", "enum": ["none", "warm", "cool", "green", "magenta"]},
        "enhance": {"type": "object", "additionalProperties": False,
                    "required": ["exposure", "wrinkle_smoothing", "rotate_degrees"],
                    "properties": {"exposure": {"type": "number"}, "wrinkle_smoothing": {"type": "number"},
                                   "rotate_degrees": {"type": "number"}}},
        "confidence": {"type": "number"},
    },
}

ANALYSIS_PROMPT = """You are the product-photo analyst for I Styles, a personal wardrobe app. Read ./item.jpg ({w}x{h} px).
It is a casual phone photo of ONE clothing item the user owns, usually lying on a bed or floor with clutter around it.

Return the structured fields. Rules:
- Describe only the main garment (the one the photo is clearly about). Be specific and factual, no marketing language.
- title: short catalogue name, e.g. "Burgundy quarter-zip knit sweater".
- colors: 1-3 colours of the garment fabric as it would look in neutral daylight (correct for the room's lighting cast),
  main colour first, with a hex for each. true_color_hex = the main fabric colour in neutral daylight.
- details: visible construction details (closures, collar type, pockets, cuffs, hardware, stitching, labels).
- box: tight bounding box of the main garment, absolute pixel coordinates in THIS image ({w}x{h}), x0<x1, y0<y1.
- other_objects: every other item visible inside or touching that box (other clothes, belts worn on it, straps, bags,
  hands, furniture edges). touches_garment=true if it lies on/overlaps/attaches to the garment.
  A belt threaded through jeans is another object that touches the garment.
- fully_in_frame=false if any part of the garment is cut off by the photo edge; list those edges.
- photo_issues: concrete problems (creases, lint, folded sleeve, lighting cast, blur, clutter, cut off).
- retake_advice: one short sentence telling the user how to reshoot if the photo is not usable for a clean catalogue
  image (cut off, heavily folded, covered by other items); null if it is usable.
- enhance: exposure in [-0.5, 0.5] (0 = keep), wrinkle_smoothing in [0, 0.6] (how much the fabric needs smoothing
  without losing its texture), rotate_degrees in [-10, 10] to straighten the garment's centre line (0 if straight).
- confidence in [0, 1] for the category and colours.
If the image does not show clothing, set is_single_garment=false and fill the rest with your best neutral values."""

FLAT_PROMPT = """You are a fashion technical illustrator for I Styles. Read ./item.jpg ({w}x{h} px), a phone photo of the user's own
{title}. Facts already established: category {category}; colours {colors}; details: {details}; fit: {fit}.

Draw this exact garment as a clean front-view "fashion flat" catalogue illustration in SVG:
- viewBox "0 0 1000 1250", first element a full-size background rect fill="#FFFAF2".
- The garment centred, symmetric, laid flat and neatly pressed, about 80% of the canvas height (shorter for short items),
  with TRUE proportions from the photo: body width vs length, sleeve length, neckline, hem, leg width.
- Fill with the true colours (subtle left-right gradient for depth), fabric texture as a faint SVG pattern,
  every visible detail from the photo (closures, collar, pockets, cuffs, buttons count, zips, labels, topstitching).
- Clean outlines (stroke 2-3 px, round joins) slightly darker than the fabric; a soft drop shadow via an SVG filter.
Quality rules (a strict reviewer checks every one):
- Construction must be watertight: sleeves meet the armholes, collar layers overlap, plackets and pockets are closed
  shapes. Never leave background-coloured slivers or gaps between garment pieces.
- One even base colour per fabric. Depth comes only from soft, low-contrast shading (opacity <= 0.12); no vertical
  stripes or banding, no hard-edged shadow bars, no symmetric "airbrushed" ovals. Wash/fade on denim is soft and irregular.
- Texture must match the fabric you see (smooth/brushed, knit, twill, denim) at very low opacity; never invent twill on a
  smooth fabric.
- Topstitching thin (0.8-1.2 px), dashed, a muted thread colour close to what you see; never bright or thick.
- Seams that continue (inseam to crotch, hem across placket) must connect; rib cuffs/hems flow from the body with a
  subtle line, not a heavy one.
- Hardware in its true colour and count (buttons, rivets, zip pull). Draw a detail only if it is clearly visible;
  omit unclear labels entirely rather than drawing an empty box. Collar shape, pocket height and body length must match the photo.
- Draw ONLY the garment: no belt, no other items, no text, no logos you cannot see clearly.
- Valid standalone SVG 1.1, no external references, no scripts, no foreignObject, no raster images.
Return it in the svg field."""

FLAT_SCHEMA = {"type": "object", "additionalProperties": False, "required": ["svg"], "properties": {"svg": {"type": "string"}}}

QA_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["photo", "illustration", "publishable_photo", "publishable_illustration", "must_fix"],
    "properties": {
        "photo": {"type": "object", "additionalProperties": False,
                  "required": ["same_garment", "color_fidelity", "foreign_objects", "cutout_quality", "professional_look", "notes"],
                  "properties": {"same_garment": {"type": "boolean"}, "color_fidelity": {"type": "integer"},
                                 "foreign_objects": {"type": "array", "items": {"type": "string"}},
                                 "cutout_quality": {"type": "integer"}, "professional_look": {"type": "integer"},
                                 "notes": {"type": "string"}}},
        "illustration": {"type": "object", "additionalProperties": False,
                         "required": ["same_garment", "color_fidelity", "proportions", "details_correct", "missing_or_wrong", "notes"],
                         "properties": {"same_garment": {"type": "boolean"}, "color_fidelity": {"type": "integer"},
                                        "proportions": {"type": "integer"}, "details_correct": {"type": "integer"},
                                        "missing_or_wrong": {"type": "array", "items": {"type": "string"}},
                                        "notes": {"type": "string"}}},
        "publishable_photo": {"type": "boolean"},
        "publishable_illustration": {"type": "boolean"},
        "must_fix": {"type": "array", "items": {"type": "string"}},
    },
}

QA_PROMPT = """You are the strict quality reviewer for I Styles catalogue images. Read three files:
./original.jpg (the user's phone photo of their {title}), ./photo.jpg (our cleaned catalogue photo of it),
./illustration.png (our product illustration of it).
Grade honestly; scores are integers 1-5 (5 = indistinguishable from a premium retailer's asset / perfectly faithful).
- photo: is it the same garment, are colours faithful to the real garment (allowing for the room's lighting cast in the
  original), any foreign objects left (list them), cut-out edge quality, overall professional look.
- illustration: same garment, colour fidelity, proportions, details (closures, pockets, buttons count, collar, cuffs),
  list anything missing or wrong.
- publishable_*: true only if you would show it in a premium wardrobe app without embarrassment.
- must_fix: concrete, actionable fixes, most important first."""


def analyze(img: Image.Image):
    sent = cc.prepare(img)
    r = cc.run(ANALYSIS_PROMPT.format(w=sent.width, h=sent.height), {"item.jpg": sent}, ANALYSIS_SCHEMA)
    return sent, r


def _shift_chroma(img: Image.Image, mask: np.ndarray, target_hex: str, strength: float = 0.6) -> Image.Image:
    """Move the garment's median chroma (Lab a*, b*) part-way toward the colour Claude judged true; keeps texture."""
    lab = cv2.cvtColor(np.asarray(img), cv2.COLOR_RGB2LAB).astype(np.float32)
    sel = mask > 128
    if sel.sum() < 100:
        return img
    t = np.uint8([[[int(target_hex[i:i + 2], 16) for i in (1, 3, 5)]]])
    tl = cv2.cvtColor(t, cv2.COLOR_RGB2LAB).astype(np.float32)[0, 0]
    med = np.median(lab[sel], axis=0)
    shift = (tl[1:] - med[1:]) * strength
    lab[..., 1:] += shift  # whole crop; only garment pixels are kept later
    return Image.fromarray(cv2.cvtColor(np.clip(lab, 0, 255).astype(np.uint8), cv2.COLOR_LAB2RGB))


def _smooth(img: Image.Image, amount: float) -> Image.Image:
    """Edge-preserving smoothing of creases, blended so fabric texture survives."""
    if amount <= 0.02:
        return img
    a = np.asarray(img)
    sm = cv2.bilateralFilter(a, d=9, sigmaColor=28, sigmaSpace=9)
    out = Image.fromarray(cv2.addWeighted(a, 1 - amount, sm, amount, 0))
    return out.filter(ImageFilter.UnsharpMask(radius=1.6, percent=55, threshold=2))


def make_photo(sent: Image.Image, a: dict, seg_model) -> Image.Image:
    from . import cutout
    b = a["box"]
    crop, (cx0, cy0, _, _) = studio.crop_box(sent, (b["x0"], b["y0"], b["x1"], b["y1"]), margin=0.03)
    m = cutout.mask(seg_model, crop)
    # erase clutter Claude says does not touch the garment
    away = [(o["box"]["x0"], o["box"]["y0"], o["box"]["x1"], o["box"]["y1"]) for o in a["other_objects"] if not o["touches_garment"]]
    m = studio.erase_boxes(m, away, offset=(cx0, cy0))
    m = studio.clean_mask(m)
    e = a["enhance"]
    if abs(e["rotate_degrees"]) > 0.5:
        rot = max(-10.0, min(10.0, e["rotate_degrees"]))
        crop = crop.rotate(rot, Image.BICUBIC, expand=True, fillcolor=(255, 255, 255))
        m = m.rotate(rot, Image.BICUBIC, expand=True)
    crop = _shift_chroma(crop, np.asarray(m), a["true_color_hex"])
    crop = ImageEnhance.Brightness(crop).enhance(1 + max(-0.5, min(0.5, e["exposure"])) * 0.6)
    crop = _smooth(crop, max(0.0, min(0.6, e["wrinkle_smoothing"])))
    return studio.packshot(crop, m)


def draw_flat(sent: Image.Image, a: dict):
    g = a["garment"]
    prompt = FLAT_PROMPT.format(w=sent.width, h=sent.height, title=g["title"], category=g["category"],
                                colors=", ".join(f'{c["name"]} {c["hex"]}' for c in g["colors"]),
                                details="; ".join(g["details"]), fit=g["fit"])
    return cc.run(prompt, {"item.jpg": sent}, FLAT_SCHEMA, timeout_s=600)


REVISE_PROMPT = """You are a fashion technical illustrator for I Styles. ./item.jpg is a phone photo of the user's {title};
./current.png is our current catalogue illustration of it, rendered from the SVG below. A strict reviewer asked for these fixes:
{fixes}

Return a corrected SVG in the svg field. Apply every fix, keep everything that was already right, and keep the same rules:
viewBox "0 0 1000 1250", background rect #FFFAF2, only the garment, valid standalone SVG 1.1, no scripts, no
foreignObject, no external references, no raster images. Look at the photo again before changing anything.

Current SVG:
{svg}"""


def revise_flat(sent: Image.Image, title: str, svg: str, png: Image.Image, fixes: list[str]):
    fixes = [f for f in fixes if not f.lower().startswith("photo")] or fixes
    prompt = REVISE_PROMPT.format(title=title, fixes="\n".join(f"- {f}" for f in fixes), svg=svg)
    return cc.run(prompt, {"item.jpg": sent, "current.png": png.convert("RGB")}, FLAT_SCHEMA, timeout_s=600)


def photo_status(a: dict) -> dict:
    """A photo is only offered as the item's image when the whole garment is in frame and nothing lies on it.
    Otherwise the app shows the illustration and asks for a retake, with Claude's advice."""
    touching = [o["label"] for o in a["other_objects"] if o["touches_garment"]]
    ok = a["fully_in_frame"] and not touching
    return {"usable": ok, "reasons": ([f"cut off at {', '.join(a['cut_off_edges'])}"] if not a["fully_in_frame"] else [])
            + ([f"touching: {', '.join(touching)}"] if touching else []), "retake_advice": a["retake_advice"]}


def render_svg(svg: str, out_png: str, size=(1000, 1250)) -> None:
    """Render with headless Chrome in a throwaway profile (no network needed for an inline SVG)."""
    low = svg.lower()
    if any(x in low for x in ("<script", "foreignobject", "href=\"http", "href='http", "<image")):
        raise ValueError("unsafe or non-standalone SVG rejected")
    chrome = os.environ.get("CHROME_BIN", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
    with tempfile.TemporaryDirectory(prefix="istyles-svg-") as d:
        src = os.path.join(d, "f.svg")
        open(src, "w").write(svg)
        subprocess.run([chrome, "--headless=new", "--disable-gpu", "--no-first-run", f"--user-data-dir={d}/p",
                        "--hide-scrollbars", f"--window-size={size[0]},{size[1]}", f"--screenshot={out_png}", f"file://{src}"],
                       capture_output=True, timeout=60, check=True)


def review(sent: Image.Image, photo: Image.Image, illustration: Image.Image, title: str):
    small = photo.copy()
    small.thumbnail((1200, 1500))
    return cc.run(QA_PROMPT.format(title=title),
                  {"original.jpg": cc.prepare(sent), "photo.jpg": small, "illustration.png": illustration.convert("RGB")},
                  QA_SCHEMA)
