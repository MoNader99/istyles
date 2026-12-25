/**
 * Where a closet piece's shoulders, sleeves, hem, waist and legs are in its picture, measured with plain image
 * processing (no AI): the piece is separated from its background (its own transparency, or a flood fill from the
 * picture's border), then read row by row. The mannequin uses this to size each piece on the body (length, sleeve
 * length, flare, leg width) and to lay the picture onto it.
 *
 * Everything is in the pixels of the analysed image (longest side MAX_SIDE). When a picture cannot be read, the
 * result says so (measured: false) and carries template proportions, so the mannequin still dresses plausibly.
 */
import sharp from 'sharp';

export const GARMENT_KINDS = ['top', 'outer', 'dress', 'bottom', 'skirt', 'shoes'] as const;
export type GarmentKind = (typeof GARMENT_KINDS)[number];
export const MAX_SIDE = 512;

type Pt = [number, number];
type Span = [number, number];
export type GarmentFit = {
  kind: GarmentKind;
  /** false: the picture could not be read; the points are template proportions inside the piece's box. */
  measured: boolean;
  w: number; h: number;
  box: [number, number, number, number];
  /** median sRGB colour of the piece */
  color: [number, number, number];
  shoulderY?: number; neck?: Span; armpitY?: number; chest?: Span; waistY?: number; waist?: Span; hemY?: number; hem?: Span;
  /** image-left first */
  sleeves?: { root: Pt; cuff: Pt; width: number }[];
  crotch?: Pt; legs?: { top: Pt; hem: Pt; width: number }[];
  toe?: 'left' | 'right' | 'front';
  /** proportions relative to the piece's own width (shoulders for tops, waistband for bottoms) */
  ratios: { length: number; sleeve?: number; flare?: number; rise?: number; inseam?: number; legWidth?: number };
};

export type Rgba = { px: Uint8Array; w: number; h: number };

/** Decode and scale a picture for measuring (RGBA, longest side MAX_SIDE). */
export async function decodeForFit(data: Buffer): Promise<Rgba> {
  const { data: px, info } = await sharp(data, { failOn: 'none' }).rotate().ensureAlpha()
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: 'inside', withoutEnlargement: true })
    .raw().toBuffer({ resolveWithObject: true });
  return { px: new Uint8Array(px.buffer, px.byteOffset, px.length), w: info.width, h: info.height };
}

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1];
};

/** Perceptual-ish colour distance ("redmean"), 0..~765. */
function dist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number) {
  const rm = (r1 + r2) / 2, dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
  return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db);
}

/**
 * 1 = the piece, 0 = background. A picture with real transparency (the cutouts the closet makes) uses it; an opaque
 * one (a product photo on a seamless backdrop) is separated by `backdropMask`. Specks are dropped and holes (a white
 * print on a white shirt) stay part of the piece.
 */
export function pieceMask({ px, w, h }: Rgba): Uint8Array {
  const n = w * h;
  let clear = 0;
  for (let i = 0; i < n; i++) if (px[i * 4 + 3] < 128) clear++;
  if (clear > n * 0.03) {
    const m = new Uint8Array(n);
    for (let i = 0; i < n; i++) m[i] = px[i * 4 + 3] >= 128 ? 1 : 0;
    return keepPieces(m, w, h);
  }
  return keepPieces(backdropMask({ px, w, h }), w, h);
}

