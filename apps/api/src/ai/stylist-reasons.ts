import { env } from '../config/env.js';
import type { OutfitSuggestion } from './provider.js';

/** A wardrobe piece as the stylist sentence needs it. */
export interface StylistPiece { id: string; name: string; category?: string; colors?: string[]; formality?: string; warmth?: string }
export interface StylistContext { occasion?: string; season?: string; weather?: { tempC?: number; condition?: string } }
export interface WrittenSuggestion extends OutfitSuggestion {
  /** The explainable rule reason, kept when the sentence comes from the model. */
  ruleReason?: string;
  reasonSource: 'rules' | 'local-model' | 'ai';
  /** Which model chose the look and wrote the sentence, when it was the AI stylist. */
  model?: string;
}

export interface StylistPrefs { styles?: string[]; favoriteColors?: string[]; avoidColors?: string[] }
const PICK_TIMEOUT_MS = 6_000;

/**
 * Outfit picks from the AI stylist (POST /stylist/recommend: AI_RECOMMEND chain, text only, never photos).
 * Every pick is checked against the wardrobe here again; null on any failure so the caller keeps its rules.
 */
export async function aiRecommend(
  pieces: StylistPiece[], ctx: StylistContext, prefs: StylistPrefs, count: number, signal?: AbortSignal,
): Promise<WrittenSuggestion[] | null> {
  if (pieces.length < 2 || process.env.AI_STYLIST_PICKS === 'off') return null;
  const t = AbortSignal.timeout(PICK_TIMEOUT_MS);
  try {
    const r = await fetch(`${env().LOCAL_AI_URL}/stylist/recommend`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        items: pieces.slice(0, 200).map((p) => ({
          id: p.id, name: p.name.slice(0, 120), category: p.category?.slice(0, 30), colors: (p.colors ?? []).slice(0, 4),
          formality: p.formality?.slice(0, 20), warmth: p.warmth?.slice(0, 10),
        })),
        count, occasion: ctx.occasion?.slice(0, 60), season: ctx.season,
        weather: ctx.weather ? { temp_c: ctx.weather.tempC, condition: ctx.weather.condition?.slice(0, 40) } : undefined,
        styles: (prefs.styles ?? []).slice(0, 10), favoriteColors: (prefs.favoriteColors ?? []).slice(0, 10),
        avoidColors: (prefs.avoidColors ?? []).slice(0, 10),
      }),
      signal: signal ? AbortSignal.any([signal, t]) : t,
    });
    if (!r.ok) return null;
    const got = (await r.json()) as { outfits?: { itemIds?: unknown; reason?: unknown }[]; source?: unknown };
    const known = new Set(pieces.map((p) => p.id));
    const out = (got.outfits ?? []).flatMap((o, n): WrittenSuggestion[] => {
      const ids = Array.isArray(o.itemIds) ? [...new Set(o.itemIds.filter((x): x is string => typeof x === 'string'))] : [];
      if (ids.length < 2 || ids.some((id) => !known.has(id)) || typeof o.reason !== 'string' || !o.reason.trim()) return [];
      return [{ itemIds: ids, reason: o.reason.trim().slice(0, 240), score: 1 - n * 0.01, reasonSource: 'ai', model: typeof got.source === 'string' ? got.source.slice(0, 60) : undefined }];
    });
    return out.length ? out.slice(0, count) : null;
  } catch {
    if (signal?.aborted) throw signal.reason;
    return null;
  }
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
