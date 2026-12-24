import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError } from '../../core/api';
import { couple, wardrobe } from '../../core/services';
import type { CoupleLook, CoupleLooks, CoupleMode, CoupleStatus, PartnerSuggestion, Piece } from '../../core/types';
import { haptic } from '../../ui/kit';
import { toast } from '../../ui/toast';

export const COUPLE = ['couple'] as const;
export const SUGGESTIONS = ['couple', 'suggestions'] as const;
export const PARTNER_CLOSET = ['couple', 'closet'] as const;

/** The partner as the app names them: their first name, or "your partner" when they chose none. */
export const partnerName = (s?: CoupleStatus | null) => s?.partner?.name?.trim().split(/\s+/)[0] || 'your partner';
export const PartnerName = (s?: CoupleStatus | null) => { const n = partnerName(s); return n === 'your partner' ? 'Your partner' : n; };
/** 402 from the couple API: neither partner is premium. */
export const isPremiumError = (e: unknown) => e instanceof ApiError && e.status === 402;

/**
 * Couple dressing state for the screens: who is connected, whether Premium is on for the two of you, and what waits
 * for an answer. All server state; screens only render it.
 */
export function useCouple() {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: COUPLE, queryFn: couple.status });
  const s = status.data;
  const linked = !!s?.partner;
  const open = linked && !!s?.access;
  const suggestions = useQuery({ queryKey: SUGGESTIONS, queryFn: couple.suggestions, enabled: open, refetchInterval: open ? 20_000 : false });
  const received = suggestions.data?.received ?? [];
  const waiting = received.filter((x) => x.status === 'PENDING');
  const refresh = () => qc.invalidateQueries({ queryKey: COUPLE });
  return { status, s, linked, open, suggestions, received, waiting, sent: suggestions.data?.sent ?? [], refresh, name: partnerName(s), Name: PartnerName(s) };
}

/** A partner code as it is typed: letters and numbers only, upper case, grouped 4-4 (XXXX-XXXX). */
export const formatCode = (raw: string) => {
  const c = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
};
export const codeComplete = (raw: string) => raw.replace(/[^A-Za-z0-9]/g, '').length === 8;

/**
 * Connect with a partner's code, get a fresh code of my own, or disconnect. A 402 while connecting means neither of
 * us has Premium: the caller shows Premium instead of an error.
 */
export function useConnect() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<'link' | 'code' | 'unlink'>();
  const [error, setError] = useState<unknown>();
  const done = () => qc.invalidateQueries({ queryKey: COUPLE });
  const link = async (code: string): Promise<'ok' | 'premium' | 'error'> => {
    setBusy('link'); setError(undefined);
    try {
      await couple.link(code);
      haptic.success(); toast.ok('You’re connected');
      await Promise.all([done(), qc.invalidateQueries({ queryKey: ['plan'] })]);
      return 'ok';
    } catch (e) {
      haptic.warn();
      if (isPremiumError(e)) return 'premium';
      setError(e); return 'error';
    } finally { setBusy(undefined); }
  };
  const newCode = async () => {
    setBusy('code'); setError(undefined);
    try { await couple.newCode(); haptic.success(); toast.ok('New code made. The old one no longer works.'); await done(); }
    catch (e) { setError(e); } finally { setBusy(undefined); }
  };
  const unlink = async () => {
    setBusy('unlink'); setError(undefined);
    try { await couple.unlink(); haptic.success(); toast.ok('Disconnected'); qc.removeQueries({ queryKey: PARTNER_CLOSET }); await done(); }
    catch (e) { setError(e); toast.error('Could not disconnect. Try again.'); } finally { setBusy(undefined); }
  };
  return { busy, error, link, newCode, unlink };
}

/** The partner's closet (pieces only), ready ones first. */
export function usePartnerCloset(enabled: boolean) {
  return useQuery({ queryKey: PARTNER_CLOSET, queryFn: couple.closet, enabled });
}