/** Solves a 6x6 linear system (Gauss-Jordan with partial pivoting). */
function solve6(A: number[][], b: number[]) {
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 6; c++) {
    let p = c;
    for (let r = c + 1; r < 6; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-9;
    for (let r = 0; r < 6; r++) if (r !== c) { const f = M[r][c] / d; for (let k = c; k <= 6; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[6] / (r[i] || 1e-9));
}

/**
 * The backdrop of an opaque picture, flood-filled from the picture's border. A pixel belongs to the backdrop when it
 * is smooth (no fabric texture, no crisp outline: the strongest test, which also keeps beige trousers apart from a
 * cream backdrop of nearly the same colour), has no edge, and is either close to the backdrop's colour (a quadratic
 * colour surface fitted to the border, so vignetting is not a difference) or a shadow of it (the backdrop's colour,
 * darker). A second fill then peels the soft drop shadow round the piece, and its last rim. Returns 1 = piece.
 */
function backdropMask({ px, w, h }: Rgba): Uint8Array {
  const n = w * h;
  const near = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h;
  // light 3x3 blur against sensor and JPEG noise
  const S = new Float32Array(n * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, c = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!near(x + dx, y + dy)) continue;
      const i = ((y + dy) * w + x + dx) * 4; r += px[i]; g += px[i + 1]; b += px[i + 2]; c++;
    }
    const o = (y * w + x) * 3; S[o] = r / c; S[o + 1] = g / c; S[o + 2] = b / c;
  }
  // the backdrop's colour surface, fitted to a thin frame three times (each time without the previous outliers)
  const band = Math.max(2, Math.round(Math.min(w, h) * 0.012));
  const frame: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x < band || y < band || x >= w - band || y >= h - band) frame.push(y * w + x);
  const feat = (i: number) => { const x = ((i % w) / w) * 2 - 1, y = (((i / w) | 0) / h) * 2 - 1; return [1, x, y, x * x, x * y, y * y]; };
  let coef = [[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]];
  const bg = [0, 0, 0];
  const bgAt = (i: number) => { const f = feat(i); for (let c = 0; c < 3; c++) { let s = 0; for (let k = 0; k < 6; k++) s += coef[c][k] * f[k]; bg[c] = s; } return bg; };
  let use = frame;
  for (let pass = 0; pass < 3; pass++) {
    const A = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
    const B = [0, 1, 2].map(() => new Array<number>(6).fill(0));
    for (const i of use) {
      const f = feat(i);
      for (let a = 0; a < 6; a++) { for (let b = 0; b < 6; b++) A[a][b] += f[a] * f[b]; for (let c = 0; c < 3; c++) B[c][a] += f[a] * S[i * 3 + c]; }
    }
    coef = [0, 1, 2].map((c) => solve6(A, B[c]));
    const res = frame.map((i) => { bgAt(i); return dist(S[i * 3], S[i * 3 + 1], S[i * 3 + 2], bg[0], bg[1], bg[2]); });
    const cut = Math.max(10, median(res) * 3);
    const kept = frame.filter((_, k) => res[k] <= cut);
    use = kept.length >= frame.length * 0.3 ? kept : frame;
  }
  // per pixel: distance to the backdrop (D), shadow factor (K) and the colour left once it is removed (C), edge (G)
  const D = new Float32Array(n), C = new Float32Array(n), K = new Float32Array(n), G = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    bgAt(i);
    const r = S[i * 3], g = S[i * 3 + 1], b = S[i * 3 + 2];
    D[i] = dist(r, g, b, bg[0], bg[1], bg[2]);
    const k = (r * bg[0] + g * bg[1] + b * bg[2]) / Math.max(1, bg[0] * bg[0] + bg[1] * bg[1] + bg[2] * bg[2]);
    K[i] = k;
    C[i] = dist(r, g, b, k * bg[0], k * bg[1], k * bg[2]);
  }
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    let best = 0;
    for (let c = 0; c < 3; c++) {
      const v = (dx: number, dy: number) => S[((y + dy) * w + x + dx) * 3 + c];
      const gx = (v(1, -1) + 2 * v(1, 0) + v(1, 1) - v(-1, -1) - 2 * v(-1, 0) - v(-1, 1)) / 8;
      const gy = (v(-1, 1) + 2 * v(0, 1) + v(1, 1) - v(-1, -1) - 2 * v(0, -1) - v(1, -1)) / 8;
      best = Math.max(best, Math.hypot(gx, gy));
    }
    G[y * w + x] = best;
  }
  // texture: mean absolute high-pass of the unblurred luminance, over 5x5 (T5) and 3x3 (T3)
  const L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  const HP = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    let s = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += L[i + dy * w + dx];
    HP[i] = Math.abs(L[i] - s / 9);
  }
  const boxMean = (r: number) => {
    const out = new Float32Array(n), a = (2 * r + 1) ** 2;
    for (let y = r; y < h - r; y++) for (let x = r; x < w - r; x++) {
      let s = 0;
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) s += HP[(y + dy) * w + x + dx];
      out[y * w + x] = s / a;
    }
    return out;
  };
  const T5 = boxMean(2), T3 = boxMean(1);
  // tolerances from the backdrop's own noise; floors keep backdrops that look the same to the eye together
  const stat = (A: Float32Array) => median(use.map((i) => A[i]));
  const tol = Math.min(70, Math.max(32, stat(D) * 4 + 12));
  const tolC = Math.min(40, Math.max(12, stat(C) * 4 + 6));
  const edge = Math.min(60, Math.max(18, median(use.filter((i) => G[i] > 0).map((i) => G[i])) * 6 + 4));
  const tex = Math.min(6, Math.max(1.2, stat(T5) * 2.5 + 0.6));
  const shadowy = (i: number, f = 1) => K[i] >= 0.6 && K[i] <= 1.03 && C[i] < tolC * f;
  const bgm = new Uint8Array(n), q = new Int32Array(n);
  let head = 0, tail = 0;
  /** Flood: every queued backdrop pixel passes the fill to a neighbour that `ok` accepts (from = the pixel it came from). */
  const grow = (ok: (i: number, from: number) => boolean) => {
    const seed = (i: number, from: number) => { if (!bgm[i] && ok(i, from)) { bgm[i] = 1; q[tail++] = i; } };
    if (!tail) {
      for (let x = 0; x < w; x++) { seed(x, x); seed((h - 1) * w + x, (h - 1) * w + x); }
      for (let y = 0; y < h; y++) { seed(y * w, y * w); seed(y * w + w - 1, y * w + w - 1); }
    }
    while (head < tail) {
      const i = q[head++], x = i % w, y = (i / w) | 0;
      if (x > 0) seed(i - 1, i);
      if (x < w - 1) seed(i + 1, i);
      if (y > 0) seed(i - w, i);
      if (y < h - 1) seed(i + w, i);
    }
  };
  // the backdrop, then on into the soft shadow round the piece (smooth, the backdrop's colour, no edge limit)
  grow((i) => T5[i] < tex && G[i] < edge && (D[i] < tol || shadowy(i)));
  head = 0;
  grow((i) => T5[i] < tex * 1.5 && shadowy(i, 1.5));
  // and into narrow gaps (between trouser legs, under an arm) that the texture window cannot see into: pixels whose
  // own, unblurred colour is backdrop-like and a near match for the backdrop pixel next to them
  const raw = (a: number, b: number) => dist(px[a * 4], px[a * 4 + 1], px[a * 4 + 2], px[b * 4], px[b * 4 + 1], px[b * 4 + 2]);
  head = 0;
  grow((i, from) => { bgAt(i); return raw(i, from) < 14 && dist(px[i * 4], px[i * 4 + 1], px[i * 4 + 2], bg[0], bg[1], bg[2]) < tol; });
  const m = new Uint8Array(n);
  for (let i = 0; i < n; i++) m[i] = bgm[i] ? 0 : 1;
  // the last rim: backdrop-coloured pixels on the outline, peeled a pixel at a time
  const ring = (i: number) => {
    let k = 0;
    for (const j of [i - 1, i + 1, i - w, i + w, i - w - 1, i - w + 1, i + w - 1, i + w + 1]) if (!m[j]) k++;
    return k;
  };
  for (let it = 0; it < 6; it++) {
    const drop: number[] = [];
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!m[i]) continue;
      const k = ring(i);
      if ((it < 2 && k >= 5 && (D[i] < tol * 1.6 || shadowy(i, 1.6))) || (k >= 3 && T3[i] < tex && shadowy(i, 2) && K[i] < 0.995)) drop.push(i);
    }
    if (!drop.length) break;
    for (const i of drop) m[i] = 0;
  }
  return m;
}

