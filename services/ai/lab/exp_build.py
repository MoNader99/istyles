"""How well the local vision model reads each person's build from a casual photo (baggy clothes included), against
the true build of the fictional subjects. Run: PYTHONPATH=. .venv/bin/python -m lab.exp_build [whole|framed]"""
from __future__ import annotations

import collections
import glob
import os
import sys

from PIL import Image

from istyles_ai import person_prep
from . import lab
from .subjects import BUILD, RANK


def main(mode: str = "framed"):
    rows = {}
    for path in sorted(glob.glob(os.path.join(lab.ROOT, "subjects", "SCENARIO-*.png"))):
        s = os.path.basename(path)[9:-4]
        if s[:2] not in BUILD:
            continue
        im = Image.open(path).convert("RGB")
        if mode == "framed":
            f, meta = person_prep.frame(im)
            im = meta["hires"] if meta.get("hires") is not None else f
        r = lab.build_of(im)
        rows[s] = {"truth": BUILD[s[:2]], **r}
        print(s, rows[s], flush=True)
    conf = collections.Counter((r["truth"], r.get("build", "?")) for r in rows.values())
    exact = sum(r["truth"] == r.get("build") for r in rows.values())
    near = sum(abs(RANK[r["truth"]] - RANK.get(r.get("build"), 9)) <= 1 for r in rows.values())
    print("CONFUSION (truth -> read):")
    for (t, g), n in sorted(conf.items()):
        print(f"  {t:10s} -> {g:10s} {n}")
    print(f"SUMMARY {mode}: exact {exact}/{len(rows)}, within one step {near}/{len(rows)}")
    lab.dump(rows, os.path.join(lab.out_dir("build"), f"{mode}.json"))


if __name__ == "__main__":
    main(*(sys.argv[1:2] or ["framed"]))
