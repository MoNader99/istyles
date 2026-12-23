import type { AiProvider, GarmentAnalysis, ProviderMeta, RecommendInput, TryOnInput } from './provider.js';
import { recommendByRules } from './rule-stylist.js';
import { env } from '../config/env.js';

/** Calls the on-device Python service (services/ai) over loopback only. Nothing leaves the machine. */
export class LocalAiProvider implements AiProvider {
  readonly meta: ProviderMeta = {
    name: 'local', model: 'garment: heuristics; try-on: fashn-vton-1.5 (Apache-2.0)', isMock: false, external: false,
    // must match services/ai/istyles_ai/tryon.py CATEGORY (ambiguous categories are rejected, not guessed)
    tryOnCategories: ['tops', 'outerwear', 'bottoms', 'dresses'] as const,
  };
  private readonly base = env().LOCAL_AI_URL;

  private async post(path: string, image: Buffer, signal: AbortSignal, extra: Record<string, string> = {}) {
    const fd = new FormData();
    fd.append('image', new Blob([new Uint8Array(image)]), 'image');
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    const r = await fetch(`${this.base}${path}`, { method: 'POST', body: fd, signal });
    if (!r.ok) throw new Error(`local AI ${path} failed: ${r.status}`);
    return r;
  }

  async analyzeGarment(image: Buffer, signal: AbortSignal): Promise<GarmentAnalysis> {
    return (await this.post('/garment/analyze', image, signal)).json() as Promise<GarmentAnalysis>;
  }
  async catalogImage(image: Buffer, signal: AbortSignal) {
    return Buffer.from(await (await this.post('/garment/catalog', image, signal)).arrayBuffer());
  }
  async recommendOutfits(input: RecommendInput) {
    return recommendByRules(input); // rule engine until a local LLM is benchmarked and adopted
  }
  async tryOn(input: TryOnInput, signal: AbortSignal): Promise<Buffer[]> {
    if (input.garments.length !== 1) throw new Error('local try-on supports exactly one garment');
    const [g] = input.garments;
    const fd = new FormData();
    fd.append('person', new Blob([new Uint8Array(input.person)]), 'person');
    fd.append('garment_image', new Blob([new Uint8Array(g.data)]), 'garment');
    fd.append('category', g.category ?? '');
    // measurements are deliberately not sent: the model cannot use them and it does not simulate fit
    const r = await fetch(`${this.base}/tryon`, { method: 'POST', body: fd, signal });
    if (!r.ok) throw new Error(`local AI /tryon failed: ${r.status}`);
    return [Buffer.from(await r.arrayBuffer())];
  }
}
