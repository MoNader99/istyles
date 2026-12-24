#!/usr/bin/env python3
"""
Builds the I Styles mannequin bodies from MakeHuman's CC0 data: the hm08 base mesh, its shape targets, the game-engine
rig and its skin weights (MPFB2 data, copied from the anny wheel into tools/mannequin/data/mpfb2; see .gitignore).

For each base (feminine, masculine) it writes packages/mannequin/assets/body-<base>.bin: the coarse quad mesh (body,
tights and skirt helpers), skin weights, the skeleton, and one sparse morph target per slider end. The face is smoothed
away: the head is projected onto a smooth skull-and-jaw surface fitted to the real head, so the mannequin stays human
in its proportions but has no features. packages/mannequin/src/calibration.ts gets the measured heights and girths.

Run:  tools/mannequin/.venv-build/bin/python tools/mannequin/build.py [--obj]   (--obj also writes debug OBJs to out/)
"""
from __future__ import annotations

import gzip
import json
import math
import struct
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
DATA = HERE / 'data' / 'mpfb2'
REPO = HERE.parent.parent
ASSETS = REPO / 'packages' / 'mannequin' / 'assets'
CALIBRATION = REPO / 'packages' / 'mannequin' / 'src' / 'calibration.ts'
OUT = HERE / 'out'
SCALE = 0.1  # MakeHuman units are decimetres

# ---------------------------------------------------------------------------------------------------------------- data

def load_obj(path: Path):
    verts, groups, g = [], {}, None
    with open(path) as f:
        for line in f:
            if line.startswith('v '):
                verts.append([float(t) for t in line.split()[1:4]])
            elif line.startswith('g '):
                g = line.split()[1]
            elif line.startswith('f '):
                groups.setdefault(g, []).append([int(t.split('/')[0]) - 1 for t in line.split()[1:]])
    return np.array(verts, np.float64), {k: np.array(v, np.int64) for k, v in groups.items()}


V0, GROUPS = load_obj(DATA / '3dobjs' / 'base.obj')
N = len(V0)
VGROUPS = {k: np.concatenate([np.arange(a, b + 1) for a, b in r]) for k, r in
           json.load(open(DATA / 'mesh_metadata' / 'basemesh_vertex_groups.json')).items()}
TARGET_FILES = {p.name[:-len('.target.gz')]: p for p in (DATA / 'targets').rglob('*.target.gz')}
_cache: dict[str, tuple[np.ndarray, np.ndarray]] = {}


def target(name: str):
    """A MakeHuman target as (vertex indices, deltas), in MakeHuman units."""
    if name not in _cache:
        p = TARGET_FILES.get(name)
        if p is None:
            raise KeyError(f'no target {name}')
        with gzip.open(p, 'rt') as f:
            rows = [l.split() for l in f if l.strip() and not l.startswith('#')]
        a = np.array(rows, np.float64).reshape(-1, 4)
        _cache[name] = (a[:, 0].astype(np.int64), a[:, 1:4])
    return _cache[name]


def dense(name: str, w: float = 1.0) -> np.ndarray:
    d = np.zeros((N, 3))
    if w:
        i, dd = target(name)
        d[i] += dd * w
    return d


# ------------------------------------------------------------------------------------------------------ macro shapes
# MakeHuman's macro modifiers (apps/humanmodifier.py, human.py): every macro target is weighted by the product of the
# weights of the values it is named after. The formulas below are MakeHuman's own.

def tri(x: float, lo: str, mid: str, hi: str):
    return {lo: 1 - 2 * x, mid: 2 * x, hi: 0.0} if x < 0.5 else {lo: 0.0, mid: 2 - 2 * x, hi: 2 * x - 1}


