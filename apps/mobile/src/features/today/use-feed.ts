import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { ai, couple, outfits } from '../../core/services';
import type { FeedLook, FeedPair, FeedSection } from '../../core/types';
import { haptic } from '../../ui/kit';
import { toast } from '../../ui/toast';
import { SUGGESTIONS } from '../couple/use-couple';

export const FEED = ['today', 'feed'] as const;

/** What a saved feed look is called, by the section it came from. */
const NAMES: Record<string, { name: string; occasion?: string }> = {
  work: { name: 'Work look', occasion: 'work' }, weekend: { name: 'Weekend look', occasion: 'weekend' },
  dinner: { name: 'Dinner look', occasion: 'dinner' }, date: { name: 'Date night look', occasion: 'date night' },
  new: { name: 'With my new piece' }, unworn: { name: 'First wear' }, couple: { name: 'Matching look' },
};
const key = (l: FeedLook) => l.itemIds.join();

/** Today's ready-made looks; they hold all day (the server makes them per day), pull to refresh picks up new pieces. */
export function useTodayFeed() {
  return useQuery({ queryKey: FEED, queryFn: ai.feed, staleTime: 5 * 60_000 });
}

/** The Fitting room with these pieces chosen, to try on with your photo. n brings the same look back after another. */
export const tryOnLook = (l: FeedLook) =>
  router.navigate({ pathname: '/tryon', params: { items: l.itemIds.join(','), n: String(Date.now()) } });

/** Keep a feed look as one of my looks; a second tap opens it. */
export function useSaveLook() {
  const qc = useQueryClient();
  const [saved, setSaved] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string>();
  const isSaved = (l: FeedLook) => !!saved[key(l)];
  const save = async (section: FeedSection, l: FeedLook) => {
    const k = key(l);
    if (saved[k]) { router.push({ pathname: '/look/[id]', params: { id: saved[k] } }); return; }
    setBusy(k);
    try {
      const n = NAMES[section.id] ?? { name: section.title };
      const o = await outfits.create({ name: n.name, occasion: n.occasion, itemIds: l.itemIds });
      setSaved((x) => ({ ...x, [k]: o.id }));
      haptic.success(); toast.ok('Saved to your looks');
      await qc.invalidateQueries({ queryKey: ['outfits'] });
    } catch {
      haptic.warn(); toast.error('Couldn’t save the look. Try again.');
    } finally { setBusy(undefined); }
  };
  return { save, isSaved, busy: (l: FeedLook) => busy === key(l) };
}

/** Send a matching look: my partner gets their half to keep or pass; my half is saved as one of my looks. */
export function useSendMatch(partner: string) {
  const qc = useQueryClient();
  const [sent, setSent] = useState<Record<string, true>>({});
  const [busy, setBusy] = useState<string>();
  const k = (p: FeedPair) => `${key(p.mine)}|${key(p.theirs)}`;
  const send = async (p: FeedPair) => {
    if (sent[k(p)]) return;
    setBusy(k(p));
    try {
      await couple.suggest({ itemIds: p.theirs.itemIds, withItemIds: p.mine.itemIds, saveMine: true, name: 'Matching look', note: p.reason });
      setSent((x) => ({ ...x, [k(p)]: true }));
      haptic.success(); toast.ok(`Sent to ${partner}`);
      await Promise.all([qc.invalidateQueries({ queryKey: SUGGESTIONS }), qc.invalidateQueries({ queryKey: ['outfits'] })]);
    } catch {
      haptic.warn(); toast.error('Couldn’t send it. Try again.');
    } finally { setBusy(undefined); }
  };
  return { send, isSent: (p: FeedPair) => !!sent[k(p)], busy: (p: FeedPair) => busy === k(p) };
}
