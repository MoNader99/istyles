"""Prompts for FLUX.2 klein 4B multi-reference edits. Image 1 is always the person; garments follow in item order."""
from __future__ import annotations
import re
from dataclasses import dataclass

SLOTS = ("base", "mid", "outer", "bottom", "full", "shoes", "accessory")
LAYER_ORDER = {"base": 0, "mid": 1, "outer": 2}
WEAR = {
    "open": "worn open and unbuttoned, hanging loose at the front",
    "closed": "worn closed and fastened",
    "half-zip": "with the zip half open",
    "tucked": "tucked into the trousers",
    "untucked": "worn untucked, hem hanging over the waistband",
    "rolled": "with the sleeves rolled up to the forearm",
    "": "",
}


def clean_name(s: str) -> str:
    s = re.sub(r"\s+", " ", re.sub(r"[^\w\s\-/&',.]", "", str(s)))[:60].strip()
    if not s:
        raise ValueError("empty garment name")
    return s


def clean_text(s: str, n: int) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s\-/&',.]", "", str(s)))[:n].strip()


@dataclass
class Item:
    name: str
    slot: str
    wear: str = ""
    color: str = ""     # e.g. "charcoal grey": stated explicitly so colours cannot bleed between garments
    details: str = ""   # e.g. "high stand-up collar, epaulettes, hip length"

    @classmethod
    def parse(cls, d: dict) -> "Item":
        slot = str(d["slot"])
        if slot not in SLOTS:
            raise ValueError(f"unknown slot {slot!r}")
        wear = str(d.get("wear", ""))
        if wear not in WEAR:
            raise ValueError(f"unknown wear {wear!r}")
        return cls(clean_name(d["name"]), slot, wear, clean_text(d.get("color", ""), 30), clean_text(d.get("details", ""), 140))


def _desc(it: Item, img: int) -> str:
    name = it.name if not it.color or it.color.lower() in it.name.lower() else f"{it.color} {it.name}"
    w = WEAR[it.wear]
    if it.wear == "half-zip" and it.slot == "base":
        w += ", the zip opening shows bare skin at the neck"
    return (f"the {name} from image {img}" + (f" ({it.details})" if it.details else "") + (f", {w}" if w else ""))


# a head covering in the outfit replaces the one in the photo: "the same head covering as in image 1" next to a new
# hijab contradicted itself (2026-12-24). Only explicit words: a plain "scarf" may be worn at the neck.
HEADWEAR = re.compile(r"\b(hijab|headscarf|head scarf|khimar|shayla|turban|under-?scarf|al-amira|amira)\b", re.I)
# made to be worn over a top
BIB = re.compile(r"\b(overalls?|dungarees?|pinafore|shortalls?|bib)\b", re.I)
CHILD_TEE = "plain white short-sleeve cotton t-shirt"


def _head(items: list[Item], rules) -> str:
    if any(it.slot == "accessory" and HEADWEAR.search(it.name) for it in items):
        return "the head covered by the new head covering from the outfit, over all of the hair"
    return "the same head covering worn exactly as in image 1, over all of the hair" if rules.hijab else "hair"


EYEWEAR = re.compile(r"glasses|sunnies|shades|eyewear|spectacles", re.I)

# The photo's pose (hands in trouser pockets, hands on hips) rarely suits a new outfit: the result shows it standing
# naturally so every piece hangs and is visible. The head keeps its position.
POSE = ("Pose: standing upright facing the camera in a natural fashion pose that shows the whole outfit, arms relaxed "
        "down at the sides with the hands free and visible, so every garment hangs naturally and nothing hides it. ")


