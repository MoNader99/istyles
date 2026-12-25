/**
 * Reads a garment's front-view photo (its alpha) for the mannequin, without AI: where its shoulders turn into
 * sleeves, where each sleeve ends and points, where a waistband sits, where trouser legs split and run. The viewer
 * then lays the photo itself over the body (viewer/photos.ts), so a piece keeps its own shape and length.
 *
 * The same shoulder reader runs on the body's own front silhouette, so a garment's shoulders land on the body's
 * shoulders whatever the photo's framing. Everything here is plain arrays, tested without a browser.
 */

/** An alpha mask, row-major, row 0 at the top. */
export type Mask = { w: number; h: number; a: Uint8Array };
export type Run = [number, number];
export type PhotoKind = 'top' | 'outer' | 'dress' | 'bottom' | 'skirt';
/** One sleeve, in the photo's pixels: the row it ends at and a point down its middle (60% of the way). */
export type SleeveFit = { end: number; aim: [number, number]; free: number };
export type PhotoFit = {
  kind: PhotoKind;
  w: number; h: number;
  top: number; bottom: number; left: number; right: number;
  /** the garment's vertical axis (column) */
  centre: number;
  /** upper garments: where the shoulder line turns into the sleeves (row, half-span from the centre) */
  shoulder?: { row: number; half: number };
  /** wearer's left sleeve is on the photo's right ('l'), the right sleeve on its left ('r') */
  sleeves: { l?: SleeveFit; r?: SleeveFit };
  /** the last row of the body of the piece (a long sleeve may hang lower) */
  hem: number;
  /** upper garments: rows where the body of the piece shows alone, [row, left, right] */
  torso?: [number, number, number][];
  /** bottoms and skirts: the waistband's top row and half-width */
  waist?: { row: number; half: number };
  /** trousers: the row the legs split at, and each leg's middle column per row from there (NaN where unknown) */
  crotch?: number;
  legs?: { l: Float32Array; r: Float32Array };
};

const ON = 128;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

export function runs(m: Mask, r: number, gap = 1): Run[] {
  const out: Run[] = [];
  if (r < 0 || r >= m.h) return out;
  let s = -1, lastOn = -10;
  for (let x = 0; x < m.w; x++) {
    if (m.a[r * m.w + x] >= ON) {
      if (s < 0) s = x;
      else if (x - lastOn > gap + 1) { out.push([s, lastOn]); s = x; }
      lastOn = x;
    }
  }
  if (s >= 0) out.push([s, lastOn]);
  return out;
}

/** Outermost opaque columns per row (NaN for empty rows). */
export function extents(m: Mask) {
  const l = new Float32Array(m.h).fill(NaN), r = new Float32Array(m.h).fill(NaN);
  for (let y = 0; y < m.h; y++) {
    const row = y * m.w;
    for (let x = 0; x < m.w; x++) if (m.a[row + x] >= ON) { l[y] = x; break; }
    for (let x = m.w - 1; x >= 0; x--) if (m.a[row + x] >= ON) { r[y] = x; break; }
  }
  return { l, r };
}

function bbox(m: Mask) {
  const { l, r } = extents(m);
  let top = -1, bottom = -1, left = Infinity, right = -Infinity;
  for (let y = 0; y < m.h; y++) if (!Number.isNaN(l[y])) {
    if (top < 0) top = y;
    bottom = y;
    left = Math.min(left, l[y]); right = Math.max(right, r[y]);
  }
  return { top, bottom, left, right, l, r };
}

const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

function smooth(xs: Float32Array, k: number) {
  const out = new Float32Array(xs.length).fill(NaN);
  for (let i = 0; i < xs.length; i++) {
    let s = 0, n = 0;
    for (let j = i - k; j <= i + k; j++) if (j >= 0 && j < xs.length && !Number.isNaN(xs[j])) { s += xs[j]; n++; }
    if (n) out[i] = s / n;
  }
  return out;
}

