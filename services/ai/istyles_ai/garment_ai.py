"""Garment analysis: name, category, colours and details, detected automatically.

On the PC GPU: BiRefNet isolates the item, Qwen3-VL-2B-Instruct (Apache-2.0) names and classifies it.
Measured colours (k-means on the item's own pixels) back up the model's colour words with exact hex values.
When the PC is offline the old local heuristics answer, clearly marked as such (lower confidence).
"""
from __future__ import annotations
import io
import json
import re

import cv2
import numpy as np
from PIL import Image

from . import cutout, garment, gpu, models, providers

CATEGORIES = ["tops", "bottoms", "dresses", "outerwear", "shoes", "bags", "accessories", "activewear", "sleepwear",
              "modestwear"]
PATTERNS = ["solid", "striped", "checked", "printed", "graphic", "textured", "floral", "colour-block"]
FORMALITY = ["casual", "smart casual", "formal", "sport", "lounge"]
WARMTH = ["light", "medium", "warm"]   # how warm the piece is to wear: drives weather-aware suggestions
CLOSURES = ["buttons", "full zip", "half-zip", "laces", "pull-on", "none"]
# Shape: how the piece sits on the body (for drawing it on a mannequin). Every key is always present; null when it
# does not apply to the piece (sleeves of trousers) or the answer was not one of these words (never guessed).
SHAPE = {
    "sleeve": ["none", "short", "elbow", "three-quarter", "long"],
    "length": ["crop", "waist", "hip", "thigh", "knee", "midi", "ankle", "floor"],
    "fit": ["slim", "regular", "relaxed", "oversized"],
    "neckline": ["crew", "v", "scoop", "collar", "hood", "turtle", "square", "off-shoulder", "strapless", "halter"],
    "legs": ["skinny", "straight", "wide", "flare"],
    "silhouette": ["pencil", "straight", "a-line", "full"],
    "rise": ["low", "mid", "high"],
}

PROMPT = (
    "You are a fashion catalogue editor. The photo shows one clothing item or accessory. Describe only that item. "
    "Reply with one JSON object and nothing else, with these keys, in this order:\n"
    f'"closure": look closely at the front: exactly one of {json.dumps(CLOSURES)} (a row of buttons is "buttons", '
    'a zip from the neck to the chest only is "half-zip");\n'
    '"hood": true only if the item has a hood, else false;\n'
    '"name": a short shop-style product name in Title Case, 2 to 5 words, like "Burgundy Half-Zip Knit Jumper" or '
    '"Light Wash Straight Leg Jeans", with no brand names;\n'
    f'"category": exactly one of {json.dumps(CATEGORIES)} (jackets, coats, overshirts worn open over other clothes '
    'and blazers are "outerwear"; pyjamas, nightwear and matching sleep sets of top and bottoms are "sleepwear"; '
    'shirts, t-shirts, polos, jumpers and hoodies are "tops"; trousers, jeans, shorts '
    'and skirts are "bottoms");\n'
    '"type": the garment type in a few lowercase words, like "half-zip jumper";\n'
    '"colors": a list of 1 or 2 everyday fashion colour names, main colour first, like ["burgundy"] or '
    '["cream", "brown"];\n'
    f'"pattern": one of {json.dumps(PATTERNS)};\n'
    '"material": your best guess, like "knit", "denim", "cotton twill", "leather", "suede", "fleece";\n'
    f'"formality": one of {json.dumps(FORMALITY)};\n'
    f'"warmth": how warm it is to wear, one of {json.dumps(WARMTH)} (t-shirts, linen and sandals are "light"; '
    'coats, wool knits, fleece and boots are "warm");\n'
    f'"sleeve": one of {json.dumps(SHAPE["sleeve"])} ("none" for sleeveless and strap styles), or null for trousers, '
    'shorts, skirts, shoes, bags and accessories;\n'
    f'"length": where the hem or the trouser leg ends on the wearer, one of {json.dumps(SHAPE["length"])} (a bomber '
    'jacket ending at the belt is "waist", a shirt covering the seat is "hip", a dress just below the knee is "midi", '
    'a hem touching the shoes is "floor"), or null for shoes, bags and accessories;\n'
    f'"fit": one of {json.dumps(SHAPE["fit"])}, or null for shoes, bags and accessories;\n'
    f'"neckline": one of {json.dumps(SHAPE["neckline"])} (shirt collars, polo collars and lapels are "collar"), or '
    'null for trousers, shorts, skirts, shoes, bags and accessories;\n'
    f'"legs": for trousers, jeans, shorts and leggings only, one of {json.dumps(SHAPE["legs"])}, else null;\n'
    f'"silhouette": for skirts and dresses only, one of {json.dumps(SHAPE["silhouette"])}, else null;\n'
    f'"rise": for trousers, jeans, shorts and skirts only, where the waistband sits, one of {json.dumps(SHAPE["rise"])}, '
    'else null;\n'
    # last: the one free-text key. A small model can loop in it ("no pocket, no pocket, ..."); every key before it
    # is then still complete and kept (parse salvages the finished pairs).
    '"details": up to 15 words about visible construction: collar, closures, pockets, length, fit.'
)