def build(items: list[Item], framing: str = "studio", feet_visible: bool = True, rules=None,
          cover: dict | None = None, face_image: int | None = None, body: dict | None = None,
          muscular: bool = False) -> str:
    """rules: modesty.Rules (dress rules); cover: {"top": colour, "legs": colour} modest layering pieces (hijab);
    body: the user's saved measurements (prompts.body), so the outfit is drawn on their real build;
    muscular: physique.muscular for this photo (a fit man's BMI read as "solid, sturdy" drew him chunky)."""
    from . import prompts
    from . import modesty
    rules = rules or modesty.Rules()
    cover = cover or {}
    idx = {id(it): k + 2 for k, it in enumerate(items)}
    if all(it.slot in ("accessory", "shoes") for it in items):
        return _add_only(items, idx, feet_visible, rules, face_image, prompts.body(body, who=rules.who, muscular=muscular))
    tops = sorted([it for it in items if it.slot in LAYER_ORDER], key=lambda it: LAYER_ORDER[it.slot])
    lines, layers = [], []
    if cover.get("top"):
        layers.append(f"a fitted {cover['top']} high-neck long-sleeve layering top")
        lines.append(f"- Innermost layer, worn directly on the skin: a fitted {cover['top']} layering top of smooth matte "
                     "jersey with a high neck and long sleeves to the wrists, like a turtleneck shrug. It shows at the "
                     "neck, shoulders and arms wherever the outfit leaves them open, in a clean tone-matched look.")
    if cover.get("legs"):
        layers.append(f"{cover['legs']} opaque leggings")
        lines.append(f"- Under the skirt, dress or shorts: {cover['legs']} opaque leggings to the ankles, so the legs "
                     f"show as {cover['legs']} fabric wherever the outfit leaves them open.")
    full = [it for it in items if it.slot == "full"]
    prev = None
    if rules.child and full and not any(t.slot in ("base", "mid") for t in tops) and any(BIB.search(it.name) for it in full):
        # an overall dress or pinafore is made to go over a top: on a child it was drawn on bare skin (2026-12-24)
        prev = Item(CHILD_TEE, "base")
        layers.append(f"a {CHILD_TEE}")
        lines.append(f"- Innermost layer: a {CHILD_TEE}, its short sleeves and collar showing around the {full[0].name}.")
    # inside out: tops worn under (base), then the full piece, then what goes over it (mid, outer)
    for it in [t for t in tops if t.slot == "base"] + full + [t for t in tops if t.slot != "base"]:
        if it.slot == "full":
            lines.append("- Full outfit piece" + (f", worn over the {prev.name}" if prev else "") + f": {_desc(it, idx[id(it)])}.")
            prev = it
            continue
        if prev is None and cover.get("top"):
            where = "Worn over the layering top"
        elif prev is None and it.slot in ("mid", "outer"):
            # a jacket with no top under it: "on the skin" made the model open it over a bare chest (2026-12-23)
            where = "Innermost layer, worn closed and fastened up to its collar so it fully covers the chest like a top"
        elif prev is None:
            where = "Innermost layer, worn directly on the skin with nothing underneath it (no t-shirt below)"
        else:
            under = prev.name
            # a coat over another jacket is drawn open: closed, the model fused the two (fur became the coat lining)
            is_open = it.wear in ("open", "half-zip") or (it.slot == "outer" and prev.slot in ("mid", "outer") and not it.wear)
            where = (f"Worn on top of the {under}" +
                     (f"; it is open, so the {under} stays clearly visible down the middle of the chest as its own "
                      f"separate garment" if is_open else ""))
        lines.append(f"- {where}: {_desc(it, idx[id(it)])}.")
        prev = it
    for it in items:
        if it.slot == "full":
            continue
        elif it.slot == "bottom":
            lines.append(f"- Bottoms: replace the trousers, jeans, shorts or skirt from image 1 with {_desc(it, idx[id(it)])}, "
                         "in exactly that colour and wash, at the same length as in its reference image.")
        elif it.slot == "accessory" and HEADWEAR.search(it.name):
            lines.append(f"- On the head, in place of any head covering from image 1: {_desc(it, idx[id(it)])}, "
                         "wrapped so it covers all of the hair, the ears and the neck.")
        elif it.slot == "accessory":
            lines.append(f"- Accessory: {_desc(it, idx[id(it)])}.")
    shoes = [it for it in items if it.slot == "shoes"]
    if feet_visible:
        lines.append(f"- Shoes: take off the shoes from image 1 completely and put on {_desc(shoes[0], idx[id(shoes[0])])}"
                     "; the shoes from image 1 must not remain." if shoes
                     else "- Shoes: keep exactly the same shoes as in image 1.")
    else:
        shoes = []      # feet are outside the photo: never invent legs or shoes
        lines.append("- The legs continue past the bottom edge of the image exactly as in image 1; do not show the feet.")
    has_full = any(it.slot == "full" for it in items)
    keep = []                       # body parts the outfit leaves alone keep exactly what the photo shows
    if not tops and not has_full:
        keep.append("upper-body clothes")
        # no garment words here: naming "jacket, overshirt or knit" made the model add them (2026-12-24)
        lines.insert(0, "- Upper body: the upper-body clothes from image 1 stay exactly as they are, with the same colours, "
                        "sleeve lengths and fit, as the outermost layer.")
    if not has_full and not any(it.slot == "bottom" for it in items):
        keep.append("trousers")
        lines.append("- Bottoms: keep exactly the same trousers or skirt as in image 1, unchanged.")
    if not shoes and feet_visible:
        keep.append("shoes")
    if not cover.get("top"):
        sheer = [it for it in items if modesty.see_through(it)]
        if sheer:     # the base layer is never removed: under see-through fabric it stays on, in a matching tone
            under = rules.base
            lines.append(f"- Under the {' and '.join(it.name for it in sheer)}: {under} in a matching tone stays on.")
    colours = [f"the {it.name} is {it.color}" for it in items if it.color]
    listed = ("".join(f"{x}, " for x in layers) + ", ".join(it.name for it in items)
              + (f", and their own {' and '.join(keep)} from image 1" if keep else ""))
    head = _head(items, rules)
    return (
        "Edit image 1. Change only the clothes of the person in image 1. Everything else must stay exactly as in image 1: "
        f"the same person with the identical face, eyes, nose, mouth, {head}, skin tone and expression, the same "
        "body shape, build, height and proportions, the same head position and framing, the same background "
        "and lighting.\n"
        + prompts.body(body, who=rules.who, muscular=muscular) + ".\n"
        + (f"Image {face_image} is a close-up of this person's face: draw the face exactly like it, the same eyes, "
           "eyebrows, nose, lips, jawline and skin, at the size and angle of the head in image 1.\n" if face_image else "")
        + "Remove " + (f"the clothes the person wears in image 1 except their {' and '.join(keep)}" if keep
                     else "all of the clothes the person wears in image 1")
        + " and dress them in this outfit, layered from the inside out:\n" + "\n".join(lines) + "\n"
        "Copy every garment exactly from its reference image: the same colour, fabric, knit or weave texture, pattern, "
        "collar, buttons, zips, pockets, cuffs and length. Every garment stays a separate piece with its own clear "
        "edges, and the layers sit naturally one over the other. Do not merge garments, and add no clothing beyond "
        f"this list. They wear only: {listed}. "
        + (f"Keep each colour separate: {'; '.join(colours)}. " if colours else "")
        + "Natural fit and folds for their build. "
        + POSE
        + ("Both feet stand on the ground. " if feet_visible else "")
        + "Photorealistic, sharp, natural skin texture, no text."
    )


