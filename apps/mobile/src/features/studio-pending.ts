import type { QueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { waitForJob } from '../core/services';

/**
 * Uploads of you that are being turned into a studio photo on the home PC (upload asset id -> state).
 * The capture screen starts it; the photo lists show it, so leaving the screen never hides that work is going on.
 */
type Entry = { state: 'making' } | { state: 'done'; studioId: string } | { state: 'failed' };
let map = new Map<string, Entry>();
const subs = new Set<() => void>();
const set = (id: string, e: Entry | undefined) => {
  map = new Map(map);
  if (e) map.set(id, e); else map.delete(id);
  subs.forEach((f) => f());
};

export const studioPending = {
  /** Poll the studio job for an upload; resolves with the studio photo id, or undefined when the upload is used as is. */
  async start(qc: QueryClient, uploadId: string, jobId: string): Promise<string | undefined> {
    set(uploadId, { state: 'making' });
    try {
      const j = await waitForJob(jobId, { intervalMs: 1500, deadlineMs: 240_000 });
      const id = j.status === 'SUCCEEDED' ? (j.result?.studioAssetId as string | null | undefined) ?? undefined : undefined;
      set(uploadId, id ? { state: 'done', studioId: id } : { state: 'failed' });
      return id;
    } catch {
      set(uploadId, { state: 'failed' });
      return undefined;
    } finally {
      await qc.invalidateQueries({ queryKey: ['bodyPhotos'] });
      setTimeout(() => set(uploadId, undefined), 4000);
    }
  },
  forget: (uploadId: string) => set(uploadId, undefined),
};

/** Upload ids still being made into a studio photo. */
export function useStudioMaking(): Set<string> {
  const m = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => map);
  return new Set([...m].filter(([, e]) => e.state === 'making').map(([id]) => id));
}