/**
 * Where a silhouette's shoulder line turns down into the arms: the rows where its half-width stops growing fast,
 * weighted by how sharply it slows (a rounded shoulder gives its middle). Searches rows [from, to). Null when the
 * width never grows like a shoulder line (straps, a sleeveless top).
 */
export function shoulderCorner(half: Float32Array, from: number, to: number, unit: number): { row: number; half: number } | null {
  const k = Math.max(2, Math.round(unit * 0.012));
  const h = smooth(half, Math.max(1, Math.round(k / 2)));
  const g = new Float32Array(h.length).fill(NaN);
  for (let r = 1; r < h.length - 1; r++) g[r] = (h[r + 1] - h[r - 1]) / 2;
  const mean = (a: number, b: number) => {
    let s = 0, n = 0;
    for (let r = Math.max(0, a); r <= Math.min(h.length - 1, b); r++) if (!Number.isNaN(g[r])) { s += g[r]; n++; }
    return n ? s / n : NaN;
  };
  // the shoulder line grows the width fast for a while; past the corner the arm (or sleeve) grows it slowly
  let best = 0, bestRow = -1;
  for (let r = Math.max(from + 3 * k, 3 * k); r < Math.min(to, h.length - 3 * k); r++) {
    let whole = true;
    for (let q = r - 3 * k; q <= r + 3 * k && whole; q++) if (Number.isNaN(half[q])) whole = false;
    if (!whole) continue;
    const before = mean(r - 3 * k, r - 1), after = mean(r + 1, r + 3 * k);
    if (!(before > 0.8) || !(after < 0.78)) continue;
    const drop = before - after;
    if (drop > best) { best = drop; bestRow = r; }
  }
  if (bestRow < 0 || best < 0.4) return null;
  return { row: bestRow, half: Number.isNaN(h[bestRow]) ? half[bestRow] : h[bestRow] };
}

/** The run that holds column x (or the nearest one). */
function runAt(rs: Run[], x: number): Run | undefined {
  let best: Run | undefined, bd = Infinity;
  for (const r of rs) {
    const d = x < r[0] ? r[0] - x : x > r[1] ? x - r[1] : 0;
    if (d < bd) { bd = d; best = r; }
  }
  return best;
}

/** Reads one sleeve: down its outer edge from the shoulder until the edge swings in (the cuff) or the piece ends. */
function sleeve(m: Mask, side: 'l' | 'r', fit: { centre: number; top: number; bottom: number }, corner: { row: number; half: number },
  ext: { l: Float32Array; r: Float32Array }): SleeveFit | undefined {
  const sign = side === 'l' ? 1 : -1;
  const outer = (y: number) => (side === 'l' ? ext.r[y] : ext.l[y]);
  const reach = (y: number) => sign * (outer(y) - fit.centre);
  const k = Math.max(2, Math.round((fit.bottom - fit.top) * 0.012));
  const swing = Math.max(3, corner.half * 0.07);
  let end = fit.bottom;
  for (let y = corner.row + k; y + k <= fit.bottom; y++) {
    if (Number.isNaN(outer(y)) || Number.isNaN(outer(y + k))) { end = y; break; }
    if (reach(y + k) - reach(y) < -swing) { end = y + Math.round(k / 2); break; }
  }
  if (end - corner.row < (fit.bottom - fit.top) * 0.05) return undefined;
  // how wide the sleeve is where it hangs clear of the body (its own run), else a share of the shoulder
  const widths: number[] = [];
  for (let y = corner.row; y <= end; y++) {
    const rs = runs(m, y);
    if (rs.length < 2) continue;
    const mid = runAt(rs, fit.centre)!;
    const out = side === 'l' ? rs[rs.length - 1] : rs[0];
    if (out !== mid) widths.push(out[1] - out[0] + 1);
  }
  const at = Math.round(corner.row + 0.6 * (end - corner.row));
  const rs = runs(m, at);
  const mid = runAt(rs, fit.centre);
  const out = side === 'l' ? rs[rs.length - 1] : rs[0];
  let x: number;
  if (out && mid && out !== mid) x = (out[0] + out[1]) / 2;
  else {
    const hw = widths.length ? median(widths) / 2 : corner.half * 0.2;
    x = outer(at) - sign * hw;
  }
  return { end, aim: [x, at], free: widths.length };
}

