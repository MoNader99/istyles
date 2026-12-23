import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import Animated, { Easing, FadeIn, FadeInDown, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { captureResult } from '../../../core/capture-result';
import { ai, newIdempotencyKey, outfits, profile, waitForJob, wardrobe } from '../../../core/services';
import type { TryOnRequest } from '../../../core/types';
import { Collage } from '../../../ui/collage';
import { AuthImage, Btn, Segmented, Display, Err, Icon, Overline, Pressy, Screen, TextTabs, Txt, capWidth, gutterFor, haptic, useMeasuredWidth, ease, rise } from '../../../ui/kit';
import { palette, radius, space, tileFor, useTheme } from '../../../ui/theme';

const INK = '#1C1B17';

/** Calm "working" veil over the stage: a breathing glyph and an honest timer. */
function Working({ since, hint }: { since: number; hint: string }) {
  const [s, setS] = useState(0);
  const p = useSharedValue(1);
  useEffect(() => { p.value = withRepeat(withSequence(withTiming(0.45, { duration: 1100, easing: Easing.inOut(Easing.sin) }), withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.sin) })), -1); }, [p]);
  useEffect(() => { const i = setInterval(() => setS(Math.round((Date.now() - since) / 1000)), 1000); return () => clearInterval(i); }, [since]);
  const a = useAnimatedStyle(() => ({ opacity: p.value }));
  return (
    <Animated.View entering={FadeIn.duration(300)} style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(246,234,212,0.82)', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
      <Animated.View style={[{ width: 64, height: 64, borderRadius: 32, backgroundColor: '#FFFAF2', alignItems: 'center', justifyContent: 'center' }, a]}><Icon name="sparkles" size={26} color={INK} weight="light" /></Animated.View>
      <Display size={24} color={INK}>Dressing you…</Display>
      <Txt v="footnote" color="#6F6650" style={{ textAlign: 'center', paddingHorizontal: 24 }}>{s}s · {hint}</Txt>
    </Animated.View>
  );
}

