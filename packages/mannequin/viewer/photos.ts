/**
 * Clothes as their own photos: each piece's front view (a cut-out on an invisible mannequin) is laid over the body
 * at the body's scale, so it keeps its own outline, length, folds and print. The photo becomes a closed shell around
 * the body: a front sheet just off the body (or the layer under it), a back sheet behind it, the two meeting at the
 * piece's sides and shoulders. It hangs straight down from the chest and seat like cloth, spans the gap between the
 * legs under a skirt, and is skinned to the bones nearest to it, so it moves with every pose. Shoes stay 3D shells
 * (garments.ts); a hanging arm turns to run down the middle of its sleeve.
 */
import * as THREE from 'three';
import type { BodyAsset } from '../src/asset';
import { alphaAt, notAlone, readPhoto, shoulderCorner, type Mask, type PhotoFit, type PhotoKind } from '../src/photo-fit';
import type { CutLabels } from '../src/garment';
import { BODY_VERTS, skinned } from './fit-pose';
import type { BodyCtx, WornInput } from './garments';

// ------------------------------------------------------------------------------------------------------ body maps
const CELL = 0.005;
const X0 = -0.75, NX = 300;
const Y0 = -0.05, NY = 430;
const YTOP = Y0 + NY * CELL;
const ARM = /^(upperarm|lowerarm|hand|thumb_\d\d|index_\d\d|middle_\d\d|ring_\d\d|pinky_\d\d)_(l|r)$/;

type V3 = { x: number; y: number; z: number };
export type BodyMaps = {
  /** whole body, front (max z) and back (min z) per 5 mm cell; -/+Infinity where empty */
  front: Float32Array; back: Float32Array;
  /** the same without the arms, and the arms alone */
  tFront: Float32Array; tBack: Float32Array; aFront: Float32Array; aBack: Float32Array;
  /** posed coarse body vertices and how much the arms move each */
  posed: Float32Array; armW: Float32Array;
  shoulder: { y: number; half: number };
  neck: number; armpit: number; waist: number; hip: number; crotch: number; knee: number; ankle: number; floor: number;
  shoulderJoint: Record<'l' | 'r', V3>; elbow: Record<'l' | 'r', V3>; wrist: Record<'l' | 'r', V3>;
};

const ix = (x: number) => Math.floor((x - X0) / CELL);
const iy = (y: number) => Math.floor((y - Y0) / CELL);

const armCache = new WeakMap<BodyAsset, Float32Array>();
function armWeights(asset: BodyAsset) {
  let a = armCache.get(asset);
  if (a) return a;
  const isArm = asset.bones.map((b) => ARM.test(b.name));
  a = new Float32Array(BODY_VERTS);
  for (let v = 0; v < BODY_VERTS; v++) for (let k = 0; k < 4; k++) if (isArm[asset.skinIndex[v * 4 + k]]) a[v] += asset.skinWeight[v * 4 + k];
  armCache.set(asset, a);
  return a;
}

/** Fills the depth maps with one triangle (cell centres inside it). */
function raster(P: Float32Array, a: number, b: number, c: number, front: Float32Array, back: Float32Array) {
  const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
  const bx = P[b * 3], by = P[b * 3 + 1], bz = P[b * 3 + 2];
  const cx = P[c * 3], cy = P[c * 3 + 1], cz = P[c * 3 + 2];
  const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
  if (Math.abs(d) < 1e-12) return;
  const i0 = Math.max(0, ix(Math.min(ax, bx, cx))), i1 = Math.min(NX - 1, ix(Math.max(ax, bx, cx)));
  const j0 = Math.max(0, iy(Math.min(ay, by, cy))), j1 = Math.min(NY - 1, iy(Math.max(ay, by, cy)));
  for (let j = j0; j <= j1; j++) {
    const y = Y0 + (j + 0.5) * CELL;
    for (let i = i0; i <= i1; i++) {
      const x = X0 + (i + 0.5) * CELL;
      const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d;
      const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-4 || l2 < -1e-4 || l3 < -1e-4) continue;
      const z = l1 * az + l2 * bz + l3 * cz, k = j * NX + i;
      if (z > front[k]) front[k] = z;
      if (z < back[k]) back[k] = z;
    }
  }
}

/** Reads the body in its current pose (the bones as they stand; the caller squares the turntable). */
export function measureBody(body: BodyCtx): BodyMaps {
  const { asset, coarse, mesh } = body;
  const sk = mesh.skeleton;
  mesh.updateMatrixWorld(true);
  const posed = new Float32Array(BODY_VERTS * 3), v = new THREE.Vector3();
  for (let i = 0; i < BODY_VERTS; i++) { skinned(i, coarse, asset, sk, v); posed[i * 3] = v.x; posed[i * 3 + 1] = v.y; posed[i * 3 + 2] = v.z; }
  const armW = armWeights(asset);
  const n = NX * NY;
  const front = new Float32Array(n).fill(-Infinity), back = new Float32Array(n).fill(Infinity);
  const tFront = new Float32Array(n).fill(-Infinity), tBack = new Float32Array(n).fill(Infinity);
  const aFront = new Float32Array(n).fill(-Infinity), aBack = new Float32Array(n).fill(Infinity);
  const q = asset.quads.body;
  for (let f = 0; f < q.length; f += 4) {
    const a = q[f], b = q[f + 1], c = q[f + 2], d = q[f + 3];
    raster(posed, a, b, c, front, back); raster(posed, a, c, d, front, back);
    if ((armW[a] + armW[b] + armW[c] + armW[d]) / 4 < 0.5) { raster(posed, a, b, c, tFront, tBack); raster(posed, a, c, d, tFront, tBack); }
    else { raster(posed, a, b, c, aFront, aBack); raster(posed, a, c, d, aFront, aBack); }
  }
  const bone = (name: string) => sk.bones[asset.bones.findIndex((b) => b.name === name)];
  const at = (name: string) => { const p = bone(name).getWorldPosition(new THREE.Vector3()); return { x: p.x, y: p.y, z: p.z }; };
  const neck = at('neck_01').y;
  const S = { l: at('upperarm_l'), r: at('upperarm_r') };
  const wrist = { l: at('hand_l'), r: at('hand_r') }, elbow = { l: at('lowerarm_l'), r: at('lowerarm_r') };
  const armpit = S.l.y - 0.32 * Math.hypot(S.l.x - elbow.l.x, S.l.y - elbow.l.y);
  let floor = Infinity;
  for (let i = 0; i < BODY_VERTS; i++) floor = Math.min(floor, posed[i * 3 + 1]);
  const knee = (at('calf_l').y + at('calf_r').y) / 2, ankle = (at('foot_l').y + at('foot_r').y) / 2;
  const thigh = (at('thigh_l').y + at('thigh_r').y) / 2;
  // the crotch: going down the middle from the pelvis until the legs part
  const mid = ix(0);
  let crotch = thigh - 0.08;
  for (let j = iy(at('pelvis').y); j > iy(thigh - 0.14); j--) {
    if (!Number.isFinite(tFront[j * NX + mid]) && !Number.isFinite(tFront[j * NX + mid - 1]) && !Number.isFinite(tFront[j * NX + mid + 1])) { crotch = Y0 + (j + 1) * CELL; break; }
  }
  const width = (y: number) => { const e = torsoExtent({ tFront } as BodyMaps, y); return e ? e[1] - e[0] : NaN; };
  let waist = (crotch + armpit) / 2, wmin = Infinity;
  for (let y = crotch + 0.12; y < armpit - 0.06; y += CELL) { const w = width(y); if (w < wmin) { wmin = w; waist = y; } }
  let hip = crotch + 0.08, wmax = -Infinity;
  for (let y = crotch + 0.03; y < waist - 0.05; y += CELL) { const w = width(y); if (w > wmax) { wmax = w; hip = y; } }
  // the shoulders, read like a garment photo's: on the front silhouette, rows from the top
  const half = new Float32Array(NY).fill(NaN);
  for (let r = 0; r < NY; r++) {
    const j = NY - 1 - r;
    let lo = -1, hi = -1;
    for (let i = 0; i < NX; i++) if (Number.isFinite(front[j * NX + i])) { if (lo < 0) lo = i; hi = i; }
    if (lo >= 0) half[r] = (hi - lo) / 2;
  }
  const rowOf = (y: number) => Math.round((YTOP - y) / CELL);
  const corner = shoulderCorner(half, rowOf(neck), rowOf(armpit - 0.04), 0.85 / CELL);
  const shoulder = corner ? { y: YTOP - corner.row * CELL, half: corner.half * CELL } : { y: S.l.y + 0.03, half: (S.l.x - S.r.x) / 2 + 0.05 };
  return { front, back, tFront, tBack, aFront, aBack, posed, armW, shoulder, neck, armpit, waist, hip, crotch, knee, ankle, floor, shoulderJoint: S, elbow, wrist };
}

/** The torso's (or legs') leftmost and rightmost x at a height, without the arms. */
export function torsoExtent(m: Pick<BodyMaps, 'tFront'>, y: number): [number, number] | null {
  const j = iy(y);
  if (j < 0 || j >= NY) return null;
  let lo = -1, hi = -1;
  for (let i = 0; i < NX; i++) if (Number.isFinite(m.tFront[j * NX + i])) { if (lo < 0) lo = i; hi = i; }
  return lo < 0 ? null : [X0 + lo * CELL, X0 + (hi + 1) * CELL];
}