/** Reads a garment photo's alpha. */
export function readPhoto(m: Mask, kind: PhotoKind): PhotoFit | null {
  const b = bbox(m);
  if (b.top < 0 || b.bottom - b.top < 10) return null;
  const H = b.bottom - b.top + 1;
  // the axis: the middle of the upper part (sleeves and legs balance out)
  const mids: number[] = [];
  for (let y = b.top; y <= b.top + H * 0.4; y++) if (!Number.isNaN(b.l[y])) mids.push((b.l[y] + b.r[y]) / 2);
  const centre = median(mids);
  const fit: PhotoFit = { kind, w: m.w, h: m.h, top: b.top, bottom: b.bottom, left: b.left, right: b.right, centre, sleeves: {}, hem: b.bottom };
  const half = new Float32Array(m.h).fill(NaN);
  for (let y = 0; y < m.h; y++) if (!Number.isNaN(b.l[y])) half[y] = (b.r[y] - b.l[y]) / 2;

  if (kind === 'top' || kind === 'outer' || kind === 'dress') {
    const corner = shoulderCorner(half, b.top, b.top + Math.round(H * (kind === 'dress' ? 0.3 : 0.42)), H);
    if (corner) {
      fit.shoulder = corner;
      const l = sleeve(m, 'l', { centre, top: b.top, bottom: b.bottom }, corner, b);
      const r = sleeve(m, 'r', { centre, top: b.top, bottom: b.bottom }, corner, b);
      if (l) fit.sleeves.l = l;
      if (r) fit.sleeves.r = r;
    }
    // the body of the piece ends where its middle column does
    for (let y = b.bottom; y > b.top; y--) if (m.a[y * m.w + Math.round(centre)] >= ON) { fit.hem = y; break; }
    // the body of the piece alone: below where the sleeves end, or between sleeves that hang clear of it
    const lastSleeve = Math.max(fit.sleeves.l?.end ?? -1, fit.sleeves.r?.end ?? -1);
    const torso: [number, number, number][] = [];
    const from = fit.shoulder ? fit.shoulder.row + Math.round(H * 0.08) : b.top + Math.round(H * 0.1);
    for (let y = from; y <= fit.hem - Math.round(H * 0.03); y++) {
      const rs = runs(m, y);
      if (!rs.length) continue;
      const mid = runAt(rs, centre)!;
      if (y > lastSleeve + 2 || (rs.length >= 3 && mid !== rs[0] && mid !== rs[rs.length - 1])) torso.push([y, mid[0], mid[1]]);
    }
    // just under a sleeve that ends in a slanted hem a row still holds the end of the sleeve: such rows, wider than
    // the body of the piece a little further down, are left out
    const near = Math.round(H * 0.12);
    const band = torso.filter(([y]) => y > lastSleeve + near && y <= lastSleeve + 2 * near);
    if (lastSleeve > 0 && band.length >= 3) {
      const mL = median(band.map((t) => t[1])), mR = median(band.map((t) => t[2]));
      const tol = Math.max(2, (mR - mL) * 0.03);
      fit.torso = torso.filter(([y, l, r]) => y <= lastSleeve + 2 || y > lastSleeve + near || (l >= mL - tol && r <= mR + tol));
    } else fit.torso = torso;
    // "sleeves" that never hang clear and end with the hem are the piece's own sides: it has no sleeves
    const own = (s?: SleeveFit) => !!s && s.free === 0 && s.end >= fit.hem - H * 0.06;
    if (own(fit.sleeves.l) && own(fit.sleeves.r)) { fit.sleeves = {}; delete fit.shoulder; }
  } else {
    const band: number[] = [];
    for (let y = b.top + Math.round(H * 0.02); y <= b.top + Math.round(H * 0.06); y++) if (!Number.isNaN(half[y])) band.push(half[y]);
    fit.waist = { row: b.top, half: median(band) };
    if (kind === 'bottom') {
      for (let y = b.top + Math.round(H * 0.15); y < b.bottom; y++) {
        const rs = runs(m, y, 0);
        if (rs.length >= 2 && rs.some((r, i) => i > 0 && rs[i - 1][1] < centre + 2 && r[0] > centre - 2)) { fit.crotch = y; break; }
      }
      if (fit.crotch !== undefined) {
        const L = new Float32Array(m.h).fill(NaN), R = new Float32Array(m.h).fill(NaN);
        for (let y = fit.crotch; y <= b.bottom; y++) {
          const rs = runs(m, y, 1).filter((r) => r[1] - r[0] >= 2);
          if (!rs.length) continue;
          const left = rs.filter((r) => (r[0] + r[1]) / 2 < centre), right = rs.filter((r) => (r[0] + r[1]) / 2 >= centre);
          // each leg: its widest run on that side
          const widest = (xs: Run[]) => xs.reduce<Run | undefined>((a, r) => (!a || r[1] - r[0] > a[1] - a[0] ? r : a), undefined);
          const lw = widest(right), rw = widest(left);
          if (lw) L[y] = (lw[0] + lw[1]) / 2;
          if (rw) R[y] = (rw[0] + rw[1]) / 2;
        }
        fit.legs = { l: smooth(L, 2), r: smooth(R, 2) };
      }
    }
  }
  return fit;
}

