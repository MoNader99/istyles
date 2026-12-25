/**
 * Garments on the mannequin, without AI. Each closet piece becomes a shell cut from the body's own garment helpers
 * (MakeHuman's skin-tight suit for tops, sleeves, trousers and shoes; its skirt tube for skirts, dresses and long
 * coats), so it follows every shape slider and pose with the body's skin weights. The piece's product photo is laid
 * onto the shell from where its shoulders, sleeves, waist, hem and legs are in the photo (Fit, measured by the API),
 * and the AI labels the closet stores (sleeve, length, fit, ...) set its cut when they exist.
 *
 * Two steps: `planGarment` decides the cut once per piece and base body (which helper quads, where hems fall, the
 * texture parameters), and `shapeGarment` places it on the current shape (offsets, drape, flare) whenever a slider
 * moves. Everything here is plain arrays, so it is tested without a browser.
 */
import type { BodyAsset } from './asset';

export type GarmentKind = 'top' | 'outer' | 'dress' | 'bottom' | 'skirt' | 'shoes';
type Pt = [number, number];
type Span = [number, number];
/** Where a piece's parts are in its photo, in that photo's pixels (the API's GarmentFit). */
export type Fit = {
  kind: GarmentKind; measured: boolean; w: number; h: number;
  box: [number, number, number, number]; color: [number, number, number];
  shoulderY?: number; neck?: Span; armpitY?: number; chest?: Span; waistY?: number; waist?: Span; hemY?: number; hem?: Span;
  sleeves?: { root: Pt; cuff: Pt; width: number }[];
  crotch?: Pt | null; legs?: { top: Pt; hem: Pt; width: number }[] | null;
  toe?: 'left' | 'right' | 'front';
  ratios: { length: number; sleeve?: number; flare?: number; rise?: number; inseam?: number; legWidth?: number };
};
/** The closet's AI labels for the cut, when the piece has them (aiLabels.shape). */
export type CutLabels = {
  sleeve?: 'none' | 'short' | 'elbow' | 'three-quarter' | 'long' | null;
  length?: 'crop' | 'waist' | 'hip' | 'thigh' | 'knee' | 'midi' | 'ankle' | 'floor' | null;
  fit?: 'slim' | 'regular' | 'relaxed' | 'oversized' | null;
  neckline?: 'crew' | 'v' | 'scoop' | 'collar' | 'hood' | 'turtle' | 'square' | 'off-shoulder' | 'strapless' | 'halter' | null;
  legs?: 'skinny' | 'straight' | 'wide' | 'flare' | null;
  silhouette?: 'pencil' | 'straight' | 'a-line' | 'full' | null;
  rise?: 'low' | 'mid' | 'high' | null;
};
export type Piece = { kind: GarmentKind; fit?: Fit | null; labels?: CutLabels | null };

/** Layers from the skin out; each sits a little further out than the one below it. */
export const LAYER: Record<GarmentKind, number> = { shoes: 0, bottom: 1, skirt: 2, top: 3, dress: 3, outer: 4 };

