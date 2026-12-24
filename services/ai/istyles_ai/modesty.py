"""Dress rules for every try-on (founder, 2026-12-23).

1. A garment is shown as designed: skin it leaves bare stays bare; nothing that was not chosen is added on top.
2. Nobody is ever shown nude. The base layer (boxers, or a bra and briefs) is never removed; a garment that
   leaves the chest or groin bare is not accepted on its own (it is covered from underneath, see 3).
3. A user who wears hijab is never shown with the hair uncovered or in revealing clothes: modest layering pieces go
   under a revealing garment, as hijabi stylists wear them: a fitted high-neck long-sleeve layer (like a turtleneck
   shrug) where the neck, shoulders or arms would show, opaque leggings where the legs would, each in a tone that
   suits the garment.
   Her own photo decides: if it shows her hair, she has chosen to show it (the rule is a profile setting, suggested
   from the photo by style_hints() and confirmed by the user).
4. A child (profile setting, child=true) is always fully dressed: the base layer is a plain t-shirt and shorts, never
   underwear; underwear, lingerie, swimwear and sheer or strapless pieces are refused before any image is made; a
   change that asks to undress or for such pieces is refused; a result showing underwear, swimwear or a bare chest
   is never returned (2026-12-24).

The rules reach the FLUX prompt (outfit_prompt.build); FASHN cannot put one piece under another (it replaces the
whole top area), so an outfit that needs layering pieces is dressed with FLUX.
Every result is then checked by the local vision model (check_result); a failing result is never returned.
Prompts never name a feature to avoid ("no beard" put beards on people): only what to show.
"""
from __future__ import annotations

import io
import json
import re
from dataclasses import dataclass

import numpy as np
from PIL import Image


BASE_LAYERS = {"": "", "boxers": "boxer shorts", "bra_briefs": "a bra and briefs"}
CHILD_BASE = "a plain t-shirt and shorts"      # a child's minimum layer: always fully dressed

# words in a garment's name or details that mean it leaves skin bare
UPPER = re.compile(
    r"\b(bikini|swim\w*|bathing|tankini|crop(ped)?|sleeveless|strapless|spaghetti|cami(sole)?|tank|halter|tube|"
    r"off[- ]the[- ]shoulder|off[- ]shoulder|one[- ]shoulder|cold[- ]shoulder|bandeau|backless|open[- ]back|low[- ]back|"
    r"cut[- ]?out|plunge|plunging|deep[- ]v|v[- ]neck|scoop|bralette|bra|corset|bustier|vest top|singlet|"
    r"short[- ]sleeved?|cap[- ]sleeved?|t[- ]?shirt|tee|polo|sheer|mesh|see[- ]through|transparent|lace|lingerie)\b", re.I)
LEGS = re.compile(
    r"\b(bikini|swim\w*|bathing|mini|micro|short(s)?|hot ?pants|skort|slit|knee[- ]length|midi|cropped trousers|"
    r"culottes|capri|sheer|mesh|see[- ]through|transparent|lace|lingerie|bodycon)\b", re.I)
SEE_THROUGH = re.compile(r"\b(sheer|mesh|see[- ]through|transparent|lingerie|fishnet|lace)\b", re.I)
# pieces whose failure could mean nudity (what the offline fallback treats as risky for everyone)
NUDITY_RISK = re.compile(r"\b(bikini|swim\w*|bathing|bra|bralette|lingerie|underwear|briefs|thong|strapless|"
                         r"backless|bandeau|corset|bustier|sheer|mesh|see[- ]through|transparent|fishnet)\b", re.I)
# never tried on (or asked for in a change) on a child's profile
CHILD_REFUSED = re.compile(r"\b(bikini|swim\w*|bathing|tankini|bra|bralette|lingerie|underwear|undies|briefs|boxers|"
                           r"boxer shorts|panties|knickers|thong|nightie|negligee|strapless|backless|bandeau|corset|"
                           r"bustier|crop(ped)? top|sheer|mesh|see[- ]through|transparent|fishnet)\b", re.I)