def _clean(s, n: int) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s\-/&',.()]", "", str(s)))[:n].strip()


_ZIP = re.compile(r"\b(half|quarter|full)?[- ]?zip(ped|-up| up)?\b", re.I)
_HOOD = re.compile(r"\bhood(ed|ie)?\b,?\s*", re.I)


_CATEGORY_WORDS = [  # first match wins: outer garments before the tops they contain ("overshirt" ⊃ "shirt")
    ("outerwear", r"\b(jacket|coat|blazer|overshirt|shacket|parka|gilet|trench)\b"),
    ("sleepwear", r"\b(pyjamas?|pajamas?|nightwear|nightdress|nightgown|sleep ?set)\b"),
    ("dresses", r"\bdress\b"),
    ("bottoms", r"\b(jeans|trousers|chinos|shorts|skirt|joggers|leggings)\b"),
    ("shoes", r"\b(trainers|sneakers|boots|loafers|sandals|shoes)\b"),
    ("tops", r"\b(jumper|sweater|pullover|cardigan|hoodie|sweatshirt|t-shirt|tee|polo|blouse|tank top)\b"),
]


def _reconcile(out: dict) -> None:
    """Small models contradict themselves ("button closures, half-zip front"): the closure and hood answers,
    asked first and on their own, win over words in the name, type and details."""
    def fix(rx, repl=""):
        for k in ("name", "type", "details"):
            if k in out:
                v = re.sub(r"\s{2,}", " ", rx.sub(repl, out[k])).strip(" ,-")
                v = re.sub(r"\s+,", ",", v)
                if v:
                    out[k] = v
                else:
                    out.pop(k)
    # The category must agree with the model's own garment word (it once filed a half-zip jumper as outerwear).
    words = f"{out.get('type', '')} {out.get('name', '')}".lower()
    for cat, rx in _CATEGORY_WORDS:
        if re.search(rx, words):
            out["category"] = cat
            break
    if out.get("closure") == "buttons":
        fix(_ZIP)
    if out.get("hood") is False and out.get("type", "").lower() != "hoodie":
        fix(_HOOD)


