import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { ai, outfits, profile, waitForJob, wardrobe } from '../../../core/services';
import type { Suggestion } from '../../../core/types';
import { Collage } from '../../../ui/collage';
import { Btn, Display, Err, Pressy, Screen, Skeleton, Spinner, TextTabs, Txt, capWidth, gutterFor, haptic, useMeasuredWidth, ease, rise } from '../../../ui/kit';
import { palette, radius, space, useTheme } from '../../../ui/theme';
import { ScatterLook } from '../../../features/tryon/scatter';
import { titleFor, whenFor } from '../../../features/tryon/format';

const OCCASIONS = ['Everyday', 'Work', 'Dinner', 'Date night', 'Weekend', 'Travel'];
const season = () => ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'][new Date().getMonth()];
const greeting = () => { const h = new Date().getHours(); return h < 5 ? 'Hello' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };
const cap = (s?: string | null) => (s ? s[0].toUpperCase() + s.slice(1) : '');
const INK = '#1C1B17';
const enter = (d: number) => FadeInDown.delay(d).duration(420).easing(ease).withInitialValues(rise);

/**
 * Today: one look for today (you wearing it, once you've tried it on), the stylist for a specific occasion,
 * and your latest try-ons. Adding and building live in their own tabs.
 */
export default function Today() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const m = useMeasuredWidth();
  const me = useQuery({ queryKey: ['me'], queryFn: profile.me });
  const items = useQuery({ queryKey: ['items', 'all'], queryFn: () => wardrobe.list() });
  const looks = useQuery({ queryKey: ['outfits'], queryFn: outfits.list });
  const today = useQuery({ queryKey: ['today'], queryFn: ai.today, refetchInterval: (q) => (q.state.data?.tryOn?.status === 'PENDING' ? 5000 : false) });
  const tryons = useQuery({ queryKey: ['tryons'], queryFn: ai.history, refetchInterval: today.data?.tryOn?.status === 'PENDING' ? 5000 : false });
  useFocusEffect(useCallback(() => { void today.refetch(); void tryons.refetch(); void looks.refetch(); }, [today.refetch, tryons.refetch, looks.refetch]));
  const [occasion, setOccasion] = useState('Everyday');
  const [res, setRes] = useState<Suggestion[]>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<number[]>([]);
  const [error, setError] = useState<unknown>();
  const byId = new Map((items.data ?? []).map((i) => [i.id, i]));
  const name = me.data?.profile.displayName?.split(' ')[0];
  const date = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const done = (tryons.data ?? []).filter((e) => e.results.length > 0);
  // the server picks today's look (and renders you in it ahead of time); fall back to the newest favourite offline
  const look = looks.data?.find((o) => o.id === today.data?.outfit?.id) ?? (today.isError ? looks.data?.find((o) => o.isFavorite) ?? looks.data?.[0] : undefined);
  const worn = look ? done.find((e) => e.id === today.data?.tryOn?.id) ?? done.find((e) => e.outfitId === look.id) : undefined;
  const dressing = !worn && today.data?.tryOn?.status === 'PENDING';

  const g = gutterFor(m.full);
  const cw = capWidth(m.full, 1180) - g * 2;
  const wide = cw >= 640;

  const styleMe = async () => {
    setBusy(true); setError(undefined); setRes(undefined); setSaved([]);
    try {
      const { jobId } = await ai.recommend({ occasion: occasion.toLowerCase(), season: season(), count: wide ? 6 : 4 });
      const j = await waitForJob(jobId, { deadlineMs: 70_000 });
      if (j.status !== 'SUCCEEDED') throw new Error(j.error ?? 'The stylist could not finish. Try again.');
      setRes(j.result.suggestions); haptic.success();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const save = async (s: Suggestion, i: number) => {
    try {
      await outfits.create({ name: `${occasion} look`, occasion: occasion.toLowerCase(), itemIds: s.itemIds });
      setSaved((x) => [...x, i]); haptic.success();
      await qc.invalidateQueries({ queryKey: ['outfits'] });
    } catch (e) { setError(e); }
  };

  const masthead = (
    <Animated.View testID="today-screen" entering={FadeIn.duration(450)} style={{ gap: 6, paddingTop: Platform.OS === 'android' ? insets.top + space.l : space.l }}>
      <Txt v="footnote" color={t.text2}>{date}</Txt>
      <Display size={wide ? 48 : 36} lines={2}>{greeting()}{name ? `, ${name}` : ''}.</Display>
    </Animated.View>
  );

  /* The look of the day */
  const heroW = wide ? Math.min(cw * 0.5, 520) : cw;
  const heroH = heroW * (wide ? 1.25 : 1.15);
  const hero = looks.isLoading || today.isLoading ? <Skeleton style={{ width: heroW, height: heroH, borderRadius: 28 }} /> : look ? (
    <Animated.View entering={enter(60)} style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? 40 : space.l, alignItems: wide ? 'center' : 'stretch' }}>
      <Pressy onPress={() => router.navigate(worn ? `/tryon/${worn.id}` : `/outfits/${look.id}`)} accessibilityRole="button" accessibilityLabel={`Today's look: ${look.name}`} scaleTo={0.99}>
        {worn
          ? <ScatterLook id={worn.id} imageId={worn.results[0].assetId} pieces={worn.pieces} width={heroW} ratio={heroH / heroW} />
          : <View>
            <Collage pieces={look.items.map((x) => byId.get(x.wardrobeItemId) ?? x.item)} width={heroW} seed={look.id} ratio={heroH / heroW} bg={palette.honey} />
            {dressing && <View style={{ position: 'absolute', left: 14, bottom: 14, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 999, backgroundColor: 'rgba(255,250,242,0.94)' }}>
              <Spinner size={13} color={INK} width={1.5} /><Txt v="footnote" color={INK}>Dressing you in it…</Txt>
            </View>}
          </View>}
      </Pressy>
      <View style={{ gap: space.s, flex: wide ? 1 : undefined }}>
        <Txt v="footnote" color={t.text2}>Today’s look</Txt>
        <Display size={wide ? 40 : 30} lines={2}>{look.name}</Display>
        <Txt v="subhead" color={t.text2}>{[cap(look.occasion), `${look.items.length} pieces`, worn ? 'you’ve tried it on' : dressing ? 'being tried on for you' : null].filter(Boolean).join(' · ')}</Txt>
        <View style={{ flexDirection: 'row', gap: space.s, marginTop: space.s }}>
          <Btn size="m" title={worn ? 'See it on you' : 'Try it on'} icon="sparkles" onPress={() => router.navigate(worn ? `/tryon/${worn.id}` : `/outfits/${look.id}`)} />
          <Btn size="m" kind="secondary" title="Open look" onPress={() => router.navigate(`/outfits/${look.id}`)} />
        </View>
      </View>
    </Animated.View>
  ) : (
    <Animated.View entering={enter(60)} style={{ backgroundColor: palette.honey, borderRadius: 28, padding: wide ? 40 : 26, gap: 10, minHeight: wide ? 300 : 260, justifyContent: 'flex-end', borderCurve: 'continuous' }}>
      <Display size={wide ? 40 : 30} color={INK}>Build your first look</Display>
      <Txt v="subhead" color="#6F6650">Add a few pieces, then let your stylist put them together below.</Txt>
      <Btn title="Add a piece" icon="plus" onPress={() => router.push('/add')} style={{ alignSelf: 'flex-start', marginTop: 8 }} />
    </Animated.View>
  );

  /* Stylist */
  const sugW = wide ? Math.floor((cw - space.l * 2) / 3) : 220;
  const suggestion = (s: Suggestion, i: number) => (
    <Animated.View key={i} entering={FadeInDown.delay(i * 60).duration(380).easing(ease).withInitialValues(rise)} style={{ width: sugW, gap: 10 }}>
      <Collage pieces={s.itemIds.map((id) => byId.get(id) ?? { id })} width={sugW} seed={s.itemIds.join()} ratio={1.05} />
      <Txt v="footnote" color={t.text2} numberOfLines={2}>{s.reason}</Txt>
      <Btn size="m" kind="secondary" icon={saved.includes(i) ? 'checkmark' : 'plus'} title={saved.includes(i) ? 'Saved to outfits' : 'Save look'} disabled={saved.includes(i)} onPress={() => save(s, i)} />
    </Animated.View>
  );
  const stylist = (
    <Animated.View entering={enter(140)} style={{ gap: space.l }}>
      <Display size={wide ? 32 : 26}>Dress me for…</Display>
      <TextTabs items={OCCASIONS.map((o) => ({ value: o, label: o }))} value={occasion} onChange={(o) => { setOccasion(o); setRes(undefined); }} />
      <Btn title={`Suggest ${occasion.toLowerCase()} looks`} busyTitle="Styling…" icon="sparkles" onPress={styleMe} busy={busy} testID="style-me" style={wide ? { alignSelf: 'flex-start', minWidth: 280 } : undefined} />
      <Err error={error} />
      {busy && <ScrollView horizontal scrollEnabled={false} style={{ marginHorizontal: wide ? 0 : -g, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: wide ? 0 : g, gap: space.l }}>
        {[0, 1, 2].map((i) => <Skeleton key={i} delay={0} style={{ width: sugW, height: sugW * 1.05, borderRadius: radius.l }} />)}
      </ScrollView>}
      {res && (res.length === 0
        ? <Txt v="subhead" color={t.text2}>Your stylist needs a little more: add at least a top and a bottom, or a dress.</Txt>
        : wide
          ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.l, rowGap: space.xl }}>{res.map(suggestion)}</View>
          : <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -g, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: g, gap: space.l }}>{res.map(suggestion)}</ScrollView>)}
    </Animated.View>
  );

  /* Latest try-ons */
  const recentW = wide ? Math.floor((cw - space.l * 3) / 4) : 150;
  const recent = done.length > 0 && (
    <Animated.View entering={enter(200)} style={{ gap: space.l }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <Display size={wide ? 32 : 26}>Your try-ons</Display>
        <Txt v="subhead" onPress={() => router.navigate('/tryon/history')} accessibilityRole="button" suppressHighlighting style={{ textDecorationLine: 'underline' }}>See all</Txt>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -g, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: g, gap: space.l }}>
        {done.slice(0, 8).map((e) => (
          <Pressy key={e.id} onPress={() => router.navigate(`/tryon/${e.id}`)} accessibilityRole="button" accessibilityLabel={titleFor(e)} style={{ width: recentW, gap: 8 }}>
            <ScatterLook id={e.id} imageId={e.results[0].assetId} pieces={e.pieces} width={recentW} ratio={1.3} />
            <View style={{ gap: 1 }}>
              <Txt v="footnote" numberOfLines={1} style={{ fontWeight: '600' }}>{titleFor(e)}</Txt>
              <Txt v="caption" color={t.text2}>{whenFor(e.createdAt)}</Txt>
            </View>
          </Pressy>
        ))}
      </ScrollView>
    </Animated.View>
  );

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <Screen onLayout={m.onLayout} maxWidth={1180} style={{ gap: wide ? 64 : 48 }}>
        <View style={{ gap: wide ? 32 : space.xl }}>{masthead}{hero}</View>
        {stylist}
        {recent}
        {!!items.data && items.data.length === 0 && <Txt v="footnote" color={t.text3} style={{ textAlign: 'center' }}>Tip: add pieces from the Closet tab.</Txt>}
      </Screen>
      <LinearGradient pointerEvents="none" colors={[t.bg, t.bg + '00']} locations={[0.55, 1]} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 18 }} />
    </>
  );
}