export default function TryOn() {
  const t = useTheme();
  const qc = useQueryClient();
  const m = useMeasuredWidth();
  const insets = useSafeAreaInsets();
  const photos = useQuery({ queryKey: ['bodyPhotos'], queryFn: profile.bodyPhotos });
  const items = useQuery({ queryKey: ['items', 'all'], queryFn: () => wardrobe.list() });
  const consents = useQuery({ queryKey: ['consents'], queryFn: profile.consents });
  const looks = useQuery({ queryKey: ['outfits'], queryFn: outfits.list });
  // "Try on" from a saved outfit opens here with that outfit chosen.
  const params = useLocalSearchParams<{ outfitId?: string }>();
  const [mode, setMode] = useState<'piece' | 'outfit'>(params.outfitId ? 'outfit' : 'piece');
  const [outfitId, setOutfitId] = useState<string | undefined>(params.outfitId);
  useEffect(() => { if (params.outfitId) { setMode('outfit'); setOutfitId(params.outfitId); setResult(undefined); } }, [params.outfitId]);
  const [person, setPerson] = useState<string>();
  const [garment, setGarment] = useState<string>();
  const [cat, setCat] = useState('all');
  const [result, setResult] = useState<TryOnRequest>();
  const [showOriginal, setShowOriginal] = useState(false);
  const [since, setSince] = useState(0);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<unknown>();
  const key = useRef<string>(newIdempotencyKey()); // one key per user action: double taps never double-charge
  const consented = consents.data?.BODY_PHOTO_PROCESSING_LOCAL?.granted;
  const ready = useMemo(() => (items.data ?? []).filter((i) => i.status === 'READY'), [items.data]);
  const cats = useMemo(() => {
    const seen = new Map<string, string>();
    ready.forEach((i) => i.category && seen.set(i.category.slug, i.category.name));
    return [{ value: 'all', label: 'All' }, ...[...seen].map(([value, label]) => ({ value, label }))];
  }, [ready]);
  const shown = cat === 'all' ? ready : ready.filter((i) => i.category?.slug === cat);
  const piece = ready.find((i) => i.id === garment);
  const readyIds = new Set(ready.map((i) => i.id));
  const outfit = looks.data?.find((o) => o.id === outfitId);
  const outfitIds = outfit?.items.map((x) => x.wardrobeItemId).filter((id) => readyIds.has(id)) ?? [];
  const chosen = mode === 'outfit' ? outfitIds : garment ? [garment] : [];
  const res = result?.results[0];
  // Start with your most recent photo on the stage, so the fitting room never opens empty.
  useEffect(() => { if (!person && photos.data?.length) setPerson(photos.data[0].id); }, [photos.data, person]);

  // Layout from the width this screen really has.
  const g = gutterFor(m.full);
  const cw = capWidth(m.full, 1180) - g * 2;
  const two = cw >= 640;
  const stageW = two ? Math.min(cw * (cw >= 900 ? 0.46 : 0.5), 560) : cw;
  const stageH = stageW * (two ? 1.36 : 1.08);
  const panelW = two ? cw - stageW - 36 : cw;
  const pCols = two ? (panelW >= 480 ? 4 : 3) : 0;
  const pieceW = pCols ? Math.floor((panelW - 10 * (pCols - 1)) / pCols) : 96;
  const youW = two ? 84 : 72;

  // Guided capture (tips, camera with timer and line-up guide, photo check). It uploads and hands back the photo.
  useEffect(() => captureResult.on((r) => { if (r.kind === 'person') { setPerson(r.assetId); setResult(undefined); } }), []);
  const addPhoto = () => router.push({ pathname: '/capture', params: { kind: 'person' } });
  const generate = async () => {
    if (!person || !chosen.length) return;
    setBusy(true); setError(undefined); setResult(undefined); setSaved(false); setShowOriginal(false); setSince(Date.now());
    try {
      const isOutfit = mode === 'outfit' && !!outfit;
      const r = await ai.tryOn({ personAssetId: person, garmentItemIds: chosen, outfitId: isOutfit ? outfit.id : undefined, idempotencyKey: key.current });
      const j = await waitForJob(r.jobId, { intervalMs: 2000, deadlineMs: isOutfit ? 960_000 : 330_000 });
      key.current = newIdempotencyKey();
      if (j.status !== 'SUCCEEDED') throw new Error(j.error ?? 'The try-on could not finish. Please try again.');
      setResult(await ai.getTryOn(r.requestId)); haptic.success();
    } catch (e) { haptic.warn(); setError(e); } finally { setBusy(false); }
  };
  const pickPerson = (id: string) => { haptic.select(); setPerson(id); setResult(undefined); };
  const pickPiece = (id: string) => { haptic.select(); setGarment(id); setResult(undefined); };
  const pickOutfit = (id: string) => { haptic.select(); setOutfitId(id); setResult(undefined); };

  /* Consent */
  const consent = consents.data && !consented ? (
    <Animated.View entering={FadeInDown.duration(420).easing(ease).withInitialValues(rise)}
      style={{ backgroundColor: '#E9EAD9', borderRadius: 24, padding: two ? 32 : 22, gap: space.m, flexDirection: two ? 'row' : 'column', alignItems: two ? 'center' : 'stretch' }}>
      <View style={{ flex: two ? 1 : undefined, gap: 6 }}>
        <Overline color="#5F6047">Private by design</Overline>
        <Display size={two ? 30 : 26} color={INK}>Your photos stay on your own devices.</Display>
        <Txt v="subhead" color="#55563F">Try-on runs on your Mac and your home PC. Body photos are encrypted and never sent to a cloud AI service. Turn this off any time in Me › Privacy.</Txt>
      </View>
      <Btn title="Allow private try-on" icon="lock.shield" testID="consent-local" style={{ alignSelf: two ? 'center' : 'flex-start', backgroundColor: INK }}
        onPress={async () => { await profile.setConsent('BODY_PHOTO_PROCESSING_LOCAL', true); haptic.success(); await qc.invalidateQueries({ queryKey: ['consents'] }); }} />
    </Animated.View>
  ) : null;

  /* Stage: the photo of you, the chosen piece pinned on it, then the result */
  const showResult = res && !showOriginal;
  const stage = (
    <View style={{ gap: space.m }}>
      <View style={{ width: stageW, height: stageH, borderRadius: 28, backgroundColor: palette.honey, overflow: 'hidden', borderCurve: 'continuous' }}>
        {showResult
          ? <AuthImage assetId={res.assetId} fit="contain" bg="transparent" style={{ width: stageW, height: stageH, borderRadius: 0 }} />
          : person
            ? <AuthImage assetId={person} fit="cover" anchor="top" style={{ width: stageW, height: stageH, borderRadius: 0 }} />
            : (
              <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 32 }}>
                <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: '#FFFAF2', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="figure.stand" size={30} color={INK} weight="light" />
                </View>
                <Display size={two ? 28 : 24} color={INK} style={{ textAlign: 'center' }}>Your fitting room</Display>
                <Txt v="subhead" color="#6F6650" style={{ textAlign: 'center', maxWidth: 280 }}>Pick a photo of you, then a piece from your closet.</Txt>
              </View>)}

        {showResult && (
          <View style={{ position: 'absolute', bottom: 14, left: 14, paddingVertical: 6, paddingHorizontal: 11, borderRadius: 999, backgroundColor: res.isMock ? 'rgba(168,116,42,0.94)' : 'rgba(28,27,23,0.78)' }}>
            <Txt v="caption" color="#FFFFFF" style={{ fontWeight: '600', letterSpacing: 0.6 }}>{res.isMock ? 'TEST IMAGE · not real AI' : 'AI preview'}</Txt>
          </View>)}

        {mode === 'outfit' && outfit && !showResult && (
          <Animated.View key={outfit.id} entering={FadeInDown.duration(320).easing(ease).withInitialValues(rise)}
            style={{ position: 'absolute', right: 14, bottom: 14, width: two ? 132 : 108, borderRadius: 18, backgroundColor: '#FFFAF2', padding: 6, gap: 4, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } }}>
            <Collage pieces={outfit.items.map((x) => x.item)} width={(two ? 132 : 108) - 12} seed={outfit.id} ratio={1.1} />
            <Txt v="caption" color={INK} numberOfLines={1} style={{ paddingHorizontal: 4, paddingBottom: 2 }}>{outfit.name}</Txt>
          </Animated.View>)}
        {mode === 'piece' && piece && !showResult && (
          <Animated.View key={piece.id} entering={FadeInDown.duration(320).easing(ease).withInitialValues(rise)}
            style={{ position: 'absolute', right: 14, bottom: 14, width: two ? 116 : 92, borderRadius: 18, backgroundColor: '#FFFAF2', padding: 6, gap: 4, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } }}>
            <AuthImage assetId={piece.processedAssetId} bg={tileFor(t, piece.id)} inset={8} style={{ width: '100%', aspectRatio: 0.85, borderRadius: 13 }} />
            <Txt v="caption" color={INK} numberOfLines={1} style={{ paddingHorizontal: 4, paddingBottom: 2 }}>{piece.name}</Txt>
          </Animated.View>)}

        {busy && <Working since={since} hint={mode === 'outfit' ? 'a whole outfit can take a few minutes' : 'usually about a minute'} />}
      </View>

      {res && !busy && (
        <Animated.View entering={FadeIn.duration(300)} style={{ gap: space.m, width: stageW }}>
          <View style={{ flexDirection: 'row', gap: space.s }}>
            <Btn size="m" kind="secondary" icon={saved ? 'checkmark' : 'bookmark'} title={saved ? 'Saved to lookbook' : 'Save to lookbook'} disabled={saved} style={{ flex: 1 }}
              onPress={() => outfits.saveLook({ tryOnResultId: res.id }).then(() => { setSaved(true); haptic.success(); }).catch(setError)} />
            <Btn size="m" kind="secondary" icon="photo" title={showOriginal ? 'Show result' : 'Original'} onPress={() => setShowOriginal((x) => !x)} />
          </View>
          <Txt v="footnote" color={t.text2}>{res.disclaimer}</Txt>
        </Animated.View>)}
    </View>
  );

  /* Pickers */
  const you = (
    <View style={{ gap: space.m }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
        <Overline>01 · You</Overline>
        <Txt v="footnote" color={t.text} style={{ textDecorationLine: 'underline' }} onPress={() => router.navigate('/me/body')}>Body & fit</Txt>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: two ? 0 : -g, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: two ? 0 : g, gap: 10 }}>
        <Pressy onPress={addPhoto} accessibilityRole="button" accessibilityLabel="Add a full-body photo" testID="tryon-add-photo"
          style={{ width: youW, height: youW * 1.36, borderRadius: 16, borderWidth: 1, borderStyle: 'dashed', borderColor: t.text3, alignItems: 'center', justifyContent: 'center', gap: 4 }}>
          <Icon name="plus" size={18} color={t.text} weight="light" />
          <Txt v="caption" color={t.text2}>Add</Txt>
        </Pressy>
        {photos.data?.map((p) => (
          <Pressy key={p.id} testID={`person-${p.id}`} onPress={() => pickPerson(p.id)} accessibilityRole="button" accessibilityLabel="Your photo" accessibilityState={{ selected: person === p.id }} hapticOnPress={false} scaleTo={0.96}>
            <View style={{ borderRadius: 18, padding: 2, borderWidth: 2, borderColor: person === p.id ? t.text : 'transparent' }}>
              <AuthImage assetId={p.id} fit="cover" style={{ width: youW - 8, height: youW * 1.36 - 8, borderRadius: 13 }} />
            </View>
          </Pressy>
        ))}
      </ScrollView>
    </View>
  );

  const pieceThumb = (i: (typeof ready)[number]) => {
    const on = garment === i.id;
    return (
      <Pressy key={i.id} testID={`garment-${i.id}`} onPress={() => pickPiece(i.id)} accessibilityRole="button" accessibilityLabel={i.name} accessibilityState={{ selected: on }} hapticOnPress={false} scaleTo={0.96}>
        <View style={{ borderRadius: 18, padding: 2, borderWidth: 2, borderColor: on ? t.text : 'transparent' }}>
          <AuthImage assetId={i.processedAssetId} bg={tileFor(t, i.id)} inset={pieceW * 0.09} style={{ width: pieceW - 8, height: (pieceW - 8) * 1.15, borderRadius: 13 }} />
        </View>
      </Pressy>
    );
  };
  const oW = pCols ? Math.floor((panelW - 10 * (Math.min(pCols, 3) - 1)) / Math.min(pCols, 3)) : 132;
  const outfitThumb = (o: NonNullable<typeof looks.data>[number]) => {
    const on = outfitId === o.id;
    return (
      <Pressy key={o.id} testID={`tryon-outfit-${o.id}`} onPress={() => pickOutfit(o.id)} accessibilityRole="button" accessibilityLabel={o.name} accessibilityState={{ selected: on }} hapticOnPress={false} scaleTo={0.97} style={{ width: oW, gap: 6 }}>
        <View style={{ borderRadius: 20, padding: 2, borderWidth: 2, borderColor: on ? t.text : 'transparent' }}>
          <Collage pieces={o.items.map((x) => x.item)} width={oW - 8} seed={o.id} ratio={1.1} />
        </View>
        <Txt v="footnote" numberOfLines={1} style={{ paddingHorizontal: 4 }}>{o.name}</Txt>
      </Pressy>
    );
  };
  const outfitPicker = !looks.data?.length
    ? <Txt v="subhead" color={t.text2}>Save an outfit first, then try the whole look on here.</Txt>
    : pCols
      ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, rowGap: 14 }}>{looks.data.map(outfitThumb)}</View>
      : <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -g, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: g, gap: 10 }}>{looks.data.map(outfitThumb)}</ScrollView>;

  const pieces = (
    <View style={{ gap: space.m }}>
      <Overline>02 · What to try</Overline>
      <Segmented testID="tryon-mode" value={mode} onChange={(v) => { haptic.select(); setMode(v); setResult(undefined); }}
        options={[{ value: 'piece', label: 'A piece' }, { value: 'outfit', label: 'An outfit' }]} />
      {mode === 'outfit' ? outfitPicker : ready.length === 0
        ? <Txt v="subhead" color={t.text2}>Add tops, bottoms or dresses to your closet to try them on.</Txt>
        : <>
          <TextTabs items={cats} value={cat} onChange={setCat} inset={!two} />
          {pCols
            ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>{shown.slice(0, pCols * 6).map(pieceThumb)}</View>
            : <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -g, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: g, gap: 8 }}>{shown.map(pieceThumb)}</ScrollView>}
        </>}
    </View>
  );

  const cta = (
    <View style={{ gap: space.s }}>
      <Btn title={busy ? 'Dressing you…' : mode === 'outfit' ? 'Try the outfit on' : 'Try it on'} icon="sparkles" testID="tryon-go" onPress={generate} busy={busy} disabled={!consented || !person || !chosen.length} />
      {(!person || !chosen.length) && <Txt v="caption" color={t.text3} style={{ textAlign: 'center' }}>{!person ? 'Choose a photo of you first.' : mode === 'outfit' ? 'Now choose an outfit.' : 'Now choose a piece.'}</Txt>}
      <Err error={error} />
    </View>
  );

  const header = (
    <View style={{ gap: 4, paddingTop: Platform.OS === 'android' ? insets.top + space.l : two ? space.xl : space.l }}>
      <Overline>Fitting room</Overline>
      <Display size={two ? 44 : 34}>See it on you.</Display>
    </View>
  );

  const scrim = (
      <LinearGradient pointerEvents="none" colors={[t.bg, t.bg + '00']} locations={[0.55, 1]} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 18 }} />
  );
  if (two) return (
    <>
    <Screen onLayout={m.onLayout} maxWidth={1180} style={{ gap: 32 }}>
      {header}
      {consent}
      <View style={{ flexDirection: 'row', gap: 36, alignItems: 'flex-start' }}>
        <View style={{ width: stageW, gap: space.l }}>{stage}{cta}</View>
        <View style={{ width: panelW, gap: 32 }}>{you}{pieces}</View>
      </View>
    </Screen>
    {scrim}
    </>
  );
  return (
    <>
    <Screen onLayout={m.onLayout} style={{ gap: 28 }}>
      {header}
      {consent}
      {stage}
      {pieces}
      {cta}
      {you}
    </Screen>
    {scrim}
    </>
  );
}