# Spellings models use for the shape words. Only exact equivalents: "maxi" or "mini" are not mapped (on a child a
# maxi ends at the ankle, on an adult it can touch the floor), so they come back null.
_SHAPE_WORDS = {
    "sleeveless": "none", "no sleeves": "none", "3/4": "three-quarter", "three quarter": "three-quarter",
    "elbow-length": "elbow", "elbow length": "elbow", "short-sleeve": "short", "short sleeve": "short", "long-sleeve": "long",
    "long sleeve": "long", "cropped": "crop", "waist-length": "waist", "hip-length": "hip", "knee-length": "knee",
    "ankle-length": "ankle", "floor-length": "floor", "v-neck": "v", "v neck": "v", "crew neck": "crew", "crew-neck": "crew",
    "crewneck": "crew", "round": "crew", "round neck": "crew", "scoop neck": "scoop", "square neck": "square",
    "turtleneck": "turtle", "turtle neck": "turtle", "roll neck": "turtle", "collared": "collar", "shirt collar": "collar",
    "lapel": "collar", "lapels": "collar", "hooded": "hood", "halter neck": "halter", "off the shoulder": "off-shoulder", "off shoulder": "off-shoulder",
    "a line": "a-line", "aline": "a-line", "wide-leg": "wide", "wide leg": "wide", "straight-leg": "straight",
    "straight leg": "straight", "flared": "flare", "high-rise": "high", "high rise": "high", "high-waisted": "high",
    "high waist": "high", "mid-rise": "mid", "mid rise": "mid", "low-rise": "low", "low rise": "low",
}
_SHAPE_KEYS = {  # which shape keys a kind of piece has; the rest are always null
    "top": {"sleeve", "length", "fit", "neckline"},
    "dress": {"sleeve", "length", "fit", "neckline", "silhouette"},
    "bottom": {"length", "fit", "legs", "rise"},
    "skirt": {"length", "fit", "silhouette", "rise"},
    "full": {"sleeve", "length", "fit", "neckline", "legs", "rise"},   # overalls, jumpsuits: a top and legs in one
    "none": set(),
}
_KIND_WORDS = [  # first match wins: "dress shoes" are shoes, "skirt" before "dress", "overall dress" is a dress
    # and "denim overalls" are a full piece, not trousers
    ("none", r"\b(shoes?|trainers|sneakers|boots?|loafers|sandals|heels|slippers|flats|bag|backpack|handbag|tote|clutch|"
             r"hat|beanie|scarf|hijab|headscarf|khimar|shayla|belt|socks?|gloves?|jewell?ery|necklace|earrings|"
             r"watch|sunglasses|perfume)\b"),   # not "cap" or "tie": cap sleeves, tie-front blouses (the category catches caps)
    ("skirt", r"\b(skirts?|skort|tutu)\b"),
    ("dress", r"\b(dress\b(?!\s+(?:shirt|trousers|pants|slacks|shorts))|abaya|jilbab|kaftan|gown|pinafore)"),  # not dress trousers
    ("full", r"\b(overalls?|dungarees?|shortalls?|jumpsuit|playsuit|romper|boiler ?suit|onesie)\b"),
    ("bottom", r"\b(trousers|jeans|chinos|shorts|joggers|leggings|pants|culottes|sweatpants|slacks)\b"),
]
_KIND_BY_CATEGORY = {"tops": "top", "outerwear": "top", "dresses": "dress", "bottoms": "bottom", "shoes": "none",
                     "bags": "none", "accessories": "none"}


def _kind(out: dict) -> str | None:
    """top / dress / bottom / skirt / full / none (no shape) from the model's own garment words, else its category.
    None (activewear, sleepwear, modest sets): no rule, the answers stand as given."""
    words = f"{out.get('type', '')} {out.get('name', '')}".lower()
    for kind, rx in _KIND_WORDS:
        if re.search(rx, words):
            return kind
    return _KIND_BY_CATEGORY.get(out.get("category", ""))


def shape_of(d: dict, out: dict) -> dict:
    """The 7 shape keys, each one of SHAPE's words or None. Unknown words are None (never the closest word), and a key
    that does not apply to this kind of piece is None whatever the model said (small models fill every key)."""
    keys = _SHAPE_KEYS.get(_kind(out) or "", set(SHAPE))
    res = {}
    for k, allowed in SHAPE.items():
        v = d.get(k)
        v = re.sub(r"\s+", " ", str(v).strip().lower().replace("_", " ")) if isinstance(v, str) else None
        v = _SHAPE_WORDS.get(v, v)
        if k == "sleeve" and v == "strapless":   # strapless is a neckline; as a sleeve answer it means no sleeves
            v = "none"
        res[k] = v if k in keys and v in allowed else None
    return res


NO_SHAPE = dict.fromkeys(SHAPE)


_NOUN_BY_CATEGORY = {"tops": "top", "bottoms": "trousers", "outerwear": "jacket", "shoes": "shoes", "bags": "bag",
                     "dresses": "dress"}