def macro_terms(gender, age, muscle, weight, height, proportions, cup, firmness, race=None):
    race = race or {'african': 1 / 3, 'asian': 1 / 3, 'caucasian': 1 / 3}
    G = {'female': 1 - gender, 'male': gender}
    if age < 0.5:
        young = max(0.0, (age - 0.1875) * 3.2)
        A = {'baby': max(0.0, 1 - age * 5.333), 'child': max(0.0, min(1.0, 5.333 * age) - young), 'young': young, 'old': 0.0}
    else:
        old = max(0.0, age * 2 - 1)
        A = {'baby': 0.0, 'child': 0.0, 'young': 1 - old, 'old': old}
    M = tri(muscle, 'minmuscle', 'averagemuscle', 'maxmuscle')
    W = tri(weight, 'minweight', 'averageweight', 'maxweight')
    H = {'minheight': max(0.0, 1 - 2 * height), 'maxheight': max(0.0, 2 * height - 1)}
    P = {'uncommonproportions': max(0.0, 1 - 2 * proportions), 'idealproportions': max(0.0, 2 * proportions - 1)}
    C = tri(cup, 'mincup', 'averagecup', 'maxcup')
    F = tri(firmness, 'minfirmness', 'averagefirmness', 'maxfirmness')
    out = []
    for g, gw in G.items():
        for a, aw in A.items():
            if gw * aw <= 0:
                continue
            for r, rw in race.items():
                out.append((f'{r}-{g}-{a}', rw * gw * aw))
            for m, mw in M.items():
                for w, ww in W.items():
                    b = gw * aw * mw * ww
                    if b <= 0:
                        continue
                    out.append((f'universal-{g}-{a}-{m}-{w}', b))
                    out += [(f'{g}-{a}-{m}-{w}-{h}', b * hw) for h, hw in H.items()]
                    out += [(f'{g}-{a}-{m}-{w}-{p}', b * pw) for p, pw in P.items()]
                    if g == 'female':
                        out += [(f'{g}-{a}-{m}-{w}-{c}-{f}', b * cw * fw) for c, cw in C.items() for f, fw in F.items()
                                if not (c == 'averagecup' and f == 'averagefirmness')]
    return [(n, w) for n, w in out if w > 1e-9]


def macro(**kw) -> np.ndarray:
    d = np.zeros((N, 3))
    for n, w in macro_terms(**kw):
        i, dd = target(n)
        d[i] += dd * w
    return d


BASES = {
    # young adults (age 0.5 = 25 years), mannequin-ideal proportions; firmer bust like a display form
    'feminine': dict(gender=0.0, age=0.5, muscle=0.5, weight=0.5, height=0.5, proportions=0.9, cup=0.5, firmness=0.75),
    'masculine': dict(gender=1.0, age=0.5, muscle=0.55, weight=0.5, height=0.5, proportions=0.9, cup=0.5, firmness=0.5),
}
# each slider end: macro values that replace the base's, and/or local targets (name, weight)
SLIDERS = {
    'height': {'-': {'macro': {'height': None}}, '+': {'macro': {'height': None}}},  # per base: HEIGHT_ENDS
    'weight': {'-': {'macro': {'weight': 0.12}}, '+': {'macro': {'weight': 0.95}}},
    'muscle': {'-': {'macro': {'muscle': 0.12}}, '+': {'macro': {'muscle': 1.0}}},
    'shoulders': {'-': {'t': [('measure-shoulder-dist-decr', 1.0)]}, '+': {'t': [('measure-shoulder-dist-incr', 1.0), ('torso-vshape-incr', 0.4)]}},
    'bust': {'-': {'macro': {'cup': 0.0}, 't': [('measure-bust-circ-decr', 0.3)]},
             '+': {'macro': {'cup': 1.0}, 't': [('measure-bust-circ-incr', 0.5)]}},  # masculine: see BUST_M
    'waist': {'-': {'t': [('measure-waist-circ-decr', 1.0)]}, '+': {'t': [('measure-waist-circ-incr', 1.0)]}},
    'belly': {'-': {'t': [('stomach-pregnant-decr', 1.0)]}, '+': {'t': [('stomach-pregnant-incr', 0.55)]}},
    'hips': {'-': {'t': [('measure-hips-circ-decr', 1.0)]}, '+': {'t': [('measure-hips-circ-incr', 1.0)]}},
    'butt': {'-': {'t': [('buttocks-volume-decr', 1.0)]}, '+': {'t': [('buttocks-volume-incr', 1.0)]}},
    'thighs': {'-': {'t': [('measure-thigh-circ-decr', 1.0)]}, '+': {'t': [('measure-thigh-circ-incr', 1.0)]}},
    'calves': {'-': {'t': [('measure-calf-circ-decr', 1.0)]}, '+': {'t': [('measure-calf-circ-incr', 1.0)]}},
    'arms': {'-': {'t': [('measure-upperarm-circ-decr', 1.0), ('l-lowerarm-fat-decr', 0.5), ('r-lowerarm-fat-decr', 0.5)]},
             '+': {'t': [('measure-upperarm-circ-incr', 1.0), ('l-lowerarm-fat-incr', 0.5), ('r-lowerarm-fat-incr', 0.5)]}},
    'legs': {'-': {'t': [('measure-upperleg-height-decr', 0.45), ('measure-lowerleg-height-decr', 0.45)]},
             '+': {'t': [('measure-upperleg-height-incr', 0.45), ('measure-lowerleg-height-incr', 0.45)]}},
}
# MakeHuman's height macro is non-linear and huge at its ends; these give about 150-185 cm (feminine), 160-200 cm
HEIGHT_ENDS = {'feminine': {'-': 0.37, '+': 0.68}, 'masculine': {'-': 0.32, '+': 0.69}}
BUST_M = {'-': {'t': [('measure-bust-circ-decr', 1.0), ('torso-muscle-pectoral-decr', 0.6)]},
          '+': {'t': [('measure-bust-circ-incr', 1.0), ('torso-muscle-pectoral-incr', 0.8)]}}

