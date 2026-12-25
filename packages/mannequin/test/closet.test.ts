import { describe, expect, it } from 'vitest';
import { toggleWorn, wornKind, type WornKind } from '../src/closet';

describe('wornKind: which mannequin piece a closet item is', () => {
  const cases: [Parameters<typeof wornKind>[0], WornKind | null][] = [
    // the AI's garment type wins over a category that holds mixed pieces
    [{ category: 'dresses', type: 'bustier top' }, 'top'],
    [{ category: 'dresses', type: 'shirt dress' }, 'dress'],
    [{ category: 'outerwear', type: 'lace blouse' }, 'top'],
    [{ category: 'bottoms', type: 'midi skirt' }, 'skirt'],
    [{ category: 'bottoms', type: 'wide leg trousers' }, 'bottom'],
    [{ category: 'bottoms', type: 'cargo shorts' }, 'bottom'],
    [{ category: 'sleepwear', type: 'knitted trousers' }, 'bottom'],
    [{ category: 'sleepwear', type: 'fingerless gloves' }, null],
    [{ category: 'modestwear', type: 'neck scarf' }, null],
    [{ category: 'modestwear', type: 'kaftan' }, 'dress'],
    [{ category: 'modestwear', type: 'tiered skirt' }, 'skirt'],
    [{ category: 'activewear', type: 'running shoes' }, 'shoes'],
    [{ category: 'outerwear', type: 'LONG COAT' }, 'outer'],
    // a set's one picture holds two pieces: neither is worn from it
    [{ category: 'sleepwear', name: 'Combined Pyjama Set With Striped Trousers' }, null],
    [{ category: 'sleepwear', name: 'Combined Check Bermuda Pyjama Set' }, null],
    [{ name: 'Linen co-ord sets' }, null],
    [{ category: 'activewear', name: 'Tracksuit' }, null],
    [{ name: 'Set-in sleeve top' }, 'top'],
    [{ name: 'Sunset print shirt' }, 'top'],
    // headwear is not a top, even knitted
    [{ category: 'tops', name: 'Ribbed knit balaclava with bow' }, null],
    [{ category: 'accessories', name: 'Training technical cap' }, null],
    [{ name: 'Cap-sleeve knit top' }, 'top'],
    // a sleeve, a print or a cut named like another piece is still the piece it is
    [{ category: 'tops', type: 'short sleeve shirt' }, 'top'],
    [{ name: 'Cap sleeve top' }, 'top'],
    [{ name: 'Tie-dye T-shirt' }, 'top'],
    [{ name: 'Flat front chinos' }, 'bottom'],
    [{ name: 'Dress shoes' }, 'shoes'],
    [{ name: 'Dress shirt' }, 'top'],
    [{ name: 'Dress trousers' }, 'bottom'],
    [{ name: 'Sweater dress' }, 'dress'],
    [{ name: 'Denim jacket' }, 'outer'],
    [{ name: 'Jean jacket' }, 'outer'],
    [{ name: 'Trench coat' }, 'outer'],
    [{ name: 'Ballet flats' }, 'shoes'],
    // no type: the name, then the category
    [{ category: 'activewear', name: 'Sports bra' }, 'top'],
    [{ category: 'tops', name: 'Untitled item' }, 'top'],
    [{ category: 'shoes', name: 'Untitled item' }, 'shoes'],
    // not on the mannequin: bags, accessories, one-pieces, and mixed categories with nothing to go on
    [{ category: 'bags', name: 'Leather belt bag' }, null],
    [{ category: 'bags', name: 'Shopper' }, null],
    [{ category: 'accessories', name: 'Silk tie' }, null],
    [{ category: 'accessories', name: 'Baseball cap' }, null],
    [{ name: 'Linen jumpsuit' }, null],
    [{ category: 'activewear', name: 'Untitled item' }, null],
    [{}, null],
  ];
  it.each(cases)('%j is %s', (piece, kind) => expect(wornKind(piece)).toBe(kind));
});

describe('toggleWorn: one piece per kind, as on a body', () => {
  const p = (id: string, kind: WornKind) => ({ id, kind });
  const ids = (w: { id: string }[]) => w.map((x) => x.id);
  it('puts a piece on, and takes it off on a second tap', () => {
    expect(ids(toggleWorn([], p('t1', 'top')))).toEqual(['t1']);
    expect(ids(toggleWorn([p('t1', 'top')], p('t1', 'top')))).toEqual([]);
  });
  it('a new top replaces the top; the rest stays', () => {
    expect(ids(toggleWorn([p('t1', 'top'), p('b1', 'bottom'), p('o1', 'outer')], p('t2', 'top')))).toEqual(['b1', 'o1', 't2']);
    expect(ids(toggleWorn([p('t1', 'top'), p('o1', 'outer')], p('o2', 'outer')))).toEqual(['t1', 'o2']);
  });
  it('a dress takes the place of the top and the bottom; a top or a bottom takes the dress off', () => {
    expect(ids(toggleWorn([p('t1', 'top'), p('b1', 'bottom'), p('s1', 'shoes')], p('d1', 'dress')))).toEqual(['s1', 'd1']);
    expect(ids(toggleWorn([p('d1', 'dress'), p('s1', 'shoes')], p('t1', 'top')))).toEqual(['s1', 't1']);
    expect(ids(toggleWorn([p('d1', 'dress')], p('k1', 'skirt')))).toEqual(['k1']);
  });
  it('trousers replace a skirt and a skirt replaces trousers', () => {
    expect(ids(toggleWorn([p('b1', 'bottom'), p('t1', 'top')], p('k1', 'skirt')))).toEqual(['t1', 'k1']);
    expect(ids(toggleWorn([p('k1', 'skirt')], p('b1', 'bottom')))).toEqual(['b1']);
  });
});