/** Keep, pass on or take back a look. The lists refresh either way; failures say what happened. */
export function useAnswer() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<Record<string, 'accept' | 'decline' | 'withdraw'>>({});
  const act = async (s: PartnerSuggestion, what: 'accept' | 'decline' | 'withdraw', done?: (outfitId?: string) => void) => {
    setBusy((b) => ({ ...b, [s.id]: what }));
    try {
      if (what === 'accept') {
        const r = await couple.accept(s.id);
        haptic.success(); toast.ok('Added to your looks');
        await qc.invalidateQueries({ queryKey: ['outfits'] });
        done?.(r.outfitId);
      } else if (what === 'decline') {
        await couple.decline(s.id); haptic.tap();
        done?.();
      } else {
        await couple.withdraw(s.id); haptic.tap(); toast.ok('Look taken back');
        done?.();
      }
    } catch (e) {
      haptic.warn();
      toast.error(e instanceof Error ? e.message : 'That did not work. Try again.');
    } finally {
      setBusy(({ [s.id]: _, ...rest }) => rest);
      void qc.invalidateQueries({ queryKey: COUPLE });
    }
  };
  return { busy, accept: (s: PartnerSuggestion, done?: (id?: string) => void) => act(s, 'accept', done), decline: (s: PartnerSuggestion) => act(s, 'decline'), withdraw: (s: PartnerSuggestion) => act(s, 'withdraw') };
}

/** Send a look made from the partner's closet (with a name and a note, both optional). */
export function useSendLook() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const send = async (b: { itemIds: string[]; name?: string; note?: string }) => {
    setBusy(true); setError(undefined);
    try {
      await couple.suggest({ itemIds: b.itemIds, name: b.name?.trim() || undefined, note: b.note?.trim() || undefined });
      haptic.success(); toast.ok('Look sent');
      await qc.invalidateQueries({ queryKey: SUGGESTIONS });
      return true;
    } catch (e) { haptic.warn(); setError(e); return false; } finally { setBusy(false); }
  };
  return { send, busy, error };
}

const season = () => ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'][new Date().getMonth()] as 'winter';

/**
 * Looks for both: ask for matching or coordinated pairs from the two closets, then keep my half, send their half,
 * or both at once. Pieces are resolved from my closet and theirs so each pair can be shown side by side.
 */
export function useCoupleLooks(enabled: boolean) {
  const qc = useQueryClient();
  const mine = useQuery({ queryKey: ['items', 'all'], queryFn: () => wardrobe.list(), enabled });
  const theirs = usePartnerCloset(enabled);
  const [res, setRes] = useState<CoupleLooks>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [sent, setSent] = useState<Record<number, 'sending' | 'sent' | 'saved'>>({});
  const myById = new Map<string, Piece>((mine.data ?? []).map((i) => [i.id, i]));
  const theirById = new Map<string, Piece>((theirs.data ?? []).map((i) => [i.id, i]));

  const make = async (mode: CoupleMode, occasion?: string) => {
    setBusy(true); setError(undefined); setRes(undefined); setSent({});
    try {
      const r = await couple.looks({ mode, occasion: occasion?.toLowerCase(), season: season(), count: 4 });
      setRes(r); (r.looks.length ? haptic.success : haptic.warn)();
      void qc.invalidateQueries({ queryKey: PARTNER_CLOSET });
    } catch (e) { haptic.warn(); setError(e); } finally { setBusy(false); }
  };

  /** Send their half (asking them to wear it) and keep my half as one of my looks. */
  const send = async (i: number, look: CoupleLook, name: string, occasion?: string) => {
    setSent((x) => ({ ...x, [i]: 'sending' }));
    try {
      await couple.suggest({ itemIds: look.theirs, withItemIds: look.mine, saveMine: true, name, occasion: occasion?.toLowerCase(), note: look.reason });
      setSent((x) => ({ ...x, [i]: 'sent' })); haptic.success(); toast.ok('Sent, and your half is saved');
      await Promise.all([qc.invalidateQueries({ queryKey: ['outfits'] }), qc.invalidateQueries({ queryKey: SUGGESTIONS })]);
    } catch (e) {
      setSent(({ [i]: _, ...x }) => x); haptic.warn();
      toast.error(e instanceof Error ? e.message : 'Could not send this look. Try again.');
    }
  };

  return { res, busy, error, make, send, sent, myById, theirById, loadingPieces: mine.isLoading || theirs.isLoading };
}