# ----------------------------------------------------------------------------------------------------------- topology
BODY = np.arange(0, 13380)
QUADS = {k: GROUPS[g] for k, g in (('body', 'body'), ('tights', 'helper-tights'), ('skirt', 'helper-skirt'))}


def neighbours(quads: np.ndarray, n: int):
    """Vertex adjacency (edges of the quads) as a list of arrays."""
    e = np.concatenate([quads[:, [0, 1]], quads[:, [1, 2]], quads[:, [2, 3]], quads[:, [3, 0]]])
    e = np.unique(np.sort(e, axis=1), axis=0)
    nb = [[] for _ in range(n)]
    for a, b in e:
        nb[a].append(b)
        nb[b].append(a)
    return [np.array(x, np.int64) for x in nb], e


NB, EDGES = neighbours(QUADS['body'], N)


def smooth_operator(region: np.ndarray, fixed: np.ndarray, iters: int, lam=0.6):
    """A linear smoothing operator restricted to `region` (fixed vertices stay): returns f(P) applying `iters` steps."""
    region = np.setdiff1d(region, fixed)
    rows = np.concatenate([np.full(len(NB[v]), k) for k, v in enumerate(region)])
    cols = np.concatenate([NB[v] for v in region])
    deg = np.array([len(NB[v]) for v in region], np.float64)

    def f(P: np.ndarray):
        P = P.copy()
        for _ in range(iters):
            s = np.zeros((len(region), P.shape[1]))
            np.add.at(s, rows, P[cols])
            P[region] = (1 - lam) * P[region] + lam * s / deg[:, None]
        return P
    return f


# ------------------------------------------------------------------------------------------------------------ rig
RIG = json.load(open(DATA / 'rigs' / 'standard' / 'rig.game_engine.json'))
WEIGHTS = json.load(open(DATA / 'rigs' / 'standard' / 'weights.game_engine.json'))['weights']


def order_bones():
    names, done = [], set()
    def visit(n):
        if n in done:
            return
        p = RIG[n]['parent']
        if p:
            visit(p)
        done.add(n)
        names.append(n)
    for n in sorted(RIG):
        visit(n)
    return names


BONES = order_bones()
BI = {n: i for i, n in enumerate(BONES)}


def joint_spec(j):
    if j['strategy'] == 'CUBE':
        return VGROUPS[j['cube_name']]
    if j['strategy'] == 'MEAN':
        return np.array(j['vertex_indices'])
    raise ValueError(j['strategy'])


JOINTS = [(joint_spec(RIG[n]['head']), joint_spec(RIG[n]['tail'])) for n in BONES]


def joints(P: np.ndarray):
    """Bone heads and tails (B, 2, 3) from vertex positions: MakeHuman places joints at the centroid of their cubes."""
    return np.array([[P[h].mean(0), P[t].mean(0)] for h, t in JOINTS])


def skin(top=4):
    W = np.zeros((N, len(BONES)))
    for b, lst in WEIGHTS.items():
        a = np.array(lst, np.float64).reshape(-1, 2)
        W[a[:, 0].astype(np.int64), BI[b]] += a[:, 1]
    idx = np.argsort(-W, axis=1)[:, :top]
    w = np.take_along_axis(W, idx, 1)
    s = w.sum(1, keepdims=True)
    w = np.where(s > 0, w / np.maximum(s, 1e-12), 0)
    w[s[:, 0] == 0, 0] = 1  # unweighted helpers: on bone 0 (Root)
    return idx, w, W


SKIN_I, SKIN_W, SKIN_FULL = skin()