/** Each leg's left and right edge at a height (below the crotch), from the arm-less map. */
function legRuns(m: BodyMaps, y: number): Partial<Record<'l' | 'r', [number, number]>> {
  const j = iy(y);
  if (j < 0 || j >= NY) return {};
  const out: Partial<Record<'l' | 'r', [number, number]>> = {};
  let s = -1;
  const found: [number, number][] = [];
  for (let i = 0; i <= NX; i++) {
    const on = i < NX && Number.isFinite(m.tFront[j * NX + i]);
    if (on && s < 0) s = i;
    if (!on && s >= 0) { found.push([X0 + s * CELL, X0 + i * CELL]); s = -1; }
  }
  for (const r of found) {
    const side = (r[0] + r[1]) / 2 >= 0 ? 'l' : 'r';
    const cur = out[side];
    if (!cur || r[1] - r[0] > cur[1] - cur[0]) out[side] = r;
  }
  return out;
}

// --------------------------------------------------------------------------------------------------- the photos
type Loaded = { url: string; tex: THREE.Texture; mask: Mask } | null;
const MASK_W = 256;

/** Loads a photo: the texture (colours bled past the outline, so its edge never darkens) and a small alpha mask. */
async function loadPhoto(url: string): Promise<Loaded> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.decoding = 'async';
  await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('cannot load ' + url)); img.src = url; });
  const W = img.naturalWidth, H = img.naturalHeight;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  const data = g.getImageData(0, 0, W, H);
  bleed(data.data, W, H);
  const tex = new THREE.DataTexture(new Uint8Array(data.data.buffer), W, H, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  const mh = Math.max(1, Math.round((H / W) * MASK_W));
  const mc = document.createElement('canvas');
  mc.width = MASK_W; mc.height = mh;
  const mg = mc.getContext('2d', { willReadFrequently: true })!;
  mg.drawImage(img, 0, 0, MASK_W, mh);
  const md = mg.getImageData(0, 0, MASK_W, mh).data;
  const a = new Uint8Array(MASK_W * mh);
  for (let i = 0; i < a.length; i++) a[i] = md[i * 4 + 3];
  return { url, tex, mask: { w: MASK_W, h: mh, a } };
}

/** Gives clear pixels the colour of the nearest opaque ones (rings out to 24 px), so filtering at the edge keeps the colour. */
function bleed(px: Uint8ClampedArray, W: number, H: number) {
  const n = W * H;
  // 1 = has a colour, 2 = waiting in the current ring
  const state = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (px[i * 4 + 3] >= 128) state[i] = 1;
  let ring: number[] = [];
  const queue = (i: number) => { if (!state[i]) { state[i] = 2; ring.push(i); } };
  for (let i = 0; i < n; i++) {
    if (state[i] !== 1) continue;
    const x = i % W, y = (i / W) | 0;
    if (x > 0) queue(i - 1);
    if (x < W - 1) queue(i + 1);
    if (y > 0) queue(i - W);
    if (y < H - 1) queue(i + W);
  }
  for (let step = 0; step < 24 && ring.length; step++) {
    const cur = ring;
    ring = [];
    for (const i of cur) {
      const x = i % W, y = (i / W) | 0;
      let r = 0, g = 0, b = 0, c = 0;
      const take = (j: number) => { if (state[j] === 1) { r += px[j * 4]; g += px[j * 4 + 1]; b += px[j * 4 + 2]; c++; } };
      if (x > 0) take(i - 1);
      if (x < W - 1) take(i + 1);
      if (y > 0) take(i - W);
      if (y < H - 1) take(i + W);
      if (c) { px[i * 4] = r / c; px[i * 4 + 1] = g / c; px[i * 4 + 2] = b / c; }
    }
    for (const i of cur) state[i] = 1;
    for (const i of cur) {
      const x = i % W, y = (i / W) | 0;
      if (x > 0) queue(i - 1);
      if (x < W - 1) queue(i + 1);
      if (y > 0) queue(i - W);
      if (y < H - 1) queue(i + W);
    }
  }
  // the rest: the piece's average colour (small mipmaps reach that far)
  let r = 0, g = 0, b = 0, c = 0;
  for (let i = 0; i < n; i++) if (px[i * 4 + 3] >= 128) { r += px[i * 4]; g += px[i * 4 + 1]; b += px[i * 4 + 2]; c++; }
  if (c) for (let i = 0; i < n; i++) if (!state[i] || state[i] === 2) { px[i * 4] = r / c; px[i * 4 + 1] = g / c; px[i * 4 + 2] = b / c; }
}

// ----------------------------------------------------------------------------------------------------- placement
type Plan = {
  input: WornInput; kind: PhotoKind; fit: PhotoFit; labels: CutLabels | null; photo: Exclude<Loaded, null>;
  /** body metres per mask pixel across; down, a piecewise map from mask rows to heights (row, y, row, y, ...) */
  sx: number; knots: number[];
  /** per mask row, how much wider the piece is drawn so it is never narrower than the body under it (1 = as is) */
  kx?: Float32Array;
  /** trousers below the crotch, per leg and mask row: the leg's middle (metres), its widening and its sideways shift */
  legs?: Record<'l' | 'r', { c: Float32Array; k: Float32Array; s: Float32Array }>;
  /** sleeved pieces: where the body of the piece ends each side, per mask row (columns); past it is the sleeve */
  edge?: { l: Float32Array; r: Float32Array; from: number };
  /** how much each long sleeve is shortened down its length to end at the wrist (1 = not at all) */
  q?: Partial<Record<'l' | 'r', number>>;
  /** the mask row of the body's armpit: a shortened sleeve is held along its armhole above it, and parts from the
   * body of the piece below it */
  armRow?: number;
};
const LAYER: Record<PhotoKind, number> = { bottom: 1, skirt: 2, top: 3, dress: 3, outer: 4 };

/** Where a piece of this length ends on this body (y), from the closet's length label. */
function hemFor(len: CutLabels['length'], m: BodyMaps): number | null {
  switch (len) {
    case 'crop': return m.waist + 0.05;
    case 'waist': return m.waist - 0.03;
    case 'hip': return m.hip - 0.02;
    case 'thigh': return m.crotch - 0.13;
    case 'knee': return m.knee - 0.01;
    case 'midi': return m.knee - 0.4 * (m.knee - m.ankle);
    case 'ankle': return m.ankle - 0.01;
    // on the mannequin a floor-length piece stops at the top of its shoes (the shoes are not in the body it lies on)
    case 'floor': return Math.max(m.floor + 0.05, m.ankle + 0.02);
    default: return null;
  }
}

function median(xs: number[]) {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[(s.length - 1) >> 1] : NaN;
}
const clamp = THREE.MathUtils.clamp;

