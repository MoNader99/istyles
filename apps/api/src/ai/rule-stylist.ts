import type { OutfitSuggestion, RecommendInput, WardrobeSnapshotItem } from './provider.js';
import { colorsHarmonize, NEUTRALS } from './color.js';

/**
 * Deterministic, explainable recommender (not an ML model). Builds top+bottom(+outer)+shoes or dress+shoes
 * combinations, scores color harmony, preferences, occasion and season.
 */
const SEASON_OUTER: Record<string, boolean> = { winter: true, autumn: true, fall: true, spring: false, summer: false };
const FORMAL = /formal|wedding|office|work|business|interview|dinner/i;

export function recommendByRules(input: RecommendInput): OutfitSuggestion[] {
  const by = (c: string) => input.items.filter((i) => i.category === c && !i.colors.some((x) => input.avoidColors.includes(x)));
  const tops = by('tops'), bottoms = by('bottoms'), dresses = by('dresses'), shoes = by('shoes'), outer = by('outerwear');
  const wantOuter = input.season ? SEASON_OUTER[input.season.toLowerCase()] ?? false : false;
  const bases: WardrobeSnapshotItem[][] = [];
  for (const t of tops) for (const b of bottoms) bases.push([t, b]);
  for (const d of dresses) bases.push([d]);

  const out: OutfitSuggestion[] = [];
  for (const base of bases) {
    const shoeOpts = shoes.length ? shoes : [undefined];
    for (const s of shoeOpts) {
      const set = [...base, ...(s ? [s] : [])];
      if (wantOuter && outer.length) set.push(outer[(base[0].id.charCodeAt(0) + set.length) % outer.length]);
      let score = 50;
      const reasons: string[] = [];
      let harmonious = true;
      for (let i = 0; i < set.length; i++) for (let j = i + 1; j < set.length; j++)
        if (!colorsHarmonize(set[i].colors, set[j].colors)) harmonious = false;
      if (!harmonious) continue;
      const colors = set.flatMap((x) => x.colors);
      const accent = colors.filter((c) => !NEUTRALS.has(c));
      if (accent.length <= 1) { score += 15; reasons.push('neutral palette with at most one accent color'); }
      const fav = colors.filter((c) => input.favoriteColors.includes(c));
      if (fav.length) { score += 10 * Math.min(fav.length, 2); reasons.push(`uses your favorite ${[...new Set(fav)].join(', ')}`); }
      if (s) score += 10; else reasons.push('add shoes to complete it');
      if (input.occasion && FORMAL.test(input.occasion)) {
        const patterned = set.some((x) => x.pattern && x.pattern !== 'solid');
        if (!patterned) { score += 10; reasons.push(`solid pieces suit ${input.occasion}`); }
      }
      if (wantOuter && set.some((x) => x.category === 'outerwear')) reasons.push(`layer for ${input.season}`);
      const reason = reasons.join('; ') || 'balanced combination';
      out.push({ itemIds: set.map((x) => x.id), score, reason: reason[0].toUpperCase() + reason.slice(1) });
    }
  }
  out.sort((a, b) => b.score - a.score || a.itemIds.join().localeCompare(b.itemIds.join()));
  return diversify(out, input.count);
}

/**
 * Best-scoring looks first, but a piece is reused across suggestions only when nothing fresher is left:
 * pass 1 allows at most one piece already shown, pass 2 fills any remaining slots by score.
 */
function diversify(sorted: OutfitSuggestion[], count: number): OutfitSuggestion[] {
  const picked: OutfitSuggestion[] = [];
  const used = new Set<string>();
  for (const s of sorted) {
    if (picked.length >= count) break;
    if (s.itemIds.filter((id) => used.has(id)).length > 1) continue;
    picked.push(s); s.itemIds.forEach((id) => used.add(id));
  }
  for (const s of sorted) {
    if (picked.length >= count) break;
    if (!picked.includes(s)) picked.push(s);
  }
  return picked;
}
