import { colorFamily } from '../ai/color.js';
import { buildFeed, levelOf, slotOf, type FeedInput, type FeedPiece, type FeedSection } from './feed.js';

// Fictional closets (SCENARIO data, not anyone's real wardrobe).
const NOW = Date.UTC(2026, 11, 25, 9);
const DAY = 86_400_000;
const old = new Date(NOW - 200 * DAY);
const p = (id: string, name: string, category: string, colors: string[], extra: Partial<FeedPiece> = {}): FeedPiece =>
  ({ id, name, category, colors, createdAt: old, ...extra });

const MINE: FeedPiece[] = [
  p('t-navy-oxford', 'Navy oxford shirt', 'tops', ['navy'], { formality: 'smart casual' }),
  p('t-white-tee', 'White T-Shirt', 'tops', ['white']),
  p('t-grey-hoodie', 'Grey hoodie', 'tops', ['grey']),
  p('t-red-knit', 'Red knit sweater', 'tops', ['red']),
  p('t-cream-blouse', 'Cream silk blouse', 'tops', ['cream'], { formality: 'smart' }),
  p('t-green-linen', 'Green linen shirt', 'tops', ['green'], { createdAt: new Date(NOW - 3 * DAY) }),
  p('b-beige-chino', 'Beige chino trousers', 'bottoms', ['beige'], { formality: 'smart casual' }),
  p('b-navy-jeans', 'Dark Navy jeans', 'bottoms', ['Dark Navy']),
  p('b-black-joggers', 'Black joggers', 'bottoms', ['black']),
  p('b-pink-skirt', 'Pink pleated skirt', 'bottoms', ['pink']),
  p('b-grey-jogging', 'Grey jogging trousers', 'bottoms', ['anthracite grey']),
  p('b-beige-shorts', 'Cargo bermuda shorts', 'bottoms', ['beige']),
  p('d-black-midi', 'Black midi dress', 'dresses', ['black'], { formality: 'evening' }),
  p('o-camel-coat', 'Camel wool coat', 'outerwear', ['camel'], { formality: 'smart' }),
  p('o-olive-bomber', 'Olive bomber jacket', 'outerwear', ['olive']),
  p('s-white-trainers', 'White leather trainers', 'shoes', ['white']),
  p('s-brown-loafers', 'Brown leather loafers', 'shoes', ['brown']),
  p('s-black-heels', 'Black heels', 'shoes', ['black']),
  p('g-tan-tote', 'Tan leather tote bag', 'bags', ['tan']),
  p('g-toiletry', 'Nylon toiletry bag', 'bags', ['black']),
  p('o-ski', 'Technical 3L ski jacket', 'outerwear', ['blue']),
  p('a-red-scarf', 'Silk scarf', 'accessories', ['red']),
  p('z-pyjamas', 'Striped pyjama set', 'sleepwear', ['blue']),
];
const THEIRS: FeedPiece[] = [
  p('pt-navy-knit', 'Navy blue knit', 'tops', ['navy blue']),
  p('pt-burgundy-blouse', 'Burgundy blouse', 'tops', ['burgundy']),
  p('pb-white-trousers', 'White wide leg trousers', 'bottoms', ['white']),
  p('pb-beige-skirt', 'Beige midi skirt', 'bottoms', ['beige']),
  p('pd-red-dress', 'Red slip dress', 'dresses', ['red']),
  p('ps-black-boots', 'Black ankle boots', 'shoes', ['black']),
];
const base: FeedInput = { seed: 'SCENARIO-user-a', day: 20_812, season: 'winter', items: MINE, worn: new Set(['t-navy-oxford', 'b-beige-chino', 's-brown-loafers', 'o-camel-coat']), now: NOW };
const byId = new Map([...MINE, ...THEIRS].map((i) => [i.id, i]));
const section = (s: FeedSection[], id: string) => s.find((x) => x.id === id);
const slotsOf = (ids: string[]) => ids.map((id) => slotOf(byId.get(id)!));