# ----------------------------------------------------------------------------------------------------- faceless head

def feature_vertices():
    """Vertices of the face's features (eyes, ears, nose, mouth, brows): what the head surface must not follow."""
    out = set()
    for name, p in TARGET_FILES.items():
        if p.parent.name in ('ears', 'eyes', 'nose', 'mouth', 'eyebrows') or name.startswith(('l-eye', 'r-eye')):
            i, d = target(name)
            out.update(i[np.linalg.norm(d, axis=1) > 1e-3].tolist())
    return np.array(sorted(v for v in out if v < 13380), np.int64)


HEAD = np.where(SKIN_FULL[BODY, BI['head']] >= 0.5)[0]
FEATURES = np.intersect1d(feature_vertices(), HEAD)


def region_boundary(region: np.ndarray):
    inside = np.zeros(N, bool)
    inside[region] = True
    q = QUADS['body']
    faces = q[inside[q].all(1)]
    e = np.sort(np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 3]], faces[:, [3, 0]]]), axis=1)
    u, c = np.unique(e, axis=0, return_counts=True)
    return np.unique(u[c == 1])


HEAD_EDGE = region_boundary(HEAD)
# a soft band near the neck cut: projected positions blend back into the real neck over two rings
def rings(seed: np.ndarray, region: np.ndarray, k: int):
    inr = np.zeros(N, bool)
    inr[region] = True
    dist = np.full(N, 99)
    dist[seed] = 0
    front = seed
    for r in range(1, k + 1):
        nxt = np.unique(np.concatenate([NB[v] for v in front]))
        nxt = nxt[(dist[nxt] == 99) & inr[nxt]]
        dist[nxt] = r
        front = nxt
    return dist


HEAD_RING = rings(HEAD_EDGE, HEAD, 4)
HEAD_RELAX = smooth_operator(HEAD, HEAD_EDGE, 1, lam=0.5)


def poly_basis(d: np.ndarray, deg: int):
    x, y, z = d[:, 0], d[:, 1], d[:, 2]
    cols = [x ** a * y ** b * z ** c for a in range(deg + 1) for b in range(deg + 1 - a) for c in range(deg + 1 - a - b)]
    return np.stack(cols, 1)


HEAD_DEG = 4


def vertex_areas(P: np.ndarray, quads: np.ndarray):
    a, b, c, d = (P[quads[:, k]] for k in range(4))
    area = 0.5 * (np.linalg.norm(np.cross(b - a, c - a), axis=1) + np.linalg.norm(np.cross(c - a, d - a), axis=1))
    out = np.zeros(len(P))
    for k in range(4):
        np.add.at(out, quads[:, k], area / 4)
    return out


STRONG = np.intersect1d(HEAD, np.array(sorted({int(v) for name, p in TARGET_FILES.items()
                                                  if p.parent.name in ('ears', 'eyes', 'nose', 'mouth', 'eyebrows')
                                                  for v, m in zip(target(name)[0], np.linalg.norm(target(name)[1], axis=1))
                                                  if m > 0.1 and v < 13380})))


def head_surface(P: np.ndarray):
    """A smooth radial surface r(d) around the skull's middle, fitted to the whole head by area (the face is densely
    modelled) and robustly: the nose, ears, eye pockets and mouth sit far off any smooth shape and drop out of the fit."""
    j = joints(P)
    hb = BI['head']
    c = j[hb, 0] * 0.45 + j[hb, 1] * 0.55  # between the head joint and the crown joint
    v = P[HEAD] - c
    r = np.linalg.norm(v, axis=1)
    d = v / r[:, None]
    A = poly_basis(d, HEAD_DEG)
    area = vertex_areas(P, QUADS['body'])[HEAD]
    w = area * ~np.isin(HEAD, STRONG)
    scale = 0.15  # 1.5 cm in MakeHuman units: Tukey's biweight cut-off
    for _ in range(8):
        Aw = A * w[:, None]
        coef = np.linalg.solve(A.T @ Aw + 1e-6 * np.eye(A.shape[1]), Aw.T @ r)
        res = r - A @ coef
        u = np.clip(res / scale, -1, 1)
        w = area * (1 - u * u) ** 2
    return c, coef


def head_radius(c, coef, d):
    return poly_basis(d, HEAD_DEG) @ coef


