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
const CLASH: [string, string][] = [['red', 'pink'], ['orange', 'pink'], ['red', 'orange'], ['green', 'red'], ['purple', 'orange']];
export function colorsHarmonize(a: string[], b: string[]) {
  for (const x of a) for (const y of b) {
    if (NEUTRALS.has(x) || NEUTRALS.has(y)) continue;
    if (CLASH.some(([p, q]) => (p === x && q === y) || (p === y && q === x))) return false;
  }
  return true;
}
