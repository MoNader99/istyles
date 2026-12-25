// Deterministic color naming + harmony rules used by the rule-based stylist and the mock analyzer.
const NAMED: [string, [number, number, number]][] = [
  ['black', [20, 20, 20]], ['white', [240, 240, 240]], ['grey', [128, 128, 128]], ['navy', [25, 35, 80]],
  ['blue', [40, 90, 200]], ['light blue', [150, 190, 230]], ['red', [200, 30, 30]], ['burgundy', [110, 20, 40]],
  ['pink', [240, 150, 180]], ['orange', [240, 130, 30]], ['yellow', [240, 220, 60]], ['green', [40, 140, 60]],
  ['olive', [110, 110, 40]], ['beige', [220, 200, 160]], ['brown', [120, 75, 40]], ['purple', [110, 50, 150]],
];
export function nameColor(r: number, g: number, b: number) {
  let best = NAMED[0][0], d = Infinity;
  for (const [n, [R, G, B]] of NAMED) {
    const x = (r - R) ** 2 + (g - G) ** 2 + (b - B) ** 2;
    if (x < d) { d = x; best = n; }
  }
  return best;
}
export const NEUTRALS = new Set(['black', 'white', 'grey', 'navy', 'beige', 'brown']);

// Free-text colour words, in the order they are tried ("navy blue" is navy, "light blue" before blue, "khaki green" olive).
const FAMILY: [RegExp, string][] = [
  [/\bnavy\b/, 'navy'],
  [/\b(?:light|pale|baby|sky|powder|ice)[ -]?blue\b/, 'light blue'],
  [/\bdenim\b/, 'denim'],
  [/\b(?:burgundy|wine|maroon|oxblood|bordeaux|claret|merlot)\b/, 'burgundy'],
  [/\b(?:black|jet|onyx)\b/, 'black'],
  [/\b(?:white|ivory|cream|ecru|off[- ]white|snow)\b/, 'white'],
  [/\b(?:grey|gray|charcoal|graphite|slate|ash|silver|anthracite|heather)\b/, 'grey'],
  [/\b(?:olive|khaki green|army|military)\b/, 'olive'],
  [/\b(?:beige|tan|camel|khaki|sand|stone|taupe|nude|oat|oatmeal|biscuit|mushroom|latte)\b/, 'beige'],
  [/\b(?:brown|chocolate|coffee|mocha|espresso|cognac|chestnut|tobacco)\b/, 'brown'],
  [/\b(?:pink|rose|blush|fuchsia|magenta|salmon)\b/, 'pink'],
  [/\b(?:red|scarlet|crimson|cherry|ruby)\b/, 'red'],
  [/\b(?:orange|rust|terracotta|coral|tangerine|apricot|peach)\b/, 'orange'],
  [/\b(?:yellow|mustard|lemon|gold|ochre)\b/, 'yellow'],
  [/\b(?:green|sage|mint|emerald|forest|bottle|teal|lime)\b/, 'green'],
  [/\b(?:purple|lilac|lavender|violet|plum|mauve|aubergine)\b/, 'purple'],
  [/\b(?:blue|cobalt|royal|indigo|azure|turquoise)\b/, 'blue'],
];
/** The family of a free-text colour ("Dark Navy", "navy blue", "off-white", "rust" → navy, navy, white, orange), or null. */
export function knownColorFamily(c: string): string | null {
  const s = c.toLowerCase().trim();
  for (const [re, f] of FAMILY) if (re.test(s)) return f;
  return null;
}
/** Like knownColorFamily, but a word that names no family comes back lower-cased as it is. */
export function colorFamily(c: string) {
  return knownColorFamily(c) ?? c.toLowerCase().trim();
}
const CLASH: [string, string][] = [['red', 'pink'], ['orange', 'pink'], ['red', 'orange'], ['green', 'red'], ['purple', 'orange']];
export function colorsHarmonize(a: string[], b: string[]) {
  for (const x of a) for (const y of b) {
    if (NEUTRALS.has(x) || NEUTRALS.has(y)) continue;
    if (CLASH.some(([p, q]) => (p === x && q === y) || (p === y && q === x))) return false;
  }
  return true;
}
