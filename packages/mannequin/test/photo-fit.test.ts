import { describe, expect, it } from 'vitest';
import { alphaAt, maskFromGrid, notAlone, readPhoto, runs, shoulderCorner, type Mask } from '../src/photo-fit';

/**
 * Synthetic ghost-mannequin outlines, drawn as polygons: every expected value below is read off the drawing (the
 * corner, hem and fork positions it was drawn with), not from the reader's own output.
 */
function polygonMask(w: number, h: number, ...polys: [number, number][][]): Mask {
  const filled = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const cy = y + 0.5;
    for (const poly of polys) {
      const xs: number[] = [];
      for (let i = 0; i < poly.length; i++) {
        const [x0, y0] = poly[i], [x1, y1] = poly[(i + 1) % poly.length];
        if ((y0 <= cy && y1 > cy) || (y1 <= cy && y0 > cy)) xs.push(x0 + ((cy - y0) * (x1 - x0)) / (y1 - y0));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let x = Math.max(0, Math.ceil(xs[k] - 0.5)); x <= Math.min(w - 1, Math.floor(xs[k + 1] - 0.5)); x++) filled[y * w + x] = 1;
      }
    }
  }
  return maskFromGrid(filled, w, h);
}

// a dropped-shoulder tee: shoulder corners at row 40 (half-span 55 round column 100), sleeves out to a slanted hem
// whose outer corner is at row 110 and whose inner corner meets the body's side at row 128; body sides at columns
// 45 and 155 down to the hem at row 240
const TEE: [number, number][] = [
  [75, 18], [125, 18], [155, 40], [185, 110], [155, 128], [155, 240],
  [45, 240], [45, 128], [15, 110], [45, 40],
];

// long sleeves hanging clear of the body (a gap of a few columns) down to cuffs at row 200; body hem at row 230
const SHIRT: [number, number][][] = [
  [[75, 18], [125, 18], [150, 40], [150, 230], [50, 230], [50, 40]],
  [[150, 40], [168, 46], [186, 200], [160, 200], [156, 70]],
  [[50, 40], [32, 46], [14, 200], [40, 200], [44, 70]],
];

// trousers: waistband at row 10 (columns 60..140), hips to 55..145 by row 60, the legs fork at column 100 on row 90
// and open to 97..103 by row 100
const TROUSERS: [number, number][] = [
  [60, 10], [140, 10], [145, 60], [140, 250], [105, 250], [103, 100], [100, 90], [97, 100], [95, 250], [60, 250], [55, 60],
];

// a person standing: head (rows 10..42, about 20 px wide), neck, body 57..143 down to row 230, legs to the feet at 480
const PERSON: [number, number][][] = [
  [[90, 10], [110, 10], [113, 25], [110, 42], [90, 42], [87, 25]],
  [[95, 42], [105, 42], [105, 50], [95, 50]],
  [[60, 50], [140, 50], [143, 230], [57, 230]],
  [[60, 230], [98, 230], [97, 480], [67, 480]],
  [[102, 230], [140, 230], [133, 480], [103, 480]],
];
const down = (poly: [number, number][], dy: number) => poly.map(([x, y]) => [x, y + dy] as [number, number]);