// ------------------------------------------------------------------------------------------------------- the body
type V3 = [number, number, number];
const sub3 = (a: ArrayLike<number>, b: ArrayLike<number>): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len3 = (a: ArrayLike<number>) => Math.hypot(a[0], a[1], a[2]);
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** The vertex range each helper uses (they follow the body's vertices in the asset). */
function rangeOf(quads: Uint32Array): [number, number] {
  let lo = Infinity, hi = -1;
  for (const v of quads) { if (v < lo) lo = v; if (v > hi) hi = v; }
  return [lo, hi];
}

/** Heights and sizes of the body, from its joints and its suit helper (metres, y up, facing +z). */
export type Landmarks = {
  neck: number; top: number; shoulder: number; armpit: number; waist: number; hip: number; crotch: number;
  knee: number; ankle: number; shoulderWidth: number; hipWidth: number; armLen: number;
  /** half the girth of the body (as a garment lies flat) at the trouser waist and at the natural waist */
  flatHip: number; flatWaist: number;
  /** shoulder, elbow, wrist per side; hip, knee, ankle per side */
  arm: Record<'l' | 'r', [V3, V3, V3]>; leg: Record<'l' | 'r', [V3, V3, V3]>;
};

type Groups = { armL: Float32Array; armR: Float32Array; legL: Float32Array; legR: Float32Array; foot: Float32Array; neck: Float32Array; lowArm: Float32Array; upArm: Float32Array };
/** Per vertex: how much each part of the skeleton moves it. */
function groups(asset: BodyAsset): Groups {
  const n = asset.vertexCount;
  const g: Groups = { armL: new Float32Array(n), armR: new Float32Array(n), legL: new Float32Array(n), legR: new Float32Array(n),
    foot: new Float32Array(n), neck: new Float32Array(n), lowArm: new Float32Array(n), upArm: new Float32Array(n) };
  const arm = /^(upperarm|lowerarm|hand|thumb_\d\d|index_\d\d|middle_\d\d|ring_\d\d|pinky_\d\d)_(l|r)$/;
  const leg = /^(thigh|calf|foot|ball)_(l|r)$/;
  const tag = asset.bones.map((b) => {
    const a = arm.exec(b.name), l = leg.exec(b.name);
    return { arm: a?.[2], leg: l?.[2], foot: /^(foot|ball)_/.test(b.name), neck: b.name === 'neck_01' || b.name === 'head',
      low: !!a && !b.name.startsWith('upperarm'), up: b.name.startsWith('upperarm') };
  });
  for (let v = 0; v < n; v++) for (let k = 0; k < 4; k++) {
    const w = asset.skinWeight[v * 4 + k];
    if (!w) continue;
    const t = tag[asset.skinIndex[v * 4 + k]];
    if (t.arm === 'l') g.armL[v] += w; else if (t.arm === 'r') g.armR[v] += w;
    if (t.leg === 'l') g.legL[v] += w; else if (t.leg === 'r') g.legR[v] += w;
    if (t.foot) g.foot[v] += w;
    if (t.neck) g.neck[v] += w;
    if (t.low) g.lowArm[v] += w;
    if (t.up) g.upArm[v] += w;
  }
  return g;
}

export function landmarks(asset: BodyAsset, P: ArrayLike<number>, J: ArrayLike<number>, g = groups(asset)): Landmarks {
  const names = asset.bones.map((b) => b.name);
  const head = (n: string): V3 => { const i = names.indexOf(n); return [J[i * 6], J[i * 6 + 1], J[i * 6 + 2]]; };
  const [t0, t1] = rangeOf(asset.quads.tights);
  const neck = head('neck_01')[1], shoulderJ = head('upperarm_l'), shoulder = shoulderJ[1];
  const waist = head('spine_02')[1], hipJ = head('thigh_l')[1];
  // the armpit: lowest point of the suit where the upper arm meets the side of the chest
  let armpit = Infinity, crotch = Infinity, sw = 0, hw = 0;
  for (let v = t0; v <= t1; v++) {
    const x = P[v * 3], y = P[v * 3 + 1];
    if (x > shoulderJ[0] * 0.6 && x < shoulderJ[0] + 0.1 && g.upArm[v] > 0.25 && y > waist && y < armpit) armpit = y;
    if (Math.abs(x) < 0.015 && y > head('calf_l')[1] && y < hipJ && g.legL[v] + g.legR[v] > 0.3 && y < crotch) crotch = y;
    if (Math.abs(y - shoulder) < 0.03 && g.lowArm[v] < 0.05) sw = Math.max(sw, Math.abs(x));
    if (Math.abs(y - (hipJ - 0.02)) < 0.02 && g.armL[v] + g.armR[v] < 0.05) hw = Math.max(hw, Math.abs(x));
  }
  if (!Number.isFinite(armpit)) armpit = shoulder - 0.13;
  if (!Number.isFinite(crotch)) crotch = hipJ - 0.1;
  // girth from the suit's cross-section at a height: an ellipse through its half width and half depth
  const flat = (y0: number) => {
    let x = 0, z0 = Infinity, z1 = -Infinity;
    for (let v = t0; v <= t1; v++) {
      if (Math.abs(P[v * 3 + 1] - y0) > 0.012 || g.armL[v] + g.armR[v] > 0.05) continue;
      x = Math.max(x, Math.abs(P[v * 3])); z0 = Math.min(z0, P[v * 3 + 2]); z1 = Math.max(z1, P[v * 3 + 2]);
    }
    const a = x, b = Number.isFinite(z0) ? (z1 - z0) / 2 : x * 0.7;
    return Math.PI * Math.sqrt((a * a + b * b) / 2);
  };
  const side = (s: 'l' | 'r'): [V3, V3, V3] => [head(`upperarm_${s}`), head(`lowerarm_${s}`), head(`hand_${s}`)];
  const legs = (s: 'l' | 'r'): [V3, V3, V3] => [head(`thigh_${s}`), head(`calf_${s}`), head(`foot_${s}`)];
  const arm = { l: side('l'), r: side('r') };
  return {
    neck, top: (neck + shoulder) / 2 + 0.025, shoulder, armpit, waist, hip: hipJ, crotch,
    knee: head('calf_l')[1], ankle: head('foot_l')[1], shoulderWidth: 2 * sw, hipWidth: 2 * hw,
    armLen: len3(sub3(arm.l[1], arm.l[0])) + len3(sub3(arm.l[2], arm.l[1])),
    flatHip: flat(lerp(hipJ, waist, 0.55)), flatWaist: flat(waist),
    arm, leg: { l: legs('l'), r: legs('r') },
  };
}

// --------------------------------------------------------------------------------------------------- the cut
/** How a piece sits on this body: hem heights, sleeve length, neckline, ease. Labels first, then the photo, then defaults. */
export type Cut = {
  hem: number; sleeve: number; neckDip: number; neckRise: number; strapless: boolean;
  waistBand: number; ease: number; flare: number; legFlare: number; shoeTop: number; hang: number;
};

const LEN: Record<NonNullable<CutLabels['length']>, (L: Landmarks) => number> = {
  crop: (L) => lerp(L.armpit, L.waist, 0.65), waist: (L) => L.waist - 0.01, hip: (L) => L.hip - 0.035,
  thigh: (L) => lerp(L.crotch, L.knee, 0.4), knee: (L) => L.knee + 0.01, midi: (L) => lerp(L.knee, L.ankle, 0.45),
  ankle: (L) => L.ankle + 0.035, floor: () => 0.03,
};
const SLEEVE: Record<NonNullable<CutLabels['sleeve']>, number> = { none: 0, short: 0.3, elbow: 0.5, 'three-quarter': 0.78, long: 1 };
const EASE: Record<NonNullable<CutLabels['fit']>, number> = { slim: 0, regular: 0.006, relaxed: 0.014, oversized: 0.026 };

/** A measured photo is believed only when its parts are in a sensible order and size. */
function goodTop(f: Fit | null | undefined) {
  if (!f?.measured || f.shoulderY == null || f.hemY == null || !f.chest || f.armpitY == null) return false;
  const bw = f.box[2] - f.box[0];
  return f.hemY > f.armpitY + 10 && f.armpitY > f.shoulderY && f.chest[1] - f.chest[0] > bw * 0.3 && (f.ratios.length ?? 0) > 0.4 && (f.ratios.length ?? 9) < 3.6;
}
/** Measured sleeves are believed only when both point away from the body (a sleeve laid along the body is misread). */
function goodSleeves(f: Fit | null | undefined) {
  const s = f?.sleeves;
  if (!s || s.length !== 2 || !f?.chest) return false;
  const cx = (f.chest[0] + f.chest[1]) / 2;
  return s.every((q) => {
    const out = Math.abs(q.cuff[0] - cx) - Math.abs(q.root[0] - cx);
    const len = Math.hypot(q.cuff[0] - q.root[0], q.cuff[1] - q.root[1]);
    return out > len * 0.15 && q.width > 4;
  });
}
function goodBottom(f: Fit | null | undefined) {
  return !!(f?.measured && f.waistY != null && f.hemY != null && f.waist && f.crotch && f.legs?.length === 2 && f.hemY > f.crotch[1] && f.crotch[1] > f.waistY);
}

export function cutOf(piece: Piece, L: Landmarks): Cut {
  const { kind, labels, fit } = piece;
  const c: Cut = { hem: L.hip - 0.03, sleeve: 0.3, neckDip: 0.025, neckRise: 0, strapless: false, waistBand: lerp(L.hip, L.waist, 0.55),
    ease: EASE[labels?.fit ?? 'regular'], flare: 1, legFlare: 1, shoeTop: L.ankle + 0.035, hang: 0.2 };
  const sw = L.shoulderWidth;
  if (kind === 'top' || kind === 'outer' || kind === 'dress') {
    const ok = goodTop(fit);
    const fromPhoto = ok && fit ? L.top - fit.ratios.length * sw * 0.92 : NaN;
    const def = kind === 'outer' ? L.hip - 0.05 : kind === 'dress' ? LEN.knee(L) : L.hip - 0.03;
    c.hem = labels?.length ? LEN[labels.length](L) : Number.isFinite(fromPhoto) ? fromPhoto : def;
    const lo = kind === 'top' ? LEN.thigh(L) : kind === 'outer' ? LEN.ankle(L) : LEN.floor(L);
    c.hem = clamp(c.hem, lo, LEN.crop(L));
    const sl = fit?.ratios.sleeve ?? 0;
    const photoSleeve = ok && goodSleeves(fit) && sl > 0.05 ? clamp(sl * sw * 0.95 / L.armLen, 0.12, 1) : NaN;
    c.sleeve = labels?.sleeve != null ? SLEEVE[labels.sleeve] : Number.isFinite(photoSleeve) ? photoSleeve : kind === 'outer' ? 1 : kind === 'dress' ? 0.3 : 0.35;
    const nl = labels?.neckline;
    c.neckDip = nl === 'v' ? 0.13 : nl === 'scoop' ? 0.08 : nl === 'square' ? 0.07 : nl === 'collar' ? 0.03 : nl === 'turtle' ? 0 : 0.025;
    c.neckRise = nl === 'turtle' ? 0.07 : nl === 'collar' ? 0.018 : nl === 'hood' ? 0.01 : 0;
    c.strapless = nl === 'strapless' || nl === 'off-shoulder';
    if (c.strapless) c.sleeve = 0;
    c.flare = clamp((ok ? fit?.ratios.flare : 1) ?? 1, 0.9, kind === 'dress' ? 2.4 : 1.4);
    if (labels?.silhouette === 'full') c.flare = Math.max(c.flare, 1.9);
    else if (labels?.silhouette === 'a-line') c.flare = Math.max(c.flare, 1.4);
    else if (labels?.silhouette === 'pencil') c.flare = Math.min(c.flare, 1);
    c.ease += kind === 'outer' ? 0.006 : 0;
    c.hang = labels?.fit === 'slim' ? 0.35 : labels?.fit === 'oversized' ? 0.04 : 0.16;
  } else if (kind === 'bottom') {
    const ok = goodBottom(fit);
    c.waistBand = labels?.rise === 'high' ? L.waist - 0.005 : labels?.rise === 'low' ? lerp(L.hip, L.waist, 0.2) : lerp(L.hip, L.waist, 0.55);
    const waistW = L.flatHip;
    const inseam = ok && fit?.ratios.inseam ? L.crotch - fit.ratios.inseam * waistW : NaN;
    c.hem = labels?.length ? LEN[labels.length](L) : Number.isFinite(inseam) ? inseam : L.ankle + 0.03;
    c.hem = clamp(c.hem, L.ankle + 0.02, L.crotch - 0.05);
    // legWidth: both hems' widths over the waistband's; a straight leg is about 0.95
    const lw = ok && fit?.ratios.legWidth ? fit.ratios.legWidth : 0.95;
    c.legFlare = labels?.legs === 'wide' ? 1.55 : labels?.legs === 'flare' ? 1.4 : labels?.legs === 'skinny' ? 0.88 : clamp(lw / 0.95, 0.85, 1.6);
    c.hang = labels?.legs === 'skinny' ? 0.6 : 0.25;
  } else if (kind === 'skirt') {
    c.waistBand = labels?.rise === 'low' ? lerp(L.hip, L.waist, 0.3) : labels?.rise === 'mid' ? lerp(L.hip, L.waist, 0.65) : L.waist + 0.005;
    const ww = L.flatWaist;
    const len = fit?.measured && fit.ratios.length > 0.3 ? c.waistBand - fit.ratios.length * ww : NaN;
    c.hem = labels?.length ? LEN[labels.length](L) : Number.isFinite(len) ? len : LEN.knee(L);
    c.hem = clamp(c.hem, LEN.floor(L), L.crotch - 0.03);
    c.flare = clamp(fit?.ratios.flare ?? 1.3, 1, 2.6);
    if (labels?.silhouette === 'full') c.flare = Math.max(c.flare, 2);
    else if (labels?.silhouette === 'pencil') c.flare = 1;
  } else if (kind === 'shoes') {
    c.shoeTop = L.ankle + 0.03;
  }
  return c;
}

// --------------------------------------------------------------------------------------------------- the plan
/**
 * One shell. Local vertices come from helper vertices: `src` (inside the cut) or the point `t` of the way from
 * `src` to `dst` (a hem vertex moved onto the hem line). `attr` holds the texture parameters per local vertex:
 * [s, c, t, limb] and [a, side-around, front-around, side] (see the shader in viewer/garments.ts).
 */
export type Shell = {
  helper: 'tights' | 'skirt';
  quads: Uint32Array; src: Uint32Array; dst: Uint32Array; t: Float32Array;
  attrA: Float32Array; attrB: Float32Array;
  /** per local vertex: 0 torso, 1 limb (arm or leg), 2 foot */
  part: Uint8Array;
  /** per local vertex on the piece's edge: its two neighbours along the edge (else -1, -1) */
  rim: Int32Array;
};
export type Plan = {
  kind: GarmentKind; layer: number; cut: Cut; shells: Shell[];
  /** texture rows down the body: [t, photo v, photo u left, photo u right] (photo coordinates 0..1, v down) */
  rows: number[][];
  /** per side (right then left, as the photo's left then right): [root u, root v, end u, end v, root width, end width] */
  limbs: number[][];
  /** fraction of the body's width at the back sampled from the photo's side fabric */
  band: number;
  /** helper vertices this piece hides the body under (well inside its edges) */
  covers: Uint8Array;
  /** the skirt tube's height range, when the piece uses it */
  tube: { top: number; hem: number } | null;
  color: [number, number, number];
  /** the piece in its photo, 0..1 (x0, y0, x1, y1), and which way a shoe's toe points there */
  box: [number, number, number, number];
  toe: 'front' | 'left' | 'right';
};

/** Rows' left and right edges pulled 4% in, so a side seam samples the fabric, not the photo's edge. */
function inset(rows: number[][]) {
  const v0 = rows[0][1], v1 = rows[rows.length - 1][1], dv = v1 - v0;
  return rows.map(([t, v, l, r], i) => {
    const d = (r - l) * 0.04;
    const vv = i === 0 ? v + dv * 0.01 : i === rows.length - 1 ? v - dv * 0.025 : v;
    return [t, vv, l + d, r - d];
  });
}
/** A limb strip [root u, root v, end u, end v, root width, end width], its end pulled 4% back from the photo's edge. */
function strip(ru: number, rv: number, eu: number, ev: number, w0: number, w1: number) {
  return [ru, rv, ru + (eu - ru) * 0.96, rv + (ev - rv) * 0.96, w0, w1];
}

/** The texture layout: from the measured photo when it is believable, else template proportions in its box. */
function photoLayout(kind: GarmentKind, fit: Fit | null | undefined) {
  const w = fit?.w || 1, h = fit?.h || 1;
  const box = fit?.box ?? [0, 0, w - 1, h - 1];
  const [x0, y0, x1, y1] = box;
  const X = (f: number) => (x0 + (x1 - x0) * f) / w, Y = (f: number) => (y0 + (y1 - y0) * f) / h;
  const u = (x: number) => x / w, v = (y: number) => y / h;
  if (kind === 'bottom') {
    if (goodBottom(fit) && fit) {
      const [l, r] = fit.legs!;
      return {
        rows: inset([[0, v(fit.waistY!), u(fit.waist![0]), u(fit.waist![1])],
                     [1, v(fit.crotch![1]), u(fit.waist![0]), u(fit.waist![1])]]),
        // each leg: from its half of the crotch row (outer edge to crotch) down to its measured hem, a little inside
        limbs: [strip(u((fit.waist![0] + fit.crotch![0]) / 2), v(fit.crotch![1]), u(l.hem[0]), v(l.hem[1]), u((fit.crotch![0] - fit.waist![0]) * 0.86), u(l.width * 0.86)),
                strip(u((fit.waist![1] + fit.crotch![0]) / 2), v(fit.crotch![1]), u(r.hem[0]), v(r.hem[1]), u((fit.waist![1] - fit.crotch![0]) * 0.86), u(r.width * 0.86))],
      };
    }
    return {
      rows: [[0, Y(0), X(0.04), X(0.96)], [1, Y(0.3), X(0), X(1)]],
      limbs: [strip(X(0.27), Y(0.3), X(0.24), Y(1), X(0.4) - X(0), X(0.36) - X(0)), strip(X(0.73), Y(0.3), X(0.76), Y(1), X(0.4) - X(0), X(0.36) - X(0))],
    };
  }
  if (kind === 'skirt') {
    const f = fit?.measured && fit.waist && fit.hem && fit.waistY != null && fit.hemY != null ? fit : null;
    return { rows: inset(f ? [[0, v(f.waistY!), u(f.waist![0]), u(f.waist![1])], [1, v(f.hemY!), u(f.hem![0]), u(f.hem![1])]]
      : [[0, Y(0), X(0.2), X(0.8)], [1, Y(1), X(0), X(1)]]), limbs: [] };
  }
  if (kind === 'shoes') return { rows: [[0, Y(0.3), X(0.36), X(0.64)], [1, Y(0.7), X(0.36), X(0.64)]], limbs: [] };
  // tops, outerwear, dresses
  if (goodTop(fit) && fit) {
    const s = goodSleeves(fit) ? fit.sleeves! : [];
    const sh: Span = s.length === 2 ? [s[0].root[0], s[1].root[0]] : [fit.chest![0], fit.chest![1]];
    const rows = [[0, v(fit.shoulderY!), u(sh[0]), u(sh[1])], [-1, v(fit.armpitY!), u(fit.chest![0]), u(fit.chest![1])]];
    if (fit.waistY != null && fit.waist && fit.waistY > fit.armpitY! + 4 && fit.waistY < fit.hemY! - 4) rows.push([-2, v(fit.waistY), u(fit.waist[0]), u(fit.waist[1])]);
    rows.push([1, v(fit.hemY!), u((fit.hem ?? fit.chest!)[0]), u((fit.hem ?? fit.chest!)[1])]);
    // without believable sleeves: strips just inside the body's sides, from the shoulder down (plain fabric)
    const cw = fit.chest![1] - fit.chest![0];
    const arm = (fit.armpitY! - fit.shoulderY!) * 1.1;
    const limbs = s.length === 2 ? s.map((q) => strip(u(q.root[0]), v(q.root[1]), u(q.cuff[0]), v(q.cuff[1]), u(Math.max(q.width, arm) * 0.8), u(q.width * 0.8)))
      : [strip(u(fit.chest![0] + cw * 0.12), v(fit.armpitY!), u(fit.chest![0] + cw * 0.12), v(fit.hemY!), u(cw * 0.16), u(cw * 0.16)),
         strip(u(fit.chest![1] - cw * 0.12), v(fit.armpitY!), u(fit.chest![1] - cw * 0.12), v(fit.hemY!), u(cw * 0.16), u(cw * 0.16))];
    return { rows: inset(rows), limbs };
  }
  return {
    rows: [[0, Y(0.04), X(0.22), X(0.78)], [-1, Y(0.26), X(0.2), X(0.8)], [1, Y(1), X(0.2), X(0.8)]],
    limbs: [strip(X(0.2), Y(0.1), X(0.03), Y(kind === 'outer' ? 0.85 : 0.36), X(0.16) - X(0), X(0.11) - X(0)), strip(X(0.8), Y(0.1), X(0.97), Y(kind === 'outer' ? 0.85 : 0.36), X(0.16) - X(0), X(0.11) - X(0))],
  };
}

/** A body cross-section per 1.5 cm of height: half width, centre and half depth (for s and c). */
function sections(P: ArrayLike<number>, verts: number[], step = 0.015) {
  const bins = new Map<number, { x: number; z0: number; z1: number }>();
  for (const v of verts) {
    const k = Math.round(P[v * 3 + 1] / step);
    const b = bins.get(k) ?? { x: 0, z0: Infinity, z1: -Infinity };
    b.x = Math.max(b.x, Math.abs(P[v * 3]));
    b.z0 = Math.min(b.z0, P[v * 3 + 2]); b.z1 = Math.max(b.z1, P[v * 3 + 2]);
    bins.set(k, b);
  }
  return (y: number) => {
    const k = Math.round(y / step);
    for (let d = 0; d < 8; d++) { const b = bins.get(k + d) ?? bins.get(k - d); if (b) return b; }
    return { x: 0.15, z0: -0.1, z1: 0.1 };
  };
}

/** Parameter along a limb (shoulder→elbow→wrist), metres from its root, with how far round it the point is. */
function alongLimb(p: ArrayLike<number>, chain: [V3, V3, V3], upW: number, outward: number) {
  const seg = (a: V3, b: V3) => {
    const d = sub3(b, a), L = len3(d), u: V3 = [d[0] / L, d[1] / L, d[2] / L];
    const r = sub3(p, a), s = dot3(r, u);
    const perp: V3 = [r[0] - u[0] * s, r[1] - u[1] * s, r[2] - u[2] * s];
    return { s, L, perp, u };
  };
  const A = seg(chain[0], chain[1]), B = seg(chain[1], chain[2]);
  const a1 = A.s, a2 = A.L + clamp(B.s, 0, B.L + 0.2);
  const w = clamp(upW, 0, 1);
  const a = w * a1 + (1 - w) * a2;
  const pick = w >= 0.5 ? A : B;
  const pl = len3(pick.perp) || 1;
  // round the limb: +1 on its outer side (away from the body), and front/back
  return { a, side: (pick.perp[0] * outward) / pl, front: pick.perp[2] / pl };
}

/**
 * A shoe's texture parameters in its foot's own frame: attrA = [across (-1 inner .. 1 outer), along (0 heel .. 1 toe),
 * height (0 sole .. 1 top), sole (1 on the sole's edge)].
 */
function footFrame(sh: Shell, pos: (i: number) => V3) {
  const n = sh.src.length;
  const box = { l: [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity], r: [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity] };
  const pts = Array.from({ length: n }, (_, i) => pos(i));
  for (const p of pts) {
    const b = box[p[0] > 0 ? 'l' : 'r'];
    b[0] = Math.min(b[0], p[0]); b[1] = Math.max(b[1], p[0]); b[2] = Math.min(b[2], p[1]); b[3] = Math.max(b[3], p[1]); b[4] = Math.min(b[4], p[2]); b[5] = Math.max(b[5], p[2]);
  }
  pts.forEach((p, i) => {
    const side = p[0] > 0 ? 1 : -1, b = box[side > 0 ? 'l' : 'r'];
    const cx = (b[0] + b[1]) / 2, hw = Math.max(0.01, (b[1] - b[0]) / 2);
    const across = clamp(((p[0] - cx) / hw) * side, -1, 1);
    const along = clamp((p[2] - b[4]) / Math.max(0.05, b[5] - b[4]), 0, 1);
    const height = clamp((p[1] - b[2]) / Math.max(0.03, b[3] - b[2]), 0, 1);
    sh.attrA.set([across, along, height, clamp((0.024 - (p[1] - b[2])) / 0.006, 0, 1)], i * 4);
    sh.attrB.set([0, 0, 0, side], i * 4);
  });
}

/**
 * Plans a piece on a base body (`P`, `J`: its positions and joints with the shape the plan is made for; the cut
 * moves with the shape afterwards, so plans only need remaking when the piece or the base body changes).
 */
export function planGarment(asset: BodyAsset, P: ArrayLike<number>, J: ArrayLike<number>, piece: Piece): Plan {
  const g = groups(asset);
  const L = landmarks(asset, P, J, g);
  const cut = cutOf(piece, L);
  const kind = piece.kind;
  const layout = photoLayout(kind, piece.fit);
  const shells: Shell[] = [];
  const covers = new Uint8Array(asset.vertexCount);
  const tTop = kind === 'bottom' || kind === 'skirt' ? cut.waistBand : L.top;
  const tOf = (y: number) => (tTop - y) / Math.max(0.05, tTop - cut.hem);
  // body rows → texture rows: the shoulder, armpit and waist rows sit at the body's own heights
  const rows = layout.rows.map((r) => {
    const t = r[0] === -1 ? tOf(L.armpit) : r[0] === -2 ? tOf(L.waist) : kind === 'bottom' && r[0] === 1 ? tOf(L.crotch) : r[0];
    return [t, r[1], r[2], r[3]];
  }).filter((r, i, all) => i === 0 || i === all.length - 1 || (r[0] > 0.02 && r[0] < 0.98)).sort((a, b) => a[0] - b[0]);
  const armSide = (v: number) => (g.armL[v] >= g.armR[v] ? 'l' : 'r') as 'l' | 'r';
  const isArm = (v: number) => g.armL[v] + g.armR[v] >= 0.5;
  const isLeg = (v: number) => g.legL[v] + g.legR[v] >= 0.5;
  const armA = (v: number) => {
    const s = armSide(v);
    return alongLimb([P[v * 3], P[v * 3 + 1], P[v * 3 + 2]], L.arm[s], g.upArm[v] / Math.max(1e-6, g.armL[v] + g.armR[v]), s === 'l' ? 1 : -1);
  };
  const neckLine = (v: number, sec: ReturnType<typeof sections>) => {
    const b = sec(P[v * 3 + 1]);
    const s = clamp(P[v * 3] / Math.max(0.02, b.x), -1, 1);
    const front = P[v * 3 + 2] > (b.z0 + b.z1) / 2;
    const dip = front ? cut.neckDip * Math.max(0, 1 - Math.abs(s) / 0.55) ** 1.4 : 0.01 * Math.max(0, 1 - Math.abs(s) / 0.55);
    return L.neck + 0.012 + cut.neckRise - dip;
  };

  /** marks local vertices: torso (0), limb (1) or foot (2), with the side */
  const cutShell = (a: BodyAsset, helper: 'tights' | 'skirt', inside: (v: number) => number, PP: ArrayLike<number>, cov: Uint8Array): Shell => {
    const quads = a.quads[helper];
    const F = quads.length / 4;
    const f = new Map<number, number>();
    const fv = (v: number) => { let x = f.get(v); if (x === undefined) { x = inside(v); f.set(v, x); } return x; };
    const keep: number[] = [];
    for (let q = 0; q < F; q++) {
      let any = false;
      for (let k = 0; k < 4; k++) if (fv(quads[q * 4 + k]) >= 0) any = true;
      if (any) keep.push(q);
    }
    // a vertex outside the cut moves along its edge to the hem line, toward its most-inside neighbour
    const best = new Map<number, { to: number; fi: number }>();
    for (const q of keep) for (let k = 0; k < 4; k++) {
      const v = quads[q * 4 + k];
      if (fv(v) >= 0) continue;
      for (const d of [1, 3, 2]) {
        const u = quads[q * 4 + ((k + d) & 3)], fu = fv(u);
        if (fu < 0) continue;
        const prev = best.get(v);
        // prefer edge neighbours (d 1 and 3) over the diagonal
        const score = fu - (d === 2 ? 1 : 0);
        if (!prev || score > prev.fi) best.set(v, { to: u, fi: score });
      }
    }
    const local = new Map<number, number>();
    const src: number[] = [], dst: number[] = [], tt: number[] = [];
    const lq = new Uint32Array(keep.length * 4);
    keep.forEach((q, qi) => {
      for (let k = 0; k < 4; k++) {
        const v = quads[q * 4 + k];
        let id = local.get(v);
        if (id === undefined) {
          id = src.length;
          local.set(v, id);
          const fo = fv(v);
          if (fo >= 0) { src.push(v); dst.push(v); tt.push(0); }
          else {
            const b = best.get(v)!;
            const fi = fv(b.to);
            src.push(v); dst.push(b.to); tt.push(clamp(fo / (fo - fi), 0, 1));
          }
        }
        lq[qi * 4 + k] = id;
      }
    });
    const n = src.length;
    // the piece's edges: quad edges used once, each edge vertex with its two neighbours along the edge
    const use = new Map<number, number>();
    const ek = (a: number, b: number) => (a < b ? a * n + b : b * n + a);
    for (let f = 0; f < lq.length; f += 4) for (let k = 0; k < 4; k++) {
      const e = ek(lq[f + k], lq[f + ((k + 1) & 3)]);
      use.set(e, (use.get(e) ?? 0) + 1);
    }
    const rim = new Int32Array(n * 2).fill(-1);
    const bad = new Uint8Array(n);
    for (const [e, c] of use) {
      if (c !== 1) continue;
      const a = Math.floor(e / n), b = e % n;
      for (const [x, y] of [[a, b], [b, a]]) {
        if (rim[x * 2] < 0) rim[x * 2] = y; else if (rim[x * 2 + 1] < 0) rim[x * 2 + 1] = y; else bad[x] = 1;
      }
    }
    for (let i = 0; i < n; i++) if (bad[i] || rim[i * 2 + 1] < 0) { rim[i * 2] = -1; rim[i * 2 + 1] = -1; }
    const part = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const v = src[i];
      part[i] = helper === 'tights' && kind === 'shoes' ? 2 : helper === 'tights' && (kind === 'bottom' ? isLeg(v) && PP[v * 3 + 1] < L.crotch + 0.02 : isArm(v)) ? 1 : 0;
      // the body stays visible near every edge of the piece
      if (fv(v) > (kind === 'shoes' ? 0.004 : 0.03)) cov[v] = 1;
    }
    return { helper, quads: lq, src: Uint32Array.from(src), dst: Uint32Array.from(dst), t: Float32Array.from(tt),
      attrA: new Float32Array(n * 4), attrB: new Float32Array(n * 4), part, rim };
  };

  // -------- the suit: tops, dresses and coats down to the hips, sleeves, trousers, shoes
  if (kind !== 'skirt') {
    const [t0, t1] = rangeOf(asset.quads.tights);
    const torsoVerts: number[] = [];
    for (let v = t0; v <= t1; v++) if (!isArm(v) && g.neck[v] < 0.5 && (P[v * 3 + 1] > L.crotch || !isLeg(v))) torsoVerts.push(v);
    const sec = sections(P, torsoVerts);
    const longBody = (kind === 'outer' || kind === 'top' || kind === 'dress') && cut.hem < L.crotch + 0.06;
    const suitHem = kind === 'dress' ? L.hip - 0.01 : longBody ? L.crotch + 0.03 : cut.hem;
    const inside = (v: number): number => {
      const y = P[v * 3 + 1];
      if (kind === 'shoes') return g.foot[v] > 0.3 || (isLeg(v) && y < cut.shoeTop) ? cut.shoeTop - y : -1;
      if (kind === 'bottom') {
        if (isArm(v)) return -1;
        return Math.min(cut.waistBand - y, y - cut.hem);
      }
      if (g.foot[v] > 0.3) return -1;
      // upper body pieces
      if (isArm(v)) {
        if (cut.strapless || cut.sleeve <= 0) return -1;
        return cut.sleeve * L.armLen - armA(v).a;
      }
      if (isLeg(v) && y < L.crotch + 0.02) return -1;
      let f = Math.min(y - suitHem, neckLine(v, sec) - y);
      if (cut.strapless) f = Math.min(f, L.armpit + 0.03 - y);
      return f;
    };
    shells.push(cutShell(asset, 'tights', inside, P, covers));
  }
  // -------- the skirt tube: skirts, and the lower part of dresses and long coats
  const tube = kind === 'skirt' || kind === 'dress' || ((kind === 'outer' || kind === 'top') && cut.hem < L.crotch + 0.06);
  let tubeRange: Plan['tube'] = null;
  if (tube) {
    const top = kind === 'skirt' ? cut.waistBand : kind === 'dress' ? L.waist + 0.02 : L.hip + 0.01;
    shells.push(cutShell(asset, 'skirt', (v) => Math.min(top - P[v * 3 + 1], P[v * 3 + 1] - cut.hem), P, covers));
    tubeRange = { top, hem: cut.hem };
  }

  // -------- texture parameters per local vertex
  for (const sh of shells) {
    const n = sh.src.length;
    const pos = (i: number): V3 => {
      const a = sh.src[i] * 3, b = sh.dst[i] * 3, t = sh.t[i];
      return [lerp(P[a], P[b], t), lerp(P[a + 1], P[b + 1], t), lerp(P[a + 2], P[b + 2], t)];
    };
    const verts: number[] = [];
    for (let i = 0; i < n; i++) if (sh.part[i] === 0) verts.push(sh.src[i]);
    const sec = sections(P, verts.length ? verts : Array.from(sh.src));
    for (let i = 0; i < n; i++) {
      const p = pos(i);
      const b = sec(p[1]);
      const s = clamp(p[0] / Math.max(0.02, b.x), -1, 1);
      const zc = (b.z0 + b.z1) / 2, hd = Math.max(0.02, (b.z1 - b.z0) / 2);
      const c = clamp((p[2] - zc) / hd, -1, 1);
      sh.attrA.set([s, c, tOf(p[1]), 0], i * 4);
    }
    if (kind === 'shoes') { footFrame(sh, pos); continue; }
    if (sh.helper !== 'tights') continue;
    // limbs: how far along (0 at the root, 1 at the cuff or hem) and the angle round the limb's own centre
    const lim: { i: number; side: 1 | -1; a: number; d: V3; p: V3 }[] = [];
    for (let i = 0; i < n; i++) {
      if (sh.part[i] !== 1) continue;
      const v = sh.src[i], p = pos(i);
      if (kind === 'bottom') {
        const side = g.legL[v] >= g.legR[v] ? 1 : -1;
        const [hip, knee, ankle] = L.leg[side > 0 ? 'l' : 'r'];
        const d = p[1] > knee[1] ? sub3(knee, hip) : sub3(ankle, knee);
        sh.attrA[i * 4 + 3] = clamp((L.crotch - p[1]) / 0.04, 0, 1);
        lim.push({ i, side, a: (L.crotch - p[1]) / Math.max(0.05, L.crotch - cut.hem), d, p });
      } else {
        const side = armSide(v) === 'l' ? 1 : -1;
        const ch = L.arm[side > 0 ? 'l' : 'r'];
        const up = g.upArm[v] / Math.max(1e-6, g.armL[v] + g.armR[v]) >= 0.5;
        sh.attrA[i * 4 + 3] = clamp((g.armL[v] + g.armR[v] - 0.35) / 0.4, 0, 1);
        lim.push({ i, side, a: armA(v).a / Math.max(0.05, cut.sleeve * L.armLen), d: up ? sub3(ch[1], ch[0]) : sub3(ch[2], ch[1]), p });
      }
    }
    // each limb's centre every 1.5 cm along it
    const centre = new Map<string, { x: number; y: number; z: number; n: number }>();
    const bin = (it: (typeof lim)[number]) => `${it.side}:${Math.round(it.a * (kind === 'bottom' ? L.crotch - cut.hem : cut.sleeve * L.armLen) / 0.015)}`;
    for (const it of lim) {
      const c = centre.get(bin(it)) ?? { x: 0, y: 0, z: 0, n: 0 };
      c.x += it.p[0]; c.y += it.p[1]; c.z += it.p[2]; c.n++;
      centre.set(bin(it), c);
    }
    for (const it of lim) {
      const c = centre.get(bin(it))!;
      const L3 = len3(it.d) || 1, u: V3 = [it.d[0] / L3, it.d[1] / L3, it.d[2] / L3];
      // out: away from the body and up (the outer side of a leg, the top of an arm), square to the limb
      const g0: V3 = [it.side, 1, 0], gu = dot3(g0, u);
      const o0: V3 = [g0[0] - gu * u[0], g0[1] - gu * u[1], g0[2] - gu * u[2]], ol = len3(o0) || 1;
      const o: V3 = [o0[0] / ol, o0[1] / ol, o0[2] / ol];
      // front: +z square to both
      const fu = u[2], fo = o[2];
      const f0: V3 = [-fu * u[0] - fo * o[0], -fu * u[1] - fo * o[1], 1 - fu * u[2] - fo * o[2]], fl = len3(f0) || 1;
      const r: V3 = [it.p[0] - c.x / c.n, it.p[1] - c.y / c.n, it.p[2] - c.z / c.n];
      const th = Math.atan2(dot3(r, o), dot3(r, f0) / fl);
      // across the photo's strip: 0 down the front, +1 at the outer side, 0 down the back, -1 at the inner side
      const across = Math.abs(th) <= Math.PI / 2 ? th / (Math.PI / 2) : Math.sign(th) * (Math.PI - Math.abs(th)) / (Math.PI / 2);
      sh.attrB.set([it.a, across, th / Math.PI, it.side], it.i * 4);
    }
  }
  const f = piece.fit;
  const box: Plan['box'] = f?.box ? [f.box[0] / f.w, f.box[1] / f.h, (f.box[2] + 1) / f.w, (f.box[3] + 1) / f.h] : [0, 0, 1, 1];
  return { kind, layer: LAYER[kind], cut, shells, rows, limbs: layout.limbs, band: 0.14, covers, tube: tubeRange,
    color: f?.color ?? [160, 160, 160], box, toe: f?.toe ?? 'front' };

}