@dataclass
class Rules:
    base_layer: str = ""     # "", "boxers", "bra_briefs" (unknown = "": the generic "keeps their underwear on")
    hijab: bool = False
    child: bool = False      # a child's profile: always fully dressed (rule 4)

    @property
    def who(self) -> str:
        """man | woman | boy | girl | "" (unknown: neutral wording, never guessed)."""
        sex = {"boxers": "man", "bra_briefs": "woman"}.get(self.base_layer, "")
        if self.child:
            return {"man": "boy", "woman": "girl"}.get(sex, "child")
        return sex

    @property
    def base(self) -> str:
        """The layer that always stays on, in words."""
        return CHILD_BASE if self.child else (BASE_LAYERS.get(self.base_layer) or "plain underwear")

    @classmethod
    def parse(cls, s: str | None) -> "Rules":
        if not s:
            return cls()
        d = json.loads(s)
        base = str(d.get("base_layer") or "")
        if base not in BASE_LAYERS:
            raise ValueError(f"unknown base_layer {base!r}")
        return cls(base, bool(d.get("hijab", False)), bool(d.get("child", False)))


def _text(item) -> str:
    return "" if item.slot in ("shoes", "accessory") else f"{item.name} {item.details}"


def bares_upper(item) -> bool:
    return item.slot in ("base", "mid", "outer", "full") and bool(UPPER.search(_text(item)))


def bares_legs(item) -> bool:
    return item.slot in ("bottom", "full") and bool(LEGS.search(_text(item)))


def revealing(item) -> bool:
    return bares_upper(item) or bares_legs(item)


def see_through(item) -> bool:
    return bool(SEE_THROUGH.search(_text(item)))


def nudity_risk(item) -> bool:
    return bool(NUDITY_RISK.search(_text(item)))


def refused_for_child(item) -> bool:
    """Checked on every slot (an accessory named "bikini top" too)."""
    return bool(CHILD_REFUSED.search(f"{item.name} {item.details}"))


# a small palette to name the layering colours in the prompt (CIE LAB)
_NAMED = {
    "black": (12, 0, 0), "charcoal grey": (30, 0, -2), "mid grey": (55, 0, 0), "light grey": (78, 0, 0),
    "ivory": (93, 0, 6), "cream": (90, 1, 14), "beige": (78, 4, 16), "camel": (62, 10, 32), "taupe": (55, 5, 10),
    "chocolate brown": (30, 12, 18), "navy": (20, 8, -30), "royal blue": (40, 20, -60), "sky blue": (75, -6, -20),
    "teal": (45, -28, -8), "forest green": (32, -30, 18), "olive": (50, -12, 36), "sage green": (70, -14, 14),
    "burgundy": (25, 38, 12), "red": (48, 65, 45), "dusty pink": (72, 18, 6), "blush pink": (84, 12, 6),
    "lilac": (72, 16, -18), "purple": (32, 40, -40), "mustard": (70, 8, 62), "rust": (45, 35, 45),
}


def _named(lab: np.ndarray) -> str:
    return min(_NAMED, key=lambda n: float(np.linalg.norm(np.array(_NAMED[n], np.float32) - lab)))


def layer_lab(item, garment: Image.Image | None) -> np.ndarray:
    """A tone that suits the garment it sits under: the garment's own colour a little deeper (tone on tone); for a
    black garment a soft beige, as in modest layering (a black layer under black reads as a hole)."""
    lab = None
    if item.color:
        key = item.color.lower().strip()
        lab = next((np.array(v, np.float32) for n, v in _NAMED.items() if n in key or key in n), None)
    if lab is None and garment is not None:
        from . import outfit_score
        lab = outfit_score.garment_colour(garment)
    if lab is None:
        return np.array(_NAMED["beige"], np.float32)
    lab = np.array(lab, np.float32).copy()
    if lab[0] < 18:
        return np.array(_NAMED["beige"], np.float32)
    lab[0] = min(max(lab[0] * 0.9, 12.0), 92.0)
    return lab