describe('photo-fit: reading a garment photo without AI', () => {
  it('runs: opaque runs along a row, small gaps bridged', () => {
    const m = polygonMask(20, 1, [[2, 0], [6, 0], [6, 1], [2, 1]], [[8, 0], [12, 0], [12, 1], [8, 1]], [[13, 0], [17, 0], [17, 1], [13, 1]]);
    expect(runs(m, 0, 0)).toEqual([[2, 5], [8, 11], [13, 16]]);
    // a one-column gap is bridged by default
    expect(runs(m, 0)).toEqual([[2, 5], [8, 16]]);
    expect(runs(m, 5)).toEqual([]);
  });

  it('alphaAt: bilinear inside, transparent outside', () => {
    const m: Mask = { w: 2, h: 2, a: new Uint8Array([0, 255, 255, 255]) };
    expect(alphaAt(m, 0, 0)).toBe(0);
    expect(alphaAt(m, 1, 1)).toBe(255);
    expect(alphaAt(m, 0.5, 0.5)).toBeCloseTo(191.25, 5);
    expect(alphaAt(m, -3, 0)).toBe(0);
    expect(alphaAt(m, 0.5, 5)).toBe(0);
  });

  it('shoulderCorner: where a silhouette stops widening fast', () => {
    // half-width grows 1.5 px a row down to row 40, then 0.3 px a row
    const half = new Float32Array(200).fill(NaN);
    for (let y = 10; y < 200; y++) half[y] = y <= 40 ? 10 + (y - 10) * 1.5 : 55 + (y - 40) * 0.3;
    const c = shoulderCorner(half, 10, 120, 190);
    expect(c).not.toBeNull();
    expect(Math.abs(c!.row - 40)).toBeLessThanOrEqual(3);
    expect(Math.abs(c!.half - 55)).toBeLessThanOrEqual(2);
    // a straight A-line (no shoulder) has none
    const aline = new Float32Array(200).fill(NaN);
    for (let y = 10; y < 200; y++) aline[y] = 30 + (y - 10) * 0.4;
    expect(shoulderCorner(aline, 10, 120, 190)).toBeNull();
  });

  it('a tee: shoulders, both sleeves, the hem, and the body alone below a slanted sleeve hem', () => {
    const fit = readPhoto(polygonMask(200, 260, TEE), 'top')!;
    expect(fit).not.toBeNull();
    expect(Math.abs(fit.centre - 100)).toBeLessThanOrEqual(1);
    expect(Math.abs(fit.shoulder!.row - 40)).toBeLessThanOrEqual(3);
    expect(Math.abs(fit.shoulder!.half - 55)).toBeLessThanOrEqual(4);
    // the photo's right is the wearer's left
    expect(Math.abs(fit.sleeves.l!.end - 110)).toBeLessThanOrEqual(4);
    expect(Math.abs(fit.sleeves.r!.end - 110)).toBeLessThanOrEqual(4);
    expect(fit.sleeves.l!.aim[0]).toBeGreaterThan(155);
    expect(fit.sleeves.r!.aim[0]).toBeLessThan(45);
    expect(Math.abs(fit.hem - 239)).toBeLessThanOrEqual(1);
    // rows still holding the slanted end of a sleeve (110..128) are not the body of the piece (within the reader's
    // 3%-of-width tolerance: 3.3 px here)
    const torso = fit.torso!;
    expect(torso.length).toBeGreaterThan(50);
    expect(torso[0][0]).toBeGreaterThanOrEqual(124);
    for (const [, l, r] of torso) {
      expect(Math.abs(l - 45)).toBeLessThanOrEqual(3.5);
      expect(Math.abs(r - 154)).toBeLessThanOrEqual(3.5);
    }
  });

  it('long sleeves hanging clear: the body is read between them, the sleeves end at their cuffs', () => {
    const fit = readPhoto(polygonMask(200, 250, ...SHIRT), 'top')!;
    expect(Math.abs(fit.sleeves.l!.end - 199)).toBeLessThanOrEqual(4);
    expect(Math.abs(fit.sleeves.r!.end - 199)).toBeLessThanOrEqual(4);
    expect(fit.sleeves.l!.free).toBeGreaterThan(50);
    const between = fit.torso!.filter(([y]) => y > 80 && y < 190);
    expect(between.length).toBeGreaterThan(80);
    for (const [, l, r] of between) {
      expect(Math.abs(l - 50)).toBeLessThanOrEqual(2);
      expect(Math.abs(r - 149)).toBeLessThanOrEqual(2);
    }
  });

  it('a sleeveless dress (an A-line from straps) has no shoulder corner and no sleeves', () => {
    const fit = readPhoto(polygonMask(200, 270, [[85, 15], [115, 15], [140, 35], [170, 250], [30, 250], [60, 35]]), 'dress')!;
    expect(fit.shoulder).toBeUndefined();
    expect(fit.sleeves).toEqual({});
    expect(Math.abs(fit.hem - 249)).toBeLessThanOrEqual(1);
  });

  it('trousers: the waistband, the fork and each leg down its middle', () => {
    const fit = readPhoto(polygonMask(200, 260, TROUSERS), 'bottom')!;
    expect(fit.waist!.row).toBe(10);
    // half-width 40 at the top, widening 0.1 px a row: 41..42 across the band read (rows 15..24)
    expect(Math.abs(fit.waist!.half - 41)).toBeLessThanOrEqual(1.5);
    expect(fit.crotch).toBeGreaterThanOrEqual(90);
    expect(fit.crotch).toBeLessThanOrEqual(96);
    // at row 200 the wearer's left leg (photo right) fills columns 104..140, the right leg 59..95
    expect(Math.abs(fit.legs!.l[200] - 122)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(fit.legs!.r[200] - 77)).toBeLessThanOrEqual(1.5);
  });

  it('a skirt: only its waistband is read', () => {
    const fit = readPhoto(polygonMask(200, 200, [[70, 20], [130, 20], [160, 180], [40, 180]]), 'skirt')!;
    expect(fit.waist!.row).toBe(20);
    expect(fit.crotch).toBeUndefined();
    expect(fit.legs).toBeUndefined();
    expect(fit.shoulder).toBeUndefined();
  });

  it('notAlone: a picture of a person or of two pieces is told from the piece alone, by its outline', () => {
    // pieces alone
    expect(notAlone(polygonMask(200, 260, TEE), 'top')).toBe(false);
    expect(notAlone(polygonMask(200, 250, ...SHIRT), 'top')).toBe(false);
    expect(notAlone(polygonMask(200, 260, TROUSERS), 'bottom')).toBe(false);
    // a long coat, 1.7 times as tall as wide, and a floor-length dress, 2.9 times
    expect(notAlone(polygonMask(200, 300, [[70, 10], [130, 10], [175, 40], [180, 280], [20, 280], [25, 40]]), 'outer')).toBe(false);
    expect(notAlone(polygonMask(200, 320, [[62, 10], [138, 10], [150, 300], [50, 300]]), 'dress')).toBe(false);
    // a person wearing it: a top or a coat that reaches the feet, trousers that start at a head
    const person = polygonMask(200, 500, ...PERSON);
    expect(notAlone(person, 'top')).toBe(true);
    expect(notAlone(person, 'outer')).toBe(true);
    expect(notAlone(person, 'bottom')).toBe(true);
    // trousers on braces: two 8 px straps above the waistband
    const braces = polygonMask(200, 330, [[70, 10], [78, 10], [78, 70], [70, 70]], [[122, 10], [130, 10], [130, 70], [122, 70]], down(TROUSERS, 60));
    expect(notAlone(braces, 'bottom')).toBe(true);
    // a skirt is never judged by its outline; an empty picture is not a person
    expect(notAlone(person, 'skirt')).toBe(false);
    expect(notAlone({ w: 10, h: 10, a: new Uint8Array(100) }, 'top')).toBe(false);
  });

  it('an empty photo reads as nothing', () => {
    expect(readPhoto({ w: 10, h: 10, a: new Uint8Array(100) }, 'top')).toBeNull();
  });
});