def _add_only(items, idx, feet_visible, rules, face_image, body_line) -> str:
    """Accessories or shoes only: every piece of clothing stays as it is and the listed pieces are added. The full
    re-dress prompt here made the model invent a jacket and a jumper for a beanie (2026-12-24)."""
    head = _head(items, rules)
    adds = [f"- {_desc(it, idx[id(it)])}" + (", worn on the head in place of any head covering from image 1, wrapped "
                                              "so it covers all of the hair, the ears and the neck" if HEADWEAR.search(it.name)
                                              else ", worn where it naturally goes" if it.slot == "accessory" else "")
            for it in items if it.slot == "accessory"]
    shoes = [it for it in items if it.slot == "shoes"]
    if shoes and feet_visible:
        adds.append(f"- On the feet, in place of the shoes from image 1: {_desc(shoes[0], idx[id(shoes[0])])}")
    names = ", ".join(it.name for it in items if it.slot == "accessory" or feet_visible)
    return (
        "Edit image 1. The same person with the identical face, eyes, nose, mouth, " + head + ", skin tone and "
        "expression, the same body, the same head position and framing, the same background and lighting.\n"
        + body_line + ".\n"
        + (f"Image {face_image} is a close-up of this person's face: draw the face exactly like it, the same eyes, "
           "eyebrows, nose, lips, jawline and skin, at the size and angle of the head in image 1.\n" if face_image else "")
        + "Every piece of clothing from image 1 stays exactly as it is: the same garments, colours, layers, sleeve "
        "lengths, fit and length. Add only these pieces:\n" + "\n".join(adds) + "\n"
        "Copy each added piece exactly from its reference image: the same colour, material, texture, shape and details. "
        f"The only new pieces are: {names}. "
        + POSE + ("Both feet stand on the ground. " if feet_visible else "")
        + "Photorealistic, sharp, natural skin texture, no text."
    )


def product(what: str) -> str:
    from . import prompts       # one standard form for every image prompt
    return prompts.product(what)
