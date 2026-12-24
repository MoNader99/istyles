#!/usr/bin/env python3
"""Dev tool: a built body with slider values applied (the viewer's rule), as an OBJ with its feet on the floor.
usage: shape_obj.py <base> <out.obj> key=value ...   (values 0..1, 0.5 = the base body)"""
import json
import struct
import sys
from pathlib import Path

import numpy as np

ASSETS = Path(__file__).resolve().parent.parent.parent / 'packages' / 'mannequin' / 'assets'


def load(base: str):
    b = (ASSETS / f'body-{base}.bin').read_bytes()
    assert b[:4] == b'IMQ1'
    n = struct.unpack('<I', b[4:8])[0]
    h = json.loads(b[8:8 + n])
    data = b[8 + n:]
    def arr(ref, dt, cols=1):
        off, count = ref
        a = np.frombuffer(data, dt, count, off)
        return a.reshape(-1, cols) if cols > 1 else a
    return h, arr


def shaped(base: str, values: dict):
    h, arr = load(base)
    P = arr(h['position'], np.float32, 3).astype(np.float64).copy()
    for m in h['morphs']:
        s = values.get(m['key'], 0.5)
        t = (s - 0.5) * 2
        w = -t if m['end'] == '-' else t
        if w <= 0:
            continue
        idx = arr(m['idx'], np.uint32)
        d = arr(m['d'], np.int16, 3).astype(np.float64) * m['scale']
        P[idx] += d * w
    quads = arr(h['meshes']['body']['quads'], np.uint32, 4)
    P[:, 1] -= P[:13380, 1].min()
    return P, quads


if __name__ == '__main__':
    base, out = sys.argv[1], sys.argv[2]
    vals = {k: float(v) for k, v in (a.split('=') for a in sys.argv[3:])}
    P, q = shaped(base, vals)
    with open(out, 'w') as f:
        for p in P[:13380]:
            f.write(f'v {p[0]:.5f} {p[1]:.5f} {p[2]:.5f}\n')
        for qd in q:
            f.write('f ' + ' '.join(str(int(i) + 1) for i in qd) + '\n')
    print(out, 'height', round(P[:13380, 1].max(), 3))
