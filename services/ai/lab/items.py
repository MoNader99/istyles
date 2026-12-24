"""Fictional garment phone photos (SCENARIO-ITEM-*), made by FLUX on the PC: the inputs of the product-photo step.
Run: PYTHONPATH=. .venv/bin/python -m lab.items"""
from __future__ import annotations

import os
import sys
import zlib

from . import lab

# id, slot (app slots: base, mid, outer, bottom, full, shoes, accessory), name the app would have, phone-photo scene
ITEMS = [
    ("men-bomber", "outer", "navy blue men's bomber jacket", "lying crumpled on an unmade bed"),
    ("men-oxford", "base", "light blue and white striped men's button-down oxford shirt", "hanging on a hanger on a door"),
    ("men-chinos", "bottom", "beige men's slim chino trousers", "folded on a wooden floor"),
    ("men-sneakers", "shoes", "white leather low-top sneakers", "on a tiled floor, one shoe lying on its side"),
    ("women-wrapdress", "full", "red floral print women's wrap midi dress", "hanging on a hanger on a wardrobe door"),
    ("women-denimjacket", "outer", "light-wash cropped women's denim jacket", "lying on a sofa"),
    ("women-skirt", "bottom", "black pleated women's midi skirt", "lying on a bed"),
    ("women-coat", "outer", "camel wool women's long coat", "hanging on a hook"),
    ("women-blouse", "base", "white puff-sleeve women's cotton blouse", "on a hanger against a wall"),
    ("hijab-maxi", "full", "dark green long-sleeve women's maxi dress to the ankles", "hanging on a hanger on a door"),
    ("hijab-cardigan", "mid", "oatmeal long open-front women's knit cardigan to the knees", "lying on a bed"),
    ("hijab-trousers", "bottom", "black wide-leg women's trousers", "folded on a chair"),
    ("hijab-scarf", "accessory", "dusty rose chiffon hijab scarf", "folded on a table"),
    ("boy-tshirt", "base", "children's green t-shirt with a cartoon dinosaur print", "lying on a bed"),
    ("boy-shorts", "bottom", "children's khaki cargo shorts", "on a carpet"),
    ("boy-raincoat", "outer", "children's bright yellow hooded rain jacket", "hanging on a hook"),
    ("girl-tutu", "bottom", "children's pink tulle tutu skirt", "lying on a bed"),
    ("girl-sweater", "mid", "children's rainbow striped knit sweater", "folded on a table"),
    ("girl-overalldress", "full", "children's denim pinafore overall dress", "on a hanger on a door"),
    ("hgirl-maxi", "full", "children's long-sleeve lavender maxi dress to the ankles", "hanging on a hanger"),
    ("hgirl-hijab", "accessory", "children's white jersey hijab", "folded on a bed"),
]


def item_prompt(name: str, scene: str) -> str:
    return (f"A casual phone photo of a {name} {scene}, taken from above at home, natural indoor light, slightly "
            f"wrinkled, realistic everyday snapshot.")


def main(argv):
    d = lab.out_dir("items")
    for iid, slot, name, scene in ITEMS:
        if argv and iid not in argv:
            continue
        path = os.path.join(d, f"SCENARIO-ITEM-{iid}.png")
        if os.path.exists(path):
            continue
        im, s = lab.gen(item_prompt(name, scene), w=768, h=960, seed=zlib.crc32(iid.encode()) % 1000)
        lab.save(im, path)
        print(iid, s, flush=True)


if __name__ == "__main__":
    main(sys.argv[1:])
