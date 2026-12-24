"""Product photo experiments: item phone photo -> isolated (BiRefNet) -> FLUX product shot, local only (never the
paid provider). Run: PYTHONPATH=. .venv/bin/python -m lab.exp_product <config> [item ...]"""
from __future__ import annotations

import os
import sys

from PIL import Image

from istyles_ai import garment, garment_ai, outfit_prompt, prompts
from . import lab
from .items import ITEMS

SLOT_VIEW = {
    "shoes": "the pair shown together at a three-quarter side view, side by side",
    "accessory": "laid out neatly so its whole shape is visible",
}


def product_prompt(cfg: dict, name: str, slot: str) -> str:
    if cfg["prompt"] == "prod":
        return outfit_prompt.product(outfit_prompt.clean_name(name))
    # v2: ghost-mannequin (invisible mannequin) for clothes, so the garment shows its worn 3D shape and true length;
    # flat lay kept for accessories, a pair view for shoes
    if slot in ("shoes", "accessory"):
        view = SLOT_VIEW[slot]
    else:
        view = ("shown on an invisible ghost mannequin, as if worn by an invisible person, with natural volume, "
                "the neckline and sleeves open, the front fully visible and symmetrical")
    return prompts.compose(
        f"Professional e-commerce catalogue photo of this exact {name}, shown alone, {view}",
        "Keep the garment identical to image 1: the same colour, fabric texture, pattern and print, stitching, "
        "buttons, zips, pockets, labels, length and proportions",
        "Neatly pressed and smooth, and remove everything that is not this garment",
        f"Front view, centred, the whole item in frame with even margins, on {prompts.STUDIO}, soft natural shadow, "
        "crisp focus, high detail fabric texture")


CONFIGS = {
    "prod": {"prompt": "prod", "size": (768, 960), "ref": 768},
    "prod1024": {"prompt": "prod", "size": (1024, 1280), "ref": 1024},
    "v2": {"prompt": "v2", "size": (768, 960), "ref": 768},
    "v2_1024": {"prompt": "v2", "size": (1024, 1280), "ref": 1024},
}


def run(name: str, ids: list[str]):
    cfg = CONFIGS[name]
    d = lab.out_dir("product", name)
    sheet = []
    for iid, slot, nm, _ in ITEMS:
        if ids and iid not in ids:
            continue
        done = os.path.join(d, f"{iid}.png")
        if os.path.exists(done):            # resume a run cut short (an offline PC worker)
            sheet += [(Image.open(os.path.join(lab.ROOT, "items", f"SCENARIO-ITEM-{iid}.png")).convert("RGB"), f"{iid} photo"),
                      (Image.open(done).convert("RGB"), iid)]
            continue
        data = open(os.path.join(lab.ROOT, "items", f"SCENARIO-ITEM-{iid}.png"), "rb").read()
        img = garment_ai.prepare(garment.load(data))
        mask, _ = garment_ai.item_mask(img)
        item = garment_ai.isolate(img, mask)
        w, h = cfg["size"]
        out, secs = lab.gen(product_prompt(cfg, nm, slot), [item], w, h, 4, 1, ref_max_side=cfg["ref"])
        lab.save(out, os.path.join(d, f"{iid}.png"))
        sheet.append((img, f"{iid} photo"))
        sheet.append((out, f"{iid} {secs}s"))
        print(name, iid, secs, flush=True)
    lab.sheet(sheet, os.path.join(d, "sheet.jpg"), cell_h=380, cols=8)


if __name__ == "__main__":
    run(sys.argv[1], sys.argv[2:])