def product_words(d: dict | None) -> str:
    """Words for the product-shot prompt. The image model follows them closely (a wrong "half-zip" redraws a
    button overshirt as a pullover; "button front" turned jeans into a shirt), so: the name after the closure
    check, else colour + a safe noun, else nothing specific. Never extra feature words."""
    if not d:
        return "garment"
    if d.get("name"):
        return d["name"].lower()
    noun = _NOUN_BY_CATEGORY.get(d.get("category", ""), "garment")
    return f"{(d.get('colors') or [''])[0]} {noun}".strip()


_PAIR = re.compile(r'"(\w+)"\s*:\s*(null|true|false|-?\d+(?:\.\d+)?|"(?:[^"\\]|\\.)*"|\[[^\[\]]*\])\s*[,}]')


def _finished_pairs(text: str) -> dict:
    """The keys of a cut-off JSON answer that were answered in full (a small model looping in a free-text value never
    closes the object). The unfinished key and everything after it are left out. Needs a name and a category,
    else {}: too little to describe the item."""
    i = text.find("{")
    out = {}
    for k, v in _PAIR.findall(text[i:] if i >= 0 else ""):
        try:
            out.setdefault(k, json.loads(v))
        except ValueError:
            continue
    return out if out.get("name") and out.get("category") else {}


def parse(text: str) -> dict | None:
    """Strict reader for the model's JSON: unknown values are dropped, never guessed."""
    if not text:
        return None
    m = re.search(r"\{.*\}", text, re.S)
    try:
        d = json.loads(m.group(0)) if m else _finished_pairs(text)
    except ValueError:
        d = _finished_pairs(text)
    if not isinstance(d, dict) or not d:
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
    clo = str(d.get("closure", "")).strip().lower()
    if clo in CLOSURES:
        out["closure"] = clo
    if isinstance(d.get("hood"), bool):
        out["hood"] = d["hood"]
    _reconcile(out)
    f = str(d.get("formality", "")).strip().lower()
    if f in FORMALITY:
        out["formality"] = f
    w = str(d.get("warmth", "")).strip().lower()
    if w in WARMTH:
        out["warmth"] = w
    out["shape"] = shape_of(d, out)
    return out


def item_mask(img: Image.Image) -> tuple[np.ndarray, str]:
    m = gpu.segment(img)
    if m is not None:
        return m, "birefnet (PC GPU)"
    return np.asarray(cutout.mask(models.get("birefnet", cutout.build), img)), "birefnet (Mac)"


def transparent(shot: Image.Image, mask: np.ndarray, pad: float = 0.04) -> Image.Image | None:
    """A studio product shot -> RGBA cutout of its largest item, cropped with a small margin (like the local cutout,
    so every item sits on the board colour instead of a beige box). None when nothing was found."""
    b = (np.asarray(mask) > 128).astype(np.uint8)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(b, 8)
    if n < 2:
        return None
    k = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    if stats[k, cv2.CC_STAT_AREA] < 0.02 * b.size:
        return None
    keep = lab == k
    alpha = np.where(keep, np.asarray(mask), 0).astype(np.uint8)
    out = shot.convert("RGB").copy()
    out.putalpha(Image.fromarray(alpha))
    ys, xs = np.where(keep)
    m = int(pad * max(np.ptp(xs), np.ptp(ys)))
    return out.crop((max(0, xs.min() - m), max(0, ys.min() - m), min(shot.width, xs.max() + m + 1), min(shot.height, ys.max() + m + 1)))


class NoItem(ValueError):
    """The photo has no item the segmenter can find."""


def cutout_rgba(img: Image.Image) -> tuple[Image.Image, str]:
    """The item alone on transparency, the same size as the photo (not cropped): alpha is the soft BiRefNet mask.
    Every piece at least 15% the size of the largest is kept (both shoes of a pair, a two-piece set); specks and
    stray objects are dropped. The mask is made at the shared working size (same GPU cache entries as analyse and
    catalogue) and scaled back to the photo. Raises NoItem when nothing is found."""
    img = img.convert("RGB")
    work = prepare(img)
    mask, src = item_mask(work)
    m = np.asarray(mask, dtype=np.uint8)
    if work.size != img.size:
        m = np.asarray(Image.fromarray(m).resize(img.size, Image.BILINEAR))
    n, lab, stats, _ = cv2.connectedComponentsWithStats((m > 16).astype(np.uint8), 8)   # the soft fringe belongs to its piece
    if n < 2:
        raise NoItem("no item found")
    core = np.bincount(lab[m > 128], minlength=n)                     # solid area of each piece
    core[0] = 0
    if core.max() < 0.005 * m.size:
        raise NoItem("no item found")
    keep = np.isin(lab, np.flatnonzero(core >= 0.15 * core.max()))
    out = img.copy()
    out.putalpha(Image.fromarray(np.where(keep, m, 0).astype(np.uint8)))
    return out, src


