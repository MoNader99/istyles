import { recommendByRules } from '../ai/rule-stylist.js';
import { NEUTRALS, colorsHarmonize } from '../ai/color.js';
import type { OutfitSuggestion, WardrobeSnapshotItem } from '../ai/provider.js';

/** matching: the two looks share colours. coordinated: in tune but not the same (one shared colour at most). */
export type CoupleMode = 'matching' | 'coordinated';
export interface Side { items: WardrobeSnapshotItem[]; styles?: string[]; favoriteColors?: string[]; avoidColors?: string[] }
export interface CoupleLook { mine: string[]; theirs: string[]; shared: string[]; reason: string; score: number }
export interface CoupleLooks { looks: CoupleLook[]; missing: ('mine' | 'theirs')[] }

const list = (c: string[]) => (c.length <= 1 ? c.join('') : `${c.slice(0, -1).join(', ')} and ${c.at(-1)}`);
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * Looks for two people at once, from their own closets. Each side gets the rule stylist's best outfits; every pair is
 * scored for the mode and kept only if the two looks never clash. Deterministic and explainable (no ML).
 */
export function coupleLooks(me: Side, partner: Side, o: { mode: CoupleMode; occasion?: string; season?: string; count: number }): CoupleLooks {
  const outfits = (s: Side) => recommendByRules({
    items: s.items, occasion: o.occasion, season: o.season, count: 12,
    styles: s.styles ?? [], favoriteColors: s.favoriteColors ?? [], avoidColors: s.avoidColors ?? [],
  });
  const a = outfits(me), b = outfits(partner);
  const missing = [...(a.length ? [] : ['mine' as const]), ...(b.length ? [] : ['theirs' as const])];
  if (missing.length) return { looks: [], missing };

  const colors = (x: OutfitSuggestion, side: Side) => {
    const by = new Map(side.items.map((i) => [i.id, i]));
    return [...new Set(x.itemIds.flatMap((id) => by.get(id)?.colors ?? []).map((c) => c.toLowerCase()))];
  };
  const pairs: (CoupleLook & { ka: string; kb: string })[] = [];
  for (const x of a) for (const y of b) {
    const ca = colors(x, me), cb = colors(y, partner);
    if (!colorsHarmonize(ca, cb)) continue;
    const shared = ca.filter((c) => cb.includes(c));
    const accents = shared.filter((c) => !NEUTRALS.has(c));
    let score = (x.score + y.score) / 2;
    let reason: string;
    if (o.mode === 'matching') {
      if (!shared.length) continue;
      score += 25 * accents.length + 12 * (shared.length - accents.length);
      reason = `Both in ${list(shared)}`;
    } else {
      const ownA = ca.filter((c) => !cb.includes(c)), ownB = cb.filter((c) => !ca.includes(c));
      if (!ownA.length || !ownB.length) continue;          // the same palette is "matching", not coordinated
      score += shared.length === 1 ? 14 : -12 * Math.max(0, shared.length - 1);
      if (ownA.some((c) => !NEUTRALS.has(c)) !== ownB.some((c) => !NEUTRALS.has(c))) score += 6; // one accent, one calm
      reason = shared.length === 1 ? `${cap(list(ownA.slice(0, 2)))} with ${list(ownB.slice(0, 2))}, tied by ${shared[0]}` : `${cap(list(ownA.slice(0, 2)))} with ${list(ownB.slice(0, 2))}`;
    }
    pairs.push({ mine: x.itemIds, theirs: y.itemIds, shared, reason, score, ka: x.itemIds.join(), kb: y.itemIds.join() });
  }
  pairs.sort((p, q) => q.score - p.score || (p.ka + p.kb).localeCompare(q.ka + q.kb));

  // Fresh looks first: an outfit appears in one pair only while unused pairs remain.
  const picked: typeof pairs = [];
  const usedA = new Set<string>(), usedB = new Set<string>();
  for (const p of pairs) {
    if (picked.length >= o.count) break;
    if (usedA.has(p.ka) || usedB.has(p.kb)) continue;
    picked.push(p); usedA.add(p.ka); usedB.add(p.kb);
  }
  for (const p of pairs) {
    if (picked.length >= o.count) break;
    if (!picked.includes(p)) picked.push(p);
  }
  return { looks: picked.map(({ ka: _a, kb: _b, ...l }) => l), missing: [] };
}
