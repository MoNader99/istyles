import { coupleLooks, type Side } from './matching.js';

const piece = (id: string, category: string, colors: string[]) => ({ id, name: id, category, colors });
// Fictional closets (SCENARIO data): A is navy/white with an olive jacket, B has navy, cream and a red top.
const A: Side = { items: [
  piece('a-top-navy', 'tops', ['navy']), piece('a-top-white', 'tops', ['white']), piece('a-bottom-beige', 'bottoms', ['beige']),
  piece('a-bottom-navy', 'bottoms', ['navy']), piece('a-shoes-white', 'shoes', ['white']),
] };
const B: Side = { items: [
  piece('b-top-navy', 'tops', ['navy']), piece('b-top-red', 'tops', ['red']), piece('b-top-pink', 'tops', ['pink']),
  piece('b-bottom-white', 'bottoms', ['white']), piece('b-bottom-grey', 'bottoms', ['grey']), piece('b-shoes-black', 'shoes', ['black']),
] };
const colorsOf = (side: Side, ids: string[]) => new Set(ids.flatMap((id) => side.items.find((i) => i.id === id)!.colors));

describe('coupleLooks', () => {
  it('matching: every pair shares a colour and says which', () => {
    const r = coupleLooks(A, B, { mode: 'matching', count: 4 });
    expect(r.missing).toEqual([]);
    expect(r.looks.length).toBeGreaterThan(0);
    for (const l of r.looks) {
      const a = colorsOf(A, l.mine), b = colorsOf(B, l.theirs);
      expect(l.shared.length).toBeGreaterThan(0);
      for (const c of l.shared) { expect(a.has(c)).toBe(true); expect(b.has(c)).toBe(true); }
      expect(l.reason).toMatch(/^Both in /);
      expect(l.mine.every((id) => id.startsWith('a-'))).toBe(true);    // each side only gets its own pieces
      expect(l.theirs.every((id) => id.startsWith('b-'))).toBe(true);
    }
  });

  it('coordinated: never the same palette, and never a clash', () => {
    const r = coupleLooks(A, B, { mode: 'coordinated', count: 6 });
    expect(r.looks.length).toBeGreaterThan(0);
    for (const l of r.looks) {
      const a = colorsOf(A, l.mine), b = colorsOf(B, l.theirs);
      expect([...a].some((c) => !b.has(c))).toBe(true);
      expect([...b].some((c) => !a.has(c))).toBe(true);
    }
  });

  it('never pairs clashing colours (red with pink)', () => {
    const red: Side = { items: [piece('r-top', 'tops', ['red']), piece('r-bottom', 'bottoms', ['red'])] };
    const pink: Side = { items: [piece('p-top', 'tops', ['pink']), piece('p-bottom', 'bottoms', ['pink'])] };
    expect(coupleLooks(red, pink, { mode: 'coordinated', count: 3 }).looks).toEqual([]);
    expect(coupleLooks(red, pink, { mode: 'matching', count: 3 }).looks).toEqual([]);
  });

  it('says whose closet is too small to make a look', () => {
    const tiny: Side = { items: [piece('t-top', 'tops', ['navy'])] };
    expect(coupleLooks(A, tiny, { mode: 'matching', count: 3 })).toEqual({ looks: [], missing: ['theirs'] });
    expect(coupleLooks(tiny, tiny, { mode: 'matching', count: 3 }).missing).toEqual(['mine', 'theirs']);
  });

  it('uses each outfit once before repeating one, and is deterministic', () => {
    const r1 = coupleLooks(A, B, { mode: 'matching', count: 3 });
    const r2 = coupleLooks(A, B, { mode: 'matching', count: 3 });
    expect(r1).toEqual(r2);
    const mine = r1.looks.map((l) => l.mine.join());
    expect(new Set(mine).size).toBe(mine.length);
  });
});
