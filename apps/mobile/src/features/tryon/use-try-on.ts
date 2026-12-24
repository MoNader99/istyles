import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { ai, newIdempotencyKey, waitForJob } from '../../core/services';
import type { TryOnRequest } from '../../core/types';
import { haptic } from '../../ui/kit';

/**
 * One try-on at a time: start it, follow it, keep the result. Shared by the fitting room and the outfit page.
 * A single idempotency key per user action means a double tap never renders (or charges) twice.
 */
export function useTryOn() {
  const qc = useQueryClient();
  const key = useRef(newIdempotencyKey());
  const [busy, setBusy] = useState(false);
  const [since, setSince] = useState(0);
  const [pieces, setPieces] = useState(0);
  const [result, setResult] = useState<TryOnRequest>();
  const [error, setError] = useState<unknown>();
  /** Pieces of the outfit the renderer left out of this try-on (it draws at most 6): said out loud, never silent. */
  const [notShown, setNotShown] = useState<string[]>([]);

  const run = async (personAssetId: string, garmentItemIds: string[], outfitId?: string) => {
    if (busy || !garmentItemIds.length) return;
    setBusy(true); setError(undefined); setResult(undefined); setNotShown([]); setSince(Date.now()); setPieces(garmentItemIds.length);
    try {
      const r = await ai.tryOn({ personAssetId, garmentItemIds, outfitId, idempotencyKey: key.current });
      setNotShown((r.notShown ?? []).map((x) => x.name));
      const j = await waitForJob(r.jobId, { intervalMs: 2000, deadlineMs: garmentItemIds.length > 1 ? 960_000 : 330_000 });
      key.current = newIdempotencyKey();
      if (j.status !== 'SUCCEEDED') throw new Error(j.error ?? 'The try-on could not finish. Try again.');
      setResult(await ai.getTryOn(r.requestId));
      haptic.success();
      void qc.invalidateQueries({ queryKey: ['tryons'] });
    } catch (e) { haptic.warn(); setError(e); } finally { setBusy(false); }
  };

  /** Fetch the try-on again (a picture change adds a result to it). */
  const refresh = async () => { if (result) setResult(await ai.getTryOn(result.id)); };

  return { run, refresh, busy, since, pieces, result, error, notShown, reset: () => { setResult(undefined); setError(undefined); setNotShown([]); } };
}
