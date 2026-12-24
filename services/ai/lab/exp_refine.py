"""Face detail pass on an existing studio run: <run> -> <run>_refined. Run: python -m lab.exp_refine <run> [subject...]"""
from __future__ import annotations

import json
import os
import sys

from PIL import Image

from istyles_ai import person_prep
from . import lab, proportion
from .exp_studio import WHO
from .refine import refine_face


def run(src_run: str, subjects: list[str], seed: int = 3):
    d0 = os.path.join(lab.ROOT, "studio", src_run)
    name = src_run + "_refined"
    d = lab.out_dir("studio", name)
    old = json.load(open(os.path.join(d0, "scores.json")))
    rows, sheet = {}, []
    for s in subjects or sorted(old["rows"]):
        who, hijab = WHO[s[:2]]
        src = Image.open(os.path.join(lab.ROOT, "subjects", f"SCENARIO-{s}.png")).convert("RGB")
        photo, _ = proportion.correct(src, child=who in ("boy", "girl"))
        framed, meta = person_prep.frame(photo)
        face_ref = person_prep.face_reference(meta, framed)
        im = Image.open(os.path.join(d0, f"{s}.png")).convert("RGB")
        out, info = refine_face(im, face_ref, hijab=hijab, seed=seed)
        out = person_prep.restage(out)
        sc = lab.score(src, out)
        sc["refine"] = info
        sc["fix"] = old["rows"][s].get("fix")
        rows[s] = sc
        lab.save(out, os.path.join(d, f"{s}.png"))
        b = old["rows"][s]
        sheet += [(im.crop(info["box"]) if info.get("refined") else im, f"{s} before id {b.get('identity')} sharp {b.get('sharp')}"),
                  (out.crop(info["box"]) if info.get("refined") else out, f"{s} after id {sc.get('identity')} sharp {sc.get('sharp')}")]
        print("refine", s, {k: sc.get(k) for k in ("identity", "sharp")}, "was", {k: b.get(k) for k in ("identity", "sharp")}, flush=True)
    lab.dump({"config": {"refined_from": src_run}, "rows": rows}, os.path.join(d, "scores.json"))
    lab.sheet(sheet, os.path.join(d, "sheet.jpg"), cell_h=360, cols=8)


if __name__ == "__main__":
    run(sys.argv[1], sys.argv[2:])