// --------------------------------------------------------------------------------------------------- the shape
/** Per-vertex normals of a helper on the current shape (area-weighted over its quads), for every asset vertex. */
export function helperNormals(asset: BodyAsset, P: ArrayLike<number>, helper: 'tights' | 'skirt', out = new Float32Array(asset.vertexCount * 3)) {
  const q = asset.quads[helper];
  for (let i = 0; i < q.length; i += 4) {
    const a = q[i] * 3, b = q[i + 1] * 3, c = q[i + 2] * 3, d = q[i + 3] * 3;
    // quad normal from its diagonals
    const e1 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]], e2 = [P[d] - P[b], P[d + 1] - P[b + 1], P[d + 2] - P[b + 2]];
    const nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
    for (const v of [a, b, c, d]) { out[v] += nx; out[v + 1] += ny; out[v + 2] += nz; }
  }
  for (let i = 0; i < q.length; i++) {
    const v = q[i] * 3, l = Math.hypot(out[v], out[v + 1], out[v + 2]);
    if (l > 1e-9 && Math.abs(l - 1) > 1e-6) { out[v] /= l; out[v + 1] /= l; out[v + 2] /= l; }
  }
  return out;
}

/** How far shoes lift the body (their sole), metres. */
export const SOLE = 0.012;
/** Offset from the skin per layer (metres), before the piece's own ease. */
const BASE: Record<GarmentKind, number> = { shoes: 0.004, bottom: 0.005, skirt: 0.007, top: 0.008, dress: 0.008, outer: 0.016 };