# Front view for the mannequin (agreed with the redesign session, 2026-12-25): soft pieces only; shoes use the cutout.
FRONT_KINDS = ("top", "outer", "dress", "bottom", "skirt")
FRONT_PROMPT = (
    "The exact same garment as in the photo, worn by an invisible ghost mannequin. Straight front view, sleeves relaxed "
    "about 20\u00b0 away from the body, trouser legs straight and slightly apart. The whole garment in frame, centred, "
    "with a small margin. Plain white background; no person, hanger, props or cast shadow. Keep every colour, print, "
    "logo, button, pocket and seam exactly as in the photo, and add nothing."
)


class NoFront(RuntimeError):
    """No image provider could make the front view (Nano Banana off, spending cap reached, provider down)."""


PERSON_FACE = 0.85   # YuNet score. Measured: real faces 0.92-0.94 (30/30 lab people), garment prints and hoods <= 0.76


def shows_person(img: Image.Image) -> bool:
    """A face in the photo (YuNet >= PERSON_FACE). Front views go to Google, so a photo with a visible face (a model,
    a selfie) is never sent. Limit: a body with its face fully hidden (a mirror selfie behind the phone) is not caught;
    MediaPipe pose and the skin segmenter both fired on plain garments (pose saw a "body" in 6 of 149, skin up to 45%)."""
    from . import person_prep
    return bool(person_prep.detect_faces(img, PERSON_FACE))


def front_view(img: Image.Image) -> tuple[Image.Image | None, dict]:
    """The garment as worn by an invisible mannequin, front on: ONE Nano Banana request with the isolated item (cut out
    on white: no room, no hanger), portrait 2:3, then BiRefNet -> RGBA at the generated size. (None, meta) when the
    generated picture has no garment in it (paid for all the same: meta["usd"]). Raises NoFront without a provider."""
    img = prepare(img)
    mask, _ = item_mask(img)
    out, meta = providers.image_task("garment_front", FRONT_PROMPT, [isolate(img, mask)], local=lambda: None,
                                     aspect="2:3")
    if not out:
        raise NoFront("; ".join(meta.get("tried") or []) or "no image provider")
    info = {"model": meta["model"], "provider": meta["provider"], "usd": round(meta.get("usd", 0.0), 4), "ms": meta.get("ms")}
    try:
        rgba, seg = cutout_rgba(Image.open(io.BytesIO(out)).convert("RGB"))
    except NoItem:
        return None, info
    return rgba, {**info, "segmentation": seg}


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


def prepare(img: Image.Image) -> Image.Image:
    """The one working size for an item photo. check / analyse / catalogue all use it, so their GPU masks and
    descriptions hit the same cache entries (a different resize gives different bytes and a second GPU pass)."""
    img = img.convert("RGB")
    img.thumbnail((2048, 2048), Image.LANCZOS)
    return img


SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["closure", "hood", "name", "category", "type", "colors", "pattern", "material", "formality", "warmth",
                 *SHAPE, "details"],
    "properties": {
        "closure": {"type": "string", "enum": CLOSURES}, "hood": {"type": "boolean"}, "name": {"type": "string"},
        "category": {"type": "string", "enum": CATEGORIES}, "type": {"type": "string"},
        "colors": {"type": "array", "items": {"type": "string"}},
        "pattern": {"type": "string", "enum": PATTERNS}, "material": {"type": "string"},
        "formality": {"type": "string", "enum": FORMALITY}, "warmth": {"type": "string", "enum": WARMTH},
        **{k: {"anyOf": [{"type": "string", "enum": v}, {"type": "null"}]} for k, v in SHAPE.items()},
        "details": {"type": "string"},
    },
}
DESCRIBE_TOKENS = 400   # the JSON answer with the shape keys; a cut-off answer does not parse and falls through
SOURCES = {"claude": "Claude {m}", "gemini": "Gemini {m}", "local": "qwen3-vl-2b-instruct (PC GPU)"}


