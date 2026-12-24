import { decryptJson } from '../common/crypto.js';
import type { Prisma } from '../../generated/prisma/client.js';

const FIELDS = ['heightCm', 'weightKg', 'chestCm', 'waistCm', 'hipsCm', 'inseamCm', 'shoulderCm', 'armLengthCm', 'neckCm'] as const;

/**
 * The user's saved body measurements (decrypted), for the local AI prompts only, so the body is drawn at its real
 * size instead of guessed from loose clothes in a photo. Undefined when none are saved. Never logged.
 */
export async function currentMeasurements(db: Prisma.TransactionClient, userId: string): Promise<Record<string, number> | undefined> {
  const r = await db.bodyMeasurement.findFirst({ where: { userId, isCurrent: true }, orderBy: { createdAt: 'desc' } });
  if (!r) return undefined;
  const m = decryptJson<Record<string, unknown>>(r.payloadEnc);
  const out: Record<string, number> = {};
  for (const k of FIELDS) if (typeof m[k] === 'number' && (m[k] as number) > 0) out[k] = m[k] as number;
  return Object.keys(out).length ? out : undefined;
}
