import type { Picked } from './services';

/** Hands a finished capture back to the screen that opened the capture flow (person: an uploaded asset; garment: a local photo). */
export type CaptureResult = { kind: 'person'; assetId: string } | { kind: 'garment'; picked: Picked };
type L = (r: CaptureResult) => void;
const listeners = new Set<L>();
export const captureResult = {
  emit: (r: CaptureResult) => listeners.forEach((l) => l(r)),
  on: (l: L) => { listeners.add(l); return () => { listeners.delete(l); }; },
};
