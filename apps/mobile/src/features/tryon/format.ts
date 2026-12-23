import type { TryOnEntry } from '../../core/types';

export const titleFor = (e: TryOnEntry) => e.outfitName ?? (e.pieces.length === 1 ? e.pieces[0].name : `${e.pieces.length} pieces`);
export const whenFor = (iso: string) => {
  const d = new Date(iso); const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days < 1 && new Date().getDate() === d.getDate()) return `Today, ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
  if (days < 2) return 'Yesterday';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(days > 300 ? { year: 'numeric' } : {}) });
};