def order_loop(vs: np.ndarray):
    """The boundary vertices of the head region in order around the neck."""
    s = set(vs.tolist())
    loop = [int(vs[0])]
    prev = -1
    while True:
        nxt = [int(w) for w in NB[loop[-1]] if int(w) in s and int(w) != prev and int(w) not in loop[1:]]
        # follow boundary edges only: a neighbour on the loop that shares exactly one inside face
        nxt = [w for w in nxt if (min(loop[-1], w), max(loop[-1], w)) in HEAD_EDGE_PAIRS]
        if not nxt or nxt[0] == loop[0]:
            break
        prev = loop[-1]
        loop.append(nxt[0])
    return np.array(loop, np.int64)


def _edge_pairs(region):
    inside = np.zeros(N, bool)
    inside[region] = True
    q = QUADS['body']
    faces = q[inside[q].all(1)]
    e = np.sort(np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 3]], faces[:, [3, 0]]]), axis=1)
    u, c = np.unique(e, axis=0, return_counts=True)
    return {(int(a), int(b)) for a, b in u[c == 1]}, np.unique(faces)


HEAD_EDGE_PAIRS, HEAD_R = _edge_pairs(HEAD)


def head_directions(P: np.ndarray):
    """Directions from the skull's middle for every head vertex, fold-free whatever the face did: Tutte's embedding of
    the head (a disc bounded by the neck cut) on the unit disc, wrapped onto the sphere by an equal-area map from the
    crown (the disc's centre) to the neck cut (its rim, at each neck vertex's own direction)."""
    c, _ = head_surface(P)
    loop = order_loop(HEAD_EDGE)
    assert len(loop) == len(HEAD_EDGE), f'neck cut is not one loop ({len(loop)} of {len(HEAD_EDGE)})'
    v = P[loop] - c
    phi_b = np.unwrap(np.arctan2(v[:, 0], v[:, 2]))
    if phi_b[-1] < phi_b[0]:
        loop, phi_b, v = loop[::-1], phi_b[::-1], v[::-1]
    alpha_b = np.arccos(np.clip(v[:, 1] / np.linalg.norm(v, axis=1), -1, 1))
    interior = np.setdiff1d(HEAD_R, loop)
    pos = {int(w): k for k, w in enumerate(interior)}
    n = len(interior)
    L = np.zeros((n, n))
    rhs = np.zeros((n, 2))
    on = {int(w): (math.sin(p), math.cos(p)) for w, p in zip(loop, phi_b)}
    for k, w in enumerate(interior):
        L[k, k] = len(NB[w])
        for u in NB[w]:
            u = int(u)
            if u in pos:
                L[k, pos[u]] -= 1
            else:
                rhs[k] += on[u]
    uv = np.linalg.solve(L, rhs)
    rho = np.clip(np.linalg.norm(uv, axis=1), 0, 1)
    phi = np.arctan2(uv[:, 0], uv[:, 1])
    # the neck cut's polar angle at each azimuth (periodic interpolation), then Lambert's equal-area map
    pb = np.mod(phi_b, 2 * np.pi)
    o = np.argsort(pb)
    pb, ab = pb[o], alpha_b[o]
    pb = np.concatenate([pb[-1:] - 2 * np.pi, pb, pb[:1] + 2 * np.pi])
    ab = np.concatenate([ab[-1:], ab, ab[:1]])
    aB = np.interp(np.mod(phi, 2 * np.pi), pb, ab)
    alpha = np.arccos(np.clip(1 - rho ** 2 * (1 - np.cos(aB)), -1, 1))
    d_in = np.stack([np.sin(alpha) * np.sin(phi), np.cos(alpha), np.sin(alpha) * np.cos(phi)], 1)
    dirs = {int(w): d for w, d in zip(interior, d_in)}
    for w, vv in zip(loop, v):
        dirs[int(w)] = vv / np.linalg.norm(vv)
    out = []
    for w in HEAD:
        if int(w) in dirs:
            out.append(dirs[int(w)])
        else:  # a head-weighted vertex outside the region's faces: keeps its own direction
            vv = P[w] - c
            out.append(vv / np.linalg.norm(vv))
    return np.array(out), c


def faceless(P: np.ndarray, dirs: np.ndarray, c0: np.ndarray):
    """The head of P moved onto its own fitted surface, at the neutral body's directions (same for every shape)."""
    c, coef = head_surface(P)
    Q = P.copy()
    on = c + dirs * head_radius(c, coef, dirs)[:, None]
    t = np.clip(HEAD_RING[HEAD] / 4.0, 0, 1)
    t = t * t * (3 - 2 * t)
    Q[HEAD] = P[HEAD] * (1 - t[:, None]) + on * t[:, None]
    return Q


