import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { DEFAULT_SHAPE, normalizeShape, wornKind, type Base, type WornKind, type WornPiece } from '@istyles/mannequin';
import { mannequin, type MannequinShape } from '../../core/services';
import type { WardrobeItem } from '../../core/types';

/** A closet item or a look's piece (a look's pieces carry no AI labels). */
type Item = { id: string; name: string; category?: { slug: string } | null; aiLabels?: WardrobeItem['aiLabels']; processedAssetId?: string | null;
              originalAssetId?: string | null; frontAssetId?: string | null };

/** A closet piece the mannequin can wear: its kind, its picture, its front view when it has one and the AI's cut labels when there are some. */
export type Wearable = { id: string; kind: WornKind; assetId: string; frontId?: string; labels?: unknown };

/** The piece as the mannequin wears it, or null (bags, accessories, jumpsuits, a piece with no picture yet). */
export function wearable(i: Item): Wearable | null {
  const kind = wornKind({ category: i.category?.slug, name: i.name, type: i.aiLabels?.attributes?.type });
  const assetId = i.processedAssetId ?? i.originalAssetId;
  return kind && assetId ? { id: i.id, kind, assetId, frontId: i.frontAssetId ?? undefined, labels: i.aiLabels?.shape ?? undefined } : null;
}

/** The body a new mannequin starts as, before any slider moves. */
export const startShape = (base: Base): MannequinShape => ({ ...DEFAULT_SHAPE[base], preset: base === 'feminine' ? 'f-average' : 'm-average' });

/** The user's mannequin: their saved body, or null until they pick one. Saving shows at once and stores in the background. */
export function useMannequinShape() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['mannequin'], queryFn: mannequin.shape, staleTime: Infinity });
  const save = useMutation({
    mutationFn: (s: MannequinShape) => mannequin.setShape(s),
    onMutate: (s) => { qc.setQueryData(['mannequin'], { shape: s }); },
  });
  const raw = q.data?.shape;
  const shape = useMemo<MannequinShape | null>(() => (raw ? { ...normalizeShape(raw), preset: raw.preset } : null), [raw]);
  return { shape, loading: q.isLoading, error: q.error, save: save.mutate, saveError: save.error };
}

/**
 * The worn pieces with their pictures and measurements, ready for the viewer. Each one loads once a session. A piece with
 * a front view wears it (its cut-out is then only the fallback, so it may fail); one without wears its cut-out.
 */
export function useDressed(worn: Wearable[]) {
  const qs = useQueries({
    queries: worn.map((w) => ({
      queryKey: ['mannequin-piece', w.assetId, w.frontId ?? '', w.kind],
      queryFn: async () => {
        const [front, image, fit] = await Promise.all([
          w.frontId ? mannequin.front(w.frontId).catch(() => undefined) : undefined,
          w.frontId ? mannequin.cutout(w.assetId).catch(() => undefined) : mannequin.cutout(w.assetId),
          mannequin.fit(w.assetId, w.kind).catch((e: unknown) => { if (!w.frontId) throw e; return undefined; }),
        ]);
        const shown = front ?? image;
        if (!shown) throw new Error('This piece has no picture to wear');
        return { image: image ?? shown, front, fit };
      },
      staleTime: Infinity,
      gcTime: 30 * 60_000,
      retry: 1,
    })),
  });
  const key = worn.map((w, i) => `${w.id}:${w.kind}:${qs[i]?.data ? 1 : 0}`).join('|');
  const pieces = useMemo<WornPiece[]>(
    () => worn.flatMap((w, i) => {
      const d = qs[i]?.data;
      return d ? [{ id: w.id, kind: w.kind, image: d.image, front: d.front, fit: d.fit, labels: w.labels }] : [];
    }),
    // the pieces change only when one is put on, taken off or finishes loading
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );
  return { pieces, dressing: qs.some((q) => q.isFetching && !q.data), failed: qs.some((q) => q.isError) };
}