/**
 * The shell on the current shape: each local vertex from its helper vertices, pushed out along the helper's normal
 * by the layer offset and ease; then cloth hangs (a vertex never sits further in than the cloth above it, less a
 * slope), skirts and hems flare, trouser legs widen toward the hem. `under` lifts the piece clear of the pieces
 * worn beneath it at the waist (metres). Returns positions per shell, local vertex order.
 */
export function shapeGarment(plan: Plan, asset: BodyAsset, P: ArrayLike<number>, J: ArrayLike<number>, under: { lo: number; hi: number; d: number }[] = []): Float32Array[] {
  const L = landmarks(asset, P, J);
  const normals = { tights: helperNormals(asset, P, 'tights'), skirt: null as Float32Array | null };
  const out: Float32Array[] = [];
  const { cut, kind } = plan;
  for (const sh of plan.shells) {
    const N = sh.helper === 'tights' ? normals.tights : (normals.skirt ??= helperNormals(asset, P, 'skirt'));
    const n = sh.src.length;
    const pos = new Float32Array(n * 3);
    const off = BASE[kind] + cut.ease + (sh.helper === 'skirt' ? 0.004 : 0);
    for (let i = 0; i < n; i++) {
      const a = sh.src[i] * 3, b = sh.dst[i] * 3, t = sh.t[i];
      const y0 = lerp(P[a + 1], P[b + 1], t);
      // over another piece: out by its thickness where they overlap, fading over 3 cm beyond it
      let extra = 0;
      for (const u of under) {
        const d = y0 > u.hi + 0.02 ? (y0 - u.hi - 0.02) / 0.03 : y0 < u.lo - 0.01 ? (u.lo - 0.01 - y0) / 0.03 : 0;
        extra += u.d * clamp(1 - d, 0, 1);
      }
      let nx = lerp(N[a], N[b], t), ny = lerp(N[a + 1], N[b + 1], t), nz = lerp(N[a + 2], N[b + 2], t);
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      // the sole of a shoe goes down, the rest out
      const o = (sh.part[i] === 2 ? off + 0.002 : off) + extra;
      pos[i * 3] = lerp(P[a], P[b], t) + nx * o;
      pos[i * 3 + 1] = lerp(P[a + 1], P[b + 1], t) + ny * o;
      pos[i * 3 + 2] = lerp(P[a + 2], P[b + 2], t) + nz * o;
      if (kind === 'shoes') {
        // a sole: the lowest 2.4 cm of the foot step down to the floor the shoes lift the body by, and out all round
        const y = lerp(P[a + 1], P[b + 1], t), k = clamp((0.024 - y) / 0.012, 0, 1);
        pos[i * 3 + 1] -= SOLE * clamp((0.03 - y) / 0.03, 0, 1);
        const hl = Math.hypot(nx, nz) || 1;
        pos[i * 3] += (nx / hl) * 0.005 * k; pos[i * 3 + 2] += (nz / hl) * 0.005 * k;
      }
    }
    if (kind !== 'shoes') {
      if (sh.helper === 'tights') bridge(sh, pos, L, plan);
      hang(sh, pos, L, plan);
      smoothOut(sh, pos, P);
      if (kind === 'bottom') relaxCrotch(sh, pos, L);
    }
    smoothRim(sh, pos);
    out.push(pos);
  }
  return out;
}