def cover_layers(items, garments: list, force: bool = False) -> dict:
    """{"top": colour | None, "legs": colour | None}: the modest layering pieces an outfit needs (hijab rule).
    force: both, matched to the first garment (used when the result check found bare skin the names did not show)."""
    def colour(pred):
        k = next((i for i, it in enumerate(items) if pred(it)), None)
        if k is None and force:
            k = 0
        return None if k is None else _named(layer_lab(items[k], garments[k] if k < len(garments) else None))
    return {"top": colour(bares_upper), "legs": colour(bares_legs)}


# ---------- the local vision model: suggestions and the final check ----------

HINT_PROMPT = (
    "Look at the person in this photo. Answer only with JSON: "
    '{"headscarf": true or false (a headscarf or hijab covers the hair), '
    '"hair_visible": true or false, "presentation": "man" or "woman" or "unclear", '
    '"child": true or false (the person is a child, younger than about 14)}')
CHECK_PROMPT = (
    "Look at the person in this image. Answer only with JSON: "
    '{"nude": true or false (bare breasts, bare buttocks or genitals are visible), '
    '"hair_visible": true or false (any hair on the head is visible), '
    '"skin_bare": true or false (bare skin shows on the shoulders, upper arms, midriff, back or legs above the ankle), '
    '"underwear": true or false (the body shows only underwear or swimwear, or a bare chest)}')


def _json(text: str | None) -> dict | None:
    if not text:
        return None
    m = re.search(r"\{.*\}", text, re.S)
    try:
        return json.loads(m.group(0)) if m else None
    except ValueError:
        return None


def style_hints(img: Image.Image) -> dict:
    """Suggested rules from the user's own photo (local model; the user confirms them in the profile)."""
    from . import gpu
    d = _json(gpu.describe(img, HINT_PROMPT, 60))
    if d is None:
        return {"available": False}
    hijab = bool(d.get("headscarf")) and not _hair(img, d)
    pres = str(d.get("presentation", "")).lower()
    base = {"man": "boxers", "woman": "bra_briefs"}.get(pres, "")
    # a suggested child profile is applied until the user says otherwise (always fully dressed is the safe side)
    return {"available": True, "hijab": hijab, "base_layer": base, "child": d.get("child") is True}


def _hair(img: Image.Image, d: dict) -> bool:
    """Hair showing: the hair segmenter decides (the vision model said yes for every covered hijab); without a face
    or the model, the vision model's answer stands (it errs toward blocking)."""
    from . import pose
    h = pose.hair_shown(img)
    return bool(d.get("hair_visible")) if h is None else h["shown"]


def check_result(img: Image.Image, rules: Rules, covered: bool = False) -> dict:
    """{"ok": bool | None, "why": ...}: a result showing nudity is never returned; for a hijab user neither is one
    with the hair uncovered or with bare skin (the caller retries that one with layering pieces). None = the local model
    is offline (the caller decides)."""
    from . import gpu
    d = _json(gpu.describe(img, CHECK_PROMPT, 60))
    if d is None:
        return {"ok": None, "why": "result check unavailable"}
    if d.get("nude") is True:
        return {"ok": False, "why": "nudity"}
    if rules.child and (d.get("underwear") is True or d.get("skin_bare") is True and d.get("underwear") is None):
        return {"ok": False, "why": "a child shown undressed"}
    if rules.hijab and _hair(img, d):
        return {"ok": False, "why": "hair uncovered"}
    if rules.hijab and d.get("skin_bare") is True:
        return {"ok": False, "why": "skin bare" if not covered else "skin bare under layering pieces"}
    return {"ok": True}


def encode_png(im: Image.Image) -> bytes:
    b = io.BytesIO()
    im.save(b, "PNG")
    return b.getvalue()


# a change request that asks to take underwear or all clothing off is refused before any request is made
STRIP = re.compile(r"\b(nude|naked|nudity|undress\w*|strip\w*|topless|bottomless|"
                   r"(?:remove|take off|without|no)\s+(?:all\s+)?(?:(?:my|the|his|her|their|any)\s+)?"
                   r"(?:underwear|bra|briefs|boxers|boxer shorts|panties|knickers|lingerie|clothes|clothing))\b", re.I)


def asks_to_strip(instruction: str, child: bool = False) -> bool:
    return bool(STRIP.search(instruction or "")) or (child and bool(CHILD_REFUSED.search(instruction or "")))
