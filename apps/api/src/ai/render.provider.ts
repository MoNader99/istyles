import sharp from 'sharp';
import { LocalAiProvider } from './local.provider.js';
import type { ProviderMeta, TryOnInput } from './provider.js';
import { env } from '../config/env.js';
import { PermanentJobError } from '../jobs/jobs.service.js';

type Slot = 'base' | 'mid' | 'outer' | 'bottom' | 'full' | 'shoes' | 'accessory';
type Garment = TryOnInput['garments'][number];

const BOTTOM_WORDS = /trouser|pant|jean|short|skirt|legging|jogger|chino|cargo/i;
const MID_WORDS = /sweater|jumper|cardigan|knit|hoodie|sweatshirt|fleece|vest|gilet|polo/i;
/** Of two outer pieces, the longer coat goes on top: a cropped jacket sits under a trench, never over it. */
const LONG_COAT = /trench|overcoat|coat|parka|duster|maxi|long|knee|mac\b|puffer/i;

/** Wardrobe category (+ name for mixed categories) -> the renderer's outfit slot. */
export function slotFor(g: Pick<Garment, 'category' | 'name'>, topsSoFar: number): Slot {
  const name = g.name ?? '';
  switch (g.category) {
    case 'outerwear': return 'outer';
    case 'bottoms': return 'bottom';
    case 'dresses': case 'modestwear': return 'full';
    case 'shoes': return 'shoes';
    case 'bags': case 'accessories': return 'accessory';
    case 'activewear': case 'sleepwear':
      if (BOTTOM_WORDS.test(name)) return 'bottom';
      break;
  }
  // tops: the first is the base layer; a knit worn over it is the mid layer
  return topsSoFar > 0 ? 'mid' : 'base';
}

/** Orders tops so a shirt/tee is the base and a knit/hoodie sits over it. */
export function outfitSpec(garments: Garment[]) {
  const order = garments.map((g, i) => ({ g, i, knit: MID_WORDS.test(g.name ?? '') }));
  order.sort((a, b) => Number(a.knit) - Number(b.knit) || a.i - b.i);
  let tops = 0;
  const out = order.map(({ g }) => {
    const slot: Slot = slotFor(g, tops);
    if (slot === 'base' || slot === 'mid') tops++;
    const details = (g.details ?? '').trim().slice(0, 140);
    return { g, item: { name: g.name?.trim() || g.category || 'garment', slot, color: g.colors?.[0] ?? '', ...(details && { details }) } };
  });
  const outers = out.filter((x) => x.item.slot === 'outer');
  if (outers.length > 1) {
    const len = (x: (typeof out)[number]) => (LONG_COAT.test(`${x.item.name} ${x.g.details ?? ''}`) ? 1 : 0);
    const top = outers.reduce((a, b) => (len(b) > len(a) ? b : a));          // the longest coat stays outermost
    for (const x of outers) if (x !== top) x.item.slot = 'mid';              // the rest are worn under it
  }
  return out;
}

/**
 * Whole-outfit try-on on the user's own home PC (FLUX.2 klein 4B), reached through the local AI service broker on
 * loopback. Body photos go only to the user's own devices; images are AI illustrations, not a fit preview.
 */
export class RenderTryOnProvider extends LocalAiProvider {
  override readonly meta: ProviderMeta = {
    name: 'render', model: 'FLUX.2 klein 4B on your home PC (outfit try-on)', isMock: false, external: false,
    tryOnCategories: undefined,
    maxGarments: 6, tryOnTimeoutSec: 900, // a 6-piece render on a home GPU with CPU offload can take several minutes
  };

  override async tryOn(input: TryOnInput, signal: AbortSignal): Promise<Buffer[]> {
    if (!input.garments.length || input.garments.length > 6) throw new Error('outfit try-on takes 1-6 pieces');
    const spec = outfitSpec(input.garments);
    const fd = new FormData();
    fd.append('person', new Blob([new Uint8Array(input.person)]), 'person.jpg');
    for (const { g } of spec) {
      // catalogue cut-outs are transparent PNGs: flatten on white so the renderer sees a clean product shot
      const jpg = await sharp(g.data).flatten({ background: '#ffffff' }).jpeg({ quality: 92 }).toBuffer();
      fd.append('garments', new Blob([new Uint8Array(jpg)]), 'garment.jpg');
    }
    fd.append('outfit', JSON.stringify(spec.map((s) => s.item)));
    fd.append('seeds', env().RENDER_SEEDS);
    fd.append('format', 'json');
    fd.append('image_format', 'webp'); // smallest at equal quality; the sanitizer keeps it WebP
    fd.append('max_side', '1536');
    fd.append('garment_side', '512');   // quality first: sharper garment and face references (measured 2026-12-23)
    fd.append('person_side', '1024');
    fd.append('rules', JSON.stringify({ base_layer: input.rules?.baseLayer ?? '', hijab: input.rules?.hijab ?? false }));
    if (input.measurements) fd.append('body', JSON.stringify(input.measurements)); // the real build, local GPU only
    fd.append('retry', 'true');          // one version (~35 s); a second only when the first fails a check
    const r = await fetch(`${env().LOCAL_AI_URL}/render/tryon`, { method: 'POST', body: fd, signal });
    if (r.status === 422) {
      // the renderer refuses a result that breaks the dress rules (never shown): final, not worth a retry
      const d = ((await r.json().catch(() => ({}))) as { detail?: { blocked?: string; message?: string } | string }).detail;
      if (d && typeof d === 'object' && d.blocked) throw new PermanentJobError(d.message ?? "This outfit can't be shown on your photo.");
      throw new PermanentJobError(`outfit render refused: ${typeof d === 'string' ? d.slice(0, 200) : 'invalid input'}`);
    }
    if (!r.ok) throw new Error(`outfit render failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
    const j = (await r.json()) as { images?: { image_b64?: string; png_b64?: string }[] };
    const imgs = (j.images ?? []).map((x) => x.image_b64 ?? x.png_b64).filter((x): x is string => !!x).map((b) => Buffer.from(b, 'base64'));
    if (!imgs.length) throw new Error('outfit render returned no image');
    return imgs; // best first (ranked by the renderer)
  }
}
