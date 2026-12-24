import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { ai, outfits, profile, waitForJob, wardrobe } from '../../../core/services';
import type { Suggestion } from '../../../core/types';
import { Collage } from '../../../ui/collage';
import { Avatar, Btn, Chip, ChipRow, Display, Err, H, Icon, Masthead, Pressy, Screen, Skeleton, Spinner, Txt, capWidth, enter, ease, gutterFor, haptic, rise, useMeasuredWidth } from '../../../ui/kit';
import { palette, space, useTheme } from '../../../ui/theme';
import { toast } from '../../../ui/toast';
import { ScatterLook } from '../../../features/tryon/scatter';
import { ProfileButton } from '../../../features/profile-button';
import { useCouple } from '../../../features/couple/use-couple';

const OCCASIONS = ['Everyday', 'Work', 'Dinner', 'Date night', 'Weekend', 'Travel'];
const season = () => ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'][new Date().getMonth()];
const greeting = () => { const h = new Date().getHours(); return h < 5 ? 'Hello' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };
const cap = (s?: string | null) => (s ? s[0].toUpperCase() + s.slice(1) : '');
const INK = '#17160F';

/**
 * Today: the look of the day (you wearing it, once it has been tried on), what your partner sent you, and the
 * stylist for a particular occasion. Everything else lives in its own tab.
 */
