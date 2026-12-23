import { recommendByRules } from './rule-stylist.js';

const item = (id: string, category: string, colors: string[] = ['black']) => ({ id, name: id, category, colors });
const base = { styles: [], favoriteColors: [], avoidColors: [], season: 'winter' };

describe('recommendByRules', () => {
  const items = [
    item('t1', 'tops', ['white']), item('t2', 'tops', ['grey']), item('t3', 'tops', ['navy']),
    item('b1', 'bottoms', ['black']), item('b2', 'bottoms', ['beige']), item('b3', 'bottoms', ['navy']),
    item('s1', 'shoes', ['black']), item('s2', 'shoes', ['white']), item('s3', 'shoes', ['brown']),
    item('o1', 'outerwear', ['black']), item('o2', 'outerwear', ['beige']),
  ];

  it('does not repeat the same pieces across suggestions when the closet has alternatives', () => {
    const out = recommendByRules({ ...base, items, count: 3 });
    expect(out).toHaveLength(3);
    const ids = out.flatMap((s) => s.itemIds);
    const tops = ids.filter((id) => id.startsWith('t'));
    expect(new Set(tops).size).toBe(3); // three different tops
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
      const shared = out[i].itemIds.filter((id) => out[j].itemIds.includes(id));
      expect(shared.length).toBeLessThanOrEqual(1);
    }
  });

  it('still fills the requested count from a small closet', () => {
    const small = [item('t1', 'tops', ['white']), item('b1', 'bottoms', ['black']), item('s1', 'shoes'), item('s2', 'shoes', ['white'])];
    const out = recommendByRules({ ...base, items: small, count: 2 });
    expect(out).toHaveLength(2);
  });

  it('starts every reason with a capital letter', () => {
    for (const s of recommendByRules({ ...base, items, count: 4 })) expect(s.reason[0]).toBe(s.reason[0].toUpperCase());
  });
});