/**
 * Cloth bridges hollows: in each 1 cm slice of the body (the chest and back between the hem and the armpits; a
 * trouser's seat and front above the crotch), the fabric lies on the slice's convex outline, so it spans between
 * the breasts, over the spine's groove and across the seat instead of following them in.
 */
function bridge(sh: Shell, pos: Float32Array, L: Landmarks, plan: Plan) {
  const { kind, cut } = plan;
  const lo = kind === 'bottom' ? L.crotch + 0.012 : kind === 'shoes' ? Infinity : Math.max(cut.hem, L.crotch + 0.04);
  const hi = kind === 'bottom' ? cut.waistBand : L.armpit + 0.02;
  if (!(hi > lo)) return;
  const slices = new Map<number, number[]>();
  for (let i = 0; i < sh.src.length; i++) {
    if (sh.part[i] !== 0 || sh.rim[i * 2] >= 0) continue;
    const y = pos[i * 3 + 1];
    if (y < lo || y > hi) continue;
    const k = Math.round(y / 0.01);
    (slices.get(k) ?? slices.set(k, []).get(k)!).push(i);
  }
  for (const ids of slices.values()) {
    if (ids.length < 6) continue;
    const pts = ids.map((i) => [pos[i * 3], pos[i * 3 + 2]] as [number, number]);
    const hull = convexHull(pts);
    if (hull.length < 3) continue;
    let cx = 0, cz = 0;
    for (const [x, z] of hull) { cx += x; cz += z; }
    cx /= hull.length; cz /= hull.length;
    ids.forEach((i, j) => {
      const dx = pts[j][0] - cx, dz = pts[j][1] - cz, d = Math.hypot(dx, dz);
      if (d < 1e-6) return;
      // the outline's distance along this ray from the middle
      let best = Infinity;
      for (let k = 0; k < hull.length; k++) {
        const [ax, az] = hull[k], [bx, bz] = hull[(k + 1) % hull.length];
        const ex = bx - ax, ez = bz - az;
        const den = (dx / d) * ez - (dz / d) * ex;
        if (Math.abs(den) < 1e-12) continue;
        const s = ((ax - cx) * ez - (az - cz) * ex) / den;
        const t = ((ax - cx) * (dz / d) - (az - cz) * (dx / d)) / den;
        if (s > 0 && t >= -1e-6 && t <= 1 + 1e-6 && s < best) best = s;
      }
      if (Number.isFinite(best) && best > d) {
        pos[i * 3] = cx + (dx / d) * best;
        pos[i * 3 + 2] = cz + (dz / d) * best;
      }
    });
  }
}

