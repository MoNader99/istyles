import { View } from 'react-native';
import { AuthImage } from './kit';
import { radius, tileFor, useTheme } from './theme';

type Piece = { id: string; processedAssetId?: string | null; originalAssetId?: string | null; category?: { name: string; slug?: string } | null };

const ORDER = ['outer', 'top', 'dress', 'knit', 'bottom', 'jean', 'trouser', 'shoe', 'bag', 'access'];
const rank = (p: Piece) => {
  const c = `${p.category?.slug ?? ''} ${p.category?.name ?? ''}`.toLowerCase();
  const i = ORDER.findIndex((k) => c.includes(k));
  return i < 0 ? ORDER.length : i;
};

// Flat-lay slots as fractions of the board (x, y, w, h). Upper garments sit high and overlap a little,
// bottoms run down the lower half, like a stylist's flat lay.
const SLOTS: Record<number, [number, number, number, number][]> = {
  1: [[0.1, 0.08, 0.8, 0.84]],
  2: [[0.05, 0.05, 0.56, 0.48], [0.39, 0.47, 0.56, 0.48]],
  3: [[0.03, 0.04, 0.54, 0.46], [0.5, 0.08, 0.47, 0.4], [0.22, 0.5, 0.56, 0.46]],
  4: [[0.02, 0.03, 0.5, 0.44], [0.48, 0.05, 0.5, 0.42], [0.04, 0.5, 0.46, 0.48], [0.5, 0.52, 0.46, 0.46]],
};

const row = (n: number): [number, number, number, number][] => {
  const pad = 0.05, gap = 0.02, w = (1 - pad * 2 - gap * (n - 1)) / Math.max(1, n);
  return Array.from({ length: n }, (_, i) => [pad + i * (w + gap), i % 2 ? 0.12 : 0.07, w, i % 2 ? 0.78 : 0.84]);
};

/** A look as a flat lay: background-removed pieces arranged on a palette board. */
export function Collage({ pieces, width, seed, ratio = 1.25, bg }: { pieces: Piece[]; width: number; seed: string; ratio?: number; bg?: string }) {
  const t = useTheme();
  const h = width * ratio;
  const p = [...pieces].sort((a, b) => rank(a) - rank(b)).slice(0, 4);
  // Wide boards (iPad covers): pieces stand side by side in category order, gently staggered.
  const slots = ratio < 0.8 ? row(p.length) : SLOTS[Math.max(1, p.length)] ?? SLOTS[4];
  return (
    <View style={{ width, height: h, borderRadius: radius.l, backgroundColor: bg ?? tileFor(t, seed), overflow: 'hidden', borderCurve: 'continuous' }}>
      {p.map((x, i) => {
        const [sx, sy, sw, sh] = slots[i];
        return <AuthImage key={x.id} assetId={x.processedAssetId ?? x.originalAssetId} w={width > 420 ? 640 : 480} bg="transparent"
          style={{ position: 'absolute', left: sx * width, top: sy * h, width: sw * width, height: sh * h, borderRadius: 0 }} />;
      })}
    </View>
  );
}