function planPiece(p: WornInput, photo: Exclude<Loaded, null>, m: BodyMaps): Plan | null {
  const kind = p.kind as PhotoKind;
  const labels = (p.labels ?? null) as CutLabels | null;
  const fit = readPhoto(photo.mask, kind);
  if (!fit) return null;
  if (labels?.sleeve === 'none') { fit.sleeves = {}; delete fit.shoulder; }
  const plan: Plan = { input: p, kind, fit, labels, photo, sx: 0, knots: [] };
  if (kind === 'top' || kind === 'outer' || kind === 'dress') {
    const pad = kind === 'outer' ? 0.022 : 0.007;
    const cut = labels?.fit ?? 'regular';
    const ease = { slim: 1.03, regular: 1.08, relaxed: 1.14, oversized: 1.22 }[cut] ?? 1.08;
    const shoulderEase = { slim: 1.02, regular: 1.04, relaxed: 1.08, oversized: 1.14 }[cut] ?? 1.04;
    let rA: number, yA: number, least = 0, s = 0.003;
    if (fit.shoulder) {
      rA = fit.shoulder.row; yA = m.shoulder.y + pad * 0.5;
      // never narrower across the shoulders than the body
      least = (m.shoulder.half * 1.02 + pad) / fit.shoulder.half;
      s = (m.shoulder.half * shoulderEase + pad) / fit.shoulder.half;
    } else { rA = fit.top; yA = m.shoulder.y + 0.035; }
    // the scale: the body of the piece against the body's own width at the same height, a little looser (the
    // torso only: a long coat's skirt is not measured against the legs)
    const rows = (fit.torso ?? []).filter((_, i) => i % 3 === 0);
    for (let it = 0; it < 4 && rows.length; it++) {
      const ratios: number[] = [];
      for (const [row, l, r] of rows) {
        const y = yA - (row - rA) * s;
        if (y < m.crotch + 0.05) continue;
        const e = torsoExtent(m, y);
        if (e) ratios.push(((e[1] - e[0]) * ease + 2 * pad) / (r - l + 1));
      }
      if (ratios.length < 4) break;
      const sw = median(ratios);
      s = least ? clamp(sw, least, least * 1.3) : sw;
    }
    // a top with no length label is taken to end at the hip, as most do (a coat or a dress keeps its photo's length).
    // The length decides the height (a looser cut than the photo's ghost form shows makes the width read too big), and
    // nudges the width a little; held within what still reads as the same picture
    const hem = hemFor(labels?.length ?? (kind === 'top' ? 'hip' : null), m);
    const along = hem !== null && fit.hem > rA ? (yA - hem) / (fit.hem - rA) / s : 1;
    s *= clamp(Math.sqrt(along), 0.95, 1.05);
    if (least) s = Math.max(s, least);
    const sy = s * clamp(along / clamp(Math.sqrt(along), 0.95, 1.05), 0.86, 1.08);
    plan.sx = s;
    plan.knots = [rA, yA, rA + 1000, yA - 1000 * sy];
    plan.edge = torsoEdges(fit);
    plan.kx = stretchRows(plan, m);
    // a long sleeve ends at the wrist: photos (and ghost forms) give sleeves the length of a straight arm
    plan.q = {};
    for (const side of ['l', 'r'] as const) {
      const sl = fit.sleeves[side];
      if (!sl || !fit.shoulder) continue;
      const S = m.shoulderJoint[side], W = m.wrist[side];
      const len = Math.hypot(S.x - W.x, S.y - W.y, S.z - W.z);
      const ang = Math.abs(Math.atan2(toX(plan, sl.aim[0], sl.aim[1]) - S.x, S.y - toY(plan, sl.aim[1])));
      const cuff = S.y - len * Math.cos(Math.min(ang, 0.4)) * 0.96 - 0.012;
      const yC = toY(plan, fit.shoulder.row), yE = toY(plan, sl.end);
      if (yE < cuff - 0.015) plan.q[side] = clamp((yC - cuff) / (yC - yE), 0.72, 1);
    }
    if (plan.edge) plan.armRow = Math.max(plan.edge.from + 1, rowAt(plan, m.armpit));
  } else {
    const rise = labels?.rise ?? (kind === 'skirt' ? 'high' : 'mid');
    const drop = { high: 0.0, mid: kind === 'skirt' ? 0.25 : 0.2, low: kind === 'skirt' ? 0.45 : 0.38 }[rise] ?? 0.2;
    const riseY = m.waist - drop * (m.waist - m.crotch) + 0.012;
    const e = torsoExtent(m, riseY);
    const bodyHalf = e ? (e[1] - e[0]) / 2 : 0.16;
    const sx = (bodyHalf * 1.05 + 0.004) / Math.max(1, fit.waist!.half);
    plan.sx = sx;
    const hem = hemFor(labels?.length ?? (kind === 'bottom' ? 'ankle' : null), m);
    const k: number[] = [fit.top, riseY];
    if (kind === 'bottom' && fit.crotch !== undefined) {
      // the rise and the legs separately: photos of trousers rarely keep their true proportions
      const sag = labels?.fit === 'relaxed' || labels?.fit === 'oversized' ? 0.05 : 0.025;
      const rs = clamp((riseY - (m.crotch - sag)) / Math.max(1, fit.crotch - fit.top), sx * 0.75, sx * 1.3);
      const yc = riseY - (fit.crotch - fit.top) * rs;
      k.push(fit.crotch, yc);
      const ls = hem !== null ? clamp((yc - hem) / Math.max(1, fit.hem - fit.crotch), sx * 0.8, sx * 1.4) : rs;
      k.push(fit.hem, yc - (fit.hem - fit.crotch) * ls);
    } else {
      const ls = hem !== null ? clamp((riseY - hem) / Math.max(1, fit.hem - fit.top), sx * 0.8, sx * 1.35) : sx;
      k.push(fit.hem, riseY - (fit.hem - fit.top) * ls);
    }
    plan.knots = k;
    plan.kx = stretchRows(plan, m);
    if (kind === 'bottom' && fit.legs && fit.crotch !== undefined) plan.legs = legFit(plan, m);
  }
  return plan;
}

/** Where the body of a sleeved piece ends each side, per row: its own outline where it shows alone, a straight line from the shoulder corner down to there. */
function torsoEdges(fit: PhotoFit): Plan['edge'] {
  const c = fit.shoulder, rows = fit.torso ?? [];
  if (!c || rows.length < 3 || !(fit.sleeves.l || fit.sleeves.r)) return undefined;
  const L = new Float32Array(fit.h).fill(NaN), R = new Float32Array(fit.h).fill(NaN);
  // a running median, so a row still holding the end of a sleeve does not count
  const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
  rows.forEach(([row], i) => {
    const near = rows.slice(Math.max(0, i - 4), i + 5);
    L[row] = med(near.map((t) => t[2]));
    R[row] = med(near.map((t) => t[1]));
  });
  L[c.row] = fit.centre + c.half * 0.82;
  R[c.row] = fit.centre - c.half * 0.82;
  for (const e of [L, R]) {
    let prev = -1;
    for (let row = c.row; row < fit.h; row++) {
      if (Number.isNaN(e[row])) continue;
      if (prev >= 0) for (let q = prev + 1; q < row; q++) e[q] = e[prev] + ((e[row] - e[prev]) * (q - prev)) / (row - prev);
      prev = row;
    }
    for (let q = prev + 1; q < fit.h; q++) e[q] = e[prev];
  }
  return { l: L, r: R, from: c.row };
}

/** A height for a mask row (the piecewise map, the end pieces carried on). */
function toY(plan: Plan, row: number) {
  const k = plan.knots;
  let i = 0;
  while (i + 4 < k.length && row > k[i + 2]) i += 2;
  return k[i + 1] + ((row - k[i]) * (k[i + 3] - k[i + 1])) / (k[i + 2] - k[i]);
}
/** The mask row at a height. */
function rowAt(plan: Plan, y: number) {
  const k = plan.knots;
  let i = 0;
  while (i + 4 < k.length && y < k[i + 3]) i += 2;
  return k[i] + ((y - k[i + 1]) * (k[i + 2] - k[i])) / (k[i + 3] - k[i + 1]);
}
/** The most metres per mask row anywhere on the piece. */
function steepest(plan: Plan) {
  const k = plan.knots;
  let s = 0;
  for (let i = 0; i + 3 < k.length; i += 2) s = Math.max(s, Math.abs((k[i + 3] - k[i + 1]) / (k[i + 2] - k[i])));
  return s;
}

/** Half the opaque width of one mask row, from the axis. */
function rowHalf(mask: Mask, row: number) {
  let lo = -1, hi = -1;
  for (let x = 0; x < mask.w; x++) if (mask.a[row * mask.w + x] >= 128) { if (lo < 0) lo = x; hi = x; }
  return lo < 0 ? 0 : (hi - lo) / 2;
}

const MARGIN: Record<PhotoKind, number> = { bottom: 0.008, skirt: 0.008, top: 0.01, dress: 0.01, outer: 0.014 };

/** Smooths a per-row array over a window, holding NaN rows out of the average. */
function smoothRows(v: Float32Array, k: number) {
  const out = new Float32Array(v.length).fill(NaN);
  for (let i = 0; i < v.length; i++) {
    let sum = 0, n = 0;
    for (let j = i - k; j <= i + k; j++) if (j >= 0 && j < v.length && Number.isFinite(v[j])) { sum += v[j]; n++; }
    if (n) out[i] = sum / n;
  }
  return out;
}

/** Per mask row: how much wider to draw the piece so its body covers the body's own width there, with a margin. */
function stretchRows(plan: Plan, m: BodyMaps) {
  const { fit } = plan;
  const raw = new Float32Array(fit.h).fill(NaN);
  const mrg = MARGIN[plan.kind];
  const last = plan.kind === 'bottom' && fit.crotch !== undefined ? fit.crotch : fit.bottom;
  for (let row = fit.top; row <= last; row++) {
    const y = toY(plan, row);
    const e = torsoExtent(m, y);
    if (!e) continue;
    let lo: number, hi: number;
    if (plan.edge && row > plan.edge.from) { lo = plan.edge.r[row]; hi = plan.edge.l[row]; }
    else {
      lo = -1; hi = -1;
      for (let x = 0; x < fit.w; x++) if (plan.photo.mask.a[row * fit.w + x] >= 128) { if (lo < 0) lo = x; hi = x; }
      if (lo < 0) continue;
    }
    const gl = (lo - fit.centre) * plan.sx, gr = (hi + 1 - fit.centre) * plan.sx;
    if (gl >= -0.01 || gr <= 0.01) continue;
    raw[row] = clamp(Math.max(1, (e[1] + mrg) / gr, (e[0] - mrg) / gl), 1, 1.35);
  }
  // only ever wider, smoothly
  const out = smoothRows(raw, 8);
  for (let i = 0; i < out.length; i++) out[i] = Number.isFinite(out[i]) ? Math.max(1, out[i]) : 1;
  // hold the last value down the legs of trousers
  if (plan.kind === 'bottom' && fit.crotch !== undefined) for (let i = fit.crotch + 1; i < out.length; i++) out[i] = out[fit.crotch];
  return out;
}

