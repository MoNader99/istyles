import { View } from 'react-native';
import { AuthImage } from './kit';
import { radius, tileFor, useTheme } from './theme';

type Piece = { id: string; processedAssetId?: string | null; originalAssetId?: string | null; category?: { name: string; slug?: string } | null };
export type CollagePiece = Piece;
type Rect = [number, number, number, number];

/** Clothes worn on the body, in flat-lay order. Everything else (shoes, bags, jewellery, perfume, …) is an extra. */
const WEAR = ['outer', 'top', 'dress', 'knit', 'modest', 'active', 'sleep', 'bottom', 'jean', 'trouser', 'skirt'];
const catOf = (p: Piece) => `${p.category?.slug ?? ''} ${p.category?.name ?? ''}`.toLowerCase();
const wearRank = (p: Piece) => WEAR.findIndex((k) => catOf(p).includes(k));
const EXTRA = ['shoe', 'bag', 'access'];
const extraRank = (p: Piece) => { const i = EXTRA.findIndex((k) => catOf(p).includes(k)); return i < 0 ? EXTRA.length : i; };

// Flat-lay slots as fractions of the clothes area (x, y, w, h). Upper garments sit high and overlap a little.
const SLOTS: Record<number, Rect[]> = {
  1: [[0.1, 0.06, 0.8, 0.88]],
  2: [[0.05, 0.04, 0.56, 0.5], [0.39, 0.46, 0.56, 0.5]],
  3: [[0.03, 0.03, 0.54, 0.48], [0.5, 0.07, 0.47, 0.42], [0.22, 0.5, 0.56, 0.48]],
  4: [[0.02, 0.02, 0.5, 0.46], [0.48, 0.04, 0.5, 0.44], [0.04, 0.5, 0.46, 0.48], [0.5, 0.52, 0.46, 0.46]],
};
/** Any count: an even grid, so a big outfit never drops a piece. */
const grid = (n: number, aspect: number): Rect[] => {
  let best = { cols: 1, size: 0 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const size = Math.min(1 / cols, aspect / rows);   // square-ish cells in area units
    if (size > best.size) best = { cols, size };
  }
  const rows = Math.ceil(n / best.cols);
  const cw = 1 / best.cols, ch = 1 / rows;
  return Array.from({ length: n }, (_, i) => {
    const r = Math.floor(i / best.cols), inRow = Math.min(best.cols, n - r * best.cols);
    const off = (1 - inRow * cw) / 2;                    // centre a short last row
    return [off + (i % best.cols) * cw + cw * 0.04, r * ch + ch * 0.04, cw * 0.92, ch * 0.92];
  });
};
const row = (n: number): Rect[] => {
  const pad = 0.04, gap = 0.02, w = (1 - pad * 2 - gap * (n - 1)) / Math.max(1, n);
  return Array.from({ length: n }, (_, i) => [pad + i * (w + gap), i % 2 ? 0.1 : 0.05, w, i % 2 ? 0.82 : 0.88]);
};

/**
 * A look as a flat lay: every piece of the outfit, always (nothing is ever left out). Clothes fill the main board;
 * shoes, bags, jewellery, perfume and anything else sit in a strip below that wraps and shrinks as it grows.
 */
export function Collage({ pieces, width, seed, ratio = 1.25, bg }: { pieces: Piece[]; width: number; seed: string; ratio?: number; bg?: string }) {
  const t = useTheme();
  const h = width * ratio;
  const wear = pieces.filter((p) => wearRank(p) >= 0).sort((a, b) => wearRank(a) - wearRank(b));
  const extras = pieces.filter((p) => wearRank(p) < 0).sort((a, b) => extraRank(a) - extraRank(b));
  const main = wear.length ? wear : extras;              // an outfit of only extras lays them out on the board
  const strip = wear.length ? extras : [];

  // Strip: the largest tile that fits every extra within at most 42% of the board.
  const pad = width * 0.04, gap = width * 0.02;
  const colsFor = (s: number) => Math.max(1, Math.floor((width - pad * 2 + gap) / (s + gap)));
  let tile = 0, stripH = 0;
  if (strip.length) {
    const maxH = h * (strip.length > 6 ? 0.42 : 0.3);
    for (let s = width * 0.26; s >= 10; s -= 1) {
      const rows = Math.ceil(strip.length / colsFor(s));
      const need = rows * s + (rows - 1) * gap + pad;
      if (need <= maxH) { tile = s; stripH = need; break; }
    }
    if (!tile) { tile = 10; const rows = Math.ceil(strip.length / colsFor(tile)); stripH = rows * (tile + gap) + pad; }
  }
  const mainH = h - stripH;
  const slots = ratio < 0.8 && main.length <= 6 ? row(main.length) : main.length <= 4 ? SLOTS[Math.max(1, main.length)]! : grid(main.length, mainH / width);
  const cols = tile ? colsFor(tile) : 1;

  return (
    <View style={{ width, height: h, borderRadius: radius.l, backgroundColor: bg ?? tileFor(t, seed), overflow: 'hidden', borderCurve: 'continuous' }}
      accessibilityLabel={`Outfit of ${pieces.length} piece${pieces.length === 1 ? '' : 's'}`}>
      {main.map((x, i) => {
        const [sx, sy, sw, sh] = slots[i]!;
        return <AuthImage key={x.id} assetId={x.processedAssetId ?? x.originalAssetId} w={width > 420 ? 640 : 480} bg="transparent"
          style={{ position: 'absolute', left: sx * width, top: sy * mainH, width: sw * width, height: sh * mainH, borderRadius: 0 }} />;
      })}
      {strip.map((x, i) => {
        const r = Math.floor(i / cols), c = i % cols;
        const inRow = Math.min(cols, strip.length - r * cols);
        const left = (width - (inRow * tile + (inRow - 1) * gap)) / 2 + c * (tile + gap);
        return <AuthImage key={x.id} assetId={x.processedAssetId ?? x.originalAssetId} w={tile > 120 ? 320 : 160} bg="rgba(255,255,255,0.55)" inset={tile * 0.08}
          style={{ position: 'absolute', left, top: mainH + r * (tile + gap), width: tile, height: tile, borderRadius: Math.min(14, tile * 0.18) }} />;
      })}
    </View>
  );
}
