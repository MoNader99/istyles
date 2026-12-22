import { parse } from 'node-html-parser';

export interface ParsedVariant {
  externalId?: string;
  name?: string;
  color?: string;
  size?: string;
  priceMinor?: number;
  currency?: string;
  imageUrls: string[];
}
export interface ParsedProduct {
  name?: string;
  brand?: string;
  category?: string;
  color?: string;
  imageUrls: string[];
  priceMinor?: number;
  currency?: string;
  variants: ParsedVariant[];
}

const toMinor = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : undefined;
};
const arr = <T>(v: T | T[] | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v]);
const str = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 300) : typeof v === 'object' && v && 'name' in v ? String((v as { name: unknown }).name).slice(0, 300) : undefined);
const images = (v: unknown, base: URL) =>
  arr(v as unknown[]).map((x) => (typeof x === 'string' ? x : (x as { url?: string })?.url)).filter(Boolean)
    .map((x) => { try { return new URL(x as string, base).toString(); } catch { return undefined; } })
    .filter((x): x is string => !!x && /^https?:/.test(x));

function offerOf(o: unknown) {
  const off = arr(o as unknown[])[0] as Record<string, unknown> | undefined;
  return off ? { priceMinor: toMinor(off.price ?? off.lowPrice), currency: str(off.priceCurrency)?.slice(0, 3).toUpperCase() } : {};
}

/** Extracts schema.org Product JSON-LD first, then OpenGraph/product meta tags. Pure function: no network. */
export function parseProductHtml(html: string, pageUrl: URL): ParsedProduct | null {
  const root = parse(html.slice(0, 2_000_000));
  const out: ParsedProduct = { imageUrls: [], variants: [] };

  for (const s of root.querySelectorAll('script[type="application/ld+json"]')) {
    let data: unknown;
    try { data = JSON.parse(s.text); } catch { continue; }
    const nodes = arr(data as unknown[]).flatMap((d) => [d, ...arr((d as { '@graph'?: unknown[] })['@graph'])]);
    const p = nodes.find((n) => {
      const t = (n as { '@type'?: unknown })?.['@type'];
      return arr(t as string[]).some((x) => x === 'Product' || x === 'ProductGroup');
    }) as Record<string, unknown> | undefined;
    if (!p) continue;
    out.name = str(p.name);
    out.brand = str(p.brand);
    out.category = str(p.category);
    out.color = str(p.color);
    out.imageUrls = images(p.image, pageUrl);
    Object.assign(out, offerOf(p.offers));
    for (const v of arr(p.hasVariant as Record<string, unknown>[]).slice(0, 50)) {
      out.variants.push({
        externalId: str(v.sku), name: str(v.name), color: str(v.color), size: str(v.size),
        imageUrls: images(v.image, pageUrl), ...offerOf(v.offers),
      });
    }
    break;
  }

  const meta = (k: string) =>
    root.querySelector(`meta[property="${k}"]`)?.getAttribute('content') ?? root.querySelector(`meta[name="${k}"]`)?.getAttribute('content');
  out.name ??= str(meta('og:title'));
  out.brand ??= str(meta('product:brand') ?? meta('og:site_name'));
  out.color ??= str(meta('product:color'));
  if (out.priceMinor == null) {
    out.priceMinor = toMinor(meta('product:price:amount') ?? meta('og:price:amount'));
    out.currency ??= str(meta('product:price:currency') ?? meta('og:price:currency'))?.slice(0, 3).toUpperCase();
  }
  if (out.imageUrls.length === 0) out.imageUrls = images(meta('og:image'), pageUrl);
  out.imageUrls = [...new Set(out.imageUrls)].slice(0, 12);
  const isProduct = meta('og:type')?.includes('product') || out.variants.length > 0 || out.priceMinor != null;
  if (!out.name || out.imageUrls.length === 0 || (!isProduct && !out.brand)) return null;
  return out;
}

const CATEGORY_WORDS: [string, RegExp][] = [
  ['dresses', /\bdress(es)?\b|\bgown\b/i], ['outerwear', /\bjacket|coat|blazer|parka|trench\b/i],
  ['tops', /\bt-?shirt|shirt|blouse|top|tee|sweater|hoodie|cardigan|polo\b/i],
  ['bottoms', /\bjeans|trousers|pants|shorts|skirt|leggings|chinos\b/i],
  ['shoes', /\bshoe|sneaker|boot|heel|sandal|loafer|trainer\b/i],
  ['bags', /\bbag|handbag|backpack|tote|clutch\b/i], ['accessories', /\bscarf|belt|hat|cap|watch|sunglasses|jewel/i],
];
export function guessCategory(...texts: (string | undefined)[]) {
  const t = texts.filter(Boolean).join(' ');
  return CATEGORY_WORDS.find(([, re]) => re.test(t))?.[0];
}
