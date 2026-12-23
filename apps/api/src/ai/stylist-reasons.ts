import { env } from '../config/env.js';
import type { OutfitSuggestion } from './provider.js';

/** A wardrobe piece as the stylist sentence needs it. */
export interface StylistPiece { id: string; name: string; category?: string; colors?: string[]; formality?: string; warmth?: string }
export interface StylistContext { occasion?: string; season?: string; weather?: { tempC?: number; condition?: string } }
export interface WrittenSuggestion extends OutfitSuggestion {
  /** The explainable rule reason, kept when the sentence comes from the model. */
  ruleReason?: string;
  reasonSource: 'rules' | 'local-model';
}

const TIMEOUT_MS = 25_000;

/** formality / warmth from user-confirmed attributes first, then the AI labels. */
export function labelOf(attributes: unknown, aiLabels: unknown, key: 'formality' | 'warmth'): string | undefined {
  for (const src of [attributes, aiLabels]) {
    const v = src && typeof src === 'object' ? (src as Record<string, unknown>)[key] : undefined;
    if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 20);
  }
  return undefined;
}

/**
 * Rewrites each rule reason as one natural sentence from the local model on the home PC (POST /stylist/reasons).
 * The rules still choose the looks; on any failure, timeout or a PC that is offline the rule reasons stay.
 */
export async function writeReasons(
  suggestions: OutfitSuggestion[], pieces: StylistPiece[], ctx: StylistContext, signal?: AbortSignal,
): Promise<WrittenSuggestion[]> {
  const plain = suggestions.map((s): WrittenSuggestion => ({ ...s, reasonSource: 'rules' }));
  if (!suggestions.length || process.env.STYLIST_REASONS === 'off') return plain;
  const byId = new Map(pieces.map((p) => [p.id, p]));
  const looks = suggestions.slice(0, 10).map((s, n) => ({
    id: String(n),
    notes: s.reason.slice(0, 160),
    items: s.itemIds.map((id) => byId.get(id)).filter((p): p is StylistPiece => !!p).slice(0, 8).map((p) => ({
      name: p.name.slice(0, 120), category: p.category, colors: (p.colors ?? []).slice(0, 4), formality: p.formality, warmth: p.warmth,
    })),
  })).filter((l) => l.items.length);
  if (!looks.length) return plain;
  const url = `${env().LOCAL_AI_URL}/stylist/reasons`;
  const t = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        looks, occasion: ctx.occasion?.slice(0, 60), season: ctx.season,
        weather: ctx.weather ? { temp_c: ctx.weather.tempC, condition: ctx.weather.condition?.slice(0, 40) } : undefined,
      }),
      signal: signal ? AbortSignal.any([signal, t]) : t,
    });
    if (!r.ok) return plain;
    const got = ((await r.json()) as { reasons?: Record<string, unknown> }).reasons ?? {};
    return plain.map((s, n) => {
      const line = got[String(n)];
      return typeof line === 'string' && line.trim()
        ? { ...s, reason: line.trim().slice(0, 240), ruleReason: s.reason, reasonSource: 'local-model' }
        : s;
    });
  } catch {
    if (signal?.aborted) throw signal.reason;
    return plain;
  }
}
