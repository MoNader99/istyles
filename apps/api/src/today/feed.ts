import { NEUTRALS, colorFamily, knownColorFamily } from '../ai/color.js';

/**
 * Today's feed: complete looks put together from the closet, there when Today opens (no AI, no waiting, nothing to
 * press): for work, the weekend, dinner and a date, around the newest piece, with pieces not worn yet, and matching
 * looks with a partner. Plain rules: one of each slot, colours that go together, the occasion's formality, the
 * season's layers. Deterministic per user and day, so the feed holds all day and changes the next.
 */
export type Slot = 'top' | 'bottom' | 'full' | 'outer' | 'shoes' | 'bag';
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export type FeedPiece = {
  id: string; name: string; category?: string | null; type?: string | null; colors: string[];
  formality?: string | null; warmth?: string | null; createdAt: Date | string; favorite?: boolean;
};
export type FeedLook = { itemIds: string[]; reason: string };
export type FeedPair = { mine: FeedLook; theirs: FeedLook; reason: string };
export type FeedSection = { id: string; title: string; looks: FeedLook[]; pairs?: FeedPair[] };
export type FeedInput = {
  seed: string; day: number; season: Season; items: FeedPiece[];
  /** Pieces already in a saved look or a try-on. */
  worn: Set<string>;
  avoidColors?: string[];
  partner?: { name?: string | null; items: FeedPiece[]; avoidColors?: string[] } | null;
  /** For "new": pieces added in the 60 days before this time count as new. Default: now. */
  now?: number;
};

// ------------------------------------------------------------------------------------------------- what a piece is
const words = (...w: string[]) => new RegExp(`\\b(?:${w.join('|')})(?:e?s)?\\b`, 'i');
const RULES: [RegExp, Slot | null][] = [
  [words('scarf', 'scarve', 'hijab', 'niqab', 'shawl', 'glove', 'mitten', 'hat', 'beanie', 'beret', 'belt', 'watch', 'sunglass', 'glasses',
    'jewel', 'jewellery', 'jewelry', 'necklace', 'bracelet', 'earring', 'sock', 'tights', 'stocking', 'bathrobe', 'robe', 'pyjama', 'pajama',
    'bra', 'bralette', 'brief', 'boxer', 'underwear', 'lingerie', 'thong', 'swimsuit', 'bikini', 'swim',
    'toiletry', 'wash bag', 'washbag', 'pouch', 'wallet', 'card holder', 'cardholder', 'keyring', 'umbrella',
    'ski', 'snowboard', 'salopette', 'recco'), null],
  [words('bag', 'tote', 'clutch', 'backpack', 'purse', 'handbag', 'crossbody', 'satchel'), 'bag'],
  [words('shoe', 'trainer', 'sneaker', 'boot', 'bootie', 'loafer', 'sandal', 'heel', 'mule', 'slipper', 'ballet flat', 'pump', 'espadrille',
    'oxford', 'brogue', 'derby', 'moccasin', 'clog', 'stiletto', 'wedge', 'slingback'), 'shoes'],
  [words('dress', 'gown', 'kaftan', 'caftan', 'abaya', 'jalabiya', 'jumpsuit', 'playsuit', 'romper', 'pinafore', 'sundress'), 'full'],
  [words('jacket', 'coat', 'overcoat', 'blazer', 'parka', 'trench', 'puffer', 'anorak', 'gilet', 'bomber', 'windbreaker', 'cape', 'poncho',
    'kimono', 'shacket', 'raincoat'), 'outer'],
  [words('skirt', 'skort', 'trouser', 'pant', 'jean', 'shorts', 'legging', 'jogger', 'chino', 'cargo', 'culotte', 'sweatpant', 'slack'), 'bottom'],
  [words('top', 't-shirt', 'tshirt', 'tee', 'shirt', 'blouse', 'camisole', 'cami', 'tank', 'vest', 'polo', 'sweater', 'jumper', 'sweatshirt',
    'hoodie', 'cardigan', 'knit', 'turtleneck', 'bodysuit', 'bustier', 'corset', 'tunic', 'henley', 'pullover'), 'top'],
];
const BY_CATEGORY: Record<string, Slot> = { tops: 'top', bottoms: 'bottom', dresses: 'full', outerwear: 'outer', shoes: 'shoes', bags: 'bag' };
/** "dress shirt", "boot-cut jeans", "oxford shirt": the first word describes, it is not the piece. */
const NOT_THE_PIECE = /\bdress(?=\s+(?:shirt|trouser|pant|shoe|coat|jacket|blazer)s?\b)|\bboot[- ]?cut\b|\boxford(?=\s+shirts?\b)/gi;
const NEVER = new Set(['sleepwear', 'underwear', 'lingerie', 'swimwear']);

