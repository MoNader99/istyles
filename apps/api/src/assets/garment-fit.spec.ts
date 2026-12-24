import sharp from 'sharp';
import { analyzeGarment, cutoutPng, decodeForFit, pieceMask, type GarmentKind } from './garment-fit.js';

/**
 * SCENARIO garments: simple flat silhouettes drawn as SVG (fictional, synthetic), each on an opaque cream backdrop
 * (like a product photo) and as a transparent cutout (like the closet's processed pictures). The measures are known
 * from the drawing, so the expectations come from the shapes, not from running the code.
 */
const W = 400, H = 500;
const CREAM = '#F3EEE5';
const SHAPES: Record<string, { kind: GarmentKind; d: string; fill?: string; extra?: string }> = {
  // short sleeves: shoulders at y 40-60, sleeves out to x 10/390, armpits at y 160, body x 90..310, hem y 460
  'SCENARIO-tshirt': { kind: 'top', d: 'M150,40 L250,40 L330,60 L390,140 L350,190 L310,160 L310,460 L90,460 L90,160 L50,190 L10,140 L70,60 Z' },
  // long sleeves hanging away from the body, cuffs at y 400, a clear gap from the body below the armpit (y 150)
  'SCENARIO-longsleeve': { kind: 'top', d: 'M155,30 L245,30 L320,50 L395,390 L355,400 L312,150 L310,470 L90,470 L88,150 L45,400 L5,390 L80,50 Z' },
  // waistband y 20 x 100..300, legs split at y 170, hems at y 480 (x 100..185 and 215..300)
  'SCENARIO-trousers': { kind: 'bottom', d: 'M100,20 L300,20 L300,480 L215,480 L200,170 L185,480 L100,480 Z' },
  'SCENARIO-shorts': { kind: 'bottom', d: 'M100,20 L300,20 L305,240 L215,240 L200,170 L185,240 L95,240 Z' },
  // waist y 30 x 140..260, hem y 400 x 60..340
  'SCENARIO-skirt': { kind: 'skirt', d: 'M140,30 L260,30 L340,400 L60,400 Z' },
  // bodice with straps, narrow waist at y 230 (x 140..260), wide hem at y 480
  'SCENARIO-dress': { kind: 'dress', d: 'M150,20 L250,20 L280,120 L265,230 L355,480 L45,480 L135,230 L120,120 Z' },
  // side view, heel collar high on the left (y 120), toe low on the right (y 200), sole y 260
  'SCENARIO-shoe': { kind: 'shoes', d: 'M40,120 L120,110 L170,170 L330,190 L380,215 L385,260 L35,260 Z' },
  // a navy top with a white print in the middle: the print is part of the piece
  'SCENARIO-printed': { kind: 'top', d: 'M150,40 L250,40 L330,60 L390,140 L350,190 L310,160 L310,460 L90,460 L90,160 L50,190 L10,140 L70,60 Z',
    extra: `<rect x="150" y="220" width="100" height="90" fill="${CREAM}"/><circle cx="20" cy="480" r="3" fill="#333"/>` },
};