/** Keep the largest connected part (and any other at least a quarter its size: a pair of shoes); fill holes. */
function keepPieces(m: Uint8Array, w: number, h: number) {
  const n = w * h;
  const lab = new Int32Array(n);
  const q = new Int32Array(n);
  const sizes: number[] = [0];
  for (let s = 0; s < n; s++) {
    if (!m[s] || lab[s]) continue;
    const id = sizes.length;
    let head = 0, tail = 0, size = 0;
    lab[s] = id; q[tail++] = s;
    while (head < tail) {
      const i = q[head++]; size++;
      const x = i % w, y = (i / w) | 0;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const j of nb) if (j >= 0 && m[j] && !lab[j]) { lab[j] = id; q[tail++] = j; }
    }
    sizes.push(size);
  }
  const big = Math.max(0, ...sizes);
  const keep = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (lab[i] && sizes[lab[i]] >= big * 0.25 && sizes[lab[i]] >= n * 0.002) keep[i] = 1;
  // holes: background not reachable from the border becomes part of the piece
  const out = new Uint8Array(n);
  let head = 0, tail = 0;
  const seed = (i: number) => { if (!keep[i] && !out[i]) { out[i] = 1; q[tail++] = i; } };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  while (head < tail) {
    const i = q[head++], x = i % w, y = (i / w) | 0;
    if (x > 0) seed(i - 1);
    if (x < w - 1) seed(i + 1);
    if (y > 0) seed(i - w);
    if (y < h - 1) seed(i + w);
  }
  for (let i = 0; i < n; i++) keep[i] = out[i] ? 0 : 1;
  return keep;
}

/** The mask thinned by r pixels (a square min filter, rows then columns). */
function erode(m: Uint8Array, w: number, h: number, r: number) {
  const a = new Uint8Array(w * h), b = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let run = 0; // piece pixels in a row up to x, for a running window
    const row = y * w;
    for (let x = 0; x < w; x++) {
      run = m[row + x] ? run + 1 : 0;
      // a[x - r] is on when the window [x - 2r, x] is all piece
      if (x >= r) a[row + x - r] = run > 2 * r ? 1 : 0;
    }
  }
  for (let x = 0; x < w; x++) {
    let run = 0;
    for (let y = 0; y < h; y++) {
      run = a[y * w + x] ? run + 1 : 0;
      if (y >= r) b[(y - r) * w + x] = run > 2 * r ? 1 : 0;
    }
  }
  return b;
}

/** Runs of piece pixels in each row. */
function rowRuns(m: Uint8Array, w: number, h: number) {
  const rows: Span[][] = [];
  for (let y = 0; y < h; y++) {
    const r: Span[] = [];
    let a = -1;
    for (let x = 0; x <= w; x++) {
      const on = x < w && m[y * w + x] === 1;
      if (on && a < 0) a = x;
      if (!on && a >= 0) { r.push([a, x - 1]); a = -1; }
    }
    rows.push(r);
  }
  return rows;
}

function boxOf(rows: Span[][]): [number, number, number, number] | null {
  let x0 = Infinity, y0 = -1, x1 = -1, y1 = -1;
  rows.forEach((r, y) => {
    if (!r.length) return;
    if (y0 < 0) y0 = y;
    y1 = y;
    x0 = Math.min(x0, r[0][0]); x1 = Math.max(x1, r[r.length - 1][1]);
  });
  return y0 < 0 ? null : [x0, y0, x1, y1];
}