/** The slot a piece fills in an outfit, or null (accessories, sleepwear). The AI's type first, then the name, then the category. */
export function slotOf(p: Pick<FeedPiece, 'category' | 'type' | 'name'>): Slot | null {
  if (NEVER.has((p.category ?? '').toLowerCase())) return null;
  for (const text of [p.type, p.name]) {
    const s = text?.replace(NOT_THE_PIECE, '').trim();
    if (!s) continue;
    for (const [re, slot] of RULES) if (re.test(s)) return slot;
  }
  return BY_CATEGORY[(p.category ?? '').toLowerCase()] ?? null;
}

const CASUAL = words('hoodie', 'sweatshirt', 'jogger', 'jogging', 'sweatpant', 'tracksuit', 'track pant', 'legging', 'shorts', 'bermuda', 'fleece',
  'trainer', 'sneaker', 'running', 'training', 'athletic', 'gym', 'cargo', 'slide', 'flip-flop', 'tank', 't-shirt', 'tshirt', 'tee');
/** Not for the cold months, and the cold months' pieces not for summer. */
const SUMMERY = words('shorts', 'bermuda', 'sandal', 'flip-flop', 'slide', 'tank', 'camisole', 'cami', 'espadrille');
const WINTRY = words('puffer', 'parka', 'fleece', 'shearling', 'wool', 'boot', 'thermal', 'padded');
const SMART = words('blazer', 'trench', 'overcoat', 'loafer', 'oxford', 'brogue', 'derby', 'heel', 'stiletto', 'pump', 'slingback', 'blouse',
  'button up shirt', 'button-up shirt', 'tailored', 'pleated', 'silk', 'satin', 'midi', 'turtleneck', 'polo', 'chino', 'wool coat', 'long coat',
  'double-breasted', 'suit');
/** 0 casual, 1 smart casual, 2 formal or evening; from the label, else from what the piece is. */
export function levelOf(p: Pick<FeedPiece, 'formality' | 'type' | 'name' | 'category'>): number {
  const f = p.formality?.toLowerCase() ?? '';
  if (/formal|evening|business|elegant|dressy/.test(f) && !/smart|casual/.test(f)) return 2;
  if (/smart|business casual|semi/.test(f)) return 1;
  if (/casual|sport|lounge|relaxed/.test(f)) return 0;
  const s = `${p.type ?? ''} ${p.name}`;
  if ((p.category ?? '').toLowerCase() === 'activewear' || CASUAL.test(s)) return 0;
  if (SMART.test(s)) return 1.4;
  return 0.8;
}

// ------------------------------------------------------------------------------------------------------ colours
const NEUTRAL = new Set([...NEUTRALS, 'light blue', 'denim']);
const CLASH: [string, string][] = [['red', 'pink'], ['orange', 'pink'], ['red', 'orange'], ['green', 'red'], ['purple', 'orange'], ['yellow', 'pink'],
  ['burgundy', 'orange'], ['purple', 'green'], ['burgundy', 'pink'], ['red', 'burgundy']];
const clashes = (x: string, y: string) => CLASH.some(([p, q]) => (p === x && q === y) || (p === y && q === x));

// ------------------------------------------------------------------------------------------------------- helpers
function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const FILLER = new Set(['regular', 'relaxed', 'slim', 'loose', 'comfort', 'basic', 'fit', 'textured', 'washed', 'heavyweight', 'soft', 'technical',
  'oversized', 'boxy', 'combined', 'contrast', 'flocked', 'faded', 'waterproof', 'premium', 'classic', 'new', 'the', 'with', 'and', 'dark', 'light',
  'mid', 'pale', 'deep', 'bright', 'scenario', 'collection', 'zw', 'blend', 'effect']);
/** What to call the piece in a sentence: the AI's type ("wide leg trousers"), else the last words of its name without
 *  fit words or colours ("Relaxed Fit Pleated Trousers" → "pleated trousers"). */
