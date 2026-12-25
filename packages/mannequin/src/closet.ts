import type { WornPiece } from './protocol';

export type WornKind = WornPiece['kind'];

/** A closet piece as the closet describes it: its category slug, its name and the AI's garment type (aiLabels.attributes.type). */
export type ClosetPiece = { category?: string | null; name?: string | null; type?: string | null };

const words = (...w: string[]) => new RegExp(`\\b(?:${w.join('|')})(?:e?s)?\\b`);

/**
 * Worn, but not as a mannequin piece yet (no head, hand or bag shells), a one-piece the shells would get wrong, or a set
 * (its one picture holds two pieces).
 */
const NOT_WORN = words('set(?!-in)', 'co-ord', 'coord', 'tracksuit', 'two-piece', 'balaclava', 'snood', 'headband', 'bandana', 'earmuff', 'visor',
  'turban', 'cap(?![- ]sleeve)', 'bag', 'tote', 'clutch', 'backpack', 'purse', 'wallet', 'scarf', 'scarve', 'hijab', 'niqab', 'shawl', 'glove', 'mitten',
  'hat', 'beanie', 'beret', 'belt', 'watch', 'sunglass', 'glasses', 'jewel', 'jewellery', 'jewelry', 'necklace', 'bracelet', 'earring',
  'ring', 'sock', 'tights', 'stocking', 'jumpsuit', 'playsuit', 'romper', 'overall', 'dungaree', 'onesie');
const SHOES = words('shoe', 'trainer', 'sneaker', 'boot', 'bootie', 'loafer', 'sandal', 'heel', 'mule', 'slipper', 'ballet flat', 'pump', 'espadrille',
  'oxford', 'brogue', 'derby', 'moccasin', 'clog', 'slide', 'flip-flop', 'stiletto', 'wedge');
const SKIRT = words('skirt', 'skort');
const DRESS = words('dress', 'gown', 'kaftan', 'caftan', 'abaya', 'jalabiya', 'jilbab', 'galabeya', 'sundress', 'pinafore');
const OUTER = words('jacket', 'coat', 'overcoat', 'blazer', 'parka', 'trench', 'puffer', 'anorak', 'gilet', 'bomber', 'windbreaker', 'cape',
  'poncho', 'bathrobe', 'robe', 'kimono', 'shacket', 'raincoat');
const LEGS = words('trouser', 'pant', 'jean', 'shorts', 'legging', 'jogger', 'chino', 'cargo', 'culotte', 'sweatpant', 'slack', 'jegging', 'bermuda');
const TOP = words('top', 't-shirt', 'tshirt', 'tee', 'shirt', 'blouse', 'camisole', 'cami', 'tank', 'vest', 'polo', 'sweater', 'jumper',
  'sweatshirt', 'hoodie', 'cardigan', 'knit', 'knitwear', 'turtleneck', 'bodysuit', 'bustier', 'corset', 'bra', 'bralette', 'tunic', 'henley', 'pullover');

/** Checked in this order, so "dress shoes" are shoes, "shirt dress" a dress, "denim jacket" outerwear, "knit trousers" trousers. */
const RULES: [RegExp, WornKind | null][] = [[NOT_WORN, null], [SHOES, 'shoes'], [SKIRT, 'skirt'], [DRESS, 'dress'], [OUTER, 'outer'], [LEGS, 'bottom'], [TOP, 'top']];
const BY_CATEGORY: Record<string, WornKind> = { tops: 'top', outerwear: 'outer', dresses: 'dress', bottoms: 'bottom', shoes: 'shoes', skirts: 'skirt' };

/** "dress" as an adjective: a dress shirt is a shirt, dress trousers are trousers. */
const DRESS_ADJ = /\bdress(?=\s+(?:shirt|trouser|pant|shoe|coat|jacket|blazer)s?\b)/g;

function classify(text: string | null | undefined): WornKind | null | undefined {
  const s = text?.toLowerCase().replace(DRESS_ADJ, '').trim();
  if (!s) return undefined;
  for (const [re, kind] of RULES) if (re.test(s)) return kind;
  return undefined;
}

/**
 * Which mannequin piece a closet item is worn as, or null when the mannequin cannot wear it (bags, accessories,
 * scarves and hijabs, jumpsuits). The AI's garment type decides first, then the name, then the category; a category
 * with mixed pieces (activewear, sleepwear, modestwear, accessories, bags) gives nothing on its own.
 */
export function wornKind(p: ClosetPiece): WornKind | null {
  for (const text of [p.type, p.name]) {
    const k = classify(text);
    if (k !== undefined) return k;
  }
  return BY_CATEGORY[p.category?.toLowerCase() ?? ''] ?? null;
}

/**
 * Put a piece on, or take it off when it is already on. One piece per mannequin kind, as on a body: a new top replaces
 * the top, a dress replaces the top and the bottom (or the skirt), trousers replace a skirt.
 */
export function toggleWorn<T extends { id: string; kind: WornKind }>(worn: T[], piece: T): T[] {
  if (worn.some((w) => w.id === piece.id)) return worn.filter((w) => w.id !== piece.id);
  const clash = (k: WornKind): WornKind[] =>
    k === 'dress' ? ['dress', 'top', 'bottom', 'skirt'] : k === 'top' ? ['top', 'dress'] : k === 'bottom' || k === 'skirt' ? ['bottom', 'skirt', 'dress'] : [k];
  const gone = clash(piece.kind);
  return [...worn.filter((w) => !gone.includes(w.kind)), piece];
}