def describe_item(item: Image.Image) -> tuple[dict | None, str | None]:
    """The isolated item (cut out on white: no person, no room) -> parsed attributes and who answered.
    Provider order from AI_CLASSIFY; the local Qwen on the PC is the last resort."""
    text, meta = providers.json_task("classify", PROMPT, SCHEMA, [item], local=lambda: gpu.describe(item, PROMPT, DESCRIBE_TOKENS),
                                     max_tokens=DESCRIBE_TOKENS, validate=lambda t: parse(t) is not None)
    if text is None:
        return None, None
    d = parse(text)
    if d and meta["provider"] == "local":
        # Qwen3-VL-2B cannot judge length: "floor" for t-shirts, jackets and skirts (8 of 21 lab photos right, the
        # other shape keys 121 of 126). Unknown is better than wrong: the mannequin then uses its default length.
        d["shape"]["length"] = None
    return d, SOURCES[meta["provider"]].format(m=meta.get("model"))


def analyze(img: Image.Image) -> dict:
    img = prepare(img)
    mask, seg_src = item_mask(img)
    measured = measured_colours(img, mask)
    item = isolate(img, mask)
    d, source = describe_item(item)
    attrs = {"segmentation": seg_src}
    if measured:
        attrs["color_hex"] = measured[0]["hex"]
        attrs["measured_colors"] = ", ".join(f"{c['hex']} {int(c['share'] * 100)}%" for c in measured)
    if d:
        for k in ("name", "type", "material", "details", "formality", "warmth"):
            if k in d:
                attrs[k] = d[k]
        attrs["source"] = source
        colors = d.get("colors") or [c["name"] for c in measured[:2]]
        conf = 0.85 if "category" in d else 0.6
        return {"name": d.get("name"), "category": d.get("category"), "colors": colors,
                "pattern": d.get("pattern"), "attributes": attrs, "confidence": conf, "shape": d.get("shape", NO_SHAPE)}
    # PC offline or unreadable answer: heuristics, clearly marked
    h = garment.analyze_image(item)
    attrs["source"] = "local heuristics (PC offline)"
    return {"name": None, "category": h.get("category"), "colors": [c["name"] for c in measured[:2]] or h.get("colors", []),
            "pattern": h.get("pattern"), "attributes": attrs, "confidence": 0.35, "shape": dict(NO_SHAPE)}


VERIFY_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["same_garment", "issues"],
    "properties": {"same_garment": {"type": "boolean"},
                   "issues": {"type": "array", "maxItems": 4, "items": {"type": "string", "maxLength": 80}}},
}
VERIFY_PROMPT = ("Image 1 is a photo of one garment. Image 2 is a product photo generated from it. Is image 2 the SAME "
                 "garment: same type, colour, pattern, closure (buttons/zip/none), collar, sleeves, pockets and "
                 "proportions? Ignore background, lighting and wrinkles. Answer JSON; list real differences only.")


def same_garment(original: Image.Image, generated: Image.Image) -> tuple[bool, str]:
    """AI_VERIFY check of a generated product shot against the item photo (garments only, never people).
    No verifier available (keys off, cap reached, PC offline): accept, as before this check existed."""
    from . import providers

    def ok(t: str) -> bool:
        try:
            return isinstance(json.loads(t).get("same_garment"), bool)
        except (ValueError, AttributeError):
            return False
    text, meta = providers.json_task("verify", VERIFY_PROMPT, VERIFY_SCHEMA, [original, generated], local=None,
                                     max_tokens=200, image_side=512, validate=ok)
    if text is None:
        return True, "not verified (no verifier available)"
    d = json.loads(text)
    return bool(d["same_garment"]), "; ".join(d.get("issues") or []) or "same garment"