function noun(p: FeedPiece) {
  const t = p.type?.trim().toLowerCase();
  if (t && t.length <= 24) return t;
  const ws = p.name.toLowerCase().replace(/\s*\/\s*\d+\s*$/, '').replace(/\(.*?\)|[®™]/g, ' ').split(/\s+/)
    .filter((w) => w && !FILLER.has(w) && !/-fit$|^\d/.test(w) && !knownColorFamily(w));
  const i = ws.length >= 3 && ws.at(-2) === 'sleeve' ? 3 : 2;               // "long sleeve t-shirt"
  return ws.slice(-i).join(' ') || p.name.toLowerCase();
}
/** The colour as one plain word: "anthracite grey" → grey, "cream" stays cream, "navy blue" → navy. */
function colourWord(c: string) {
  const fam = colorFamily(c);
  const last = c.toLowerCase().trim().split(/[\s/-]+/).filter(Boolean).at(-1) ?? '';
  return last && knownColorFamily(last) === fam ? last : fam;
}
/** "navy shirt" */
function withColour(p: FeedPiece) {
  const c = p.colors[0] ? colourWord(p.colors[0]) : '';
  const n = noun(p);
  return c && !n.split(/\s+/).includes(c) ? `${c} ${n}` : n;
}

type Occasion = 'work' | 'weekend' | 'dinner' | 'date';
const TARGET: Record<Occasion, number> = { work: 1.3, weekend: 0.3, dinner: 1.3, date: 1.5 };
const OUTER_FOR: Record<Season, boolean> = { winter: true, autumn: true, spring: false, summer: false };

/** sporty: casual by what it is (hoodie, joggers, tee, activewear), whatever its label says. */
type P = FeedPiece & { slot: Slot; level: number; sporty: boolean; created: number; fam: string[]; acc: string[] };
/** The pieces that make the outfit what it is; layers, shoes and bags may repeat from look to look. */
const MAIN = new Set<Slot>(['top', 'bottom', 'full']);
type Built = { pieces: P[]; score: number; o: Occasion };

function clash(a: P, b: P) {
  for (const x of a.acc) for (const y of b.acc) if (clashes(x, y)) return true;
  return false;
}