/** Convex hull of 2D points (monotone chain), counter-clockwise. */
function convexHull(p: [number, number][]) {
  const q = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [], upper: [number, number][] = [];
  for (const x of q) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], x) <= 0) lower.pop(); lower.push(x); }
  for (let i = q.length - 1; i >= 0; i--) { const x = q[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], x) <= 0) upper.pop(); upper.push(x); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** Neighbours per local vertex of a shell (through its quads' edges). */
function neighbours(sh: Shell) {
  const nb: number[][] = Array.from({ length: sh.src.length }, () => []);
  const q = sh.quads;
  for (let f = 0; f < q.length; f += 4) for (let k = 0; k < 4; k++) {
    const a = q[f + k], b = q[f + ((k + 1) & 3)];
    if (!nb[a].includes(b)) nb[a].push(b);
    if (!nb[b].includes(a)) nb[b].push(a);
  }
  return nb;
}

/** Trousers: the fabric over the crotch is smoothed out, so the body's shape there never shows through. */
function relaxCrotch(sh: Shell, pos: Float32Array, L: Landmarks) {
  const n = sh.src.length;
  const inR = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const x = pos[i * 3], y = pos[i * 3 + 1];
    if (Math.abs(x) < 0.065 && y > L.crotch - 0.035 && y < L.crotch + 0.1 && sh.rim[i * 2] < 0) inR[i] = 1;
  }
  const nb = neighbours(sh);
  const next = new Float32Array(pos);
  for (let it = 0; it < 12; it++) {
    for (let i = 0; i < n; i++) {
      if (!inR[i] || !nb[i].length) continue;
      for (let k = 0; k < 3; k++) {
        let s = 0;
        for (const j of nb[i]) s += pos[j * 3 + k];
        next[i * 3 + k] = pos[i * 3 + k] * 0.5 + (s / nb[i].length) * 0.5;
      }
    }
    pos.set(next);
  }
}