/** The run in a row that holds x (or the nearest one, within reach). */
function runAt(r: Span[], x: number, reach = Infinity): Span | undefined {
  let best: Span | undefined, bd = Infinity;
  for (const s of r) {
    const d = x < s[0] ? s[0] - x : x > s[1] ? x - s[1] : 0;
    if (d < bd) { bd = d; best = s; }
  }
  return bd <= reach ? best : undefined;
}

/** Least-squares line x = a + b*y through points (x, y). */
function fitLine(pts: Pt[]) {
  const n = pts.length;
  if (n < 3) return null;
  let my = 0, mx = 0;
  for (const [x, y] of pts) { mx += x; my += y; }
  mx /= n; my /= n;
  let sxy = 0, syy = 0;
  for (const [x, y] of pts) { sxy += (x - mx) * (y - my); syy += (y - my) * (y - my); }
  if (syy < 1e-6) return null;
  const b = sxy / syy;
  return { a: mx - b * my, b };
}
/** Where two edges that open into a gap meet: the gap's true top, even when the picture only shows it lower down. */
function apex(left: Pt[], right: Pt[]) {
  const l = fitLine(left), r = fitLine(right);
  if (!l || !r || Math.abs(l.b - r.b) < 1e-4) return null;
  const y = (r.a - l.a) / (l.b - r.b);
  return { y, x: l.a + l.b * y };
}

function colorOf({ px }: Rgba, m: Uint8Array): [number, number, number] {
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  const step = Math.max(1, Math.floor(m.length / 40000));
  for (let i = 0; i < m.length; i += step) if (m[i]) { rs.push(px[i * 4]); gs.push(px[i * 4 + 1]); bs.push(px[i * 4 + 2]); }
  return [median(rs), median(gs), median(bs)];
}

/** Template proportions inside a box, for pictures that cannot be read. */
function template(kind: GarmentKind, w: number, h: number, box: [number, number, number, number], color: [number, number, number]): GarmentFit {
  const [x0, y0, x1, y1] = box, W = x1 - x0, H = y1 - y0;
  const X = (f: number) => x0 + W * f, Y = (f: number) => y0 + H * f;
  const base = { kind, measured: false, w, h, box, color };
  if (kind === 'bottom') return { ...base, waistY: Y(0), waist: [X(0.05), X(0.95)], crotch: [X(0.5), Y(0.3)],
    legs: [{ top: [X(0.27), Y(0.32)], hem: [X(0.2), Y(1)], width: W * 0.3 }, { top: [X(0.73), Y(0.32)], hem: [X(0.8), Y(1)], width: W * 0.3 }],
    ratios: { length: H / (W * 0.9), rise: 0.3 * H / (W * 0.9), inseam: 0.7 * H / (W * 0.9), legWidth: 0.66 } };
  if (kind === 'skirt') return { ...base, waistY: Y(0), waist: [X(0.2), X(0.8)], hemY: Y(1), hem: [X(0), X(1)], ratios: { length: H / (W * 0.6), flare: 1 / 0.6 } };
  if (kind === 'shoes') return { ...base, toe: 'front', ratios: { length: 1 } };
  const sleeveLong = kind === 'outer';
  return { ...base, shoulderY: Y(0.04), neck: [X(0.4), X(0.6)], armpitY: Y(0.27), chest: [X(0.22), X(0.78)],
    hemY: Y(1), hem: [X(0.22), X(0.78)],
    sleeves: [{ root: [X(0.22), Y(0.15)], cuff: sleeveLong ? [X(0.05), Y(0.85)] : [X(0.02), Y(0.35)], width: W * 0.12 },
              { root: [X(0.78), Y(0.15)], cuff: sleeveLong ? [X(0.95), Y(0.85)] : [X(0.98), Y(0.35)], width: W * 0.12 }],
    ratios: { length: H / (W * 0.56), sleeve: sleeveLong ? 1.3 : 0.45, flare: 1 } };
}

/** Measure a piece in a decoded picture. */
export function analyzeGarment(img: Rgba, kind: GarmentKind, mask = pieceMask(img)): GarmentFit {
  const { w, h } = img;
  const rows = rowRuns(mask, w, h);
  const box = boxOf(rows);
  const color = colorOf(img, mask);
  if (!box) return template(kind, w, h, [0, 0, w - 1, h - 1], color);
  const [x0, y0, x1, y1] = box;
  const H = y1 - y0 + 1, W = x1 - x0 + 1;
  if (H < 24 || W < 16) return template(kind, w, h, box, color);
  try {
    const r = kind === 'bottom' ? bottoms(rows, box, w, h, color)
      : kind === 'skirt' ? skirt(rows, box, w, h, color)
      : kind === 'shoes' ? shoes(mask, box, w, h, color)
      : tops(kind, mask, rows, box, w, h, color);
    return r ?? template(kind, w, h, box, color);
  } catch {
    return template(kind, w, h, box, color);
  }
}