# ---------------------------------------------------------------------------------------------------------- nipples
NIPPLE = np.unique(np.concatenate([target(n)[0][np.linalg.norm(target(n)[1], axis=1) > 1e-4]
                                   for n in ('nipple-size-incr', 'nipple-point-incr')]))
NIPPLE = NIPPLE[NIPPLE < 13380]
NIPPLE_DIST = rings(NIPPLE, BODY, 6)
NIPPLE_SIDES = [np.where((NIPPLE_DIST <= 6) & (np.sign(V0[:, 0]) == s) & (np.arange(N) < 13380))[0] for s in (-1, 1)]


def _biharmonic(region_inner: np.ndarray, region_fixed: np.ndarray, X: np.ndarray = V0):
    """A thin-plate fill: the inner vertices placed so the surface bends as little as possible (cotangent bi-Laplacian,
    so the mesh's density does not matter), matching position and slope at the fixed rings around them.
    Returns f(P) -> P with the inner part replaced (a linear map, so it applies to every shape alike)."""
    allv = np.concatenate([region_inner, region_fixed])
    k = -np.ones(N, np.int64)
    k[allv] = np.arange(len(allv))
    n_in, n = len(region_inner), len(allv)
    q = QUADS['body']
    q = q[(k[q] >= 0).all(1)]
    tris = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
    C = np.zeros((n, n))
    mass = np.zeros(n)
    for t in tris:
        a, b, c = X[t]
        area = 0.5 * np.linalg.norm(np.cross(b - a, c - a))
        for i0, i1, i2 in ((0, 1, 2), (1, 2, 0), (2, 0, 1)):
            p0, p1, p2 = X[t[i0]], X[t[i1]], X[t[i2]]
            u, v = p1 - p0, p2 - p0
            cot = np.dot(u, v) / max(np.linalg.norm(np.cross(u, v)), 1e-12)
            a1, a2 = k[t[i1]], k[t[i2]]
            C[a1, a2] += 0.5 * cot
            C[a2, a1] += 0.5 * cot
        for i in t:
            mass[k[i]] += area / 3
    C -= np.diag(C.sum(1))
    # Laplacian rows only where the whole 1-ring of faces is inside the region
    full = np.array([all(k[u] >= 0 for u in NB[v]) for v in allv])
    L = (C / mass[:, None])[full]
    m = mass[full]
    A, B = L[:, :n_in], L[:, n_in:]
    M = A.T @ (A * m[:, None])
    solve = np.linalg.solve(M + 1e-12 * np.eye(n_in), (A * m[:, None]).T @ B)

    def f(P: np.ndarray):
        Q = P.copy()
        Q[region_inner] = -(solve @ P[region_fixed])
        return Q
    return f


NIPPLE_FILLS = [_biharmonic(side[NIPPLE_DIST[side] <= 1], side[(NIPPLE_DIST[side] >= 2) & (NIPPLE_DIST[side] <= 3)])
                for side in NIPPLE_SIDES]


def flatten_nipples(P: np.ndarray):
    """Display forms have no nipples: each breast's tip is refilled as the smoothest surface that continues the breast."""
    for f in NIPPLE_FILLS:
        P = f(P)
    return P


def mannequin_skin(P: np.ndarray, dirs, c0):
    """What makes a body a mannequin: no face, no nipples."""
    return flatten_nipples(faceless(P, dirs, c0))


# ------------------------------------------------------------------------------------------------------- measuring

ARMS = SKIN_FULL[:, [BI[b] for b in BONES if any(k in b for k in ('upperarm', 'lowerarm', 'hand', 'thumb', 'index', 'middle', 'ring', 'pinky'))]].sum(1) > 0.5


def girth(P: np.ndarray, y: float, torso_only=True):
    """A tape measure around the torso at height y (metres): the convex hull of the body's cross-section."""
    q = QUADS['body']
    tri = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
    if torso_only:
        tri = tri[~ARMS[tri].any(1)]
    a, b, c = P[tri[:, 0]], P[tri[:, 1]], P[tri[:, 2]]
    pts = []
    for p, q2 in ((a, b), (b, c), (c, a)):
        s = (p[:, 1] - y) * (q2[:, 1] - y)
        m = s < 0
        t = (y - p[m, 1]) / (q2[m, 1] - p[m, 1])
        pts.append(p[m] + (q2[m] - p[m]) * t[:, None])
    pts = np.concatenate(pts)[:, [0, 2]]
    if len(pts) < 3:
        return 0.0
    return hull_perimeter(pts)