async function picture(name: string, transparent: boolean, fill = '#1F2A44') {
  const s = SHAPES[name];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${transparent ? '' : `<rect width="${W}" height="${H}" fill="${CREAM}"/>`}<path d="${s.d}" fill="${s.fill ?? fill}"/>${s.extra ?? ''}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

const near = (v: number | undefined, want: number, tol: number) => {
  expect(v).toBeDefined();
  expect(Math.abs((v as number) - want)).toBeLessThanOrEqual(tol);
};

describe.each([false, true])('garment measuring (transparent picture: %s)', (transparent) => {
  it('reads a short-sleeved top: armpits, body width, hem, short sleeves', async () => {
    const fit = analyzeGarment(await decodeForFit(await picture('SCENARIO-tshirt', transparent)), 'top');
    expect(fit.measured).toBe(true);
    near(fit.armpitY, 160, 12);
    near(fit.chest?.[0], 90, 6); near(fit.chest?.[1], 310, 6);
    near(fit.hemY, 460, 4);
    expect(fit.sleeves).toHaveLength(2);
    // sleeve: from the shoulder root to a cuff near (30, 165): short, under half the body width
    expect(fit.ratios.sleeve).toBeGreaterThan(0.25);
    expect(fit.ratios.sleeve).toBeLessThan(0.55);
    // length: shoulder line (about y 50) to hem (460) over the body width (221)
    near(fit.ratios.length, 410 / 221, 0.15);
    expect(fit.color).toEqual([0x1f, 0x2a, 0x44]);
  });

  it('reads long sleeves hanging away from the body', async () => {
    const fit = analyzeGarment(await decodeForFit(await picture('SCENARIO-longsleeve', transparent)), 'top');
    expect(fit.measured).toBe(true);
    near(fit.armpitY, 150, 25);
    near(fit.hemY, 470, 4);
    expect(fit.sleeves).toHaveLength(2);
    near(fit.sleeves![0].cuff[1], 395, 15);
    near(fit.sleeves![1].cuff[1], 395, 15);
    expect(fit.ratios.sleeve).toBeGreaterThan(1.1);
  });

  it('finds the waistband, the crotch and both legs of trousers', async () => {
    const fit = analyzeGarment(await decodeForFit(await picture('SCENARIO-trousers', transparent)), 'bottom');
    expect(fit.measured).toBe(true);
    near(fit.waistY, 20, 3);
    // the drawing's crotch is at y 170; within 3% of the picture's height
    near(fit.crotch?.[1], 170, 15);
    near(fit.crotch?.[0], 200, 6);
    expect(fit.legs).toHaveLength(2);
    near(fit.legs![0].hem[1], 480, 3);
    near(fit.legs![1].hem[1], 480, 3);
    near(fit.ratios.inseam, (480 - 170) / 201, 0.12);
  });

  it('tells shorts from trousers by the inseam', async () => {
    const shorts = analyzeGarment(await decodeForFit(await picture('SCENARIO-shorts', transparent)), 'bottom');
    const trousers = analyzeGarment(await decodeForFit(await picture('SCENARIO-trousers', transparent)), 'bottom');
    expect(shorts.ratios.inseam!).toBeLessThan(0.45);
    expect(trousers.ratios.inseam!).toBeGreaterThan(1.2);
  });

  it('reads a skirt: waist, hem and how much it flares', async () => {
    const fit = analyzeGarment(await decodeForFit(await picture('SCENARIO-skirt', transparent)), 'skirt');
    expect(fit.measured).toBe(true);
    near(fit.waistY, 30, 3); near(fit.hemY, 400, 3);
    near(fit.ratios.flare, 281 / 121, 0.15);
    near(fit.ratios.length, 370 / 121, 0.2);
  });

  it('finds the waist of a dress and its wide hem', async () => {
    const fit = analyzeGarment(await decodeForFit(await picture('SCENARIO-dress', transparent)), 'dress');
    expect(fit.measured).toBe(true);
    near(fit.waistY, 230, 25);
    near(fit.hemY, 480, 4);
    expect(fit.ratios.flare!).toBeGreaterThan(1.8);
  });

  it('knows which way a shoe points', async () => {
    const fit = analyzeGarment(await decodeForFit(await picture('SCENARIO-shoe', transparent)), 'shoes');
    expect(fit.toe).toBe('right');
  });
});

describe('separating a piece from its background', () => {
  it('keeps a print the colour of the background as part of the piece, and drops specks', async () => {
    const img = await decodeForFit(await picture('SCENARIO-printed', false));
    const m = pieceMask(img);
    expect(m[260 * img.w + 200]).toBe(1);   // inside the print
    expect(m[480 * img.w + 20]).toBe(0);    // the speck
    expect(m[10 * img.w + 10]).toBe(0);     // background
  });

  it('measures a white piece on a cream backdrop', async () => {
    const fit = analyzeGarment(await decodeForFit(await picture('SCENARIO-tshirt', false, '#FFFFFF')), 'top');
    expect(fit.measured).toBe(true);
    near(fit.hemY, 460, 6);
    near(fit.chest?.[0], 90, 8);
  });

  it('treats backdrop left inside a re-centred picture as backdrop', async () => {
    // like the mock catalog step: trim the cream border, fit into 900, centre on a light grey 1024 canvas. The cream
    // between the legs stays, a shade off the grey. Drawing → picture: x 100..300, y 20..480 become x 158..353.5,
    // y 31..481 (scale 0.4891 after decoding to 512)
    const trimmed = await sharp(await picture('SCENARIO-trousers', false)).trim({ threshold: 20 }).toBuffer();
    const fitted = await sharp(trimmed).resize(900, 900, { fit: 'inside' }).png().toBuffer();
    const canvas = await sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 245, g: 245, b: 245, alpha: 1 } } })
      .composite([{ input: fitted, gravity: 'center' }]).png().toBuffer();
    const fit = analyzeGarment(await decodeForFit(canvas), 'bottom');
    const at = (x: number) => 158 + (x - 100) * 0.9775, atY = (y: number) => 31 + (y - 20) * 0.9783;
    near(fit.crotch?.[1], atY(170), 14);
    near(fit.legs?.[0].hem[0], at(142.5), 4);       // the hem centres, not a blended sliver on the last row
    near(fit.legs?.[1].hem[0], at(257.5), 4);
    near(fit.legs?.[0].hem[1], atY(480), 3);
    near(fit.ratios.inseam, (480 - 170) / 201, 0.12);
  });

  it('says so when there is nothing to measure', async () => {
    const blank = await sharp({ create: { width: 200, height: 260, channels: 3, background: CREAM } }).png().toBuffer();
    const fit = analyzeGarment(await decodeForFit(blank), 'top');
    expect(fit.measured).toBe(false);
    expect(fit.ratios.length).toBeGreaterThan(0);
  });

  it('cuts the piece out onto transparency', async () => {
    const png = await cutoutPng(await picture('SCENARIO-skirt', false));
    const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(info.channels).toBe(4);
    const a = (x: number, y: number) => data[(y * info.width + x) * 4 + 3];
    expect(a(200, 200)).toBe(255);   // inside the skirt
    expect(a(5, 5)).toBe(0);         // backdrop gone
  });
});
