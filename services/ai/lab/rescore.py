"""Recompute the scores of an existing studio run (after a new measure is added). Run: python -m lab.rescore <run>..."""
import json
import os
import sys

from PIL import Image

from . import lab

for run in sys.argv[1:]:
    p = os.path.join(lab.ROOT, "studio", run, "scores.json")
    d = json.load(open(p))
    for s, row in d["rows"].items():
        src = Image.open(os.path.join(lab.ROOT, "subjects", f"SCENARIO-{s}.png")).convert("RGB")
        out = Image.open(os.path.join(lab.ROOT, "studio", run, f"{s}.png")).convert("RGB")
        row.update({k: v for k, v in lab.score(src, out).items() if k != "identity"})
    lab.dump(d, p)
    print("rescored", run, flush=True)