/** Each trouser leg below the crotch: widened where the body's leg is wider, slid to wrap it, easing in from the crotch. */
function legFit(plan: Plan, m: BodyMaps) {
  const { fit } = plan;
  const fade = 0.1 / steepest(plan);
  const mrg = MARGIN.bottom;
  const out = {} as Record<'l' | 'r', { c: Float32Array; k: Float32Array; s: Float32Array }>;
  const k0 = plan.kx?.[fit.crotch!] ?? 1;
  for (const side of ['l', 'r'] as const) {
    const C = new Float32Array(fit.h).fill(NaN), K = new Float32Array(fit.h).fill(NaN), S = new Float32Array(fit.h).fill(NaN);
    for (let row = fit.crotch!; row <= fit.bottom; row++) {
      const body = legRuns(m, toY(plan, row))[side];
      const run = legRun(fit, plan, row, side);
      if (!run) continue;
      const c = (run[0] + run[1]) / 2, w = run[1] - run[0];
      C[row] = c;
      if (!body) continue;
      const k = clamp(Math.max(k0, (body[1] - body[0] + 2 * mrg) / Math.max(w, 1e-3)), 1, 1.5);
      const a = c - (w / 2) * k, b = c + (w / 2) * k;
      const lo = body[1] + mrg - b, hi = body[0] - mrg - a;
      K[row] = k;
      S[row] = lo <= hi ? clamp(0, lo, hi) : (body[0] + body[1]) / 2 - c;
    }
    const c = smoothRows(C, 3), k = smoothRows(K, 6), sh = smoothRows(S, 6);
    // hold values over rows with no reading, ease in from the crotch
    let lc = 0, lk = k0, ls = 0;
    for (let row = 0; row < fit.h; row++) {
      if (Number.isFinite(c[row])) lc = c[row];
      if (Number.isFinite(k[row])) lk = k[row];
      if (Number.isFinite(sh[row])) ls = sh[row];
      const t = row < fit.crotch! ? 0 : clamp((row - fit.crotch!) / fade, 0, 1), e = t * t * (3 - 2 * t);
      C[row] = lc; K[row] = k0 + (lk - k0) * e; S[row] = ls * e;
    }
    out[side] = { c: C, k: K, s: S };
  }
  return out;
}

/** One trouser leg's run in a mask row, in body metres (before any shift). */
function legRun(fit: PhotoFit, plan: Plan, row: number, side: 'l' | 'r'): [number, number] | null {
  const mask = plan.photo.mask;
  let best: [number, number] | null = null, s = -1;
  for (let x = 0; x <= mask.w; x++) {
    const on = x < mask.w && mask.a[row * mask.w + x] >= 128;
    if (on && s < 0) s = x;
    if (!on && s >= 0) {
      const c = (s + x - 1) / 2;
      if ((side === 'l') === (c >= fit.centre) && (!best || x - 1 - s > best[1] - best[0])) best = [s, x - 1];
      s = -1;
    }
  }
  return best ? [(best[0] - fit.centre) * plan.sx, (best[1] + 1 - fit.centre) * plan.sx] : null;
}

/** A body x for a mask column and row. */
function toX(plan: Plan, col: number, row: number) {
  const r = clamp(Math.round(row), 0, plan.fit.h - 1);
  const x = (col - plan.fit.centre) * plan.sx;
  if (plan.legs && row >= plan.fit.crotch!) {
    const L = plan.legs[col >= plan.fit.centre ? 'l' : 'r'];
    return L.c[r] + L.s[r] + (x - L.c[r]) * L.k[r];
  }
  return x * (plan.kx?.[r] ?? 1);
}
/** The mask column for a body x at a mask row (toX undone). */
function toCol(plan: Plan, x: number, row: number) {
  const r = clamp(Math.round(row), 0, plan.fit.h - 1);
  if (plan.legs && row >= plan.fit.crotch!) {
    const L = plan.legs[x >= 0 ? 'l' : 'r'];
    return plan.fit.centre + (L.c[r] + (x - L.c[r] - L.s[r]) / L.k[r]) / plan.sx;
  }
  return plan.fit.centre + x / ((plan.kx?.[r] ?? 1) * plan.sx);
}

/** Where a shortened sleeve is held at this column: on its armhole seam (the edge of the body of the piece between
 * the shoulder and the armpit), or at the armpit for the part of the sleeve lying along the body below it. */
function anchorRow(plan: Plan, side: 'l' | 'r', col: number) {
  const e = plan.edge!, last = plan.armRow ?? e.from, edge = side === 'l' ? e.l : e.r, sgn = side === 'l' ? 1 : -1;
  for (let r = Math.max(0, Math.ceil(e.from)); r < last; r++) if (sgn * (col - edge[Math.min(r, edge.length - 1)]) > 1.5) return Math.max(r, e.from);
  return last;
}

/** A sleeve's mask row drawn up toward its armhole as the sleeve is shortened (the row it is drawn at). */
function sleeveRow(plan: Plan, side: 'l' | 'r', col: number, row: number) {
  const q = plan.q?.[side];
  if (!q || q >= 1 || !plan.edge) return row;
  const a = anchorRow(plan, side, col);
  return row > a ? a + (row - a) * q : row;
}

/** The other way: the mask row shown at a drawn row. */
function sleeveRowBack(plan: Plan, side: 'l' | 'r', col: number, row: number) {
  const q = plan.q?.[side];
  if (!q || q >= 1 || !plan.edge) return row;
  const a = anchorRow(plan, side, col);
  return row > a ? a + (row - a) / q : row;
}

// ------------------------------------------------------------------------------------------------------ the shell
type Card = {
  plan: Plan; mesh: THREE.SkinnedMesh; material: THREE.MeshStandardMaterial;
  /** the grid, for hiding the body under it: columns, rows, steps, origin (mask px), per vertex z front/back, flags */
  nx: number; ny: number; c0: number; r0: number; stepC: number; stepR: number;
  F: Float32Array; B: Float32Array; inside: Uint8Array; depth: Float32Array; arm: Uint8Array;
  /** per drawn vertex (front sheet; the back repeats it): its part, 0 the body of the piece, 1 and 2 the sleeves */
  vpart: Uint8Array;
};

const GAP: Record<PhotoKind, number> = { bottom: 0.005, skirt: 0.006, top: 0.006, dress: 0.006, outer: 0.012 };
function smoothness(plan: Plan) {
  if (plan.kind === 'outer') return 7;
  if (plan.kind === 'bottom') return 3;
  if (plan.kind === 'skirt') return 6;
  const f = plan.labels?.fit;
  return f === 'slim' ? 2 : f === 'relaxed' ? 6 : f === 'oversized' ? 8 : 4;
}
function drapeRate(plan: Plan) {
  if (plan.kind === 'outer') return 0.45;
  if (plan.kind === 'bottom') return 0.7;
  const f = plan.labels?.fit;
  return f === 'slim' ? 1.6 : f === 'relaxed' ? 0.5 : f === 'oversized' ? 0.35 : 0.75;
}

/** The highest (front) and lowest (back) surface near a point, from maps, within r cells. */
function sample(front: Float32Array, back: Float32Array, x: number, y: number, r: number): [number, number] {
  const i0 = ix(x), j0 = iy(y);
  let f = -Infinity, b = Infinity;
  for (let j = j0 - r; j <= j0 + r; j++) {
    if (j < 0 || j >= NY) continue;
    for (let i = i0 - r; i <= i0 + r; i++) {
      if (i < 0 || i >= NX) continue;
      const k = j * NX + i;
      if (front[k] > f) f = front[k];
      if (back[k] < b) b = back[k];
    }
  }
  return [f, b];
}

/** Row by row, fills unknown values between known ones (linear), holding the ends; rows with none copy a neighbour. */
function fillRows(v: Float32Array, known: Uint8Array, nx: number, ny: number) {
  const rowKnown = new Uint8Array(ny);
  for (let j = 0; j < ny; j++) {
    let prev = -1;
    for (let i = 0; i < nx; i++) {
      if (!known[j * nx + i]) continue;
      if (prev < 0) for (let k = 0; k < i; k++) v[j * nx + k] = v[j * nx + i];
      else for (let k = prev + 1; k < i; k++) v[j * nx + k] = v[j * nx + prev] + ((v[j * nx + i] - v[j * nx + prev]) * (k - prev)) / (i - prev);
      prev = i;
    }
    if (prev >= 0) { for (let k = prev + 1; k < nx; k++) v[j * nx + k] = v[j * nx + prev]; rowKnown[j] = 1; }
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let j = pass ? ny - 2 : 1; pass ? j >= 0 : j < ny; j += pass ? -1 : 1) {
      const from = pass ? j + 1 : j - 1;
      if (rowKnown[j] || !rowKnown[from]) continue;
      for (let i = 0; i < nx; i++) v[j * nx + i] = v[from * nx + i];
      rowKnown[j] = 1;
    }
  }
}

function blur(v: Float32Array, nx: number, ny: number, passes: number) {
  const t = new Float32Array(v.length);
  for (let p = 0; p < passes; p++) {
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      let s = 0, n = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
        s += v[b * nx + a]; n++;
      }
      t[j * nx + i] = s / n;
    }
    v.set(t);
  }
}