class Builder {
  readonly by: Record<Slot, P[]> = { top: [], bottom: [], full: [], outer: [], shoes: [], bag: [] };
  readonly used = new Map<string, number>();
  constructor(readonly input: Pick<FeedInput, 'seed' | 'day' | 'season'>, items: FeedPiece[], avoidColors: string[] = []) {
    const avoid = new Set(avoidColors.map(colorFamily));
    for (const i of items) {
      const slot = slotOf(i);
      const fam = [...new Set(i.colors.map(colorFamily).filter(Boolean))];
      if (!slot || fam.some((c) => avoid.has(c))) continue;
      const what = `${i.type ?? ''} ${i.name}`;
      if (input.season === 'winter' && SUMMERY.test(what)) continue;              // no shorts or sandals in winter
      const sporty = (i.category ?? '').toLowerCase() === 'activewear' || CASUAL.test(what);
      this.by[slot].push({ ...i, slot, level: levelOf(i), sporty, created: new Date(i.createdAt).getTime(), fam, acc: fam.filter((c) => !NEUTRAL.has(c)) });
    }
  }
  jitter(key: string) { return (hash(`${this.input.seed}|${this.input.day}|${key}`) % 1000) / 1000; }
  fit(p: P, o: Occasion) {
    let s = -Math.abs(p.level - TARGET[o]) * 12;
    if (o === 'work' && p.level === 0 && p.slot !== 'shoes') s -= 25;          // no hoodies or joggers at the office
    if ((o === 'dinner' || o === 'date') && (p.category ?? '').toLowerCase() === 'activewear') s -= 30;
    const w = p.warmth?.toLowerCase() ?? '', what = `${p.type ?? ''} ${p.name}`;
    const cold = this.input.season === 'winter' || this.input.season === 'autumn';
    if (cold && /light|cool|summer/.test(w) && p.slot !== 'shoes') s -= 8;
    if (cold && SUMMERY.test(what)) s -= 20;                                    // autumn; winter leaves them out
    if (this.input.season === 'summer' && (/warm|heavy|winter/.test(w) || WINTRY.test(what))) s -= 20;
    if (p.favorite) s += 5;
    return s - (this.used.get(p.id) ?? 0) * 14;
  }
  /** The best piece of a slot for this look, or none when nothing goes with it. */
  pick(slot: Slot, with_: P[], o: Occasion, key: string) {
    let best: P | undefined, bs = -Infinity;
    for (const p of this.by[slot]) {
      if (with_.some((w) => w.id === p.id || clash(w, p))) continue;
      const s = this.fit(p, o) + this.jitter(`${key}|${p.id}`) * 10;
      if (s > bs) { bs = s; best = p; }
    }
    return best;
  }
  palette(ps: P[]) {
    const a = new Set(ps.flatMap((p) => p.acc));
    return a.size === 0 ? 4 : a.size === 1 ? 10 : a.size === 2 ? 1 : -12;
  }
  /**
   * Looks for an occasion, optionally all built around one piece. A top, bottom or dress is used once per call and never
   * when it is in `exclude` (the caller's running set, which the picked ones are added to); layers, shoes and bags repeat.
   */
  looks(o: Occasion, n: number, around?: P, exclude?: Set<string>): Built[] {
    const bases: P[][] = [];
    const tops = this.by.top, bottoms = this.by.bottom, fulls = this.by.full;
    if (around?.slot === 'top') for (const b of bottoms) bases.push([around, b]);
    else if (around?.slot === 'bottom') for (const t of tops) bases.push([t, around]);
    else if (around?.slot === 'full') bases.push([around]);
    else {
      for (const t of tops) for (const b of bottoms) bases.push([t, b]);
      for (const f of fulls) bases.push([f]);
    }
    const scored: Built[] = [];
    for (const base of bases) {
      if (base.length === 2 && clash(base[0], base[1])) continue;
      if (o !== 'weekend' && base.some((p) => p.sporty)) continue;               // no hoodie, joggers or tee for work or dinner
      const key = `${o}|${base.map((p) => p.id).join(',')}`;
      const set = [...base];
      const wantOuter = OUTER_FOR[this.input.season] || (o === 'work' && this.input.season !== 'summer');
      if (around?.slot === 'outer') { if (set.some((p) => clash(p, around))) continue; set.push(around); }
      else if (wantOuter) { const x = this.pick('outer', set, o, key); if (x) set.push(x); }
      if (around?.slot === 'shoes') { if (set.some((p) => clash(p, around))) continue; set.push(around); }
      else { const s = this.pick('shoes', set, o, key); if (s) set.push(s); }
      if (o !== 'weekend') { const b = this.pick('bag', set, o, key); if (b) set.push(b); }
      let score = 100 + this.palette(set) + this.jitter(key) * 12;
      for (const p of set) score += this.fit(p, o);
      if (o === 'date' && base.length === 1) score += 8;                     // a dress for a date when there is one
      scored.push({ pieces: set, score, o });
    }
    scored.sort((a, b) => b.score - a.score);
    const out: Built[] = [];
    const taken = exclude ?? new Set<string>();
    for (const s of scored) {
      if (out.length >= n) break;
      const core = s.pieces.filter((p) => MAIN.has(p.slot) && p.id !== around?.id);
      if (core.some((p) => taken.has(p.id))) continue;
      core.forEach((p) => taken.add(p.id));
      out.push(s);
    }
    for (const s of out) for (const p of s.pieces) this.used.set(p.id, (this.used.get(p.id) ?? 0) + 1);
    return out;
  }
}

// ------------------------------------------------------------------------------------------------------ the words
/** One short line under a look: what it is made of ("Navy shirt, beige chinos, camel coat"); the section says what for. */
function reason(b: Built, kind: 'occasion' | 'new' | 'unworn' = 'occasion', focus?: P): string {
  if (kind === 'unworn') return `First wear for your ${withColour(focus!)}`;
  const order: Slot[] = ['full', 'top', 'bottom', 'outer', 'shoes'];
  const shown = b.pieces.filter((p) => p.id !== focus?.id && p.slot !== 'bag' && (kind !== 'new' || MAIN.has(p.slot)))   // "new": what goes with it
    .sort((x, y) => order.indexOf(x.slot) - order.indexOf(y.slot));
  return cap(shown.slice(0, 3).map(withColour).join(', '));
}
const look = (b: Built, why: string): FeedLook => ({ itemIds: b.pieces.map((p) => p.id), reason: why });

// ---------------------------------------------------------------------------------------------------------- feed
const OCCASIONS: { id: Occasion; title: string }[] = [
  { id: 'work', title: 'For work' }, { id: 'weekend', title: 'Weekend' }, { id: 'dinner', title: 'Dinner out' }, { id: 'date', title: 'Date night' },
];
const NEW_FOR_MS = 60 * 86_400_000;

