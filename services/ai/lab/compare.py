"""Compare studio runs: per config, median/min of the measured scores, adults and children apart.
Run: PYTHONPATH=. .venv/bin/python -m lab.compare [run ...]"""
from __future__ import annotations

import json
import os
import statistics as st
import sys

from . import lab

KEYS = ("identity", "hip_frac", "legs_torso", "heads", "sh_face", "sharp", "face_px")
KIDS = ("B", "G", "K")


def summary(run: str, sub: str = "studio") -> dict:
    p = os.path.join(lab.ROOT, sub, run, "scores.json")
    d = json.load(open(p))
    rows = d.get("rows", d)
    out = {}
    for grp, pick in (("adults", lambda k: k[0] not in KIDS), ("kids", lambda k: k[0] in KIDS)):
        r = [v for k, v in rows.items() if pick(k)]
        g = {}
        for k in KEYS:
            vals = [x[k] for x in r if isinstance(x.get(k), (int, float))]
            if vals:
                g[k] = (round(st.median(vals), 2), round(min(vals), 2))
        out[grp] = g
    return out


if __name__ == "__main__":
    runs = sys.argv[1:] or sorted(os.listdir(os.path.join(lab.ROOT, "studio")))
    for r in runs:
        try:
            s = summary(r)
        except (OSError, ValueError):
            continue
        for grp, g in s.items():
            print(f"{r:24s} {grp:6s} " + "  ".join(f"{k} {v[0]}/{v[1]}" for k, v in g.items()))