def cross2(a, b):
    return a[0] * b[1] - a[1] * b[0]


def hull_perimeter(pts: np.ndarray):
    pts = np.unique(pts.round(6), axis=0)
    pts = pts[np.lexsort((pts[:, 1], pts[:, 0]))]
    def half(ps):
        h = []
        for p in ps:
            while len(h) >= 2 and cross2(h[-1] - h[-2], p - h[-2]) <= 0:
                h.pop()
            h.append(p)
        return h
    lo, up = half(pts), half(pts[::-1])
    hull = np.array(lo[:-1] + up[:-1])
    return float(np.linalg.norm(hull - np.roll(hull, -1, 0), axis=1).sum())


def measures(P: np.ndarray):
    """Height, bust, waist and hips (metres) of a body in metres with its feet at y = 0."""
    body = P[BODY]
    H = body[:, 1].max() - body[:, 1].min()
    j = joints(P)
    y_hip = j[BI['thigh_l'], 0, 1]
    y_sh = j[BI['upperarm_l'], 0, 1]
    ys = np.linspace(y_hip - 0.12 * H * 0.6, y_sh, 60)
    g = np.array([girth(P, y) for y in ys])
    mid = (ys > y_hip + (y_sh - y_hip) * 0.2) & (ys < y_hip + (y_sh - y_hip) * 0.7)
    low = ys < y_hip + (y_sh - y_hip) * 0.25
    waist = g[mid].min()
    hips = g[low].max()
    # bust: the tape goes round at the bust point, arms excluded
    y_bust = P[NIPPLE, 1].mean()  # where the nipples were: the bust point
    bust = girth(P, y_bust)
    # inseam: crotch to floor (the lowest point of the body's midline)
    mid_line = BODY[(np.abs(body[:, 0]) < 0.004) & (body[:, 1] < y_hip)]
    crotch = P[mid_line, 1].min() - body[:, 1].min()
    return {'height': float(H), 'bust': float(bust), 'waist': float(waist), 'hips': float(hips), 'inseam': float(crotch)}


# ------------------------------------------------------------------------------------------------------------ build

def slider_delta(base: str, key: str, end: str, neutral_md: np.ndarray):
    spec = (BUST_M if (key == 'bust' and base == 'masculine') else SLIDERS[key])[end]
    d = np.zeros((N, 3))
    if 'macro' in spec:
        mv = {k: (HEIGHT_ENDS[base][end] if v is None else v) for k, v in spec['macro'].items()}
        d += macro(**{**BASES[base], **mv}) - neutral_md
    for name, w in spec.get('t', []):
        d += dense(name, w)
    return d


def quantize(d: np.ndarray):
    """Sparse int16 deltas: the vertices that move, a scale (metres per unit) and the values."""
    mag = np.abs(d).max(1)
    idx = np.where(mag > 2e-5)[0]
    if len(idx) == 0:
        return idx.astype(np.uint32), 1.0, np.zeros((0, 3), np.int16)
    s = float(np.abs(d[idx]).max()) / 32767 or 1.0
    return idx.astype(np.uint32), s, np.round(d[idx] / s).astype(np.int16)


def write_bin(path: Path, header: dict, blobs: list[bytes]):
    off = 0
    for b in blobs:
        off += len(b)
    hj = json.dumps(header, separators=(',', ':')).encode()
    hj += b' ' * ((4 - len(hj) % 4) % 4)
    with open(path, 'wb') as f:
        f.write(b'IMQ1')
        f.write(struct.pack('<I', len(hj)))
        f.write(hj)
        for b in blobs:
            f.write(b)


class Blob:
    def __init__(self):
        self.parts: list[bytes] = []
        self.off = 0

    def add(self, a: np.ndarray):
        b = a.tobytes()
        pad = (4 - len(b) % 4) % 4
        ref = [self.off, int(a.size)]
        self.parts.append(b + b'\0' * pad)
        self.off += len(b) + pad
        return ref


