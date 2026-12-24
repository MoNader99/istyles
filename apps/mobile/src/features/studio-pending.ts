import type { QueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { profile, waitForJob } from '../core/services';
import { toast } from '../ui/toast';

/**
 * Uploads of you that are being turned into a studio photo on the home PC (upload asset id -> state).
 * The capture screen starts it and watches it; if you leave that screen, the photo lists show the work going on and
 * a message says when it is done, so nothing happens out of sight.
 */
type Entry = { state: 'making' } | { state: 'done'; studioId: string } | { state: 'failed' };
let map = new Map<string, Entry>();
const subs = new Set<() => void>();
/** Uploads whose progress is on screen right now (no message needed when they finish). */
const watching = new Set<string>();
/** Uploads the user threw away (Retake) while their studio photo was being made: its result is deleted too. */
const abandoned = new Set<string>();
const set = (id: string, e: Entry | undefined) => {
  map = new Map(map);
  if (e) map.set(id, e); else map.delete(id);
  subs.forEach((f) => f());
};

export const studioPending = {
  /** Poll the studio job for an upload; resolves with the studio photo id, or undefined when the upload is used as is. */
  async start(qc: QueryClient, uploadId: string, jobId: string): Promise<string | undefined> {
    set(uploadId, { state: 'making' });
    let id: string | undefined;
    try {
      const j = await waitForJob(jobId, { intervalMs: 1500, deadlineMs: 240_000 });
      id = j.status === 'SUCCEEDED' ? (j.result?.studioAssetId as string | null | undefined) ?? undefined : undefined;
      set(uploadId, id ? { state: 'done', studioId: id } : { state: 'failed' });
      return id;
    } catch {
      set(uploadId, { state: 'failed' });
      return undefined;
    } finally {
      if (abandoned.has(uploadId)) {
        abandoned.delete(uploadId);
        if (id) await profile.deleteAsset(id).catch(() => undefined);
        id = undefined;
      } else if (!watching.has(uploadId)) {
        if (id) toast.ok('Your studio photo is ready');
        else toast.error('A studio photo wasn’t possible. Your photo is used as it is.');
      }
      await qc.invalidateQueries({ queryKey: ['bodyPhotos'] });
      setTimeout(() => set(uploadId, undefined), 4000);
    }
  },
  /** The capture screen shows this upload's progress until the returned function is called. */
  watch(uploadId: string) { watching.add(uploadId); return () => { watching.delete(uploadId); }; },
  /** Retake: the upload was deleted; if its studio photo still arrives, delete that too, quietly. */
  abandon(uploadId: string) { if (map.get(uploadId)?.state === 'making') abandoned.add(uploadId); set(uploadId, undefined); },
  forget: (uploadId: string) => set(uploadId, undefined),
};

/** Upload ids still being made into a studio photo. */
export function useStudioMaking(): Set<string> {
  const m = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => map);
  return new Set([...m].filter(([, e]) => e.state === 'making').map(([id]) => id));
}