function tops(kind: GarmentKind, m: Uint8Array, rows: Span[][], box: [number, number, number, number], w: number, h: number, color: [number, number, number]): GarmentFit | null {
  const [x0, y0, x1, y1] = box, H = y1 - y0 + 1;
  // the body of the piece: centred on the widest run of its lower part
  const low = [];
  for (let y = Math.round(y0 + H * 0.62); y <= Math.round(y0 + H * 0.9); y++) {
    const r = rows[y]; if (!r.length) continue;
    const s = r.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a));
    low.push((s[0] + s[1]) / 2);
  }
  const cx = median(low.length ? low : [(x0 + x1) / 2]);
  const torso = (y: number) => runAt(rows[y], cx, (x1 - x0) * 0.08);
  const widthAt = (y: number) => { const s = torso(y); return s ? s[1] - s[0] + 1 : 0; };
  const base = median(Array.from({ length: Math.max(1, Math.round(H * 0.3)) }, (_, k) => widthAt(Math.round(y0 + H * 0.55) + k)).filter((v) => v > 0));
  if (!base) return null;
  // armpit, two ways: short sleeves end where the body narrows to its own width (and stays); long sleeves hang beside
  // the body, so the armpit is where the gap between sleeve and body begins (traced back up along both edges)
  let armpitY = -1;
  const hold = Math.max(3, Math.round(H * 0.04));
  let wing = 0; // the widest the piece has been so far: sleeves sticking out make it much wider than the body
  for (let y = y0; y < y0 + H * 0.7; y++) {
    wing = Math.max(wing, widthAt(y));
    if (y < y0 + H * 0.08 || wing < base * 1.35) continue;
    let ok = true;
    for (let k = 0; k < hold && ok; k++) { const v = widthAt(y + k); ok = v > 0 && v <= base * 1.2; }
    if (ok) { armpitY = y; break; }
  }
  const gaps: number[] = [];
  for (const side of [-1, 1]) {
    let split = -1;
    for (let y = Math.round(y0 + H * 0.08); y < y0 + H * 0.8 && split < 0; y++) {
      const t = torso(y);
      if (t && rows[y].some((s) => (side < 0 ? s[1] < t[0] - 1 : s[0] > t[1] + 1))) split = y;
    }
    if (split < 0) continue;
    const inner: Pt[] = [], body: Pt[] = [];
    for (let y = split; y < Math.min(y1, split + H * 0.14); y++) {
      const t = torso(y);
      if (!t) continue;
      const out = rows[y].filter((s) => (side < 0 ? s[1] < t[0] - 1 : s[0] > t[1] + 1));
      if (!out.length) continue;
      const near = side < 0 ? out[out.length - 1] : out[0];
      inner.push([side < 0 ? near[1] : near[0], y]);
      body.push([side < 0 ? t[0] : t[1], y]);
    }
    const ap = side < 0 ? apex(inner, body) : apex(body, inner);
    gaps.push(ap && ap.y > y0 && ap.y <= split ? ap.y : split);
  }
  if (gaps.length) armpitY = armpitY < 0 ? median(gaps) : Math.min(armpitY, median(gaps));
  if (armpitY < 0) armpitY = Math.round(y0 + H * 0.28);
  armpitY = Math.round(armpitY);
  // sleeves hanging against the body (no gap) put the narrowing at the cuffs: an armhole deeper than about three
  // quarters of the body's width is not one, so the armpit goes to a usual depth below the shoulders
  {
    let sy = y0;
    for (let y = y0; y < armpitY; y++) if (widthAt(y) >= base * 0.75) { sy = y; break; }
    if (armpitY - sy > base * 0.75) armpitY = Math.round(sy + base * 0.45);
  }
  // the body's width at the chest: rows just under the armpit where the sleeves are clear of it
  const clear: Span[] = [];
  for (let y = armpitY; y < armpitY + H * 0.14; y++) { const s = torso(y); if (s && s[1] - s[0] + 1 <= base * 1.2) clear.push(s); }
  const chest: Span = clear.length ? [median(clear.map((s) => s[0])), median(clear.map((s) => s[1]))] : [Math.round(cx - base / 2), Math.round(cx + base / 2)];
  const shoulderW = chest[1] - chest[0] + 1;
  let shoulderY = y0;
  for (let y = y0; y < armpitY; y++) if (widthAt(y) >= shoulderW * 0.75) { shoulderY = y; break; }
  const top = torso(y0 + 1) ?? torso(y0);
  const neck: Span = top && top[1] - top[0] < shoulderW * 0.7 ? [top[0], top[1]] : [Math.round(cx - shoulderW * 0.18), Math.round(cx + shoulderW * 0.18)];
  let hemY = armpitY;
  for (let y = y1; y > armpitY; y--) if (widthAt(y) >= base * 0.55) { hemY = y; break; }
  const hemRows = [];
  for (let y = Math.max(armpitY, hemY - Math.round(H * 0.03)); y <= hemY; y++) { const s = torso(y); if (s) hemRows.push(s); }
  const hem: Span = [median(hemRows.map((s) => s[0])), median(hemRows.map((s) => s[1]))];
  // waist: the narrowest body row between chest and hem (dresses, fitted tops)
  let waistY = Math.round((armpitY + hemY) / 2), waistW = Infinity;
  for (let y = Math.round(armpitY + (hemY - armpitY) * 0.12); y < armpitY + (hemY - armpitY) * 0.75; y++) {
    const v = widthAt(y); if (v > 0 && v < waistW) { waistW = v; waistY = y; }
  }
  const waistRun = torso(waistY) ?? chest;
  // sleeves: piece pixels outside the body's edges, grown from the rows between shoulder and armpit, so a body that
  // flares below the chest, or a shadow left under the hem, is never taken for a sleeve; a long sleeve hanging
  // beside the body is still followed down, clear of the body's own run
  const sleeves: { root: Pt; cuff: Pt; width: number }[] = [];
  const lastRow = Math.min(y1, Math.round(armpitY + (hemY - armpitY) * 0.97));
  // sleeves are looked for in the piece thinned by a few pixels: a thin band along its outline (a shadow the
  // cutout kept) then joins nothing, and the found end is moved back out by as much
  const r = Math.max(2, Math.round(shoulderW * 0.03));
  const er = erode(m, w, h, r);
  for (const side of [-1, 1]) {
    const root: Pt = [side < 0 ? chest[0] : chest[1], (shoulderY + armpitY) / 2];
    const edge = new Float64Array(h).fill(side < 0 ? -1 : w);
    for (let y = shoulderY; y <= lastRow; y++) {
      // just under the armpit a hanging sleeve can still be joined to the body: there the chest's edge holds
      const r = y <= armpitY ? undefined : torso(y);
      const t = !r || r[1] - r[0] + 1 > shoulderW * 1.12 ? chest : r;
      edge[y] = side < 0 ? t[0] - 2 : t[1] + 2;
    }
    const out = (x: number, y: number) => x >= 0 && x < w && y >= shoulderY && y <= lastRow && er[y * w + x] === 1 && (side < 0 ? x < edge[y] : x > edge[y]);
    const seen = new Uint8Array(w * h);
    const stack: number[] = [];
    for (let y = shoulderY; y <= armpitY; y++) for (const s of rows[y]) for (let x = s[0]; x <= s[1]; x++) if (out(x, y)) { seen[y * w + x] = 1; stack.push(y * w + x); }
    const pts: Pt[] = [];
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w, y = (i - x) / w;
      pts.push([x, y]);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (out(nx, ny) && !seen[ny * w + nx]) { seen[ny * w + nx] = 1; stack.push(ny * w + nx); }
      }
    }
    if (pts.length < shoulderW * shoulderW * 0.012) continue; // sleeveless
    // the sleeve's axis: from the root toward the sleeve's middle, then (twice more) toward the middle of its far
    // end; the root sits on the body's edge, where every point of a slanted cuff is about equally far away, so the
    // single farthest pixel says little
    let ax = 0, ay = 0;
    for (const p of pts) { ax += p[0] - root[0]; ay += p[1] - root[1]; }
    let cuff: Pt = root, width = shoulderW * 0.2;
    for (let pass = 0; pass < 3; pass++) {
      const l = Math.hypot(ax, ay) || 1;
      ax /= l; ay /= l;
      let end = -Infinity;
      for (const p of pts) end = Math.max(end, (p[0] - root[0]) * ax + (p[1] - root[1]) * ay);
      let lo = Infinity, hi = -Infinity, sx = 0, sy = 0, sa = 0, c = 0;
      for (const p of pts) {
        const along = (p[0] - root[0]) * ax + (p[1] - root[1]) * ay;
        if (along < end * 0.85) continue;
        const across = -(p[0] - root[0]) * ay + (p[1] - root[1]) * ax;
        lo = Math.min(lo, across); hi = Math.max(hi, across); sx += p[0]; sy += p[1]; sa += along; c++;
      }
      if (!c) break;
      // the middle of the far end, moved out to the sleeve's very end
      const k = end - sa / c;
      cuff = [sx / c + ax * k, sy / c + ay * k];
      width = hi - lo + 1;
      ax = cuff[0] - root[0]; ay = cuff[1] - root[1];
    }
    const l = Math.hypot(ax, ay) || 1;
    sleeves.push({ root, cuff: [cuff[0] + (ax / l) * r, cuff[1] + (ay / l) * r], width: width + 2 * r });
  }
  const sleeveLen = sleeves.length ? median(sleeves.map((s) => Math.hypot(s.cuff[0] - s.root[0], s.cuff[1] - s.root[1]))) : 0;
  return {
    kind, measured: true, w, h, box, color,
    shoulderY, neck, armpitY, chest, waistY, waist: [waistRun[0], waistRun[1]], hemY, hem, sleeves,
    ratios: { length: (hemY - shoulderY) / shoulderW, sleeve: sleeveLen / shoulderW, flare: (hem[1] - hem[0] + 1) / shoulderW },
  };
}

