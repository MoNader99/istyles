import type React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { wardrobe } from '../core/services';
import { AuthImage, Banner, Btn, Chip, ChipRow, Display, Err, Field, Hairline, Icon, IconBtn, Screen, Skeleton, TextTabs, Txt, capWidth, ease, gutterFor, haptic, rise, useMeasuredWidth, usePullRefresh } from '../ui/kit';
import { space, tileFor, useTheme } from '../ui/theme';

export const SWATCH: Record<string, string> = {
  black: '#1F1F1F', white: '#FAFAFA', cream: '#F1E8D6', ivory: '#F6F0DF', beige: '#D9C7A7', tan: '#C49A6C', brown: '#6E4B33', camel: '#B98A55',
  grey: '#8D8D8D', gray: '#8D8D8D', navy: '#22314F', blue: '#3D63A8', 'light blue': '#9BB8DB', denim: '#4A6A98', green: '#4E7A4A', olive: '#6F6D3A',
  sage: '#818263', khaki: '#B5A57A', red: '#B3322C', burgundy: '#5A1F27', maroon: '#5E1E22', pink: '#E3A5B5', purple: '#6A4B8A', yellow: '#E8C547',
  orange: '#D9792B', gold: '#C9A24A', silver: '#BFC3C7',
};

/**
 * A piece: its picture, its name and colours, and the two things you do with it (try it on, change the picture).
 * Editing the details is folded away until asked for. Pushed full-screen on phones; the right pane on tablets.
 */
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
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const d = item.data;
  const [filledFrom, setFilledFrom] = useState<typeof d>();
  if (d && d !== filledFrom) { setFilledFrom(d); setName(d.name); setColors(d.colors.join(', ')); setCat(d.category?.slug ?? null); }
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
  const tryOn = () => {
    haptic.tap();
    if (embedded) { router.navigate({ pathname: '/tryon', params: { garment: id } }); return; }
    router.back();
    setTimeout(() => router.navigate({ pathname: '/tryon', params: { garment: id } }), 320);
  };
  const pad = embedded ? space.l : gutterFor(m.full);
  const heroW = Math.min((paneWidth ?? capWidth(m.full)) - pad * 2, 640);
  const heroH = Math.min(heroW * 1.2, 620);

  const heart = d ? <IconBtn name={d.isFavorite ? 'heart.fill' : 'heart'} label={d.isFavorite ? 'Remove from favourites' : 'Add to favourites'} color={d.isFavorite ? t.accentText : t.text}
    testID="item-favourite" onPress={() => { haptic.select(); void wardrobe.favorite(id, !d.isFavorite).then(refresh); }} /> : null;
  const wrap = (children: React.ReactNode) => embedded
    ? <ScrollView refreshControl={pull} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: pad, gap: space.xl, paddingBottom: 48 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>{heart}</View>{children}</ScrollView>
    : <Screen onLayout={m.onLayout} maxWidth={720} style={{ gap: space.xl }}>{children}</Screen>;
  return (
    <>
      {!embedded && <Stack.Screen options={{ headerRight: () => heart }} />}
      {wrap(<>
        {!d ? <><Skeleton style={{ width: heroW, height: heroH, borderRadius: 28, alignSelf: 'center' }} /><Err error={item.error} /></> : <>
          <Animated.View entering={FadeIn.duration(300)} style={{ gap: space.m, alignItems: 'center' }}>
            <AuthImage key={view} assetId={view === 'catalog' ? d.processedAssetId ?? d.originalAssetId : d.originalAssetId} bg={tileFor(t, d.id)} w={960}
              style={{ width: heroW, height: heroH, borderRadius: 28 }} fit={view === 'original' ? 'cover' : 'contain'} inset={view === 'catalog' ? heroW * 0.08 : 0} />
            {d.processedAssetId && d.originalAssetId && <TextTabs inset={false} value={view} onChange={setView} items={[{ value: 'catalog', label: 'Catalogue' }, { value: 'original', label: 'Your photo' }]} />}
          </Animated.View>

          {d.status === 'FAILED' && (
            <Animated.View entering={FadeInDown.duration(380).easing(ease).withInitialValues(rise)}
              style={{ gap: space.m, padding: space.l, borderRadius: 20, backgroundColor: t.cardAlt, borderCurve: 'continuous' }}>
              <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
                <Icon name="exclamationmark.triangle" size={17} color={t.warn} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Txt v="headline">We couldn’t make the product photo</Txt>
                  <Txt v="footnote" color={t.text2}>Your photo is kept. Try again now, or leave it as it is.</Txt>
                </View>
              </View>
              <View style={{ flexDirection: 'row', gap: space.s }}>
                <Btn kind="secondary" size="m" title="Leave it" onPress={() => { haptic.select(); if (!embedded) router.back(); }} style={{ flex: 1 }} testID="item-retry-no" />
                <Btn size="m" icon="arrow.clockwise" title="Try again" busy={busy} busyTitle="Starting…" testID="item-retry"
                  onPress={() => run(async () => { await wardrobe.retry(id); })} style={{ flex: 1.3 }} />
              </View>
            </Animated.View>)}
          {d.status === 'PROCESSING' && <Banner icon="hourglass">Making a clean product photo of this piece. It takes under a minute.</Banner>}
          {d.aiLabels?.isMock && <Banner icon="testtube.2" tone="warn">Test build: these details were guessed by simple rules, not real AI. Check them.</Banner>}

          <Animated.View entering={FadeInDown.delay(60).duration(420).easing(ease).withInitialValues(rise)} style={{ gap: 8 }}>
            <Txt v="footnote" color={t.text2}>{[d.category?.name, d.brand].filter(Boolean).join(' · ') || 'No category yet'}</Txt>
            <Display size={38}>{d.name}</Display>
            {d.colors.length > 0 && <View style={{ flexDirection: 'row', gap: 16, marginTop: 4, flexWrap: 'wrap' }}>
              {d.colors.map((c) => (
                <View key={c} style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                  <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: SWATCH[c.toLowerCase()] ?? t.fillStrong, borderWidth: 0.5, borderColor: 'rgba(0,0,0,0.25)' }} />
                  <Txt v="subhead" color={t.text2}>{c[0].toUpperCase() + c.slice(1)}</Txt>
                </View>
              ))}
            </View>}
          </Animated.View>

          {d.status === 'READY' && <View style={{ flexDirection: 'row', gap: space.s, flexWrap: 'wrap' }}>
            <Btn icon="sparkles" title="Try it on" onPress={tryOn} testID="item-tryon" style={{ flexGrow: 1 }} />
            {d.processedAssetId && view === 'catalog' && <Btn kind="secondary" icon="wand.and.stars" title="Change picture" testID="item-change" style={{ flexGrow: 1 }}
              onPress={() => { haptic.select(); router.push({ pathname: '/change', params: { kind: 'item', id: d.id, assetId: d.processedAssetId! } }); }} />}
          </View>}

          <View style={{ gap: space.l }}>
            <Hairline />
            <Pressable testID="item-edit" accessibilityRole="button" accessibilityState={{ expanded: editing }} onPress={() => { haptic.select(); setEditing((x) => !x); }}
              style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }} hitSlop={8}>
              <Txt v="headline">Details</Txt>
              <Icon name={editing ? 'chevron.up' : 'chevron.down'} size={13} color={t.text2} weight="semibold" />
            </Pressable>
            {editing && <Animated.View entering={FadeInDown.duration(320).easing(ease).withInitialValues(rise)} style={{ gap: space.l }}>
              <Field label="Name" value={name} onChangeText={setName} autoCapitalize="sentences" />
              <Field label="Colours" placeholder="e.g. navy, white" value={colors} onChangeText={setColors} />
              <ChipRow inset={false}>{cats.data?.map((c) => <Chip key={c.slug} label={c.name} on={cat === c.slug} onPress={() => setCat(c.slug)} />)}</ChipRow>
              <Err error={error} />
              {dirty && <Btn title="Save changes" busy={busy} testID="item-save" onPress={() => run(() => wardrobe.update(id, { name, categorySlug: cat, colors: colors.split(',').map((c) => c.trim()).filter(Boolean) }))} />}
              <Btn kind="destructive" icon="trash" title="Delete piece" onPress={confirmDelete} style={{ alignSelf: 'center' }} testID="item-delete" />
            </Animated.View>}
            {!editing && <Err error={error} />}
          </View>
        </>}
      </>)}
    </>
  );
}
