import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { ai, outfits, profile, waitForJob, wardrobe } from '../../../core/services';
import type { Suggestion } from '../../../core/types';
import { Collage } from '../../../ui/collage';
import { Btn, Display, Err, H, Icon, IconBtn, ItemTile, Overline, Pressy, Screen, TextTabs, Txt, capWidth, gutterFor, haptic, useMeasuredWidth, ease, rise, type SymbolName } from '../../../ui/kit';
import { palette, space, useTheme } from '../../../ui/theme';

const OCCASIONS = ['Everyday', 'Work', 'Dinner', 'Date night', 'Weekend', 'Wedding', 'Travel'];
const season = () => ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'][new Date().getMonth()];
const greeting = () => { const h = new Date().getHours(); return h < 5 ? 'Hello' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };
const cap = (s?: string | null) => (s ? s[0].toUpperCase() + s.slice(1) : '');
const INK = '#1C1B17';
const enter = (d: number) => FadeInDown.delay(d).duration(420).easing(ease).withInitialValues(rise);

export default function Today() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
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
  const lookOfDay = looks.data?.find((o) => o.isFavorite) ?? looks.data?.[0];

  // Size classes from the width this screen really has (sidebar / Split View aware), not the window.
  const g = gutterFor(m.full);
  const cw = capWidth(m.full, 1180) - g * 2;
  const wide = cw >= 640;      // iPad
  const spread = cw >= 900;    // iPad landscape: cover text beside the look

  const styleMe = async () => {
    setBusy(true); setError(undefined); setRes(undefined); setSaved([]);
    try {
      const { jobId } = await ai.recommend({ occasion: occasion.toLowerCase(), season: season(), count: spread ? 8 : wide ? 6 : 5 });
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

  /* Masthead */
  const masthead = (
    <Animated.View entering={FadeIn.duration(500)} style={{ gap: wide ? 10 : 8, paddingTop: Platform.OS === 'android' ? insets.top + space.l : wide ? space.xl : space.l }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Overline>{date}</Overline>
        <IconBtn name="plus" label="Add piece" onPress={() => router.push('/add')} testID="today-add" />
      </View>
      <Display size={wide ? 56 : 42} lines={2}>{greeting()}{name ? `,${wide ? ' ' : '\n'}${name}.` : '.'}</Display>
    </Animated.View>
  );

  /* Cover: the look of the day */
  const openLook = () => lookOfDay && router.push({ pathname: '/outfit', params: { id: lookOfDay.id } });
  const meta = lookOfDay ? [cap(lookOfDay.occasion), `${lookOfDay.items.length} pieces`].filter(Boolean).join(' · ') : '';
  const pieces = lookOfDay?.items.map((x) => byId.get(x.wardrobeItemId) ?? x.item) ?? [];
  const coverH = spread ? Math.min(540, Math.max(420, cw * 0.46)) : wide ? cw * 0.62 : cw * 1.08;
  const lookW = cw * 0.62;

  const cover = lookOfDay ? (
    <Animated.View entering={enter(80)}>
      <Pressy onPress={openLook} accessibilityRole="button" accessibilityLabel={`Look of the day: ${lookOfDay.name}`} scaleTo={0.99}
        style={{ borderRadius: 28, backgroundColor: palette.honey, overflow: 'hidden', borderCurve: 'continuous' }}>
        {spread ? (
          <View style={{ flexDirection: 'row', height: coverH }}>
            <View style={{ width: cw - lookW, padding: 40, paddingRight: 8, justifyContent: 'space-between' }}>
              <Overline color="#7A6F58">Look of the day</Overline>
              <View style={{ gap: 12 }}>
                <Display size={46} lines={3} color={INK}>{lookOfDay.name}</Display>
                <Txt v="subhead" color="#6F6650">{meta}</Txt>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', marginTop: 14, paddingVertical: 13, paddingHorizontal: 22, borderRadius: 999, backgroundColor: INK }}>
                  <Txt v="subhead" color="#FFFFFF" style={{ fontWeight: '600' }}>Open look</Txt>
                  <Icon name="arrow.up.right" size={14} color="#FFFFFF" weight="medium" />
                </View>
              </View>
            </View>
            <Collage pieces={pieces} width={lookW} seed={lookOfDay.id} ratio={coverH / lookW} bg={palette.honey} />
          </View>
        ) : (
          <>
            <Collage pieces={pieces} width={cw} seed={lookOfDay.id} ratio={coverH / cw} bg={palette.honey} />
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: space.l, paddingHorizontal: wide ? 32 : 22, paddingBottom: wide ? 28 : 22, paddingTop: 4 }}>
              <View style={{ flex: 1, gap: 6 }}>
                <Overline color="#7A6F58">Look of the day</Overline>
                <Display size={wide ? 40 : 30} lines={2} color={INK}>{lookOfDay.name}</Display>
                <Txt v="footnote" color="#6F6650">{meta}</Txt>
              </View>
              <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: INK, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name="arrow.up.right" size={17} color="#FFFFFF" weight="medium" />
              </View>
            </View>
          </>
        )}
      </Pressy>
    </Animated.View>
  ) : (
    <Animated.View entering={enter(80)} style={{ backgroundColor: palette.honey, borderRadius: 28, padding: wide ? 44 : 28, gap: 12, minHeight: wide ? 360 : cw * 0.9, justifyContent: 'flex-end' }}>
      <Overline color="#7A6F58">Start here</Overline>
      <Display size={wide ? 46 : 32} color={INK}>Build your first look</Display>
      <Txt v="subhead" color="#6F6650">Add a few pieces, then let your stylist put them together.</Txt>
      <Btn title="Add a piece" icon="plus" onPress={() => router.push('/add')} style={{ alignSelf: 'flex-start', marginTop: 8, backgroundColor: INK }} />
    </Animated.View>
  );

  /* Quick actions */
  const ACTIONS: { title: string; sub: string; icon: SymbolName; bg: string; go: () => void }[] = [
    { title: 'Add a piece', sub: 'Photo or shop link', icon: 'plus', bg: palette.peach, go: () => router.push('/add') },
    { title: 'New outfit', sub: 'Put a look together', icon: 'square.stack', bg: '#E9EAD9', go: () => router.push('/outfit') },
    { title: 'Fitting room', sub: 'See it on you', icon: 'person.crop.rectangle', bg: palette.oat, go: () => router.navigate('/tryon') },
  ];
  const actW = (cw - space.m * 2) / 3;
  const actions = (
    <Animated.View entering={enter(140)} style={{ flexDirection: 'row', gap: space.m }}>
      {ACTIONS.map((a) => (
        <Pressy key={a.title} onPress={a.go} accessibilityRole="button" accessibilityLabel={a.title}
          style={{ width: actW, minHeight: wide ? 128 : 104, borderRadius: 22, backgroundColor: a.bg, padding: wide ? 20 : 14, justifyContent: 'space-between', borderCurve: 'continuous' }}>
          <View style={{ width: wide ? 40 : 34, height: wide ? 40 : 34, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.7)', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={a.icon} size={wide ? 18 : 16} color={INK} />
          </View>
          <View style={{ gap: 2, marginTop: 14 }}>
            <Txt v={wide ? 'headline' : 'subhead'} color={INK} style={{ fontWeight: '600' }} numberOfLines={1}>{a.title}</Txt>
            {wide && <Txt v="footnote" color="#6F6650" numberOfLines={1}>{a.sub}</Txt>}
          </View>
        </Pressy>
      ))}
    </Animated.View>
  );

  /* Stylist */
  const sugCols = spread ? 4 : wide ? 3 : 0;
  const sugW = sugCols ? (cw - space.l * (sugCols - 1)) / sugCols : 236;
  const suggestion = (s: Suggestion, i: number) => (
    <Animated.View key={i} entering={FadeInDown.delay(i * 60).duration(380).easing(ease).withInitialValues(rise)} style={{ width: sugW, gap: 10 }}>
      <Collage pieces={s.itemIds.map((id) => byId.get(id) ?? { id })} width={sugW} seed={s.itemIds.join()} ratio={1} />
      <Txt v="footnote" color={t.text2} numberOfLines={2}>{s.reason}</Txt>
      <Btn size="m" kind="secondary" icon={saved.includes(i) ? 'checkmark' : 'plus'} title={saved.includes(i) ? 'Saved' : 'Save look'} disabled={saved.includes(i)} onPress={() => save(s, i)} />
    </Animated.View>
  );
  const stylist = (
    <Animated.View entering={enter(200)} style={{ gap: wide ? space.xl : space.l }}>
      <View style={{ flexDirection: wide ? 'row' : 'column', alignItems: wide ? 'flex-end' : 'stretch', justifyContent: 'space-between', gap: space.l }}>
        <View style={{ gap: 4, flexShrink: 1 }}>
          <Overline>Your stylist · {season()}</Overline>
          <Display size={wide ? 36 : 28}>Dress me for…</Display>
        </View>
        {wide && <Btn title={busy ? 'Styling…' : 'Suggest looks'} icon="sparkles" onPress={styleMe} busy={busy} testID="style-me" style={{ minWidth: 220 }} />}
      </View>
      <TextTabs items={OCCASIONS.map((o) => ({ value: o, label: o }))} value={occasion} onChange={setOccasion} />
      {!wide && <Btn title={busy ? 'Styling…' : 'Suggest looks'} icon="sparkles" onPress={styleMe} busy={busy} testID="style-me" />}
      <Err error={error} />
      {res && (res.length === 0
        ? <Txt v="subhead" color={t.text2}>Your stylist needs a little more: add at least a top and a bottom, or a dress.</Txt>
        : <View style={{ gap: space.m }}>
          {sugCols
            ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.l, rowGap: space.xl }}>{res.map(suggestion)}</View>
            : <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -g, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: g, gap: space.l }}>{res.map(suggestion)}</ScrollView>}
          {!!engine && <Txt v="caption" color={t.text3}>Suggestions use colour and category rules ({engine}), not a trained model yet.</Txt>}
        </View>)}
    </Animated.View>
  );

  /* New in */
  const cols = spread ? 5 : 4;
  const tileW = wide ? Math.floor((cw - space.l * (cols - 1)) / cols) : 150;
  const newIn = all.length > 0 && (
    <Animated.View entering={enter(260)} style={{ gap: space.l }}>
      <H action="View closet" onAction={() => router.navigate('/closet')} size={wide ? 32 : 26}>New in</H>
      {wide
        ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.l, rowGap: space.xl }}>{all.slice(0, cols * 2).map((i, n) => <ItemTile key={i.id} item={i} width={tileW} index={n} onPress={() => router.push(`/closet/${i.id}`)} />)}</View>
        : <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -g }} contentContainerStyle={{ paddingHorizontal: g, gap: space.m }}>
          {all.slice(0, 10).map((i, n) => <ItemTile key={i.id} item={i} width={tileW} index={n} onPress={() => router.push(`/closet/${i.id}`)} />)}
        </ScrollView>}
    </Animated.View>
  );

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <Screen onLayout={m.onLayout} maxWidth={1180} style={{ gap: wide ? 56 : 40 }}>
        <View style={{ gap: wide ? 32 : space.xl }}>{masthead}{cover}</View>
        {actions}
        {stylist}
        {newIn}
      </Screen>
      {/* status-bar scrim: content fades out under the clock instead of colliding with it */}
      <LinearGradient pointerEvents="none" colors={[t.bg, t.bg + '00']} locations={[0.55, 1]} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 18 }} />
    </>
  );
}
