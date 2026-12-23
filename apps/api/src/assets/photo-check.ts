import { env } from '../config/env.js';

/** What the app shows after a capture. `available: false` = the checker is offline; the app falls back to tips only. */
export type PhotoCheck =
  | { available: true; usable: boolean; issues: string[]; advice: string[] }
  | { available: false; issues: []; advice: [] };

const OFFLINE: PhotoCheck = { available: false, issues: [], advice: [] };
const str = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string').slice(0, 12) : []);

/**
 * Asks the local AI service (loopback only, no GPU, ~2 s) whether a person photo will work well for try-on.
 * Advisory: rendering still works with a poor photo, so failures never block the user.
 */
export async function checkPersonPhoto(image: Buffer): Promise<PhotoCheck> {
  const fd = new FormData();
  fd.append('person', new Blob([new Uint8Array(image)]), 'person.jpg');
  try {
    const r = await fetch(`${env().LOCAL_AI_URL}/render/check-photo`, { method: 'POST', body: fd, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return OFFLINE;
    const j = (await r.json()) as { usable?: unknown; issues?: unknown; advice?: unknown };
    return { available: true, usable: j.usable !== false, issues: str(j.issues), advice: str(j.advice) };
  } catch {
    return OFFLINE;
  }
}

/** Same idea for a garment photo before it is added (local BiRefNet on this machine; the photo is not stored). */
export async function checkGarmentPhoto(image: Buffer): Promise<PhotoCheck> {
  const fd = new FormData();
  fd.append('image', new Blob([new Uint8Array(image)]), 'garment.jpg');
  try {
    const r = await fetch(`${env().LOCAL_AI_URL}/garment/check-photo`, { method: 'POST', body: fd, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) return OFFLINE;
    const j = (await r.json()) as { usable?: unknown; reasons?: unknown; retake_advice?: unknown };
    const advice = typeof j.retake_advice === 'string' ? [j.retake_advice] : str(j.retake_advice);
    return { available: true, usable: j.usable !== false, issues: str(j.reasons), advice };
  } catch {
    return OFFLINE;
  }
}
