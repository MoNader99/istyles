import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeInRight } from 'react-native-reanimated';
import { ai, outfits, profile, waitForJob, wardrobe } from '../../../core/services';
import type { Suggestion } from '../../../core/types';
import { Collage } from '../../../ui/collage';
import { Btn, Display, Err, H, Hairline, Icon, IconBtn, ItemTile, Overline, Pressy, Screen, TextTabs, Txt, capWidth, haptic, useMeasuredWidth, ease, rise } from '../../../ui/kit';
import { palette, space, useLayout, useTheme } from '../../../ui/theme';

const OCCASIONS = ['Everyday', 'Work', 'Dinner', 'Date night', 'Weekend', 'Wedding', 'Travel'];
const season = () => ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'][new Date().getMonth()];
const greeting = () => { const h = new Date().getHours(); return h < 5 ? 'Hello' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };


export default function Today() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const L = useLayout();
  const m = useMeasuredWidth();
  const me = useQuery({ queryKey: ['me'], queryFn: profile.me });
  const items = useQuery({ queryKey: ['items', 'all'], queryFn: () => wardrobe.list() });
  const looks = useQuery({ queryKey: ['outfits'], queryFn: outfits.list });
  const [occasion, setOccasion] = useState('Everyday');
  const [res, setRes] = useState<Suggestion[]>();
  const [engine, setEngine] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<number[]>([]);
  const [error, setError] = useState<unknown>();
  const all = items.data ?? [];
  const byId = new Map(all.map((i) => [i.id, i]));
  const name = me.data?.profile.displayName?.split(' ')[0];
  const date = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const favs = all.filter((i) => i.isFavorite).length;
  const lookOfDay = looks.data?.find((o) => o.isFavorite) ?? looks.data?.[0];

  const two = L.tablet && m.full >= 800;
  const cw = capWidth(m.full, two ? 1180 : undefined) - space.xl * 2;
  const colW = two ? (cw - space.xxl) / 2 : cw;

  const styleMe = async () => {
    setBusy(true); setError(undefined); setRes(undefined); setSaved([]);
    try {
      const { jobId } = await ai.recommend({ occasion: occasion.toLowerCase(), season: season(), count: 5 });
      const j = await waitForJob(jobId, { deadlineMs: 70_000 });
      if (j.status !== 'SUCCEEDED') throw new Error(j.error ?? 'The stylist could not finish. Try again.');
      setRes(j.result.suggestions); setEngine(j.result.engine); haptic.success();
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
    <Animated.View entering={FadeIn.duration(500)} style={{ gap: 8, paddingTop: Platform.OS === 'android' ? insets.top + space.l : space.l }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Overline>{date}</Overline>
        <IconBtn name="plus" label="Add piece" onPress={() => router.push('/add')} testID="today-add" />
      </View>
      <Display size={two ? 52 : 42}>{greeting()}{name ? `,\n${name}.` : '.'}</Display>
    </Animated.View>
  );

  const hero = lookOfDay ? (
    <Animated.View entering={FadeInDown.delay(80).duration(420).easing(ease).withInitialValues(rise)}>
      <Pressy onPress={() => router.push({ pathname: '/outfit', params: { id: lookOfDay.id } })} accessibilityRole="button" accessibilityLabel={`Look of the day: ${lookOfDay.name}`} scaleTo={0.985}>
        <Collage pieces={lookOfDay.items.map((x) => byId.get(x.wardrobeItemId) ?? x.item)} width={colW} seed={lookOfDay.id} ratio={two ? 1.1 : 1.18} bg={palette.honey} />
        <View style={{ position: 'absolute', top: colW * (two ? 1.1 : 1.18) - 60, right: 16, width: 44, height: 44, borderRadius: 22, backgroundColor: '#1C1B17', alignItems: 'center', justifyContent: 'center' }}><Icon name="arrow.up.right" size={16} color="#FFFFFF" weight="medium" /></View>
        <View style={{ gap: 4, paddingTop: space.l }}>
          <Overline>Look of the day</Overline>
          <Display size={34} lines={2}>{lookOfDay.name}</Display>
          <Txt v="footnote" color={t.text2}>{[lookOfDay.occasion && lookOfDay.occasion[0].toUpperCase() + lookOfDay.occasion.slice(1), `${lookOfDay.items.length} pieces`].filter(Boolean).join(' · ')}</Txt>
        </View>
      </Pressy>
    </Animated.View>
  ) : (
    <Animated.View entering={FadeInDown.delay(80).duration(420).easing(ease).withInitialValues(rise)} style={{ backgroundColor: palette.honey, borderRadius: 20, padding: 28, gap: 10, minHeight: colW * 0.8, justifyContent: 'flex-end' }}>
      <Overline color="#5E5848">Start here</Overline>
      <Display size={32} color="#1C1B17">Build your first look</Display>
      <Txt v="subhead" color="#5E5848">Add a few pieces, then let your stylist put them together.</Txt>
      <Btn title="Add a piece" icon="plus" onPress={() => router.push('/add')} style={{ alignSelf: 'flex-start', marginTop: 8, backgroundColor: '#1C1B17' }} />
    </Animated.View>
  );

  const stylist = (
    <Animated.View entering={FadeInDown.delay(140).duration(420).easing(ease).withInitialValues(rise)} style={{ gap: space.l }}>
      <View style={{ gap: 4 }}>
        <Overline>Your stylist · {season()}</Overline>
        <Display size={28}>Dress me for…</Display>
      </View>
      <TextTabs items={OCCASIONS.map((o) => ({ value: o, label: o }))} value={occasion} onChange={setOccasion} inset={!two} />
      <Btn title={busy ? 'Styling…' : 'Suggest looks'} icon="sparkles" onPress={styleMe} busy={busy} testID="style-me" />
      <Err error={error} />
      {res && (res.length === 0
        ? <Txt v="subhead" color={t.text2}>Your stylist needs a little more: add at least a top and a bottom, or a dress.</Txt>
        : <View style={{ gap: space.m }}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -space.xl }} contentContainerStyle={{ paddingHorizontal: space.xl, gap: space.l }}>
            {res.map((s, i) => (
              <Animated.View key={i} entering={FadeInRight.delay(i * 80).duration(420).easing(ease)} style={{ width: 230, gap: 10 }}>
                <Collage pieces={s.itemIds.map((id) => byId.get(id) ?? { id })} width={230} seed={s.itemIds.join()} />
                <Txt v="footnote" color={t.text2} numberOfLines={2}>{s.reason}</Txt>
                <Btn size="m" kind="secondary" icon={saved.includes(i) ? 'checkmark' : 'plus'} title={saved.includes(i) ? 'Saved' : 'Save look'} disabled={saved.includes(i)} onPress={() => save(s, i)} />
              </Animated.View>
            ))}
          </ScrollView>
          {!!engine && <Txt v="caption" color={t.text3}>Suggestions use colour and category rules ({engine}), not a trained model yet.</Txt>}
        </View>)}
    </Animated.View>
  );

  const tileW = two ? Math.floor((colW - space.m * 2) / 3) : 150;
  const newIn = all.length > 0 && (
    <Animated.View entering={FadeInDown.delay(260).duration(420).easing(ease).withInitialValues(rise)} style={{ gap: space.l }}>
      <H action="View closet" onAction={() => router.navigate('/closet')}>New in</H>
      {two
        ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.m, rowGap: space.xl }}>{all.slice(0, 6).map((i, n) => <ItemTile key={i.id} item={i} width={tileW} index={n} onPress={() => router.push(`/closet/${i.id}`)} />)}</View>
        : <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -space.xl }} contentContainerStyle={{ paddingHorizontal: space.xl, gap: space.m }}>
          {all.slice(0, 10).map((i, n) => <ItemTile key={i.id} item={i} width={tileW} index={n} onPress={() => router.push(`/closet/${i.id}`)} />)}
        </ScrollView>}
    </Animated.View>
  );

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      {two ? (
        <Screen onLayout={m.onLayout} maxWidth={1180}>
          {masthead}
          <View style={{ flexDirection: 'row', gap: space.xxl, alignItems: 'flex-start' }}>
            <View style={{ width: colW, gap: space.xxl }}>{hero}</View>
            <View style={{ width: colW, gap: 48 }}>{stylist}{newIn}</View>
          </View>
        </Screen>
      ) : (
        <Screen onLayout={m.onLayout} style={{ gap: 44 }}>
          {masthead}{hero}{stylist}{newIn}
        </Screen>
      )}
      {/* status-bar scrim: content fades out under the clock instead of colliding with it */}
      <LinearGradient pointerEvents="none" colors={[t.bg, t.bg + '00']} locations={[0.55, 1]} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 18 }} />
    </>
  );
}