/** A body's front silhouette as a mask, from a filled-cell grid (rows from the top). */
/**
 * Whether the picture shows more than the piece: a person wearing it, or the piece with another one (a set, trousers on
 * braces). A top photographed on a model reaches the feet (a top alone is never twice as tall as it is wide, a coat
 * never 2.4 times); trousers on a model, or with straps, start narrow at a head or the straps (trousers alone start at
 * their full waistband). Such a picture is never worn: the mannequin would wear the person. (A model cropped at the
 * hips is not caught by its outline, and skin colour cannot tell a face from warm cloth fairly for every skin tone.)
 */
export function notAlone(m: Mask, kind: PhotoKind): boolean {
  const b = bbox(m);
  if (b.top < 0) return false;
  const H = b.bottom - b.top + 1, aspect = H / (b.right - b.left + 1);
  if (kind === 'top') return aspect > 2;
  if (kind === 'outer') return aspect > 2.4;
  if (kind === 'dress') return aspect > 3.8;
  if (kind !== 'bottom') return false;
  const filled = (y: number) => { let n = 0; for (let x = 0; x < m.w; x++) if (m.a[y * m.w + x] >= ON) n++; return n; };
  const n = Math.max(1, Math.round(H * 0.06));
  let widest = 0, top = 0;
  for (let y = b.top; y <= b.bottom; y++) { const f = filled(y); widest = Math.max(widest, f); if (y < b.top + n) top += f; }
  return top / n < 0.4 * widest;
}

export function maskFromGrid(filled: Uint8Array, w: number, h: number): Mask {
  const a = new Uint8Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = filled[i] ? 255 : 0;
  return { w, h, a };
}

/** Bilinear alpha at a fractional pixel (0..255; 0 outside). */
export function alphaAt(m: Mask, x: number, y: number) {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const at = (i: number, j: number) => (i < 0 || j < 0 || i >= m.w || j >= m.h ? 0 : m.a[j * m.w + i]);
  return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
}

export { clamp, median };
