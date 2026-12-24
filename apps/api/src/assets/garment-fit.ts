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
 * one is flood-filled from its border with a tolerance learned from the border itself. Specks are dropped and holes
 * (a white print on a white shirt) stay part of the piece.
 */
export function pieceMask({ px, w, h }: Rgba): Uint8Array {
  const n = w * h;
  const m = new Uint8Array(n);
  let clear = 0;
  for (let i = 0; i < n; i++) if (px[i * 4 + 3] < 128) clear++;
  if (clear > n * 0.03) {
    for (let i = 0; i < n; i++) m[i] = px[i * 4 + 3] >= 128 ? 1 : 0;
  } else {
    // background colour and its noise, from a thin frame round the picture
    const band = Math.max(2, Math.round(Math.min(w, h) * 0.012));
    const rs: number[] = [], gs: number[] = [], bs: number[] = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (x >= band && x < w - band && y >= band && y < h - band) continue;
      const i = (y * w + x) * 4; rs.push(px[i]); gs.push(px[i + 1]); bs.push(px[i + 2]);
    }
    const br = median(rs), bg = median(gs), bb = median(bs);
    const dev: number[] = [];
    for (let k = 0; k < rs.length; k++) dev.push(dist(rs[k], gs[k], bs[k], br, bg, bb));
    // floor ~ΔE 6: backdrops that look the same to the eye (cream left inside a grey canvas) count as one
    const tol = Math.min(90, Math.max(32, median(dev) * 4 + 12));
    const bgm = new Uint8Array(n);
    const q = new Int32Array(n);
    let head = 0, tail = 0;
    const near = (i: number) => dist(px[i * 4], px[i * 4 + 1], px[i * 4 + 2], br, bg, bb) < tol;
    const seed = (x: number, y: number) => { const i = y * w + x; if (!bgm[i] && near(i)) { bgm[i] = 1; q[tail++] = i; } };
    for (let x = 0; x < w; x++) { seed(x, 0); seed(x, h - 1); }
    for (let y = 0; y < h; y++) { seed(0, y); seed(w - 1, y); }
    while (head < tail) {
      const i = q[head++], x = i % w, y = (i / w) | 0;
      if (x > 0) seed(x - 1, y);
      if (x < w - 1) seed(x + 1, y);
      if (y > 0) seed(x, y - 1);
      if (y < h - 1) seed(x, y + 1);
    }
    for (let i = 0; i < n; i++) m[i] = bgm[i] ? 0 : 1;
  }
  return keepPieces(m, w, h);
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
  // sleeves: piece pixels outside the body's edges (above the armpit, outside the chest width)
  const sleeves: { root: Pt; cuff: Pt; width: number }[] = [];
  for (const side of [-1, 1]) {
    const root: Pt = [side < 0 ? chest[0] : chest[1], (shoulderY + armpitY) / 2];
    const pts: Pt[] = [];
    for (let y = shoulderY; y <= y1; y++) {
      const t = y <= armpitY ? chest : torso(y) ?? chest;
      const edge = side < 0 ? t[0] - 2 : t[1] + 2;
      for (const s of rows[y]) for (let x = s[0]; x <= s[1]; x++) if (side < 0 ? x < edge : x > edge) pts.push([x, y]);
    }
    if (pts.length < shoulderW * shoulderW * 0.02) continue; // sleeveless
    let far = 0, cuff = pts[0];
    for (const p of pts) { const d = Math.hypot(p[0] - root[0], p[1] - root[1]); if (d > far) { far = d; cuff = p; } }
    const ax = (cuff[0] - root[0]) / (far || 1), ay = (cuff[1] - root[1]) / (far || 1);
    let lo = Infinity, hi = -Infinity, sx = 0, sy = 0, c = 0;
    for (const p of pts) {
      const along = (p[0] - root[0]) * ax + (p[1] - root[1]) * ay;
      if (along < far * 0.9) continue;
      const across = -(p[0] - root[0]) * ay + (p[1] - root[1]) * ax;
      lo = Math.min(lo, across); hi = Math.max(hi, across); sx += p[0]; sy += p[1]; c++;
    }
    sleeves.push({ root, cuff: c ? [sx / c, sy / c] : cuff, width: Number.isFinite(hi - lo) ? hi - lo + 1 : shoulderW * 0.2 });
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

/** A picture's piece on a transparent background (PNG), for the mannequin to lay onto the body. */
export async function cutoutPng(data: Buffer, maxWidth = 640): Promise<Buffer> {
  const img = await decodeForFit(data);
  const m = pieceMask(img);
  const { w, h, px } = img;
  const out = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    out[i * 4] = px[i * 4]; out[i * 4 + 1] = px[i * 4 + 1]; out[i * 4 + 2] = px[i * 4 + 2];
    // keep the picture's own soft edge when it has one
    out[i * 4 + 3] = m[i] ? Math.max(px[i * 4 + 3], 0) : 0;
  }
  return sharp(out, { raw: { width: w, height: h, channels: 4 } })
    .resize({ width: Math.min(maxWidth, w), withoutEnlargement: true }).png({ compressionLevel: 8 }).toBuffer();
}
