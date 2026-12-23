import { Pressable, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import type { Piece } from '../core/types';
import { AuthImage, ease } from './kit';
import { radius, tileFor, useTheme } from './theme';

type Rect = { x: number; y: number; w: number; h: number; r?: number; z: number };
const slug = (p: Piece) => `${p.category?.slug ?? ''} ${p.category?.name ?? ''} ${p.name}`.toLowerCase();
const KNIT = /sweater|jumper|cardigan|knit|hoodie|sweatshirt|fleece|vest|gilet/;
const LEGS = /trouser|pant|jean|short|skirt|legging|jogger|chino/;
function kind(p: Piece): 'outer' | 'top' | 'full' | 'bottom' | 'shoes' | 'bag' | 'acc' {
  const s = slug(p);
  if (s.includes('outerwear') || /jacket|coat|blazer|parka|trench/.test(s)) return 'outer';
  if (s.includes('dress') || s.includes('modest') || /abaya|jumpsuit/.test(s)) return 'full';
  if (s.includes('bottom') || LEGS.test(s)) return 'bottom';
  if (s.includes('shoe') || /trainer|sneaker|boot|loafer|sandal|heel/.test(s)) return 'shoes';
  if (s.includes('bag')) return 'bag';
  if (s.includes('accessor') || /scarf|hat|cap|belt|watch|sunglass|jewel|tie/.test(s)) return 'acc';
  return 'top';
}

/**
 * Lays a look out the way it is worn, in units of the board width: tops high in the middle, a jacket hung to the
 * left of them, bottoms below, shoes at the feet, bags and accessories down the right. The board grows as tall as
 * the look needs, so pieces stay large and the page scrolls.
 */
export function boardLayout(pieces: Piece[]): { rects: Map<string, Rect>; height: number } {
  const by = { outer: [] as Piece[], top: [] as Piece[], full: [] as Piece[], bottom: [] as Piece[], shoes: [] as Piece[], bag: [] as Piece[], acc: [] as Piece[] };
  for (const p of pieces) by[kind(p)].push(p);
  by.top.sort((a, b) => Number(KNIT.test(slug(a))) - Number(KNIT.test(slug(b)))); // base layer first
  const cx = 0.5; // body column centre
  const rects = new Map<string, Rect>();
  let y = 0.04;

  if (by.full.length) {
    by.full.forEach((p, i) => rects.set(p.id, { x: cx - 0.3 + i * 0.06, y: y + i * 0.04, w: 0.6, h: 1.05, z: 2 + i }));
    y += 1.0;
  } else if (by.top.length) {
    by.top.forEach((p, i) => rects.set(p.id, { x: cx - 0.29 + i * 0.13, y: y + i * 0.05, w: 0.58 - i * 0.04, h: 0.58, z: 4 - i }));
    y += 0.56 + (by.top.length - 1) * 0.05;
  }
  // a jacket layers over the left of the torso, slightly turned
  by.outer.forEach((p, i) => rects.set(p.id, { x: 0.0 + i * 0.05, y: 0.1 + i * 0.06, w: 0.47, h: 0.64, r: -5 + i * 3, z: 6 + i }));
  if (by.bottom.length) {
    by.bottom.forEach((p, i) => rects.set(p.id, { x: cx - 0.26 + i * 0.1, y: y - 0.02 + i * 0.04, w: 0.52, h: 0.82, z: 1 }));
    y += 0.8 + (by.bottom.length - 1) * 0.04;
  }
  if (by.shoes.length) {
    by.shoes.forEach((p, i) => rects.set(p.id, { x: cx - 0.2 + i * 0.14, y: y - 0.02 + i * 0.03, w: 0.4, h: 0.3, z: 3 }));
    y += 0.3;
  }
  // bags and accessories run down the right side, alternating a little
  const side = [...by.acc, ...by.bag];
  const step = side.length ? Math.max(0.3, Math.min(0.42, (y - 0.1) / side.length)) : 0;
  side.forEach((p, i) => rects.set(p.id, { x: 0.71 - (i % 2) * 0.04, y: 0.12 + i * step, w: 0.28, h: 0.28, r: i % 2 ? -4 : 4, z: 8 }));
  const bottom = Math.max(y, ...[...rects.values()].map((r) => r.y + r.h));
  return { rects, height: bottom + 0.04 };
}

/** A look laid out on a board as it is worn. Tap a piece to open it. */
export function OutfitBoard({ pieces, width, seed, onPiece }: { pieces: Piece[]; width: number; seed: string; onPiece?: (p: Piece) => void }) {
  const t = useTheme();
  const { rects, height } = boardLayout(pieces);
  const order = [...pieces].sort((a, b) => (rects.get(a.id)?.z ?? 0) - (rects.get(b.id)?.z ?? 0));
  return (
    <View style={{ width, height: height * width, borderRadius: radius.xl, backgroundColor: tileFor(t, seed), borderCurve: 'continuous', overflow: 'hidden' }}>
      {order.map((p, i) => {
        const r = rects.get(p.id)!;
        return (
          <Animated.View key={p.id} entering={FadeInDown.delay(80 + i * 70).duration(480).easing(ease).withInitialValues({ opacity: 0, transform: [{ translateY: 14 }] })}
            style={{ position: 'absolute', left: r.x * width, top: r.y * width, width: r.w * width, height: r.h * width, zIndex: r.z, transform: [{ rotate: `${r.r ?? 0}deg` }] }}>
            <Pressable onPress={onPiece ? () => onPiece(p) : undefined} disabled={!onPiece} accessibilityRole="button" accessibilityLabel={p.name} style={{ flex: 1 }}>
              <AuthImage assetId={p.processedAssetId ?? p.originalAssetId} bg="transparent" style={{ flex: 1, borderRadius: 0 }} />
            </Pressable>
          </Animated.View>
        );
      })}
    </View>
  );
}
