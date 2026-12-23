import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { newIdempotencyKey, poses, waitForJob } from '../../core/services';
import type { PoseResult } from '../../core/types';
import { haptic } from '../../ui/kit';
import { toast } from '../../ui/toast';

export const WAITING = ['poseSuggestions'] as const;

/**
 * Pose suggestions for one photo: make them (a job on the home PC, ~70 s), then keep or discard each.
 * Suggestions live on the server until kept or discarded (a day at most), so leaving the screen loses nothing:
 * the waiting list is read from the server, the last run only adds labels and what could not be made.
 */
export function usePoses() {
  const qc = useQueryClient();
  const key = useRef(newIdempotencyKey());
  const waiting = useQuery({ queryKey: WAITING, queryFn: poses.waiting });
  const [busy, setBusy] = useState(false);
  const [since, setSince] = useState(0);
  const [last, setLast] = useState<PoseResult>();
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<Record<string, 'keep' | 'discard'>>({});
  const [error, setError] = useState<unknown>();

  const make = async (personAssetId: string) => {
    if (busy) return;
    setBusy(true); setError(undefined); setSince(Date.now());
    try {
      const r = await poses.start(personAssetId, key.current);
      const j = await waitForJob(r.jobId, { intervalMs: 2500, deadlineMs: 600_000 });
      key.current = newIdempotencyKey();
      if (j.status !== 'SUCCEEDED') throw new Error(j.error ?? 'The poses could not be made. Try again.');
      const res = j.result as PoseResult;
      setLast(res);
      setLabels((l) => ({ ...l, ...Object.fromEntries(res.suggestions.map((s) => [s.assetId, s.label])) }));
      await qc.invalidateQueries({ queryKey: WAITING });
      if (res.suggestions.length) haptic.success(); else haptic.warn();
    } catch (e) { haptic.warn(); setError(e); } finally { setBusy(false); }
  };

  const act = async (assetId: string, what: 'keep' | 'discard') => {
    setPending((p) => ({ ...p, [assetId]: what }));
    try {
      if (what === 'keep') {
        await poses.keep(assetId);
        haptic.success(); toast.ok('Added to your photos');
        await qc.invalidateQueries({ queryKey: ['bodyPhotos'] });
      } else {
        await poses.discard(assetId);
        haptic.tap();
      }
      await qc.invalidateQueries({ queryKey: WAITING });
    } catch (e) {
      toast.error(what === 'keep' ? 'Could not keep this pose. Try again.' : 'Could not discard this pose. Try again.');
      setError(e);
    } finally {
      setPending((p) => { const { [assetId]: _, ...rest } = p; return rest; });
    }
  };

  return { waiting, make, busy, since, last, labels, pending, error, keep: (id: string) => act(id, 'keep'), discard: (id: string) => act(id, 'discard') };
}
