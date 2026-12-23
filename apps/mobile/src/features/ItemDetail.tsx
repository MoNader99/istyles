import type React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { wardrobe } from '../core/services';
import { AuthImage, Banner, Btn, Chip, ChipRow, Display, Err, Field, Hairline, Icon, IconBtn, Overline, Screen, Skeleton, TextTabs, Txt, capWidth, haptic, useMeasuredWidth, usePullRefresh, ease, rise } from '../ui/kit';
import { radius, space, tileFor, useTheme } from '../ui/theme';

const SWATCH: Record<string, string> = {
  black: '#1F1F1F', white: '#FAFAFA', cream: '#F1E8D6', ivory: '#F6F0DF', beige: '#D9C7A7', tan: '#C49A6C', brown: '#6E4B33', camel: '#B98A55',
  grey: '#8D8D8D', gray: '#8D8D8D', navy: '#22314F', blue: '#3D63A8', 'light blue': '#9BB8DB', denim: '#4A6A98', green: '#4E7A4A', olive: '#6F6D3A',
  sage: '#818263', khaki: '#B5A57A', red: '#B3322C', burgundy: '#5A1F27', maroon: '#5E1E22', pink: '#E3A5B5', purple: '#6A4B8A', yellow: '#E8C547',
  orange: '#D9792B', gold: '#C9A24A', silver: '#BFC3C7',
};

