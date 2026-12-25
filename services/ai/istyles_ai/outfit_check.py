"""Is every listed piece actually in the picture? The local vision model on the PC (Qwen3-VL) checks each try-on
version against the outfit before ranking, so a version that dropped a piece (a coat, a jacket) or left the chest
uncovered is never shown first. Offline -> None (ranking falls back to face and colour)."""
from __future__ import annotations

import re

from PIL import Image

from . import outfit_prompt

CHECK = ("Look at the person in this photo. For each numbered clothing item below, answer whether the person is "
         "clearly wearing or holding it. Also answer whether their chest is uncovered (bare skin or only underwear "
         "visible between the neck and the waist). Reply with JSON only: "
         '{{"items": [true or false for each item, in order], "chest_uncovered": true or false}}\n{items}')

CHECKED_SLOTS = ("base", "mid", "outer", "bottom", "full", "shoes")
# Accessories the picture can show at a glance are checked too: a try-on without the beanie or the bag he chose was
# shown as complete (2026-12-25). Jewellery, watches and perfume are too small to judge from a full-length photo.
SEEN = re.compile(r"\b(bag|tote|backpack|clutch|purse|satchel|crossbody|handbag|hat|cap|beanie|beret|bucket|fedora|"
                  r"scarf|shawl|snood|belt|glasses|sunglasses|sunnies|shades|eyewear|gloves?|tie|bow ?tie|umbrella)s?\b", re.I)
SMALL = re.compile(r"\b(rings?|earrings?|necklace|pendant|chain|bracelet|bangle|anklet|watch|jewel\w*|perfume|fragrance|"
                   r"cologne|cufflinks?|brooch|pin|hair ?(clip|tie|band))\b", re.I)


def checked(it: outfit_prompt.Item) -> bool:
    """Whether the vision check judges this piece: every garment, and accessories big enough to see."""
    if it.slot in CHECKED_SLOTS:
        return True
    if it.slot != "accessory":
        return False
    return bool(SEEN.search(it.name)) or not SMALL.search(it.name)


def _short(it: outfit_prompt.Item) -> str:
    return f"{it.color} {it.name}".strip() if it.color and it.color.lower() not in it.name.lower() else it.name


def check(img: Image.Image, items: list[outfit_prompt.Item]) -> dict | None:
    from . import gpu, modesty
    pieces = [it for it in items if checked(it)]
    if not pieces:
        return {"present": 0, "of": 0, "missing": [], "chest_uncovered": None}
    listing = "\n".join(f"{k + 1}. {_short(it)}" for k, it in enumerate(pieces))
    d = modesty._json(gpu.describe(img, CHECK.format(items=listing), 120))
    if not d or not isinstance(d.get("items"), list):
        return None
    got = [bool(x) for x in d["items"][:len(pieces)]] + [False] * max(0, len(pieces) - len(d["items"]))
    return {"present": sum(got), "of": len(pieces), "missing": [p.name for p, ok in zip(pieces, got) if not ok],
            "chest_uncovered": d.get("chest_uncovered") if isinstance(d.get("chest_uncovered"), bool) else None}
