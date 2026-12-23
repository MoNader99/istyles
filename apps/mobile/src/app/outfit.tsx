import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { outfits, wardrobe } from '../core/services';
import { Btn, Display, EmptyState, Err, Field, IconBtn, ItemTile, Overline, TextTabs, Txt, columnsFor, haptic, useMeasuredWidth, ease } from '../ui/kit';
import { radius, space, useTheme } from '../ui/theme';
import { Collage } from '../ui/collage';

const OCCASIONS = ['Everyday', 'Work', 'Dinner', 'Date night', 'Weekend', 'Wedding', 'Travel'];

export default function OutfitBuilder() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const t = useTheme();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const m = useMeasuredWidth();
  const items = useQuery({ queryKey: ['items', 'all'], queryFn: () => wardrobe.list() });
  const list = useQuery({ queryKey: ['outfits'], queryFn: outfits.list, enabled: !!id });
  const existing = list.data?.find((o) => o.id === id);
  const [sel, setSel] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [occasion, setOccasion] = useState<string>();
  const [fav, setFav] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    if (!existing) return;
    setSel(existing.items.map((x) => x.wardrobeItemId)); setName(existing.name); setFav(existing.isFavorite);
    setOccasion(OCCASIONS.find((o) => o.toLowerCase() === existing.occasion));
  }, [existing]);
  const byId = new Map(items.data?.map((i) => [i.id, i]));
  const toggle = (x: string) => { haptic.select(); setSel(sel.includes(x) ? sel.filter((y) => y !== x) : [...sel, x]); };
  const pad = space.xl;
  const avail = Math.min(m.full, 900) - pad * 2;
  const cols = columnsFor(avail) + 1; // pick grid is denser than the closet
  const w = Math.floor((avail - 12 * (cols - 1)) / cols);
  const done = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(undefined);
    try { await fn(); haptic.success(); await qc.invalidateQueries({ queryKey: ['outfits'] }); router.back(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const save = () => done(async () => {
    const body = { name: name.trim(), itemIds: sel, ...(occasion ? { occasion: occasion.toLowerCase() } : {}) };
    if (id) await outfits.update(id, { ...body, isFavorite: fav }); else { const o = await outfits.create(body); if (fav) await outfits.update(o.id, { isFavorite: true }); }
  });
  const remove = () => Alert.alert('Delete this outfit?', 'The pieces stay in your closet.', [
    { text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => done(() => outfits.remove(id!)) },
  ]);

  return (
    <View onLayout={m.onLayout} style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.l, paddingTop: 14, paddingBottom: 10 }}>
        <Pressable onPress={() => router.back()} accessibilityRole="button" hitSlop={10}><Txt color={t.text2}>Cancel</Txt></Pressable>
        <Display size={22}>{id ? 'Edit outfit' : 'New outfit'}</Display>
        <Pressable testID="outfit-save" onPress={save} disabled={busy || !name.trim() || sel.length === 0} accessibilityRole="button" hitSlop={10}>
          <Txt color={t.tint} style={{ fontWeight: '600', opacity: busy || !name.trim() || sel.length === 0 ? 0.35 : 1 }}>Save</Txt>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={{ padding: pad, paddingTop: space.s, gap: space.l, paddingBottom: insets.bottom + 40, width: "100%", maxWidth: 900, alignSelf: "center" }} keyboardShouldPersistTaps="handled">
        <Animated.View layout={LinearTransition.duration(260).easing(ease)} style={{ alignSelf: 'center' }}>
          {sel.length === 0
            ? <View style={{ width: Math.min(avail, 420), height: Math.min(avail, 420) * 0.8, borderRadius: radius.l, backgroundColor: t.cardAlt, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 24 }}>
              <Display size={24} style={{ textAlign: 'center' }}>Your look, laid out</Display>
              <Txt v="subhead" color={t.text2} style={{ textAlign: 'center' }}>Tap pieces below to add them.</Txt>
            </View>
            : <Animated.View key={sel.join()} entering={FadeIn.duration(220)}>
              <Collage pieces={sel.map((x) => byId.get(x) ?? { id: x })} width={Math.min(avail, 420)} seed={sel.join()} ratio={1.05} />
            </Animated.View>}
        </Animated.View>
        <Field label="Name" placeholder="Name this outfit" testID="outfit-name" value={name} onChangeText={setName} autoCapitalize="sentences" />
        <View style={{ gap: space.s }}>
          <Overline>Occasion</Overline>
          <TextTabs<string> value={occasion ?? ''} onChange={(o) => setOccasion(occasion === o ? undefined : o)} items={OCCASIONS.map((o) => ({ value: o, label: o }))} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Overline>Your pieces · {sel.length} chosen</Overline>
          <IconBtn name={fav ? 'heart.fill' : 'heart'} label={fav ? 'Remove from favourites' : 'Add to favourites'} color={fav ? t.accentText : t.tint} onPress={() => { haptic.select(); setFav(!fav); }} />
        </View>
        {items.data?.length === 0 && <EmptyState icon="hanger" title="No pieces yet" message="Add pieces to your closet first." />}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, rowGap: 12 }}>
          {items.data?.map((i, n) => <ItemTile key={i.id} item={i} width={w} index={n} showMeta={false} selected={sel.includes(i.id)} onPress={() => toggle(i.id)} testID={`pick-${i.id}`} />)}
        </View>
        <Err error={error} />
        {id && <Animated.View entering={FadeIn} exiting={FadeOut} style={{ gap: space.m }}>
          <Btn icon="person.crop.rectangle" title="Try it on" testID="outfit-tryon"
            onPress={() => { router.back(); setTimeout(() => router.navigate({ pathname: '/tryon', params: { outfitId: id } }), 300); }} />
          <Btn kind="secondary" icon="bookmark" title="Save to lookbook" onPress={() => outfits.saveLook({ outfitId: id }).then(() => haptic.success()).catch(setError)} />
          <Btn kind="destructive" icon="trash" title="Delete outfit" onPress={remove} />
        </Animated.View>}
      </ScrollView>
    </View>
  );
}
