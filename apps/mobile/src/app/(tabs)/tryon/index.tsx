import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { outfits, profile, wardrobe } from '../../../core/services';
import { Collage, type CollagePiece } from '../../../ui/collage';
import { AuthImage, Btn, Display, Err, Icon, Masthead, PersonImage, Pressy, Screen, Segmented, Skeleton, TextTabs, Txt, capWidth, gutterFor, haptic, useMeasuredWidth, ease, rise } from '../../../ui/kit';
import { ProfileButton } from '../../../features/profile-button';
import { STUDIO, space, tileFor, useTheme } from '../../../ui/theme';
import { Dressing } from '../../../features/tryon/dressing';
import { PersonRow } from '../../../features/tryon/person-row';
import { ResultActions, ResultBadge } from '../../../features/tryon/result-actions';
import { TryOnChangeBox, TryOnVersions } from '../../../features/tryon/change-box';
import { useTryOn } from '../../../features/tryon/use-try-on';

/**
 * Fitting room: one stage (you, then the AI result), two choices (which photo, what to wear), one button.
 * History and photo management are one tap away instead of on the page.
 */
export default function TryOn() {
  const t = useTheme();
  const qc = useQueryClient();
  const m = useMeasuredWidth();
  const items = useQuery({ queryKey: ['items', 'all'], queryFn: () => wardrobe.list() });
  const consents = useQuery({ queryKey: ['consents'], queryFn: profile.consents });
  const looks = useQuery({ queryKey: ['outfits'], queryFn: outfits.list });
  // items (comma-separated, with n so the same look comes again): a ready-made look from Today, not saved
  const params = useLocalSearchParams<{ outfitId?: string; garment?: string; items?: string; n?: string }>();
  const fromToday = params.items ? `${params.items}|${params.n ?? ''}` : undefined;
  const [mode, setMode] = useState<'piece' | 'outfit'>(params.outfitId || params.items ? 'outfit' : 'piece');
  const [outfitId, setOutfitId] = useState<string | undefined>(params.outfitId);
  const [todayIds, setTodayIds] = useState<string[] | undefined>(params.items?.split(','));
  const [person, setPerson] = useState<string>();
  const [garment, setGarment] = useState<string | undefined>(params.garment);
  const [cat, setCat] = useState('all');
  const [original, setOriginal] = useState(false);
  const tryOn = useTryOn();
  // Arriving with a look ("Try it on" on a look or on Today) or a piece (from its page) selects it.
  const [seen, setSeen] = useState({ outfitId: params.outfitId, garment: params.garment, fromToday });
  if (params.outfitId !== seen.outfitId || params.garment !== seen.garment || fromToday !== seen.fromToday) {
    setSeen({ outfitId: params.outfitId, garment: params.garment, fromToday });
    if (params.outfitId && params.outfitId !== seen.outfitId) { setMode('outfit'); setOutfitId(params.outfitId); tryOn.reset(); }
    if (params.garment && params.garment !== seen.garment) { setMode('piece'); setGarment(params.garment); setCat('all'); tryOn.reset(); }
    if (params.items && fromToday !== seen.fromToday) { setMode('outfit'); setOutfitId(undefined); setTodayIds(params.items.split(',')); tryOn.reset(); }
  }

  const consented = consents.data?.BODY_PHOTO_PROCESSING_LOCAL?.granted;
  const ready = useMemo(() => (items.data ?? []).filter((i) => i.status === 'READY'), [items.data]);
  const cats = useMemo(() => {
    const seen = new Map<string, string>();
    ready.forEach((i) => i.category && seen.set(i.category.slug, i.category.name));
    return [{ value: 'all', label: 'All' }, ...[...seen].map(([value, label]) => ({ value, label }))];
  }, [ready]);
  const shown = cat === 'all' ? ready : ready.filter((i) => i.category?.slug === cat);
  const readyIds = new Set(ready.map((i) => i.id));
  const outfit = looks.data?.find((o) => o.id === outfitId);
  // the look from Today, in the order it was put together (a piece no longer in the closet drops out)
  const todayLook = (todayIds ?? []).flatMap((id) => ready.filter((i) => i.id === id));
  const todayOn = !outfitId && todayLook.length > 0;
  const lookPieces: CollagePiece[] = outfit ? outfit.items.map((x) => x.item) : todayOn ? todayLook : [];
  const lookIds = outfit ? outfit.items.map((x) => x.wardrobeItemId).filter((id) => readyIds.has(id)) : todayOn ? todayLook.map((i) => i.id) : [];
  const chosen = mode === 'outfit' ? lookIds : garment ? [garment] : [];
  const piece = ready.find((i) => i.id === garment);
  const [sel, setSel] = useState<string>();
  // the picture shown: the one picked under it, else the newest (a change is added after the original)
  const res = tryOn.result?.results.find((r) => r.id === sel) ?? tryOn.result?.results.at(-1);
  const showResult = !!res && !original;

  const g = gutterFor(m.full);
  const cw = capWidth(m.full, 1180) - g * 2;
  const two = cw >= 640;
  const stageW = two ? Math.min(cw * (cw >= 900 ? 0.46 : 0.5), 560) : cw;
  const stageH = stageW * (two ? 1.36 : 1.2);
  const panelW = two ? cw - stageW - 40 : cw;
  const cols = two ? (panelW >= 480 ? 4 : 3) : 0;
  const pieceW = cols ? Math.floor((panelW - 10 * (cols - 1)) / cols) : 92;
  const lookW = cols ? Math.floor((panelW - 20) / 3) : 132;

  const choose = (fn: () => void) => { haptic.select(); fn(); tryOn.reset(); setOriginal(false); };
  const go = () => { if (person) void tryOn.run(person, chosen, mode === 'outfit' ? outfit?.id : undefined); setOriginal(false); };

  const history = (
    <Pressy testID="tryon-history" onPress={() => router.push('/tryon/history')} accessibilityRole="button" accessibilityLabel="Try-on history" scaleTo={0.96}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 38, paddingHorizontal: 14, borderRadius: 999, backgroundColor: t.fill }}>
      <Icon name="clock.arrow.circlepath" size={14} color={t.text} weight="medium" />
      <Txt v="footnote" style={{ fontWeight: '600' }}>History</Txt>
    </Pressy>
  );
  const header = <Masthead testID="tryon-screen" title="Fitting room" size={two ? 48 : 38} right={<>{history}<ProfileButton /></>} />;

  const consent = consents.data && !consented ? (
    <Animated.View entering={FadeInDown.duration(380).easing(ease).withInitialValues(rise)}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.m, padding: space.l, borderRadius: 20, backgroundColor: t.cardAlt, borderCurve: 'continuous' }}>
      <Icon name="lock.shield" size={20} color={t.text} weight="light" />
      <Txt v="subhead" style={{ flex: 1 }}>Try-on uses your photo on your Mac and home PC only.</Txt>
      <Btn size="m" title="Allow" testID="consent-local"
        onPress={async () => { await profile.setConsent('BODY_PHOTO_PROCESSING_LOCAL', true); haptic.success(); await qc.invalidateQueries({ queryKey: ['consents'] }); }} />
    </Animated.View>
  ) : null;

  const pinW = two ? 120 : 92;
  const stage = (
    <View style={{ width: stageW, height: stageH, borderRadius: 28, backgroundColor: STUDIO, overflow: 'hidden', borderCurve: 'continuous' }}>
      {showResult
        ? <Animated.View key={res.id} entering={FadeIn.duration(500)} style={{ flex: 1 }}><PersonImage assetId={res.assetId} style={{ flex: 1, borderRadius: 0 }} /></Animated.View>
        : person
          ? <PersonImage assetId={person} style={{ flex: 1, borderRadius: 0 }} />
          : (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.m, padding: 32 }}>
              <Display size={26} style={{ textAlign: 'center' }}>Start with a photo of you</Display>
              <Txt v="subhead" color={t.text2} style={{ textAlign: 'center', maxWidth: 260 }}>Full length, plain wall. It takes a minute.</Txt>
              <Btn title="Add your photo" icon="camera" onPress={() => router.push({ pathname: '/capture', params: { kind: 'person' } })} style={{ marginTop: space.s }} />
            </View>)}
      {showResult && <ResultBadge isMock={res.isMock} />}
      {!showResult && !tryOn.busy && (mode === 'outfit' ? lookPieces.length > 0 : !!piece) && (
        <Animated.View key={mode + (outfitId ?? (todayOn ? lookIds.join() : '')) + (garment ?? '')} entering={FadeInDown.duration(320).easing(ease).withInitialValues(rise)}
          style={{ position: 'absolute', right: 12, bottom: 12, width: pinW, borderRadius: 16, backgroundColor: '#FFFDF9', padding: 5, boxShadow: '0 8px 20px rgba(60,48,30,0.16)' }}>
          {mode === 'outfit'
            ? <Collage pieces={lookPieces} width={pinW - 10} seed={outfit?.id ?? lookIds.join()} ratio={1.15} />
            : piece && <AuthImage assetId={piece.processedAssetId} bg={tileFor(t, piece.id)} inset={8} style={{ width: '100%', aspectRatio: 0.87, borderRadius: 12 }} />}
        </Animated.View>)}
      {tryOn.busy && <Dressing since={tryOn.since} pieces={tryOn.pieces} />}
    </View>
  );

  const cta = (
    <View style={{ gap: space.m, width: stageW }}>
      <Btn title={mode === 'outfit' ? 'Try the look on' : 'Try it on'} busyTitle="Dressing you…" icon="sparkles" testID="tryon-go" onPress={go} busy={tryOn.busy}
        disabled={!consented || !person || !chosen.length} />
      {!tryOn.busy && !res && (!person || !chosen.length) && <Txt v="footnote" color={t.text3} style={{ textAlign: 'center' }}>
        {!person ? 'Add a photo of you to start.' : mode === 'outfit' ? 'Choose a look below.' : 'Choose a piece below.'}</Txt>}
      <Err error={tryOn.error} />
      {tryOn.notShown.length > 0 && (tryOn.busy || tryOn.result) && <Txt v="footnote" color={t.text2} testID="tryon-not-shown">Not in this try-on: {tryOn.notShown.join(', ')}</Txt>}
      {res && !tryOn.busy && <>
        <TryOnVersions results={tryOn.result!.results} value={res.id} onChange={(id) => { setSel(id); setOriginal(false); }} />
        <TryOnChangeBox resultId={res.id} onChanged={async () => { await tryOn.refresh(); setSel(undefined); setOriginal(false); }} />
      </>}
      {res && !tryOn.busy && <ResultActions res={res} original={original} onToggleOriginal={() => setOriginal((x) => !x)} />}
    </View>
  );

  const pieceThumb = (i: (typeof ready)[number]) => {
    const on = garment === i.id;
    return (
      <Pressy key={i.id} testID={`garment-${i.id}`} onPress={() => choose(() => setGarment(i.id))} hapticOnPress={false} scaleTo={0.96}
        accessibilityRole="button" accessibilityLabel={i.name} accessibilityState={{ selected: on }}>
        <View style={{ borderRadius: 18, padding: 2, borderWidth: 1.5, borderColor: on ? t.text : 'transparent' }}>
          <AuthImage assetId={i.processedAssetId} bg={tileFor(t, i.id)} inset={pieceW * 0.09} style={{ width: pieceW - 7, height: (pieceW - 7) * 1.15, borderRadius: 14 }} />
        </View>
      </Pressy>
    );
  };
  const lookThumb = (key: string, name: string, pieces: CollagePiece[], seed: string, on: boolean, onPress: () => void) => (
    <Pressy key={key} testID={`tryon-outfit-${key}`} hapticOnPress={false} scaleTo={0.97} onPress={() => choose(onPress)}
      accessibilityRole="button" accessibilityLabel={name} accessibilityState={{ selected: on }} style={{ width: lookW, gap: 6 }}>
      <View style={{ borderRadius: 20, padding: 2, borderWidth: 1.5, borderColor: on ? t.text : 'transparent' }}>
        <Collage pieces={pieces} width={lookW - 7} seed={seed} ratio={1.1} />
      </View>
      <Txt v="footnote" numberOfLines={1} style={{ paddingHorizontal: 4 }}>{name}</Txt>
    </Pressy>
  );
  // the look from Today leads the rail while it is here, so it can be picked again after another look
  const lookRail = () => [
    ...(todayLook.length ? [lookThumb('today', 'From Today', todayLook, todayLook.map((i) => i.id).join(), todayOn, () => setOutfitId(undefined))] : []),
    ...(looks.data ?? []).map((o) => lookThumb(o.id, o.name, o.items.map((x) => x.item), o.id, outfitId === o.id, () => setOutfitId(o.id))),
  ];
  const rail = (children: ReactNode) => cols
    ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, rowGap: 12 }}>{children}</View>
    : <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -g, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: g, gap: 10 }}>{children}</ScrollView>;

  const what = (
    <View style={{ gap: space.m }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.l }}>
        <Txt v="headline">Wear</Txt>
        <View style={{ width: 196 }}>
          <Segmented testID="tryon-mode" value={mode} onChange={(v) => choose(() => setMode(v))} options={[{ value: 'piece', label: 'A piece' }, { value: 'outfit', label: 'A look' }]} />
        </View>
      </View>
      {mode === 'outfit'
        ? looks.isLoading ? rail([0, 1, 2].map((i) => <Skeleton key={i} style={{ width: lookW, height: lookW * 1.1, borderRadius: 20 }} />))
          : !looks.data?.length && !todayLook.length ? <Txt v="subhead" color={t.text2}>Save a look first, then try it all on here.</Txt>
            : rail(lookRail())
        : <>
          {cats.length > 2 && <TextTabs items={cats} value={cat} onChange={setCat} inset={!two} />}
          {items.isLoading ? rail([0, 1, 2, 3].map((i) => <Skeleton key={i} style={{ width: pieceW - 3, height: (pieceW - 3) * 1.15, borderRadius: 16 }} />))
            : ready.length === 0 ? <Txt v="subhead" color={t.text2}>Add a piece to your closet first.</Txt>
              : rail(shown.slice(0, cols ? cols * 5 : 30).map(pieceThumb))}
        </>}
    </View>
  );

  return (
    <Screen scrim onLayout={m.onLayout} maxWidth={1180} style={{ gap: two ? 32 : 24 }}>
      {header}
      {consent}
      {two ? (
        <View style={{ flexDirection: 'row', gap: 40, alignItems: 'flex-start' }}>
          <View style={{ gap: space.l }}>{stage}{cta}</View>
          <View style={{ width: panelW, gap: 32 }}><PersonRow value={person} onChange={setPerson} />{what}</View>
        </View>
      ) : (
        <>
          <View style={{ gap: space.l }}>{stage}{cta}</View>
          <PersonRow value={person} onChange={setPerson} bleed={g} />
          {what}
        </>
      )}
    </Screen>
  );
}