/** Chamfer distance (in cells) from seed cells. */
function distance(seed: Uint8Array, nx: number, ny: number) {
  const d = new Float32Array(nx * ny).fill(1e6);
  for (let k = 0; k < d.length; k++) if (seed[k]) d[k] = 0;
  const D = Math.SQRT2;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    if (i > 0) d[k] = Math.min(d[k], d[k - 1] + 1);
    if (j > 0) { d[k] = Math.min(d[k], d[k - nx] + 1); if (i > 0) d[k] = Math.min(d[k], d[k - nx - 1] + D); if (i < nx - 1) d[k] = Math.min(d[k], d[k - nx + 1] + D); }
  }
  for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) {
    const k = j * nx + i;
    if (i < nx - 1) d[k] = Math.min(d[k], d[k + 1] + 1);
    if (j < ny - 1) { d[k] = Math.min(d[k], d[k + nx] + 1); if (i < nx - 1) d[k] = Math.min(d[k], d[k + nx + 1] + D); if (i > 0) d[k] = Math.min(d[k], d[k + nx - 1] + D); }
  }
  return d;
}

/** A garment material: the photo, lit by the studio, its inside a little darker. */
const DEBUG = new URLSearchParams(location.search);
function photoMaterial(tex: THREE.Texture) {
  if (DEBUG.get('photo') === 'basic') return new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide }) as unknown as THREE.MeshStandardMaterial;
  if (DEBUG.get('photo') === 'normal') return new THREE.MeshNormalMaterial({ side: THREE.DoubleSide }) as unknown as THREE.MeshStandardMaterial;
  if (DEBUG.get('photo') === 'parts') return new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, vertexColors: true }) as unknown as THREE.MeshStandardMaterial;
  const m = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.9, metalness: 0 });
  m.alphaToCoverage = DEBUG.get('a2c') !== '0';
  // the photo's own colours and studio light, shaded only by how the cloth turns away from the camera
  m.toneMapped = false;
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <map_fragment>', '#include <map_fragment>\nif (!gl_FrontFacing) diffuseColor.rgb *= 0.55;')
      .replace('#include <opaque_fragment>', 'outgoingLight = diffuseColor.rgb * (0.8 + 0.2 * clamp(normal.z, 0.0, 1.0) + 0.04 * normal.y);\n#include <opaque_fragment>');
  };
  m.customProgramCacheKey = () => 'mq-photo-v2';
  return m;
}

const STEP = 0.01;