/**
 * Evens out the piece's edges (hems, cuffs, the neckline): each edge vertex moves toward its two neighbours along
 * the edge, with Taubin's inflate step so the edge keeps its size.
 */
function smoothRim(sh: Shell, pos: Float32Array) {
  const n = sh.src.length, rim = sh.rim;
  const next = new Float32Array(pos);
  for (let it = 0; it < 8; it++) {
    const f = it % 2 === 0 ? 0.6 : -0.62;
    for (let i = 0; i < n; i++) {
      const a = rim[i * 2], b = rim[i * 2 + 1];
      if (a < 0) continue;
      for (let k = 0; k < 3; k++) next[i * 3 + k] = pos[i * 3 + k] + f * ((pos[a * 3 + k] + pos[b * 3 + k]) / 2 - pos[i * 3 + k]);
    }
    pos.set(next);
  }
}

/**
 * Evens out the cloth: a few passes that move each vertex's offset from the skin toward its neighbours' average,
 * so the hang and the helper's small dents leave no ripples. Hem vertices keep their own offset.
 */
function smoothOut(sh: Shell, pos: Float32Array, P: ArrayLike<number>) {
  const n = sh.src.length;
  const base = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = sh.src[i] * 3, b = sh.dst[i] * 3, t = sh.t[i];
    for (let k = 0; k < 3; k++) base[i * 3 + k] = lerp(P[a + k], P[b + k], t);
  }
  const nb: number[][] = Array.from({ length: n }, () => []);
  const q = sh.quads;
  for (let f = 0; f < q.length; f += 4) for (let k = 0; k < 4; k++) {
    const a = q[f + k], b = q[f + ((k + 1) & 3)];
    if (!nb[a].includes(b)) nb[a].push(b);
    if (!nb[b].includes(a)) nb[b].push(a);
  }
  const hem = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (sh.t[i] > 0) hem[i] = 1;
  const off = new Float32Array(n * 3), next = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) off[i] = pos[i] - base[i];
  for (let it = 0; it < 4; it++) {
    for (let i = 0; i < n; i++) {
      if (hem[i] || !nb[i].length) { next.set(off.subarray(i * 3, i * 3 + 3), i * 3); continue; }
      for (let k = 0; k < 3; k++) {
        let s = 0;
        for (const j of nb[i]) s += off[j * 3 + k];
        next[i * 3 + k] = off[i * 3 + k] * 0.5 + (s / nb[i].length) * 0.5;
      }
    }
    off.set(next);
  }
  for (let i = 0; i < n * 3; i++) pos[i] = base[i] + off[i];
}