def build(base: str, write_obj: bool):
    print(f'== {base}')
    neutral_md = macro(**BASES[base])
    P_mh = V0 + neutral_md
    dirs, c0 = head_directions(P_mh)
    P = mannequin_skin(P_mh, dirs, c0)
    ground = P[BODY, 1].min()

    def to_m(X):  # MakeHuman units → metres, feet on the floor
        Y = X * SCALE
        Y[:, 1] -= ground * SCALE
        return Y

    Pm = to_m(P)
    J = joints(Pm)
    meas = {'0': measures(Pm)}

    blob = Blob()
    meshes = {}
    for k, q in QUADS.items():
        meshes[k] = {'quads': blob.add(q.astype(np.uint32))}
    morphs = []
    for key in SLIDERS:
        for end in '-+':
            d_mh = slider_delta(base, key, end, neutral_md)
            # the mannequin's own head and chest for the changed body, minus the neutral mannequin
            P2 = mannequin_skin(P_mh + d_mh, dirs, c0)
            d = (P2 - P) * SCALE
            Pm2 = Pm + d
            dj = joints(Pm2) - J
            # keep the soles on the floor is the viewer's job (it knows the pose); here deltas stay pure
            idx, s, q16 = quantize(d)
            morphs.append({'key': key, 'end': end, 'scale': s, 'idx': blob.add(idx), 'd': blob.add(q16),
                           'joints': dj.round(6).tolist()})
            m2 = Pm2.copy()
            m2[:, 1] -= m2[BODY, 1].min()
            meas[f'{key}{end}'] = measures(m2)
            print(f'  {key}{end}: {len(idx)} vertices, max {np.abs(d).max() * 100:.1f} cm')
    header = {
        'base': base, 'unit': 'm', 'vertexCount': int(N),
        'position': blob.add(Pm.astype(np.float32)),
        'skinIndex': blob.add(SKIN_I.astype(np.uint8)),
        'skinWeight': blob.add(np.round(SKIN_W * 255).astype(np.uint8)),
        'meshes': meshes,
        'groups': {'head': blob.add(HEAD.astype(np.uint32)), 'nipple': blob.add(NIPPLE.astype(np.uint32))},
        # roll: Blender's bone roll (radians) from the rig, so the viewer can rebuild each bone's own axes (y along the
        # bone, x its bending axis) for posing; heads/tails here are y-up (Blender's are z-up)
        'bones': [{'name': n, 'parent': BI[RIG[n]['parent']] if RIG[n]['parent'] else -1, 'roll': float(RIG[n].get('roll', 0.0)),
                   'head': J[i, 0].round(6).tolist(), 'tail': J[i, 1].round(6).tolist()} for i, n in enumerate(BONES)],
        'morphs': morphs,
        'license': 'Mesh, targets, rig and weights: MakeHuman / MPFB2, CC0 1.0. Build: I Styles.',
    }
    ASSETS.mkdir(parents=True, exist_ok=True)
    write_bin(ASSETS / f'body-{base}.bin', header, blob.parts)
    print(f'  wrote {ASSETS / f"body-{base}.bin"} ({(ASSETS / f"body-{base}.bin").stat().st_size / 1e6:.2f} MB)')
    if write_obj:
        OUT.mkdir(exist_ok=True)
        with open(OUT / f'{base}.obj', 'w') as f:
            for p in Pm[:13380]:
                f.write(f'v {p[0]:.5f} {p[1]:.5f} {p[2]:.5f}\n')
            for qd in QUADS['body']:
                f.write('f ' + ' '.join(str(i + 1) for i in qd) + '\n')
    return meas


def main():
    write_obj = '--obj' in sys.argv
    print(f'head: {len(HEAD)} vertices ({len(FEATURES)} features, {len(HEAD_EDGE)} on the neck cut); nipples {len(NIPPLE)}')
    cal = {b: build(b, write_obj) for b in BASES}
    lines = ['// Generated by tools/mannequin/build.py: measured on the built bodies (metres). Do not edit.',
             'export type Measures = { height: number; bust: number; waist: number; hips: number; inseam: number };',
             'export const CALIBRATION: Record<"feminine" | "masculine", Record<string, Measures>> = ' +
             json.dumps({b: {k: {m: round(v, 4) for m, v in d.items()} for k, d in c.items()} for b, c in cal.items()}, indent=2) + ';', '']
    CALIBRATION.write_text('\n'.join(lines))
    for b, c in cal.items():
        print(b, {k: round(v * 100, 1) for k, v in c['0'].items()}, 'height range', round(c['height-']['height'] * 100), round(c['height+']['height'] * 100))


if __name__ == '__main__':
    main()