describe('slotOf', () => {
  it.each([
    ['Heavyweight Basic T-Shirt /03', 'top'], ['Washed Check Corduroy Shirt', 'top'], ['Burgundy quarter-zip knit', 'top'],
    ['Navy oxford shirt', 'top'], ['Dress shirt', 'top'], ['Shirt dress', 'full'], ['Polka dot tea dress', 'full'],
    ['Relaxed Fit Wool Blend Coat', 'outer'], ['Cropped denim jacket', 'outer'], ['Classic trench coat', 'outer'], ['Puffer vest', 'outer'],
    ['Flocked Pinstripe Baggy Fit Jeans', 'bottom'], ['Boot cut jeans', 'bottom'], ['Pleated tennis skirt', 'bottom'], ['Wide leg trousers', 'bottom'],
    ['Leather Trainers', 'shoes'], ['Dress Boots', 'shoes'], ['Red slingback heels', 'shoes'], ['Oxford shoes', 'shoes'],
    ['Tan leather tote bag', 'bag'], ['Silk hijab', null], ['Leather belt', null], ['Lace bralette', null],
    ['Nylon toiletry bag', null], ['Technical 3L ski jacket', null], ['Skinny jeans', 'bottom'], ['Pleated skirt', 'bottom'],
  ])('%s → %s', (name, slot) => {
    expect(slotOf({ name, category: null })).toBe(slot);
  });

  it('trusts the AI type over the name, then falls back to the category', () => {
    expect(slotOf({ name: 'Rib knit', type: 'jacket' })).toBe('outer');
    expect(slotOf({ name: 'Item 12', category: 'tops' })).toBe('top');
    expect(slotOf({ name: 'Item 13', category: 'accessories' })).toBeNull();
    expect(slotOf({ name: 'Satin shirt', category: 'sleepwear' })).toBeNull();
  });
});

describe('levelOf', () => {
  it('reads the label first, then what the piece is', () => {
    expect(levelOf({ name: 'x', formality: 'formal' })).toBe(2);
    expect(levelOf({ name: 'x', formality: 'smart casual' })).toBe(1);
    expect(levelOf({ name: 'x', formality: 'business casual' })).toBe(1);
    expect(levelOf({ name: 'x', formality: 'casual' })).toBe(0);
    expect(levelOf({ name: 'Grey hoodie' })).toBe(0);
    expect(levelOf({ name: 'Wool blazer' })).toBeGreaterThan(1);
    expect(levelOf({ name: 'Plain shirt' })).toBeGreaterThan(0);
    expect(levelOf({ name: 'Running top', category: 'activewear' })).toBe(0);
  });
});

describe('colorFamily', () => {
  it('maps free-text colours to their family', () => {
    expect(['Dark Navy', 'navy blue', 'Off-White', 'rust', 'Khaki green', 'light blue'].map(colorFamily))
      .toEqual(['navy', 'navy', 'white', 'orange', 'olive', 'light blue']);
    expect(colorFamily('Chartreuse')).toBe('chartreuse');
  });
});

