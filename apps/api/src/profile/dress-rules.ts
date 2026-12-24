import type { PrismaService } from '../prisma/prisma.service.js';
import { env } from '../config/env.js';

export type BaseLayer = '' | 'boxers' | 'bra_briefs';
export interface DressRules { baseLayer: BaseLayer; hijab: boolean; child: boolean }
interface Hints { hijab?: boolean; baseLayer?: BaseLayer; child?: boolean; assetId?: string; at?: string }

/** The rules as the AI service reads them (services/ai modesty.Rules.parse). */
export const rulesJson = (r?: Partial<DressRules>) =>
  JSON.stringify({ base_layer: r?.baseLayer ?? '', hijab: r?.hijab ?? false, child: r?.child ?? false });

/**
 * The try-on dress rules (services/ai modesty.py): what the user confirmed in their profile, else what the local AI
 * suggested from their own photo. An unconfirmed hijab or child suggestion is applied (covering is the safe side).
 */
export async function dressRules(db: PrismaService, userId: string): Promise<DressRules> {
  const p = await db.profile.findUnique({ where: { userId }, select: { baseLayer: true, hijab: true, child: true, styleHints: true } });
  const h = (p?.styleHints ?? {}) as Hints;
  const base = (p?.baseLayer ?? h.baseLayer ?? '') as BaseLayer;
  return { baseLayer: base === 'boxers' || base === 'bra_briefs' ? base : '', hijab: p?.hijab ?? h.hijab ?? false,
    child: p?.child ?? h.child ?? false };
}

/**
 * After a try-on photo upload: the local AI suggests the rules from the photo (headscarf, base layer). Stored as a
 * suggestion only; the user confirms or changes it in the profile. Never fails the upload; local service only.
 */
export async function suggestDressRules(db: PrismaService, userId: string, photo: Buffer, assetId: string): Promise<void> {
  try {
    const fd = new FormData();
    fd.append('person', new Blob([new Uint8Array(photo)]), 'person.jpg');
    const r = await fetch(`${env().LOCAL_AI_URL}/render/style-hints`, { method: 'POST', body: fd, signal: AbortSignal.timeout(150_000) });
    if (!r.ok) return;
    const j = (await r.json()) as { available?: boolean; hijab?: boolean; base_layer?: string; child?: boolean };
    if (!j.available) return;
    const base: BaseLayer = j.base_layer === 'boxers' || j.base_layer === 'bra_briefs' ? j.base_layer : '';
    const styleHints = { hijab: !!j.hijab, baseLayer: base, child: !!j.child, assetId, at: new Date().toISOString() };
    await db.profile.upsert({ where: { userId }, create: { userId, styleHints }, update: { styleHints } });
  } catch {
    /* suggestions are best effort */
  }
}