export function buildFeed(input: FeedInput, perSection = 4): FeedSection[] {
  const b = new Builder(input, input.items, input.avoidColors);
  const sections: FeedSection[] = [];
  for (const o of OCCASIONS) {
    const ls = b.looks(o.id, perSection);
    if (ls.length) sections.push({ id: o.id, title: o.title, looks: ls.map((l) => look(l, reason(l))) });
  }

  // around the newest piece (a top, bottom, dress, layer or shoes from the last 60 days)
  const wearable = (['top', 'bottom', 'full', 'outer', 'shoes'] as Slot[]).flatMap((s) => b.by[s]);
  const newest = [...wearable].sort((x, y) => y.created - x.created || x.id.localeCompare(y.id))[0];
  const isNew = !!newest && (input.now ?? Date.now()) - newest.created < NEW_FOR_MS;
  if (isNew) {
    const ls = b.looks(newest.level >= 1 ? 'dinner' : 'weekend', 3, newest);
    if (ls.length) sections.push({ id: 'new', title: `With your new ${noun(newest)}`, looks: ls.map((l) => look(l, reason(l, 'new', newest))) });
  }

  // pieces that are in no look and no try-on yet, one look each
  const unworn = wearable
    .filter((p) => p.slot !== 'shoes' && !input.worn.has(p.id) && !(isNew && p.id === newest.id))
    .sort((x, y) => b.jitter(x.id) - b.jitter(y.id)).slice(0, 8);
  const fresh: FeedLook[] = [];
  const shown = new Set<string>();
  for (const p of unworn) {
    if (fresh.length >= perSection) break;
    if (shown.has(p.id)) continue;                                             // already in one of these looks
    const l = b.looks('weekend', 1, p, shown)[0];
    if (l) { shown.add(p.id); fresh.push(look(l, reason(l, 'unworn', p))); }
  }
  if (fresh.length) sections.push({ id: 'unworn', title: 'Not worn yet', looks: fresh });

  // matching looks with a partner: the same accent colour, or the same neutral base
  if (input.partner?.items.length) {
    const theirs = new Builder(input, input.partner.items, input.partner.avoidColors);
    const mine = [...b.looks('weekend', 6), ...b.looks('dinner', 4)];
    const them = [...theirs.looks('weekend', 6), ...theirs.looks('dinner', 4)];
    const colours = (l: Built) => new Set(l.pieces.filter((p) => p.slot !== 'shoes' && p.slot !== 'bag').flatMap((p) => p.fam));
    const core = (l: Built) => l.pieces.filter((p) => MAIN.has(p.slot)).map((p) => p.id);
    const pairs: (FeedPair & { s: number; core: string[] })[] = [];
    for (const m of mine) for (const t of them) {
      if (m.o !== t.o) continue;                                               // both dressed for the same thing
      const cm = colours(m), ct = [...colours(t)];
      const shared = ct.filter((c) => cm.has(c));
      if (!shared.length) continue;
      const accent = shared.find((c) => !NEUTRAL.has(c));
      if ([...cm].some((x) => ct.some((y) => clashes(x, y)))) continue;
      const s = (accent ? 20 : 8) + shared.length * 2 + b.jitter(`pair|${m.pieces[0].id}|${t.pieces[0].id}`) * 6;
      const why = accent ? `Both in ${accent}.` : `Matching in ${shared.slice(0, 2).join(' and ')}.`;
      pairs.push({ mine: look(m, reason(m)), theirs: look(t, reason(t)), reason: why, s, core: [...core(m), ...core(t)] });
    }
    pairs.sort((x, y) => y.s - x.s);
    const picked: FeedPair[] = [];
    const seen = new Set<string>();
    for (const p of pairs) {
      if (picked.length >= 3) break;
      if (p.core.some((id) => seen.has(id))) continue;                         // layers, shoes and bags may repeat
      p.core.forEach((id) => seen.add(id));
      picked.push({ mine: p.mine, theirs: p.theirs, reason: p.reason });
    }
    if (picked.length) sections.push({ id: 'couple', title: `Matching with ${input.partner.name?.trim().split(/\s+/)[0] || 'your partner'}`, looks: [], pairs: picked });
  }
  return sections;
}

export const seasonOf = (d = new Date()): Season =>
  (['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'] as const)[d.getUTCMonth()];