describe('buildFeed', () => {
  const feed = buildFeed(base);
  const all = feed.flatMap((s) => [...s.looks, ...(s.pairs ?? []).flatMap((x) => [x.mine, x.theirs])]);

  it('fills Today with looks for every occasion, around the new piece and with unworn pieces', () => {
    expect(feed.map((s) => s.id)).toEqual(['work', 'weekend', 'dinner', 'date', 'new', 'unworn']);
    for (const s of feed) expect(s.looks.length).toBeGreaterThan(0);
    expect(section(feed, 'work')!.looks.length).toBe(4);
  });

  it('is the same all day for the same closet', () => {
    expect(buildFeed(base)).toEqual(feed);
  });

  it('changes from day to day', () => {
    const firsts = new Set(Array.from({ length: 7 }, (_, d) => section(buildFeed({ ...base, day: base.day + d }), 'weekend')!.looks[0].itemIds.join()));
    expect(firsts.size).toBeGreaterThan(1);
  });

  it('every look is one outfit: a top and a bottom, or one dress, with at most one layer, pair of shoes and bag', () => {
    for (const l of all) {
      const s = slotsOf(l.itemIds);
      const n = (x: string) => s.filter((y) => y === x).length;
      if (n('full')) expect([n('full'), n('top'), n('bottom')]).toEqual([1, 0, 0]);
      else expect([n('top'), n('bottom')]).toEqual([1, 1]);
      expect(n('outer')).toBeLessThanOrEqual(1);
      expect(n('shoes')).toBeLessThanOrEqual(1);
      expect(n('bag')).toBeLessThanOrEqual(1);
      expect(new Set(l.itemIds).size).toBe(l.itemIds.length);
    }
  });

  it('never puts clashing colours together, nor accessories, sleepwear, toiletry bags, ski wear or winter shorts', () => {
    for (const l of all) {
      expect(l.itemIds.includes('t-red-knit') && l.itemIds.includes('b-pink-skirt')).toBe(false);
      for (const id of ['a-red-scarf', 'z-pyjamas', 'g-toiletry', 'o-ski', 'b-beige-shorts']) expect(l.itemIds).not.toContain(id);
    }
  });

  it('dresses for the occasion: no hoodie, joggers or tee for work, dinner or a date', () => {
    for (const id of ['work', 'dinner', 'date'])
      for (const l of section(feed, id)!.looks)
        for (const casual of ['t-grey-hoodie', 'b-black-joggers', 'b-grey-jogging', 't-white-tee']) expect(l.itemIds).not.toContain(casual);
  });

  it('says in one short line what each look is made of', () => {
    const work = section(feed, 'work')!.looks[0];
    for (const l of all) { expect(l.reason.length).toBeGreaterThan(5); expect(l.reason.length).toBeLessThanOrEqual(90); }
    const first = byId.get(work.itemIds[0])!;
    expect(work.reason.toLowerCase()).toContain(first.name.toLowerCase().split(' ').at(-1)!);
    expect(feed.flatMap((x) => x.looks).map((l) => l.reason).join(' ')).not.toMatch(/\b(fit|regular|scenario)\b/i);
  });

  it('adds a layer in winter and none on a summer weekend', () => {
    for (const l of section(feed, 'work')!.looks) expect(slotsOf(l.itemIds)).toContain('outer');
    const summer = buildFeed({ ...base, season: 'summer' });
    for (const l of section(summer, 'weekend')!.looks) expect(slotsOf(l.itemIds)).not.toContain('outer');
  });

  it('never shows the same top, bottom or dress twice in one section', () => {
    for (const s of feed) {
      const core = s.looks.flatMap((l) => l.itemIds.filter((id) => ['top', 'bottom', 'full'].includes(slotOf(byId.get(id)!)!)));
      const focus = s.id === 'new' ? 't-green-linen' : undefined;
      const rest = core.filter((id) => id !== focus);
      expect(new Set(rest).size).toBe(rest.length);
    }
  });

  it('builds the "new" section around the newest piece, only while it is new', () => {
    const s = section(feed, 'new')!;
    expect(s.title).toBe('With your new linen shirt');
    for (const l of s.looks) { expect(l.itemIds).toContain('t-green-linen'); expect(l.reason).not.toMatch(/linen shirt/); }
    expect(section(buildFeed({ ...base, now: NOW + 90 * DAY }), 'new')).toBeUndefined();
  });

  it('"Not worn yet" only features pieces that are in no look or try-on', () => {
    const s = section(feed, 'unworn')!;
    for (const l of s.looks) {
      expect(l.itemIds.some((id) => !base.worn.has(id))).toBe(true);
      expect(l.reason).toMatch(/^First wear for your /);
    }
  });

  it('leaves out colours the user avoids', () => {
    const f = buildFeed({ ...base, avoidColors: ['Navy'] });
    for (const l of f.flatMap((s) => s.looks)) {
      expect(l.itemIds).not.toContain('t-navy-oxford');
      expect(l.itemIds).not.toContain('b-navy-jeans');
    }
  });

  it('matches a partner: same occasion, a shared colour, each side from their own closet', () => {
    const f = buildFeed({ ...base, partner: { name: 'Sam Doe', items: THEIRS } });
    const s = section(f, 'couple')!;
    expect(s.title).toBe('Matching with Sam');
    expect(s.pairs!.length).toBeGreaterThan(0);
    for (const pair of s.pairs!) {
      expect(pair.mine.itemIds.every((id) => MINE.some((i) => i.id === id))).toBe(true);
      expect(pair.theirs.itemIds.every((id) => THEIRS.some((i) => i.id === id))).toBe(true);
      const fam = (ids: string[]) => new Set(ids.filter((id) => !['shoes', 'bag'].includes(slotOf(byId.get(id)!)!)).flatMap((id) => byId.get(id)!.colors.map(colorFamily)));
      const a = fam(pair.mine.itemIds), b = fam(pair.theirs.itemIds);
      const named = pair.reason.replace(/^(Both in|Matching in) /, '').replace(/\.$/, '').split(' and ');
      for (const c of named) { expect(a.has(c)).toBe(true); expect(b.has(c)).toBe(true); }
    }
  });

  it('has nothing to suggest for an empty closet, and no couple section without partner pieces', () => {
    expect(buildFeed({ ...base, items: [], worn: new Set() })).toEqual([]);
    expect(section(buildFeed({ ...base, partner: { name: 'Sam', items: [] } }), 'couple')).toBeUndefined();
  });
});