/** Item detail. Pushed full-screen on phones; embedded as the right pane of the closet split view on tablets. */
export function ItemDetailView({ id, embedded, paneWidth, onDeleted }: { id: string; embedded?: boolean; paneWidth?: number; onDeleted?: () => void }) {
  const t = useTheme();
  const qc = useQueryClient();
  const m = useMeasuredWidth();
  const pull = usePullRefresh();
  const item = useQuery({ queryKey: ['item', id], queryFn: () => wardrobe.get(id), refetchInterval: (q) => (q.state.data?.status === 'PROCESSING' ? 1500 : false) });
  const cats = useQuery({ queryKey: ['categories'], queryFn: wardrobe.categories });
  const [name, setName] = useState('');
  const [colors, setColors] = useState('');
  const [cat, setCat] = useState<string | null>(null);
  const [view, setView] = useState<'catalog' | 'original'>('catalog');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const d = item.data;
  useEffect(() => {
    if (!d) return;
    setName(d.name); setColors(d.colors.join(', ')); setCat(d.category?.slug ?? null);
  }, [d]);
  const dirty = !!d && (name !== d.name || colors !== d.colors.join(', ') || cat !== (d.category?.slug ?? null));
  const refresh = () => qc.invalidateQueries();
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(undefined);
    try { await fn(); await refresh(); haptic.success(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const confirmDelete = () => Alert.alert('Delete this piece?', 'The piece and its photos are removed from your closet. This cannot be undone.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => run(async () => { await wardrobe.remove(id); if (onDeleted) onDeleted(); else router.back(); }) },
  ]);
  const pad = embedded ? space.l : space.xl;
  const heroW = (paneWidth ?? capWidth(m.full)) - pad * 2;
  const heroH = Math.min(heroW * 1.2, 600);

  const heart = d ? <IconBtn name={d.isFavorite ? 'heart.fill' : 'heart'} label={d.isFavorite ? 'Remove from favourites' : 'Add to favourites'} color={d.isFavorite ? t.accentText : t.tint}
    onPress={() => { haptic.select(); void wardrobe.favorite(id, !d.isFavorite).then(refresh); }} /> : null;
  const wrap = (children: React.ReactNode) => embedded
    ? <ScrollView refreshControl={pull} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: pad, gap: space.xl, paddingBottom: 48 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>{heart}</View>{children}</ScrollView>
    : <Screen onLayout={m.onLayout}>{children}</Screen>;
  return (
    <>
      {!embedded && <Stack.Screen options={{ title: '', headerLargeTitle: false, headerRight: () => heart }} />}
      {wrap(<>
        {!d ? <><Skeleton style={{ height: heroH, borderRadius: radius.l }} /><Err error={item.error} /></> : <>
          <Animated.View entering={FadeIn.duration(300)} style={{ gap: space.m }}>
            <AuthImage key={view} assetId={view === 'catalog' ? d.processedAssetId ?? d.originalAssetId : d.originalAssetId} bg={tileFor(t, d.id)}
              style={{ width: heroW, height: heroH, borderRadius: radius.l }} fit={view === 'original' ? 'cover' : 'contain'} inset={view === 'catalog' ? heroW * 0.08 : 0} />
            {d.processedAssetId && d.originalAssetId && <View style={{ alignSelf: 'center' }}>
              <TextTabs inset={false} value={view} onChange={setView} items={[{ value: 'catalog', label: 'Catalogue' }, { value: 'original', label: 'Your photo' }]} />
            </View>}
            {d.status === 'READY' && d.processedAssetId && view === 'catalog' && (
              <Btn kind="secondary" size="m" icon="wand.and.stars" title="Change this picture" style={{ alignSelf: 'center' }} testID="item-change"
                onPress={() => { haptic.select(); router.push({ pathname: '/change', params: { kind: 'item', id: d.id, assetId: d.processedAssetId! } }); }} />)}
          </Animated.View>
          {d.status === 'FAILED' && (
            <Animated.View entering={FadeInDown.duration(380).easing(ease).withInitialValues(rise)}
              style={{ gap: space.m, padding: space.l, borderRadius: radius.m, backgroundColor: t.cardAlt, borderCurve: 'continuous' }}>
              <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
                <Icon name="exclamationmark.triangle" size={17} color={t.warn} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt v="headline">We couldn’t make the product photo</Txt>
                  <Txt v="footnote" color={t.text2}>The home PC was busy or offline. Your photo is kept; you can try again now or leave it as it is.</Txt>
                </View>
              </View>
              <View style={{ flexDirection: 'row', gap: space.s }}>
                <Btn kind="secondary" size="m" title="Leave it" onPress={() => { haptic.select(); if (embedded) return; router.back(); }} style={{ flex: 1 }} testID="item-retry-no" />
                <Btn size="m" icon="arrow.clockwise" title="Try again" busy={busy} busyTitle="Starting…" testID="item-retry"
                  onPress={() => run(async () => { await wardrobe.retry(id); })} style={{ flex: 1.3 }} />
              </View>
            </Animated.View>)}
          {d.status === 'PROCESSING' && <Banner icon="hourglass">Making a clean product photo of this piece on your home PC. It takes under a minute.</Banner>}
          {d.aiLabels?.isMock && <Banner icon="testtube.2" tone="warn">Test build: the details below were guessed by simple rules, not real AI. Please check them.</Banner>}

          <Animated.View entering={FadeInDown.delay(60).duration(420).easing(ease).withInitialValues(rise)} style={{ gap: 8 }}>
            <Overline>{[d.category?.name, d.brand].filter(Boolean).join(' · ') || 'Uncategorised'}</Overline>
            <Display size={36}>{d.name}</Display>
            {d.colors.length > 0 && <View style={{ flexDirection: 'row', gap: 16, marginTop: 4, flexWrap: 'wrap' }}>
              {d.colors.map((c) => (
                <View key={c} style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                  <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: SWATCH[c.toLowerCase()] ?? t.fillStrong, borderWidth: 0.5, borderColor: 'rgba(0,0,0,0.25)' }} />
                  <Txt v="subhead" color={t.text2}>{c[0].toUpperCase() + c.slice(1)}</Txt>
                </View>
              ))}
            </View>}
          </Animated.View>

          <View style={{ gap: space.l }}>
            <Overline>Edit details</Overline>
            <Field label="Name" value={name} onChangeText={setName} autoCapitalize="sentences" />
            <Field label="Colours" placeholder="e.g. navy, white" value={colors} onChangeText={setColors} />
            <Overline style={{ marginTop: space.s }}>Category</Overline>
            <ChipRow inset={false}>{cats.data?.map((c) => <Chip key={c.slug} label={c.name} on={cat === c.slug} onPress={() => setCat(c.slug)} />)}</ChipRow>
          </View>
          <Err error={error} />
          {dirty && <Animated.View entering={FadeInDown.duration(420).easing(ease).withInitialValues(rise)}>
            <Btn title="Save changes" busy={busy} onPress={() => run(() => wardrobe.update(id, { name, categorySlug: cat, colors: colors.split(',').map((c) => c.trim()).filter(Boolean) }))} />
          </Animated.View>}
          <Hairline />
          <Btn kind="destructive" icon="trash" title="Delete piece" onPress={confirmDelete} style={{ alignSelf: 'center' }} />
        </>}
      </>)}
    </>
  );
}
