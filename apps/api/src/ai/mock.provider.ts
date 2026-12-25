import sharp from 'sharp';
import type { ProviderMeta, AiProvider, GarmentAnalysis, RecommendInput, TryOnInput } from './provider.js';
import { nameColor } from './color.js';
import { recommendByRules } from './rule-stylist.js';

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((res, rej) => {
    const t = setTimeout(res, ms);
    signal.addEventListener('abort', () => { clearTimeout(t); rej(signal.reason); }, { once: true });
  });

/**
 * Development provider. Uses deterministic image ops (no ML). Outputs are labeled mock.
 * MOCK_DELAY_MS lets tests simulate slow/hung providers.
 */
export class MockAiProvider implements AiProvider {
  readonly meta: ProviderMeta = { name: 'mock', model: 'mock-v1', isMock: true, external: false, maxGarments: 6 };
  constructor(private readonly delayMs = Number(process.env.MOCK_DELAY_MS ?? 0)) {}

  async analyzeGarment(image: Buffer, signal: AbortSignal): Promise<GarmentAnalysis> {
    await sleep(this.delayMs, signal);
    const { dominant } = await sharp(image).stats();
    const { width = 1, height = 1 } = await sharp(image).metadata();
    const ratio = height / width;
    const category = ratio > 1.6 ? 'dresses' : ratio > 1.15 ? 'bottoms' : 'tops'; // crude heuristic, labeled mock
    const color = nameColor(dominant.r, dominant.g, dominant.b);
    return {
      name: `${color[0].toUpperCase()}${color.slice(1)} ${{ dresses: 'dress', bottoms: 'trousers', tops: 'top' }[category]} (mock)`,
      category,
      colors: [color],
      pattern: 'solid',
      attributes: { source: 'mock-heuristic' },
      confidence: 0.2,
    };
  }

  async catalogImage(image: Buffer, signal: AbortSignal) {
    await sleep(this.delayMs, signal);
    // Not real background removal: trim near-uniform border, center on a neutral 1024 canvas.
    const trimmed = await sharp(image).trim({ threshold: 20 }).toBuffer().catch(() => image);
    const fitted = await sharp(trimmed).resize(900, 900, { fit: 'inside' }).png().toBuffer();
    return sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 245, g: 245, b: 245, alpha: 1 } } })
      .composite([{ input: fitted, gravity: 'center' }]).png().toBuffer();
  }

  async recommendOutfits(input: RecommendInput, signal: AbortSignal) {
    await sleep(this.delayMs, signal);
    return recommendByRules(input);
  }

  async tryOn(input: TryOnInput, signal: AbortSignal) {
    await sleep(this.delayMs, signal);
    const base = sharp(input.person).resize(768, 1024, { fit: 'cover' });
    const thumbs = await Promise.all(input.garments.slice(0, 3).map((g) => sharp(g.data).resize(220, 220, { fit: 'inside' }).png().toBuffer()));
    const banner = Buffer.from(
      `<svg width="768" height="90"><rect width="768" height="90" fill="#000" fill-opacity="0.75"/>
       <text x="384" y="38" font-size="30" font-family="Helvetica" fill="#fff" text-anchor="middle">MOCK PREVIEW</text>
       <text x="384" y="72" font-size="20" font-family="Helvetica" fill="#fff" text-anchor="middle">Not an AI try-on. Pipeline test only.</text></svg>`,
    );
    const img = await base
      .composite([
        ...thumbs.map((t, i) => ({ input: t, top: 120 + i * 240, left: 528 })),
        { input: banner, top: 0, left: 0 },
      ])
      .jpeg({ quality: 85 }).toBuffer();
    return [img];
  }
}