/**
 * Cloth hangs: torso and skirt vertices (round a vertical axis through the body's middle) and trouser legs (round
 * each leg) never come in closer than the cloth above them allows, so a top falls from the bust and a skirt from the
 * hips. Then flare: skirts and hems widen toward the hem, trouser legs by legFlare.
 */
function hang(sh: Shell, pos: Float32Array, L: Landmarks, plan: Plan) {
  const { cut, kind } = plan;
  const n = sh.src.length;
  const BINS = 48;
  type Item = { i: number; y: number; r: number; bin: number };
  const run = (items: Item[], cx: (y: number) => [number, number], slope: number) => {
    items.sort((a, b) => b.y - a.y);
    const env = new Float32Array(BINS).fill(-1), envY = new Float32Array(BINS);
    for (const it of items) {
      for (const db of [-1, 0, 1]) {
        const b = (it.bin + db + BINS) % BINS;
        if (env[b] < 0) continue;
        const want = env[b] - slope * (envY[b] - it.y) - (db ? 0.002 : 0);
        if (want > it.r) {
          const [x0, z0] = cx(it.y);
          const dx = pos[it.i * 3] - x0, dz = pos[it.i * 3 + 2] - z0, d = Math.hypot(dx, dz) || 1;
          pos[it.i * 3] = x0 + (dx / d) * want; pos[it.i * 3 + 2] = z0 + (dz / d) * want;
          it.r = want;
        }
      }
      if (it.r > env[it.bin] - slope * (envY[it.bin] - it.y)) { env[it.bin] = it.r; envY[it.bin] = it.y; }
    }
  };
  // torso / skirt round a vertical axis
  const centre = (y: number): [number, number] => [0, y > L.crotch ? 0.012 : 0.02];
  const torso: Item[] = [];
  for (let i = 0; i < n; i++) {
    if (sh.part[i] !== 0) continue;
    const y = pos[i * 3 + 1];
    // the shoulders and chest above the bust hold the cloth; below, it hangs
    const [x0, z0] = centre(y);
    const dx = pos[i * 3] - x0, dz = pos[i * 3 + 2] - z0;
    const ang = Math.atan2(dx, dz);
    torso.push({ i, y, r: Math.hypot(dx, dz), bin: Math.floor(((ang + Math.PI) / (2 * Math.PI)) * BINS) % BINS });
  }
  const hangFrom = kind === 'skirt' || sh.helper === 'skirt' ? L.waist + 0.05 : L.armpit + 0.01;
  run(torso.filter((it) => it.y < hangFrom + 0.06), centre, sh.helper === 'skirt' ? 0.05 : cut.hang);
  // flare toward the hem (skirts, dress skirts, the lower part of long coats and loose tops)
  if (cut.flare > 1.001 && (sh.helper === 'skirt' || kind === 'top' || kind === 'outer')) {
    const yTop = sh.helper === 'skirt' ? L.hip : L.waist;
    for (const it of torso) {
      if (it.y >= yTop) continue;
      const u = clamp((yTop - it.y) / Math.max(0.05, yTop - cut.hem), 0, 1);
      const k = 1 + (cut.flare - 1) * (sh.helper === 'skirt' ? Math.pow(u, 1.15) : u * 0.5);
      const [x0, z0] = centre(it.y);
      pos[it.i * 3] = x0 + (pos[it.i * 3] - x0) * k;
      pos[it.i * 3 + 2] = z0 + (pos[it.i * 3 + 2] - z0) * (1 + (k - 1) * 0.8);
    }
  }
  // trouser legs: hang round each leg's own axis, then widen toward the hem
  if (kind === 'bottom') {
    for (const side of ['l', 'r'] as const) {
      const [hip, knee, ankle] = L.leg[side];
      const axis = (y: number): [number, number] => {
        const t = clamp((hip[1] - y) / Math.max(0.05, hip[1] - ankle[1]), 0, 1);
        const k = t < 0.5 ? t * 2 : (t - 0.5) * 2;
        return t < 0.5 ? [lerp(hip[0], knee[0], k), lerp(hip[2], knee[2], k)] : [lerp(knee[0], ankle[0], k), lerp(knee[2], ankle[2], k)];
      };
      const items: Item[] = [];
      for (let i = 0; i < n; i++) {
        if (sh.part[i] !== 1 || (side === 'l') !== (pos[i * 3] > 0)) continue;
        const y = pos[i * 3 + 1];
        const [x0, z0] = axis(y);
        const dx = pos[i * 3] - x0, dz = pos[i * 3 + 2] - z0;
        items.push({ i, y, r: Math.hypot(dx, dz), bin: Math.floor(((Math.atan2(dx, dz) + Math.PI) / (2 * Math.PI)) * BINS) % BINS });
      }
      run(items, axis, cut.hang * 0.25);
      if (Math.abs(cut.legFlare - 1) > 0.01) for (const it of items) {
        const u = clamp((L.crotch - it.y) / Math.max(0.05, L.crotch - cut.hem), 0, 1);
        const k = 1 + (cut.legFlare - 1) * u;
        const [x0, z0] = axis(it.y);
        pos[it.i * 3] = x0 + (pos[it.i * 3] - x0) * k;
        pos[it.i * 3 + 2] = z0 + (pos[it.i * 3 + 2] - z0) * k;
      }
    }
  }
}
