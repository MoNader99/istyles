import { View } from 'react-native';
import type { Piece } from '../../core/types';
import { AuthImage, PersonImage } from '../../ui/kit';
import { STUDIO, radius } from '../../ui/theme';

/** Stable pseudo-random number in [0, 1) from a string, so a card always looks the same. */
const rnd = (s: string, k: number) => { let h = 2166136261 ^ k; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return ((h >>> 0) % 1000) / 1000; };

/**
 * A try-on picture with the pieces that made it pinned around it, like swatches on a stylist's board: alternating
 * sides, slightly turned, overlapping the edge of the photo. The photo stays the hero; the pieces explain it.
 */
export function ScatterLook({ id, imageId, pieces, width, ratio = 1.25 }: { id: string; imageId?: string | null; pieces: Piece[]; width: number; ratio?: number }) {
  const h = width * ratio;
  const shown = pieces.slice(0, 6);
  const card = width * (shown.length > 4 ? 0.22 : 0.26);
  const rows = Math.ceil(shown.length / 2);
  return (
    <View style={{ width, height: h, borderRadius: radius.l, backgroundColor: STUDIO, overflow: 'hidden', borderCurve: 'continuous' }}>
      <PersonImage assetId={imageId} w={width > 260 ? 480 : 320} style={{ position: 'absolute', left: width * 0.14, right: width * 0.14, top: 0, bottom: 0, borderRadius: 0 }} />
      {shown.map((p, i) => {
        const left = i % 2 === 0;
        const row = Math.floor(i / 2);
        const top = h * (0.06 + (rows > 1 ? (row / Math.max(1, rows - 1)) * 0.64 : 0.3)) + (left ? 0 : card * 0.35);
        const rot = (left ? -1 : 1) * (3 + rnd(id + p.id, i) * 6);
        return (
          <View key={p.id} style={{
            position: 'absolute', top, width: card, height: card, [left ? 'left' : 'right']: width * 0.03,
            borderRadius: 12, backgroundColor: '#FFFDF9', padding: card * 0.08, transform: [{ rotate: `${rot}deg` }],
            boxShadow: '0 6px 14px rgba(60,48,30,0.16)', borderCurve: 'continuous',
          }}>
            <AuthImage assetId={p.processedAssetId ?? p.originalAssetId} w={160} bg="transparent" style={{ flex: 1, borderRadius: 0 }} />
          </View>
        );
      })}
    </View>
  );
}