function bottoms(rows: Span[][], box: [number, number, number, number], w: number, h: number, color: [number, number, number]): GarmentFit | null {
  const [, y0, , y1] = box, H = y1 - y0 + 1;
  const widest = (y: number) => rows[y].reduce<Span | undefined>((a, b) => (!a || b[1] - b[0] > a[1] - a[0] ? b : a), undefined);
  // waistband: the first full-width row at the top
  const topMax = Math.max(...Array.from({ length: Math.max(1, Math.round(H * 0.12)) }, (_, k) => { const s = widest(y0 + k); return s ? s[1] - s[0] + 1 : 0; }));
  let waistY = y0;
  for (let y = y0; y < y0 + H * 0.15; y++) { const s = widest(y); if (s && s[1] - s[0] + 1 >= topMax * 0.8) { waistY = y; break; } }
  const wr = widest(waistY)!;
  const waistW = wr[1] - wr[0] + 1;
  // crotch: where the piece splits into two legs (and stays split)
  const hold = Math.max(3, Math.round(H * 0.03));
  const legsAt = (y: number) => rows[y].filter((s) => s[1] - s[0] + 1 >= waistW * 0.1);
  let crotchY = -1;
  for (let y = Math.round(waistY + H * 0.08); y < y1 - hold; y++) {
    let ok = true;
    for (let k = 0; k < hold && ok; k++) ok = legsAt(y + k).length >= 2;
    if (ok) { crotchY = y; break; }
  }
  if (crotchY < 0) return null; // no legs: not trousers (the caller falls back)
  const split = legsAt(crotchY);
  // the visible gap opens a little below the real crotch: trace both inner leg edges back up to where they meet
  const li: Pt[] = [], ri: Pt[] = [];
  for (let y = crotchY; y < Math.min(y1 - H * 0.05, crotchY + H * 0.45); y++) {
    const l = legsAt(y);
    if (l.length < 2) continue;
    li.push([l[0][1], y]); ri.push([l[l.length - 1][0], y]);
  }
  const ap = apex(li, ri);
  const splitY = crotchY;
  if (ap && ap.y > waistY && ap.y < crotchY) crotchY = Math.round(ap.y);
  const crotch: Pt = [(split[0][1] + split[split.length - 1][0]) / 2, crotchY];
  const legs: { top: Pt; hem: Pt; width: number }[] = [];
  for (const side of [-1, 1]) {
    let follow = side < 0 ? split[0] : split[split.length - 1];
    const top: Pt = [(follow[0] + follow[1]) / 2, crotchY];
    const run: Span[] = [follow];
    for (let y = splitY + 1; y <= y1; y++) {
      const s = runAt(rows[y].filter((r) => (side < 0 ? r[0] < crotch[0] + 2 : r[1] > crotch[0] - 2)), (follow[0] + follow[1]) / 2, Math.max(6, (follow[1] - follow[0]) * 0.5));
      if (!s) break;
      follow = s; run.push(s);
    }
    // the hem: the last solid rows (a resized edge leaves thin blended slivers on the very last row or two)
    const wOf = (s: Span) => s[1] - s[0] + 1;
    const n = Math.max(2, Math.round(H * 0.04));
    const ref = median(run.slice(-n).map(wOf));
    let end = run.length - 1;
    while (end > 0 && wOf(run[end]) < ref * 0.6) end--;
    const tail = run.slice(Math.max(0, end + 1 - n), end + 1);
    legs.push({ top, hem: [median(tail.map((s) => (s[0] + s[1]) / 2)), splitY + end], width: median(tail.map(wOf)) });
  }
  const hemY = Math.max(legs[0].hem[1], legs[1].hem[1]);
  return {
    kind: 'bottom', measured: true, w, h, box, color, waistY, waist: [wr[0], wr[1]], crotch, legs, hemY,
    ratios: { length: (hemY - waistY) / waistW, rise: (crotchY - waistY) / waistW, inseam: (hemY - crotchY) / waistW,
              legWidth: median(legs.map((l) => l.width)) / (waistW / 2) },
  };
}

