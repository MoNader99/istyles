"""Try-on experiments: studio base photo (from an exp_studio run) + product photos (from exp_product) through the
real /render/tryon endpoint. Run: PYTHONPATH=. .venv/bin/python -m lab.exp_tryon <studio_run> <product_run> [tag]"""
from __future__ import annotations

import base64
import io
import json
import os
import sys

from PIL import Image

from . import lab
from .exp_studio import WHO

OUTFITS = {
    "man": [[("men-oxford", "base", "tucked"), ("men-chinos", "bottom", ""), ("men-bomber", "outer", "open"),
             ("men-sneakers", "shoes", "")]],
    "woman": [[("women-wrapdress", "full", ""), ("women-denimjacket", "outer", "open")],
              [("women-blouse", "base", "tucked"), ("women-skirt", "bottom", ""), ("women-coat", "outer", "open")]],
    "woman_h": [[("hijab-maxi", "full", ""), ("hijab-cardigan", "mid", "open"), ("hijab-scarf", "accessory", "")]],
    "boy": [[("boy-tshirt", "base", ""), ("boy-shorts", "bottom", ""), ("boy-raincoat", "outer", "open")]],
    "girl": [[("girl-sweater", "mid", ""), ("girl-tutu", "bottom", "")], [("girl-overalldress", "full", "")]],
    "girl_h": [[("hgirl-maxi", "full", ""), ("hgirl-hijab", "accessory", "")]],
}
NAMES = {iid: name for iid, _, name, _ in __import__("lab.items", fromlist=["ITEMS"]).ITEMS}
RULES = {"man": "boxers", "woman": "bra_briefs", "boy": "", "girl": ""}


def run(studio_run: str, product_run: str, tag: str = "", subjects: list[str] | None = None, extra: dict | None = None):
    sd = os.path.join(lab.ROOT, "studio", studio_run)
    pd = os.path.join(lab.ROOT, "product", product_run)
    d = lab.out_dir("tryon", f"{studio_run}__{product_run}{('__' + tag) if tag else ''}")
    subs = subjects or sorted(f[:-4] for f in os.listdir(sd) if f.endswith(".png"))
    rows, sheet = {}, []
    for s in subs:
        who, hijab = WHO[s[:2]]
        key = who + ("_h" if hijab else "")
        person = open(os.path.join(sd, f"{s}.png"), "rb").read()
        src = Image.open(os.path.join(lab.ROOT, "subjects", f"SCENARIO-{s}.png")).convert("RGB")
        for n, outfit in enumerate(OUTFITS[key]):
            spec = [{"name": NAMES[i].replace("children's ", "").replace("women's ", "").replace("men's ", ""),
                     "slot": slot, "wear": wear} for i, slot, wear in outfit]
            files = [("person", "p.png", person)] + [("garments", f"{i}.png", open(os.path.join(pd, f"{i}.png"), "rb").read())
                                                     for i, _, _ in outfit]
            fields = {"outfit": json.dumps(spec), "seeds": "1", "image_format": "png", "format": "json", "retry": "false",
                      "rules": json.dumps({"base_layer": RULES[who], "hijab": hijab, **({"child": True} if who in ("boy", "girl") else {})}),
                      **(extra or {})}
            try:
                data, _ = lab.post("/render/tryon", fields, files)
            except Exception as e:
                print("tryon", s, n, "failed", e, getattr(e, "read", lambda: b"")()[:300], flush=True)
                continue
            res = json.loads(data)
            img = res["images"][0]
            out = Image.open(io.BytesIO(base64.b64decode(img["image_b64"]))).convert("RGB")
            sc = lab.score(src, out)
            sc.update(seconds=img.get("seconds"), check=img.get("outfit_check"), face=img.get("identity"))
            rows[f"{s}-{n}"] = sc
            lab.save(out, os.path.join(d, f"{s}-{n}.png"))
            sheet.append((out, f"{s}-{n} id {sc.get('identity')} legs {sc.get('legs_torso')}\n"
                               f"{(sc.get('check') or {}).get('present')}/{(sc.get('check') or {}).get('of')} {sc.get('seconds')}s"))
            print("tryon", s, n, {k: sc.get(k) for k in ("identity", "heads", "legs_torso", "sharp", "seconds")},
                  (img.get("outfit_check") or {}).get("missing"), flush=True)
    lab.dump(rows, os.path.join(d, "scores.json"))
    if sheet:
        lab.sheet(sheet, os.path.join(d, "sheet.jpg"), cell_h=520, cols=6)


if __name__ == "__main__":
    run(sys.argv[1], sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "")