export default function Today() {
  const t = useTheme();
  const qc = useQueryClient();
  const m = useMeasuredWidth();
  const me = useQuery({ queryKey: ['me'], queryFn: profile.me });
  const items = useQuery({ queryKey: ['items', 'all'], queryFn: () => wardrobe.list() });
  const looks = useQuery({ queryKey: ['outfits'], queryFn: outfits.list });
  const today = useQuery({ queryKey: ['today'], queryFn: ai.today, refetchInterval: (q) => (q.state.data?.tryOn?.status === 'PENDING' ? 5000 : false) });
  const tryons = useQuery({ queryKey: ['tryons'], queryFn: ai.history, refetchInterval: today.data?.tryOn?.status === 'PENDING' ? 5000 : false });
  const cp = useCouple();
  const { refetch: r1 } = today; const { refetch: r2 } = tryons; const { refetch: r3 } = looks;
  useFocusEffect(useCallback(() => { void r1(); void r2(); void r3(); }, [r1, r2, r3]));
  const [occasion, setOccasion] = useState('Everyday');
  const [res, setRes] = useState<Suggestion[]>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<Record<number, string>>({});
  const [error, setError] = useState<unknown>();
  const byId = new Map((items.data ?? []).map((i) => [i.id, i]));
  const name = me.data?.profile.displayName?.split(' ')[0];
  const date = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const done = (tryons.data ?? []).filter((e) => e.results.length > 0);
  // the server picks today's look (and renders you in it ahead of time); fall back to the newest favourite offline
  const look = looks.data?.find((o) => o.id === today.data?.outfit?.id) ?? (today.isError ? looks.data?.find((o) => o.isFavorite) ?? looks.data?.[0] : undefined);
  const worn = look ? done.find((e) => e.id === today.data?.tryOn?.id) ?? done.find((e) => e.outfitId === look.id) : undefined;
  const dressing = !worn && today.data?.tryOn?.status === 'PENDING';
  const empty = !!items.data && items.data.length === 0;

  const g = gutterFor(m.full);
  const cw = capWidth(m.full, 1180) - g * 2;
  const wide = cw >= 640;

  const styleMe = async () => {
    setBusy(true); setError(undefined); setRes(undefined); setSaved({});
    try {
      const { jobId } = await ai.recommend({ occasion: occasion.toLowerCase(), season: season(), count: wide ? 6 : 4 });
      const j = await waitForJob(jobId, { deadlineMs: 70_000 });
      if (j.status !== 'SUCCEEDED') throw new Error(j.error ?? 'The stylist could not finish. Try again.');
      setRes(j.result.suggestions); haptic.success();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const save = async (s: Suggestion, i: number) => {
    try {
      const o = await outfits.create({ name: `${occasion} look`, occasion: occasion.toLowerCase(), itemIds: s.itemIds });
      setSaved((x) => ({ ...x, [i]: o.id })); haptic.success(); toast.ok('Saved to your looks');
      await qc.invalidateQueries({ queryKey: ['outfits'] });
    } catch (e) { setError(e); }
  };

  /* The look of the day */
  const heroW = wide ? Math.min(cw * 0.5, 520) : cw;
  const heroH = heroW * (wide ? 1.25 : 1.18);
  const openLook = (tryIt?: boolean) => look && router.push({ pathname: '/look/[id]', params: { id: look.id, ...(tryIt ? { try: '1' } : {}) } });
  const hero = looks.isLoading || today.isLoading ? <Skeleton style={{ width: heroW, height: heroH, borderRadius: 28 }} /> : look ? (
    <Animated.View entering={enter(60)} style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? 40 : space.l, alignItems: wide ? 'center' : 'stretch' }}>
      <Pressy onPress={() => openLook()} accessibilityRole="button" accessibilityLabel={`Today's look: ${look.name}`} scaleTo={0.99} testID="today-look">
        {worn
          ? <ScatterLook id={worn.id} imageId={worn.results.at(-1)!.assetId} pieces={worn.pieces} width={heroW} ratio={heroH / heroW} />
          : <View>
            <Collage pieces={look.items.map((x) => byId.get(x.wardrobeItemId) ?? x.item)} width={heroW} seed={look.id} ratio={heroH / heroW} bg={palette.champagneSoft} />
            {dressing && <View style={{ position: 'absolute', left: 14, bottom: 14, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 999, backgroundColor: 'rgba(255,252,246,0.94)' }}>
              <Spinner size={13} color={INK} width={1.5} /><Txt v="footnote" color={INK}>Dressing you in it…</Txt>
            </View>}
          </View>}
      </Pressy>
      <View style={{ gap: space.s, flex: wide ? 1 : undefined }}>
        <Txt v="footnote" color={t.text2}>Today’s look</Txt>
        <Display size={wide ? 42 : 32} lines={2}>{look.name}</Display>
        <Txt v="subhead" color={t.text2}>{[cap(look.occasion), `${look.items.length} pieces`].filter(Boolean).join(' · ')}</Txt>
        <View style={{ flexDirection: 'row', gap: space.s, marginTop: space.s }}>
          <Btn size="m" title={worn ? 'See it on you' : 'Try it on'} icon="sparkles" testID="today-try" onPress={() => openLook(!worn)} />
        </View>
      </View>
    </Animated.View>
  ) : (
    <Animated.View entering={enter(60)} style={{ backgroundColor: t.brand, borderRadius: 28, padding: wide ? 40 : 28, gap: 12, minHeight: wide ? 320 : 280, justifyContent: 'flex-end', borderCurve: 'continuous', overflow: 'hidden' }}>
      <Icon name="hanger" size={30} color="#F3EBDD" weight="light" />
      <Display size={wide ? 44 : 34} color="#F3EBDD">{empty ? 'Start your closet' : 'Your first look'}</Display>
      <Txt v="subhead" color="rgba(243,235,221,0.78)">{empty ? 'Add a few pieces. We’ll put them together for you.' : 'Ask the stylist below, or build one in your closet.'}</Txt>
      {empty && <Btn kind="light" title="Add a piece" icon="plus" onPress={() => router.push('/add')} style={{ alignSelf: 'flex-start', marginTop: 8 }} testID="today-add" />}
    </Animated.View>
  );

  /* Waiting from your partner */
  const fromPartner = cp.open && cp.waiting.length > 0 && (
    <Animated.View entering={enter(100)}>
      <Pressy testID="today-partner" onPress={() => router.navigate('/couple')} accessibilityRole="button" accessibilityLabel={`${cp.Name} sent you ${cp.waiting.length} looks`}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, paddingRight: 18, borderRadius: 22, backgroundColor: t.goldSoft, borderCurve: 'continuous' }}>
        <Avatar name={cp.s?.partner?.name ?? 'Partner'} size={44} />
        <View style={{ flex: 1, gap: 2 }}>
          <Txt v="headline">{cp.Name} styled {cp.waiting.length === 1 ? 'a look' : `${cp.waiting.length} looks`} for you</Txt>
          <Txt v="footnote" color={t.text2} numberOfLines={1}>{cp.waiting[0].note ? `“${cp.waiting[0].note}”` : 'Keep it or pass'}</Txt>
        </View>
        <Icon name="chevron.right" size={13} color={t.text2} weight="semibold" />
      </Pressy>
    </Animated.View>
  );

  /* Stylist */
  const sugW = wide ? Math.floor((cw - space.l * 2) / 3) : 224;
  const suggestion = (s: Suggestion, i: number) => (
    <Animated.View key={i} entering={FadeInDown.delay(i * 60).duration(380).easing(ease).withInitialValues(rise)} style={{ width: sugW, gap: 10 }}>
      <Collage pieces={s.itemIds.map((id) => byId.get(id) ?? { id })} width={sugW} seed={s.itemIds.join()} ratio={1.08} />
      <Txt v="footnote" color={t.text2} numberOfLines={2}>{s.reason}</Txt>
      {saved[i]
        ? <Btn size="m" kind="secondary" icon="checkmark" title="Saved · Open" onPress={() => router.push({ pathname: '/look/[id]', params: { id: saved[i] } })} />
        : <Btn size="m" kind="secondary" icon="plus" title="Save look" testID={`today-save-${i}`} onPress={() => save(s, i)} />}
    </Animated.View>
  );
  const stylist = !empty && (
    <Animated.View entering={enter(140)} style={{ gap: space.l }}>
      <H size={wide ? 34 : 28}>Dress me for…</H>
      <ChipRow inset={!wide}>{OCCASIONS.map((o) => <Chip key={o} label={o} on={occasion === o} onPress={() => { setOccasion(o); setRes(undefined); }} />)}</ChipRow>
      <Btn title="Style me" busyTitle="Styling…" icon="sparkles" onPress={styleMe} busy={busy} testID="style-me" style={wide ? { alignSelf: 'flex-start', minWidth: 260 } : undefined} />
      <Err error={error} />
      {busy && <ScrollView horizontal scrollEnabled={false} style={{ marginHorizontal: wide ? 0 : -g, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: wide ? 0 : g, gap: space.l }}>
        {[0, 1, 2].map((i) => <Skeleton key={i} delay={0} style={{ width: sugW, height: sugW * 1.08, borderRadius: 20 }} />)}
      </ScrollView>}
      {res && (res.length === 0
        ? <Txt v="subhead" color={t.text2}>Add at least a top and a bottom, or a dress, and ask again.</Txt>
        : wide
          ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.l, rowGap: space.xl }}>{res.map(suggestion)}</View>
          : <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -g, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: g, gap: space.l }}>{res.map(suggestion)}</ScrollView>)}
    </Animated.View>
  );

  return (
    <Screen scrim onLayout={m.onLayout} maxWidth={1180} style={{ gap: wide ? 56 : 40 }}>
      <View style={{ gap: wide ? 32 : space.xl }}>
        <Masthead testID="today-screen" kicker={date} title={`${greeting()}${name ? `, ${name}` : ''}.`} right={<ProfileButton />} />
        {hero}
      </View>
      {fromPartner}
      {stylist}
    </Screen>
  );
}