function buildCard(plan: Plan, m: BodyMaps, layered: { front: Float32Array; back: Float32Array; tFront: Float32Array; tBack: Float32Array },
  asset: BodyAsset, bones: THREE.Bone[], dropSleeves: boolean): Card {
  const { fit } = plan;
  const mask = plan.photo.mask;
  const upper = plan.kind === 'top' || plan.kind === 'outer' || plan.kind === 'dress';
  const stepC = STEP / plan.sx, stepR = STEP / steepest(plan);
  const c0 = fit.left - 2 * stepC, r0 = fit.top - 2 * stepR;
  const nx = Math.ceil((fit.right - fit.left) / stepC) + 5, ny = Math.ceil((fit.bottom - fit.top) / stepR) + 5;
  const N = nx * ny;
  const X = new Float32Array(N), Y = new Float32Array(N), A = new Float32Array(N);
  const F = new Float32Array(N), B = new Float32Array(N), Fb = new Float32Array(N), Bb = new Float32Array(N);
  const known = new Uint8Array(N), bodyHere = new Uint8Array(N);
  // which part of the piece each grid point is: its body (0), the left sleeve (1) or the right one (2)
  const part = new Uint8Array(N);
  // what a sleeve must stay in front of: its arm a little round it too (a round arm bulges between grid points)
  const Fg = new Float32Array(N).fill(-Infinity), Bg = new Float32Array(N).fill(Infinity);
  // how far down an arm is in the piece: to just above the higher cuff (where it ends up once shortened), and never
  // below the elbow for a short sleeve; below that a hand hangs outside it (the cloth goes behind the hand)
  const below = (() => {
    const cuffs: number[] = [];
    for (const side of ['l', 'r'] as const) {
      const sl = fit.sleeves[side];
      if (sl) cuffs.push(toY(plan, sleeveRow(plan, side, sl.aim[0], sl.end)));
    }
    const elbow = Math.max(m.elbow.l.y, m.elbow.r.y) + 0.03;
    return upper && cuffs.length ? Math.min(Math.max(...cuffs) + 0.03, elbow) : m.armpit - 0.05;
  })();
  // the seam between the body of the piece and a sleeve (1 left, 2 right) at a mask row
  const seamCol = (sleeve: number, row: number) => {
    const r = clamp(Math.round(row), 0, fit.h - 1);
    return sleeve === 1 ? plan.edge!.l[r] + 1.5 : plan.edge!.r[r] - 1.5;
  };
  // and the mask row down a column where the sleeve begins (the seam across the top of a sleeve)
  const seamRow = (sleeve: number, col: number) => {
    const e = plan.edge!, edge = sleeve === 1 ? e.l : e.r, sgn = sleeve === 1 ? 1 : -1;
    for (let r = Math.max(0, Math.ceil(e.from)); r < fit.h; r++) if (sgn * (col - edge[r]) > 1.5) return Math.max(e.from, r - 0.5);
    return Infinity;
  };
  // a shortened sleeve's inner edge, drawn up, is moved across onto the edge of the body of the piece at the height
  // it is drawn at (the body of the piece widens or narrows down its length); the move fades out across the sleeve
  const slide = (side: 'l' | 'r', row: number, d: number) => {
    if (!plan.q?.[side] || !plan.edge || d >= 0.03) return 0;
    const sleeve = side === 'l' ? 1 : 2, at = seamCol(sleeve, row), rc = sleeveRow(plan, side, at, row);
    if (rc >= row - 1e-6) return 0;
    const t = 1 - d / 0.03;
    return (toX(plan, seamCol(sleeve, rc), rc) - toX(plan, at, row)) * t * t * (3 - 2 * t);
  };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, col = c0 + i * stepC, row = r0 + j * stepR;
    A[k] = alphaAt(mask, col, row);
    X[k] = toX(plan, col, row); Y[k] = toY(plan, row);
    if (plan.edge && row > plan.edge.from) {
      const r = clamp(Math.round(row), 0, fit.h - 1);
      if (col > plan.edge.l[r] + 1.5) part[k] = 1;
      else if (col < plan.edge.r[r] - 1.5) part[k] = 2;
      // below the hem of the body of the piece there is only sleeve (cuffs hanging lower than a jacket)
      else if (row > fit.hem + 2) part[k] = col > fit.centre ? (fit.sleeves.l ? 1 : 0) : fit.sleeves.r ? 2 : 0;
      // a shortened sleeve, drawn up toward its armhole
      if (part[k]) {
        const side = part[k] === 1 ? 'l' : 'r';
        Y[k] = toY(plan, sleeveRow(plan, side, col, row));
        X[k] += slide(side, row, Math.abs(col - seamCol(part[k], row)) * plan.sx);
      }
    }
    // a sleeve wraps its arm; the body of the piece wraps the torso and legs (a hand hanging by it stays outside)
    const all = upper && part[k] !== 0;
    const [f, b] = sample(all ? layered.front : layered.tFront, all ? layered.back : layered.tBack, X[k], Y[k], 2);
    if (Number.isFinite(f)) { F[k] = f; B[k] = b; known[k] = 1; }
    const [bf, bb] = sample(all ? m.front : m.tFront, all ? m.back : m.tBack, X[k], Y[k], 1);
    if (Number.isFinite(bf)) { Fb[k] = bf; Bb[k] = bb; bodyHere[k] = 1; }
    // a sleeve, and the body of an upper piece where an arm is still in it, stay in front of that arm
    if (all || (upper && Y[k] > below)) [Fg[k], Bg[k]] = sample(layered.front, layered.back, X[k], Y[k], 4);
    else if (Number.isFinite(f)) { Fg[k] = f; Bg[k] = b; }
  }
  // the body's middle depth (where the sheets meet at the sides)
  const Zm = new Float32Array(N);
  for (let k = 0; k < N; k++) Zm[k] = bodyHere[k] ? (Fb[k] + Bb[k]) / 2 : 0;
  fillRows(Zm, bodyHere, nx, ny);
  blur(Zm, nx, ny, 3);
  // what the piece lies on: never inside it
  const Fk = F.slice(), Bk = B.slice();
  const gap = GAP[plan.kind];
  const above = () => {
    for (let k = 0; k < N; k++) if (known[k]) { F[k] = Math.max(F[k], Fk[k] + gap * 0.5); B[k] = Math.min(B[k], Bk[k] - gap * 0.5); }
  };
  fillRows(F, known, nx, ny);
  fillRows(B, known, nx, ny);
  // cloth hangs: from the chest and seat it falls almost straight, it does not follow the body in
  const rate = drapeRate(plan) * STEP;
  for (let i = 0; i < nx; i++) for (let j = 1; j < ny; j++) {
    const k = j * nx + i, up = k - nx;
    if (A[up] < 40) continue;
    F[k] = Math.max(F[k], F[up] - rate);
    B[k] = Math.min(B[k], B[up] + rate);
  }
  // a skirt (or a dress below the seat) spans the gap between the legs
  if (plan.kind === 'skirt' || plan.kind === 'dress' || plan.kind === 'outer') {
    const R = 6;
    const tf = new Float32Array(N), tb = new Float32Array(N);
    for (let j = 0; j < ny; j++) {
      if (Y[j * nx] > m.crotch + 0.06) { for (let i = 0; i < nx; i++) { tf[j * nx + i] = F[j * nx + i]; tb[j * nx + i] = B[j * nx + i]; } continue; }
      for (let i = 0; i < nx; i++) {
        let f = -Infinity, b = Infinity;
        for (let d = -R; d <= R; d++) { const a = i + d; if (a < 0 || a >= nx) continue; f = Math.max(f, F[j * nx + a]); b = Math.min(b, B[j * nx + a]); }
        tf[j * nx + i] = f; tb[j * nx + i] = b;
      }
    }
    F.set(tf); B.set(tb);
  }
  // cloth smooths over the body's small shapes, more the looser it is
  const passes = smoothness(plan);
  for (let p = 0; p < passes; p++) { blur(F, nx, ny, 1); blur(B, nx, ny, 1); above(); }
  for (let k = 0; k < N; k++) { F[k] += gap * 0.5; B[k] -= gap * 0.5; }
  above();
  // the sheets meet where the piece ends and the body does not go on (its sides, shoulders, a sleeve's edge);
  // they stay open where the body passes through (neck, hem, cuffs)
  const inside = new Uint8Array(N), seed = new Uint8Array(N), out = new Uint8Array(N);
  for (let k = 0; k < N; k++) { inside[k] = A[k] >= 128 ? 1 : 0; out[k] = inside[k] ? 0 : 1; }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    if (inside[k]) continue;
    const side = (i > 0 && inside[k - 1]) || (i < nx - 1 && inside[k + 1]);
    const vert = (j > 0 && inside[k - nx]) || (j < ny - 1 && inside[k + nx]);
    if (!side && !(vert && !bodyHere[k])) continue;
    // a sleeve's cuff is an opening all across, not only where its arm is: an edge with the sleeve above it
    if (upper && part[k] && i > 0 && j > 0 && i < nx - 1 && j < ny - 1) {
      let gx = 0, gy = 0;
      for (let d = -1; d <= 1; d++) { gx += A[k + d * nx + 1] - A[k + d * nx - 1]; gy += A[k - nx + d] - A[k + nx + d]; }
      if (gy > 0 && gy > 1.2 * Math.abs(gx)) continue;
    }
    seed[k] = 1;
  }
  const dClosed = distance(seed, nx, ny), dOut = distance(out, nx, ny);
  // smoothed, so the sheets meet in an even curve along a stepped outline (seen turned, steps would show)
  blur(dClosed, nx, ny, 2);
  const R = (plan.kind === 'outer' ? 0.035 : 0.025) / STEP;
  for (let k = 0; k < N; k++) {
    const t = clamp(dClosed[k] / R, 0, 1), p = 1 - t * t * (3 - 2 * t);
    F[k] = F[k] + (Zm[k] - F[k]) * p;
    B[k] = B[k] + (Zm[k] - B[k]) * p;
  }
  for (let k = 0; k < N; k++) {
    // a sleeve's soft edge too (where an arm passes out through its hem)
    if (!(inside[k] || (upper && (part[k] || Y[k] > below) && A[k] > 6)) || !Number.isFinite(Fg[k])) continue;
    F[k] = Math.max(F[k], Fg[k] + gap * 0.5); B[k] = Math.min(B[k], Bg[k] - gap * 0.5);
  }
  // a sleeve hangs a little loose round its arm
  if (upper) for (let k = 0; k < N; k++) if (part[k]) { F[k] += 0.004; B[k] -= 0.004; }
  // a hand hanging by the piece (below its cuffs) stays outside it: the cloth goes behind the hand
  {
    for (let k = 0; k < N; k++) {
      if (part[k] || Y[k] > below) continue;
      const [af, ab] = sample(m.aFront, m.aBack, X[k], Y[k], 2);
      if (!Number.isFinite(af)) continue;
      if (F[k] > ab - gap) F[k] = Math.max(ab - gap, B[k] + 0.004);
    }
  }
  for (let k = 0; k < N; k++) if (F[k] < B[k] + 0.002) { const c = (F[k] + B[k]) / 2; F[k] = c + 0.001; B[k] = c - 0.001; }

  // ------------------------------------------------------------------------------------------------- the mesh
  const corners = (k: number) => [k, k + 1, k + nx, k + nx + 1];
  // a sleeve under a coat's sleeve is never seen; it would only poke through
  const unseen = (k: number) => dropSleeves && corners(k).every((v) => part[v]);
  const keep = new Uint8Array((nx - 1) * (ny - 1));
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const k = j * nx + i;
    if (Math.max(A[k], A[k + 1], A[k + nx], A[k + nx + 1]) <= 6) continue;
    if (unseen(k)) continue;
    keep[j * (nx - 1) + i] = 1;
  }
  const grow = keep.slice();
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    if (keep[j * (nx - 1) + i]) continue;
    const k = j * nx + i;
    if (unseen(k)) continue;
    for (let dj = -1; dj <= 1 && !grow[j * (nx - 1) + i]; dj++) for (let di = -1; di <= 1; di++) {
      const a = i + di, b = j + dj;
      if (a >= 0 && b >= 0 && a < nx - 1 && b < ny - 1 && keep[b * (nx - 1) + a]) { grow[j * (nx - 1) + i] = 1; break; }
    }
  }
  const used = new Uint8Array(N);
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) if (grow[j * (nx - 1) + i]) for (const v of corners(j * nx + i)) used[v] = 1;

  // ------------------------------------------------------------------------------------------- skin weights
  // each grid point takes the weights of the body vertices nearest its front and back, then they are smoothed
  const P = m.posed, armW = m.armW;
  const cellH = 0.03;
  const hk = (x: number, y: number, z: number) => ((Math.floor(x / cellH) + 512) * 1024 + (Math.floor(y / cellH) + 64)) * 1024 + (Math.floor(z / cellH) + 512);
  const hk2 = (x: number, y: number) => (Math.floor(x / cellH) + 512) * 1024 + (Math.floor(y / cellH) + 64);
  // the body of a piece takes its weights from the torso and legs, a sleeve from its own arm
  // (and a sleeve's cap, above the armpit, from whatever of the body it lies on: the shoulder turns with the arm)
  const hashes = [0, 1, 2, 3].map(() => ({ h3: new Map<number, number[]>(), h2: new Map<number, number[]>() }));
  for (let v = 0; v < BODY_VERTS; v++) {
    const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
    const a = hk(x, y, z), b = hk2(x, y);
    for (const which of [armW[v] <= 0.5 ? 0 : x >= 0 ? 1 : 2, 3]) {
      const { h3, h2 } = hashes[which];
      (h3.get(a) ?? h3.set(a, []).get(a)!).push(v);
      (h2.get(b) ?? h2.set(b, []).get(b)!).push(v);
    }
  }
  const nearest = (x: number, y: number, z: number, which: number) => {
    const { h3: hash, h2: hash2 } = hashes[which];
    let best = -1, bd = Infinity;
    const cx = Math.floor(x / cellH), cy = Math.floor(y / cellH), cz = Math.floor(z / cellH);
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) for (let dz = -2; dz <= 2; dz++) {
      for (const v of hash.get(((cx + dx + 512) * 1024 + (cy + dy + 64)) * 1024 + (cz + dz + 512)) ?? []) {
        const d = (P[v * 3] - x) ** 2 + (P[v * 3 + 1] - y) ** 2 + (P[v * 3 + 2] - z) ** 2;
        if (d < bd) { bd = d; best = v; }
      }
    }
    if (best >= 0) return best;
    for (let r = 1; r <= 14 && best < 0; r++) {
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        for (const v of hash2.get((cx + dx + 512) * 1024 + (cy + dy + 64)) ?? []) {
          const d = (P[v * 3] - x) ** 2 + (P[v * 3 + 1] - y) ** 2;
          if (d < bd) { bd = d; best = v; }
        }
      }
    }
    return best;
  };
  const nb = bones.length;
  let wts = new Float32Array(N * nb);
  const pelvis = asset.bones.findIndex((b) => b.name === 'pelvis');
  for (let k = 0; k < N; k++) {
    if (!used[k]) continue;
    for (const z of [F[k], B[k]]) {
      const v = nearest(X[k], Y[k], z, part[k] && Y[k] > m.armpit ? 3 : part[k]);
      if (v < 0) continue;
      for (let q = 0; q < 4; q++) wts[k * nb + asset.skinIndex[v * 4 + q]] += asset.skinWeight[v * 4 + q] * 0.5;
    }
  }
  let tmp = new Float32Array(N * nb);
  for (let pass = 0; pass < 3; pass++) {
    tmp.fill(0);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (!used[k]) continue;
      let n = 0;
      for (const [di, dj] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a = i + di, b = j + dj;
        // a part smooths with its own kind only (the seam between a sleeve and the body stays sharp)
        if (a < 0 || b < 0 || a >= nx || b >= ny || !used[b * nx + a] || part[b * nx + a] !== part[k]) continue;
        const o = (b * nx + a) * nb;
        for (let q = 0; q < nb; q++) tmp[k * nb + q] += wts[o + q];
        n++;
      }
      for (let q = 0; q < nb; q++) tmp[k * nb + q] /= n;
    }
    const t = wts; wts = tmp; tmp = t;
  }

  // -------------------------------------------------------------------------------------------- the vertices
  // each grid point is drawn by the part it belongs to; where the body of the piece and a sleeve meet, each draws
  // the shared quad up to the seam with its own copies of the far corners, so a sleeve can be shortened, and move
  // with its arm, on its own. Above the armpit the copies share the seam (and its weights); below, they part.
  type Vx = { x: number; y: number; f: number; b: number; u: number; w: number; k1: number; k2: number; t: number; part: number; p?: number };
  const verts: Vx[] = [];
  const own = new Int32Array(N).fill(-1);
  const dups = new Map<string, number>();
  const ownVertex = (k: number) => {
    if (own[k] < 0) {
      const i = k % nx, j = (k / nx) | 0;
      own[k] = verts.push({ x: X[k], y: Y[k], f: F[k], b: B[k], u: (c0 + i * stepC) / mask.w, w: (r0 + j * stepR) / mask.h, k1: k, k2: k, t: 0, part: part[k] }) - 1;
    }
    return own[k];
  };
  // a corner of the other part, for part p in the quad at column i: moved along its row onto the seam, as far as
  // the quad goes (so each quad is split between the parts along the seam); u lends it its depth
  const copyVertex = (v: number, p: number, u: number, i: number, j: number, alongRow: boolean) => {
    const sleeve = p || part[v];
    let row = r0 + ((v / nx) | 0) * stepR, col = c0 + (v % nx) * stepC;
    if (alongRow) col = clamp(seamCol(sleeve, row), c0 + i * stepC, c0 + (i + 1) * stepC);
    else row = clamp(seamRow(sleeve, col), r0 + j * stepR, r0 + (j + 1) * stepR);
    const key = `${v}:${p}:${col.toFixed(4)}:${row.toFixed(4)}`, have = dups.get(key);
    if (have !== undefined) return have;
    const side = p === 1 ? 'l' : p === 2 ? 'r' : null;
    const y = toY(plan, side ? sleeveRow(plan, side, col, row) : row);
    const x = toX(plan, col, row) + (side ? slide(side, row, 0) : 0);
    const t = plan.armRow !== undefined && row <= plan.armRow ? 0.5 : 0;
    const id = verts.push({ x, y, f: F[u], b: B[u], u: col / mask.w, w: row / mask.h, k1: u, k2: v, t, part: p, p: 3 + (p ? 1 : 0) }) - 1;
    dups.set(key, id);
    return id;
  };
  const idx: number[] = [];
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    if (!grow[j * (nx - 1) + i]) continue;
    const cs = corners(j * nx + i);
    const parts = [...new Set(cs.map((v) => part[v]))];
    for (const p of parts) {
      if (dropSleeves && p) continue;
      const mine = cs.filter((v) => part[v] === p);
      // a part draws its side of a shared quad only where it is there (no strip of sleeve left hanging below a
      // jacket's hem once the sleeve is shortened)
      if (parts.length > 1 && keep[j * (nx - 1) + i] && Math.max(...mine.map((v) => A[v])) <= 6) continue;
      const ids = cs.map((v, n) => {
        if (part[v] === p) return ownVertex(v);
        const sameRow = cs[n ^ 1], sameCol = cs[n ^ 2];
        if (part[sameRow] === p) return copyVertex(v, p, sameRow, i, j, true);
        return copyVertex(v, p, part[sameCol] === p ? sameCol : mine[0], i, j, false);
      });
      idx.push(ids[0], ids[2], ids[1], ids[1], ids[2], ids[3]);
    }
  }
  const nv = verts.length;
  const front = idx.length;
  for (let n = 0; n < front; n += 3) idx.push(idx[n] + nv, idx[n + 2] + nv, idx[n + 1] + nv);
  const pos = new Float32Array(nv * 2 * 3), uv = new Float32Array(nv * 2 * 2);
  const skinIndex = new Uint16Array(nv * 2 * 4), skinWeight = new Float32Array(nv * 2 * 4);
  const w = new Float32Array(nb);
  for (let n = 0; n < nv; n++) {
    const vx = verts[n];
    pos.set([vx.x, vx.y, vx.f], n * 3); pos.set([vx.x, vx.y, vx.b], (n + nv) * 3);
    uv.set([vx.u, vx.w], n * 2); uv.set([vx.u, vx.w], (n + nv) * 2);
    for (let q = 0; q < nb; q++) w[q] = wts[vx.k1 * nb + q] * (1 - vx.t) + wts[vx.k2 * nb + q] * vx.t;
    // below the seat a skirt hangs from the hips more than it follows each leg
    if ((plan.kind === 'skirt' || plan.kind === 'dress' || plan.kind === 'outer') && pelvis >= 0 && vx.y < m.crotch) {
      const t = clamp((m.crotch - vx.y) / 0.3, 0, 0.55);
      for (let q = 0; q < nb; q++) w[q] *= 1 - t;
      w[pelvis] += t;
    }
    const top = [...w.keys()].sort((a, b) => w[b] - w[a]).slice(0, 4);
    const s = top.reduce((acc, q) => acc + w[q], 0) || 1;
    top.forEach((q, o) => {
      for (const at of [n, n + nv]) { skinIndex[at * 4 + o] = q; skinWeight[at * 4 + o] = w[q] / s; }
    });
  }
  const arm = new Uint8Array(N);
  for (let k = 0; k < N; k++) arm[k] = part[k] ? 1 : 0;
  // debug (?photo=parts): the body of the piece white, the sleeves red and blue, the seam copies green and yellow
  const tint = DEBUG.get('photo') === 'parts' ? new Float32Array(nv * 2 * 3) : null;
  if (tint) {
    const pal = [[1, 1, 1], [1, 0.35, 0.35], [0.35, 0.45, 1], [0.3, 1, 0.3], [1, 1, 0.2]];
    verts.forEach((vx, n) => { const c = pal[vx.p ?? part[vx.k1]]; tint.set(c, n * 3); tint.set(c, (n + nv) * 3); });
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  if (tint) geo.setAttribute('color', new THREE.BufferAttribute(tint, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const nrm = geo.getAttribute('normal') as THREE.BufferAttribute;
  for (let n = 0; n < nrm.count; n++) if (!(Math.hypot(nrm.getX(n), nrm.getY(n), nrm.getZ(n)) > 0.5)) nrm.setXYZ(n, 0, 0, n < nv ? 1 : -1);
  const material = photoMaterial(plan.photo.tex);
  const mesh = new THREE.SkinnedMesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 1 + LAYER[plan.kind];
  const inverses = bones.map((b) => b.matrixWorld.clone().invert());
  mesh.bind(new THREE.Skeleton(bones, inverses), new THREE.Matrix4());

  // the next layer lies on this one
  for (let k = 0; k < N; k++) {
    if (!inside[k]) continue;
    const i0 = ix(X[k]), j0 = iy(Y[k]);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const i = i0 + di, j = j0 + dj;
      if (i < 0 || j < 0 || i >= NX || j >= NY) continue;
      const c = j * NX + i;
      if (F[k] > layered.front[c]) layered.front[c] = F[k];
      if (B[k] < layered.back[c]) layered.back[c] = B[k];
      if (!upper || !arm[k]) {
        if (F[k] > layered.tFront[c]) layered.tFront[c] = F[k];
        if (B[k] < layered.tBack[c]) layered.tBack[c] = B[k];
      }
    }
  }
  const depth = new Float32Array(N);
  for (let k = 0; k < N; k++) depth[k] = dOut[k] * STEP;
  return { plan, mesh, material, nx, ny, c0, r0, stepC, stepR, F, B, inside, depth, arm, vpart: Uint8Array.from(verts, (v) => v.part) };
}

/** Whether a point (where the shells were built) lies well inside a card: between its sheets, away from its edges,
 * on its body or a sleeve as asked. */
function inCard(c: Card, x: number, y: number, z: number, arm: boolean) {
  const { plan } = c;
  let row = rowAt(plan, y);
  if (arm && plan.q) row = sleeveRowBack(plan, x >= 0 ? 'l' : 'r', toCol(plan, x, row), row);
  const col = toCol(plan, x, row);
  const i = Math.round((col - c.c0) / c.stepC), j = Math.round((row - c.r0) / c.stepR);
  if (i < 0 || j < 0 || i >= c.nx || j >= c.ny) return false;
  const k = j * c.nx + i;
  if (!c.inside[k] || c.depth[k] < 0.025 || (c.arm[k] === 1) !== arm) return false;
  return z <= c.F[k] + 0.004 && z >= c.B[k] - 0.004;
}

// --------------------------------------------------------------------------------------------------- the dresser
export class PhotoDresser {
  private photos = new Map<string, Promise<Loaded>>();
  private wanted: { input: WornInput; photo: Exclude<Loaded, null> }[] = [];
  private plans: Plan[] = [];
  private cards: Card[] = [];
  /** a hanging arm's angle from straight down to run down its sleeve (radians), per side */
  aims: Partial<Record<'l' | 'r', number>> = {};
  /** pieces left off: their picture shows a person wearing them, or another piece too (src/photo-fit.ts notAlone) */
  refused: WornInput[] = [];

  constructor(private group: THREE.Object3D, private changed: () => void) {}

  /** The pieces this dresser draws: everything but shoes, when it has a picture. */
  takes(p: WornInput) { return p.kind !== 'shoes' && !!(p.front ?? p.image); }
  get count() { return this.wanted.length; }
  get worn() { return this.wanted.map((w) => w.input); }

  private photo(url: string) {
    let p = this.photos.get(url);
    if (!p) { p = loadPhoto(url).catch((e) => { console.error('mannequin photo', url, String(e?.stack ?? e)); return null; }); this.photos.set(url, p); }
    return p;
  }

  /**
   * Loads the pieces' photos (one per kind, inside out): the front view, or the cut-out when there is none or it fails;
   * the ones that fail to load are returned for the 3D dresser. A cut-out that shows a person wearing the piece, or
   * another piece with it, is left off (a front view never does).
   */
  async load(pieces: WornInput[]): Promise<WornInput[]> {
    const got = await Promise.all(pieces.map(async (p) => (p.front ? await this.photo(p.front) : null) ?? (p.image ? await this.photo(p.image) : null)));
    const failed: WornInput[] = [];
    this.wanted = [];
    this.refused = [];
    pieces.forEach((p, i) => {
      const g = got[i];
      if (!g) failed.push(p);
      else if (g.url !== p.front && notAlone(g.mask, p.kind as PhotoKind)) this.refused.push(p);
      else this.wanted.push({ input: p, photo: g });
    });
    this.wanted.sort((a, b) => LAYER[a.input.kind as PhotoKind] - LAYER[b.input.kind as PhotoKind]);
    return failed;
  }

  /** Fits each photo to the body as it stands now (relaxed, arms not yet in sleeves), and the arms' sleeve angles. */
  plan(m: BodyMaps): WornInput[] {
    const rejected: WornInput[] = [];
    this.plans = [];
    for (const w of this.wanted) {
      const p = planPiece(w.input, w.photo, m);
      if (p) this.plans.push(p); else rejected.push(w.input);
    }
    this.wanted = this.wanted.filter((w) => !rejected.includes(w.input));
    (window as unknown as { __mqPhotos?: unknown }).__mqPhotos = {
      body: { shoulder: m.shoulder, neck: m.neck, armpit: m.armpit, waist: m.waist, hip: m.hip, crotch: m.crotch, knee: m.knee, ankle: m.ankle, floor: m.floor, S: m.shoulderJoint },
      plans: this.plans.map((p) => ({ kind: p.kind, sx: p.sx, knots: p.knots, shoulder: p.fit.shoulder, waist: p.fit.waist, crotch: p.fit.crotch, hem: p.fit.hem, top: p.fit.top, bottom: p.fit.bottom, sleeves: p.fit.sleeves })),
    };
    this.aims = {};
    const sleeved = [...this.plans].reverse().find((p) => p.fit.sleeves.l || p.fit.sleeves.r);
    if (sleeved) for (const s of ['l', 'r'] as const) {
      const sl = sleeved.fit.sleeves[s];
      if (!sl) continue;
      const S = m.shoulderJoint[s];
      const x = toX(sleeved, sl.aim[0], sl.aim[1]), y = toY(sleeved, sleeveRow(sleeved, s, sl.aim[0], sl.aim[1]));
      const sign = s === 'l' ? 1 : -1;
      if (S.y - y < 0.05) continue;
      this.aims[s] = clamp(Math.atan2(sign * (x - S.x), S.y - y), THREE.MathUtils.degToRad(3), THREE.MathUtils.degToRad(22));
    }
    return rejected;
  }

  /** The body mesh the shells are bound to. */
  boundTo: THREE.SkinnedMesh | null = null;

  /** Builds the shells on the body as it stands now (relaxed, arms in their sleeves) and binds them to its bones. */
  build(body: BodyCtx, m: BodyMaps) {
    this.removeMeshes();
    this.boundTo = body.mesh;
    if (DEBUG.get('body') === '0') body.mesh.visible = false;
    const layered = { front: m.front.slice(), back: m.back.slice(), tFront: m.tFront.slice(), tBack: m.tBack.slice() };
    const outerSleeved = this.plans.some((p) => p.kind === 'outer' && !!p.edge);
    // plans were made with the arms elsewhere; trouser legs are re-read on this stance
    for (const plan of this.plans) {
      plan.kx = stretchRows(plan, m);
      if (plan.kind === 'bottom' && plan.fit.legs && plan.fit.crotch !== undefined) plan.legs = legFit(plan, m);
      const card = buildCard(plan, m, layered, body.asset, body.mesh.skeleton.bones, plan.kind !== 'outer' && outerSleeved);
      if (DEBUG.get('only') && DEBUG.get('only') !== plan.kind) card.mesh.visible = false;
      this.group.add(card.mesh);
      this.cards.push(card);
    }
    // an inner piece is not drawn where an outer one covers it well (posed, it would only poke through)
    for (let a = 0; a < this.cards.length; a++) {
      const inner = this.cards[a];
      const outers = this.cards.filter((o) => LAYER[o.plan.kind] > LAYER[inner.plan.kind]);
      if (!outers.length) continue;
      const geo = inner.mesh.geometry, pos = geo.getAttribute('position'), index = geo.getIndex()!;
      const upperInner = inner.plan.kind === 'top' || inner.plan.kind === 'outer' || inner.plan.kind === 'dress';
      const nv = inner.vpart.length, hid = new Uint8Array(pos.count);
      for (let v = 0; v < pos.count; v++) {
        const arm = upperInner && inner.vpart[v % nv] !== 0;
        hid[v] = outers.some((o) => inCard(o, pos.getX(v), pos.getY(v), pos.getZ(v), arm)) ? 1 : 0;
      }
      const kept: number[] = [];
      for (let t = 0; t < index.count; t += 3) {
        const p = index.getX(t), q = index.getX(t + 1), r = index.getX(t + 2);
        if (!(hid[p] && hid[q] && hid[r])) kept.push(p, q, r);
      }
      geo.setIndex(kept);
    }
    this.lastMaps = m;
    const bones = body.mesh.skeleton.bones, names = body.asset.bones.map((b) => b.name);
    const at = (n: string) => bones[names.indexOf(n)].getWorldPosition(new THREE.Vector3()).toArray().map((v) => +v.toFixed(3));
    const dbg = (window as unknown as { __mqPhotos?: Record<string, unknown> }).__mqPhotos;
    if (dbg) dbg.built = { hand: { l: at('hand_l'), r: at('hand_r') }, elbow: { l: at('lowerarm_l') }, shoulder: { l: at('upperarm_l') }, aims: this.aims,
      cuffs: this.plans.map((p) => [p.kind, p.fit.sleeves.l ? +toY(p, p.fit.sleeves.l.end).toFixed(3) : null, +toY(p, p.fit.hem).toFixed(3), +p.sx.toFixed(5)]) };
    this.changed();
  }
  private lastMaps: BodyMaps | null = null;

  /** Marks body vertices well inside a shell (between its sheets, away from its edges) as covered. */
  covered(_body: BodyCtx, out: Float32Array) {
    const m = this.lastMaps;
    if (!m || !this.cards.length || DEBUG.get('cover') === '0') return out;
    const P = m.posed;
    for (const c of this.cards) {
      const { plan } = c;
      const lower = plan.kind === 'bottom' || plan.kind === 'skirt';
      for (let v = 0; v < BODY_VERTS; v++) {
        const isArm = m.armW[v] > 0.5;
        if (lower && isArm) continue;
        if (inCard(c, P[v * 3], P[v * 3 + 1], P[v * 3 + 2], isArm)) out[v] = 1;
      }
    }
    return out;
  }

  /** Whether a photo piece has sleeves. */
  get sleeved() { return this.plans.some((p) => !!(p.fit.sleeves.l || p.fit.sleeves.r)); }

  /** Whether a piece hangs below the knees from the hips (a long skirt, dress or coat): legs keep their steps short. */
  get long() {
    const m = this.lastMaps;
    return !!m && this.plans.some((p) => (p.kind === 'skirt' || p.kind === 'dress' || p.kind === 'outer') && toY(p, p.fit.hem) < m.knee + 0.06);
  }

  /** How much thicker a sleeve makes a hanging arm (it keeps that much further from the body). */
  get sleeveRoom() {
    let d = 0;
    for (const p of this.plans) if (p.fit.sleeves.l || p.fit.sleeves.r) d = Math.max(d, p.kind === 'outer' ? 0.03 : 0.014);
    return d;
  }

  /** How far out a hand resting on the hip must sit: the clothes it rests on. */
  get hipOut() {
    let d = 0;
    for (const p of this.plans) d = Math.max(d, GAP[p.kind] + (p.kind === 'outer' ? 0.03 : 0.012));
    return d;
  }

  private removeMeshes() {
    for (const c of this.cards) { this.group.remove(c.mesh); c.mesh.geometry.dispose(); c.material.dispose(); c.mesh.skeleton.dispose(); }
    this.cards = [];
  }

  clear() {
    this.removeMeshes();
    this.wanted = [];
    this.plans = [];
    this.aims = {};
    this.lastMaps = null;
    this.boundTo = null;
    this.changed();
  }
}