function skirt(rows: Span[][], box: [number, number, number, number], w: number, h: number, color: [number, number, number]): GarmentFit | null {
  const [, y0, , y1] = box, H = y1 - y0 + 1;
  const full = (y: number) => (rows[y].length ? [rows[y][0][0], rows[y][rows[y].length - 1][1]] as Span : undefined);
  let waistY = y0;
  const topW = Math.max(...Array.from({ length: Math.max(1, Math.round(H * 0.08)) }, (_, k) => { const s = full(y0 + k); return s ? s[1] - s[0] + 1 : 0; }));
  for (let y = y0; y < y0 + H * 0.1; y++) { const s = full(y); if (s && s[1] - s[0] + 1 >= topW * 0.85) { waistY = y; break; } }
  const waist = full(waistY)!;
  const maxW = Math.max(...rows.slice(y0, y1 + 1).map((r) => (r.length ? r[r.length - 1][1] - r[0][0] + 1 : 0)));
  let hemY = y1;
  for (let y = y1; y > waistY; y--) { const s = full(y); if (s && s[1] - s[0] + 1 >= maxW * 0.5) { hemY = y; break; } }
  const hem = full(hemY)!;
  const ww = waist[1] - waist[0] + 1;
  return { kind: 'skirt', measured: true, w, h, box, color, waistY, waist, hemY, hem,
    ratios: { length: (hemY - waistY) / ww, flare: (hem[1] - hem[0] + 1) / ww } };
}

function shoes(m: Uint8Array, box: [number, number, number, number], w: number, h: number, color: [number, number, number]): GarmentFit {
  const [x0, y0, x1, y1] = box, W = x1 - x0 + 1, H = y1 - y0 + 1;
  // side view: the toe end is the lower one (its top edge sits further down than the heel's collar)
  let toe: GarmentFit['toe'] = 'front';
  if (W > H * 1.2) {
    const topEdge = (x: number) => { for (let y = y0; y <= y1; y++) if (m[y * w + x]) return y; return y1; };
    const third = Math.max(1, Math.round(W / 3));
    const avg = (a: number, b: number) => { let s = 0; for (let x = a; x < b; x++) s += topEdge(x); return s / (b - a); };
    const l = avg(x0, x0 + third), r = avg(x1 - third + 1, x1 + 1);
    toe = Math.abs(l - r) < H * 0.05 ? 'front' : l > r ? 'left' : 'right';
  }
  return { kind: 'shoes', measured: true, w, h, box, color, toe, ratios: { length: W / H } };
}

