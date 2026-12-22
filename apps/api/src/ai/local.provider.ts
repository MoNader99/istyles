import type { AiProvider, GarmentAnalysis, RecommendInput, TryOnInput } from './provider.js';
import { recommendByRules } from './rule-stylist.js';
import { env } from '../config/env.js';

/** Calls the on-device Python service (services/ai) over loopback only. Nothing leaves the machine. */
export class LocalAiProvider implements AiProvider {
  readonly meta = { name: 'local', model: 'see services/ai /health', isMock: false, external: false };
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
  async tryOn(_input: TryOnInput): Promise<Buffer[]> {
    throw new Error('Local try-on model not adopted yet (see AI_STRATEGY.md)');
  }
}
