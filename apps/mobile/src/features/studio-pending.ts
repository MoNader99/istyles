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
/** How a studio job ended: the studio photo, or none (the upload is used); retake when the face didn't match, with why. */
export type StudioOutcome = { studioId?: string; retake?: boolean; reason?: string };

/** The retake tip shown under "We couldn’t get your face right", without saying that twice. */
export function faceTip(reason?: string): string {
  const rest = (reason ?? '').replace(/^we couldn['’]t get your face right[^:.]*[:.]\s*/i, '').trim();
  return rest ? (rest[0].toUpperCase() + rest.slice(1)).replace(/'/g, '’') : 'Take a new photo facing the camera, in good light, with nothing in front of your face.';
}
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
  /** Poll the studio job for an upload; resolves with the studio photo id, or none when the upload is used as is. */
  async start(qc: QueryClient, uploadId: string, jobId: string): Promise<StudioOutcome> {
    set(uploadId, { state: 'making' });
    let out: StudioOutcome = {};
    try {
      const j = await waitForJob(jobId, { intervalMs: 1500, deadlineMs: 240_000 });
      const r = j.status === 'SUCCEEDED' ? j.result : undefined;
      out = { studioId: (r?.studioAssetId as string | null | undefined) ?? undefined, retake: r?.retake === true,
              reason: typeof r?.reason === 'string' ? r.reason : undefined };
      set(uploadId, out.studioId ? { state: 'done', studioId: out.studioId } : { state: 'failed' });
      return out;
    } catch {
      set(uploadId, { state: 'failed' });
      return {};
    } finally {
      if (abandoned.has(uploadId)) {
        abandoned.delete(uploadId);
        if (out.studioId) await profile.deleteAsset(out.studioId).catch(() => undefined);
      } else if (!watching.has(uploadId)) {
        if (out.studioId) toast.ok('Your studio photo is ready');
        // a toast holds two lines: the short form of the tip (the capture screen shows it whole)
        else if (out.retake) toast.error('We couldn’t get your face right. Take a new photo in good light.');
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