/**
 * A picture's piece on a transparent background (PNG), for the mannequin to lay onto the body: the picture at up to
 * maxWidth (not the measuring size), the mask scaled up with a soft edge, and the piece's own colours bled into the
 * transparent area and over the outline's rim (alpha unchanged), so neither a texture sampled right at a seam nor
 * the soft edge shows the backdrop.
 */
export async function cutoutPng(data: Buffer, maxWidth = 640): Promise<Buffer> {
  const img = await decodeForFit(data);
  const m = pieceMask(img);
  const { data: src, info } = await sharp(data, { failOn: 'none' }).rotate().ensureAlpha()
    .resize({ width: maxWidth, withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, n = W * H;
  const mask8 = Buffer.alloc(img.w * img.h);
  for (let i = 0; i < m.length; i++) mask8[i] = m[i] ? 255 : 0;
  const scale = W / img.w;
  let up = sharp(mask8, { raw: { width: img.w, height: img.h, channels: 1 } }).resize(W, H, { kernel: 'cubic' });
  if (scale > 1.2) up = up.blur(Math.min(2, 0.45 * scale));
  const soft = await up.extractChannel(0).raw().toBuffer();
  if (soft.length !== n) throw new Error('mask size mismatch');
  const out = Buffer.alloc(n * 4);
  for (let i = 0; i < n; i++) out[i * 4 + 3] = Math.min(src[i * 4 + 3], soft[i]);
  bleed(src, out, W, H, Math.ceil(scale) + 1);
  return sharp(out, { raw: { width: W, height: H, channels: 4 } }).png({ compressionLevel: 8 }).toBuffer();
}

/**
 * Pull-push fill: the colours of the piece's inner pixels (opaque within `inset` pixels all round, so the outline's
 * blend with the backdrop is left out) spread into every transparent pixel of `out` (RGB only), coarse to fine, so
 * the fill is smooth and follows the nearest fabric.
 */
function bleed(src: Uint8Array, out: Uint8Array, W: number, H: number, inset: number) {
  type Level = { w: number; h: number; c: Float32Array; a: Float32Array };
  const n = W * H;
  // separable minimum of alpha over a (2 inset + 1)^2 window
  const rowMin = new Uint8Array(n), inner = new Uint8Array(n);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let v = 255;
    for (let d = -inset; d <= inset && v >= 250; d++) { const xx = x + d; v = xx < 0 || xx >= W ? 0 : Math.min(v, out[(y * W + xx) * 4 + 3]); }
    rowMin[y * W + x] = v;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let v = 255;
    for (let d = -inset; d <= inset && v >= 250; d++) { const yy = y + d; v = yy < 0 || yy >= H ? 0 : Math.min(v, rowMin[yy * W + x]); }
    inner[y * W + x] = v >= 250 ? 1 : 0;
  }
  const l0: Level = { w: W, h: H, c: new Float32Array(n * 3), a: new Float32Array(n) };
  for (let i = 0; i < n; i++) {
    if (!inner[i]) continue;
    l0.a[i] = 1;
    for (let k = 0; k < 3; k++) l0.c[i * 3 + k] = src[i * 4 + k];
  }
  const levels = [l0];
  while (levels[levels.length - 1].w > 1 || levels[levels.length - 1].h > 1) {
    const f = levels[levels.length - 1];
    const w = Math.max(1, Math.ceil(f.w / 2)), h = Math.max(1, Math.ceil(f.h / 2));
    const l: Level = { w, h, c: new Float32Array(w * h * 3), a: new Float32Array(w * h) };
    for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) {
      const i = y * f.w + x, a = f.a[i];
      if (!a) continue;
      const j = (y >> 1) * w + (x >> 1);
      l.a[j] += a;
      for (let k = 0; k < 3; k++) l.c[j * 3 + k] += f.c[i * 3 + k] * a;
    }
    for (let j = 0; j < w * h; j++) if (l.a[j] > 0) { for (let k = 0; k < 3; k++) l.c[j * 3 + k] /= l.a[j]; l.a[j] = Math.min(1, l.a[j]); }
    levels.push(l);
  }
  for (let L = levels.length - 2; L >= 0; L--) {
    const f = levels[L], c = levels[L + 1];
    for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) {
      const i = y * f.w + x, a = f.a[i];
      if (a >= 1) continue;
      const j = (y >> 1) * c.w + (x >> 1);
      for (let k = 0; k < 3; k++) f.c[i * 3 + k] = f.c[i * 3 + k] * a + c.c[j * 3 + k] * (1 - a);
      f.a[i] = 1;
    }
  }
  // every pixel outside the piece's inner part takes the fill, the outline's rim too (it is backdrop blended in)
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) out[i * 4 + k] = inner[i] ? src[i * 4 + k] : Math.round(l0.c[i * 3 + k]);
}
