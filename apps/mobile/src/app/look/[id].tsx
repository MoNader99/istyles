import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, LinearTransition } from 'react-native-reanimated';
import { ai, outfits, profile } from '../../core/services';
import { Collage } from '../../ui/collage';
import { AuthImage, Avatar, Btn, Display, EmptyState, Err, IconBtn, PersonImage, Pressy, Screen, Skeleton, Txt, capWidth, ease, gutterFor, haptic, rise, useMeasuredWidth } from '../../ui/kit';
import { STUDIO, fonts, space, tileFor, useTheme } from '../../ui/theme';
import { Dressing } from '../../features/tryon/dressing';
import { PersonRow } from '../../features/tryon/person-row';
import { ResultActions, ResultBadge } from '../../features/tryon/result-actions';
import { useTryOn } from '../../features/tryon/use-try-on';
import { TryOnChangeBox, TryOnVersions } from '../../features/tryon/change-box';
import { ScatterLook } from '../../features/tryon/scatter';
import { whenFor } from '../../features/tryon/format';
import { useCouple } from '../../features/couple/use-couple';

const cap = (s?: string | null) => (s ? s[0].toUpperCase() + s.slice(1) : '');

/**
 * A look: you wearing it if you've tried it on, else laid out as a flat lay; its pieces under it. "Try it on" dresses
 * you without leaving the page. Opened with ?try=1 (Today's "Try it on") it starts right away.
 */
export default function LookDetail() {
  const { id, try: autoTry } = useLocalSearchParams<{ id: string; try?: string }>();
  const t = useTheme();
  const qc = useQueryClient();
  const m = useMeasuredWidth();
  const list = useQuery({ queryKey: ['outfits'], queryFn: outfits.list });
  const consents = useQuery({ queryKey: ['consents'], queryFn: profile.consents });
  const history = useQuery({ queryKey: ['tryons'], queryFn: ai.history });
  const cp = useCouple();
  const o = list.data?.find((x) => x.id === id);
  const had = useRef(false);
  useEffect(() => { if (o) had.current = true; else if (had.current && list.data) router.back(); }, [o, list.data]); // deleted from the editor
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState<string>();
  const [original, setOriginal] = useState(false);
  const tryOn = useTryOn();
  const photos = useQuery({ queryKey: ['bodyPhotos'], queryFn: profile.bodyPhotos });
  const [sel, setSel] = useState<string>();
  const res = tryOn.result?.results.find((r) => r.id === sel) ?? tryOn.result?.results.at(-1);
  const consented = !!consents.data?.BODY_PHOTO_PROCESSING_LOCAL?.granted;
  const worn = history.data?.find((e) => e.outfitId === id && e.results.length > 0);

  const g = gutterFor(m.full);
  const cw = capWidth(m.full) - g * 2;
  const two = cw >= 640;
  const boardW = Math.min(cw, two ? 560 : cw);
  const stageW = Math.min(cw, two ? 460 : cw);

  const start = async () => {
    if (!o) return;
    haptic.tap();
    if (!consented) { await profile.setConsent('BODY_PHOTO_PROCESSING_LOCAL', true); await qc.invalidateQueries({ queryKey: ['consents'] }); }
    setOpen(true); setOriginal(false); // nothing runs yet: the user sees and chooses which photo of them is used
  };
  const auto = useRef(false);
  useEffect(() => { if (autoTry === '1' && o && consents.data && !auto.current) { auto.current = true; void start(); } }, [autoTry, o, consents.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const meta = o ? [cap(o.occasion), `${o.items.length} ${o.items.length === 1 ? 'piece' : 'pieces'}`].filter(Boolean).join(' · ') : '';
  const partner = o?.source === 'PARTNER';

  const stage = open && o && (
    <Animated.View entering={FadeInDown.duration(380).easing(ease).withInitialValues(rise)} layout={LinearTransition.duration(260)} style={{ gap: space.l, alignSelf: 'center', width: stageW }}>
      <View style={{ width: stageW, height: stageW * 1.3, borderRadius: 28, backgroundColor: STUDIO, overflow: 'hidden', borderCurve: 'continuous' }}>
        {res && !original
          ? <Animated.View key={res.id} entering={FadeIn.duration(500)} style={{ flex: 1 }}><PersonImage assetId={res.assetId} style={{ flex: 1, borderRadius: 0 }} /></Animated.View>
          : person ? <PersonImage assetId={person} style={{ flex: 1, borderRadius: 0 }} />
            : photos.data?.length
              ? <View testID="look-choose-photo" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: space.s }}>
                <Display size={26} style={{ textAlign: 'center' }}>Which photo of you?</Display>
                <Txt v="subhead" color={t.text2} style={{ textAlign: 'center' }}>Choose one below, then try the look on.</Txt>
              </View>
              : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: space.m }}>
                <Display size={26} style={{ textAlign: 'center' }}>First, a photo of you</Display>
                <Btn size="m" title="Add your photo" icon="camera" onPress={() => router.push({ pathname: '/capture', params: { kind: 'person' } })} />
              </View>}
        {res && !original && <ResultBadge isMock={res.isMock} />}
        {tryOn.busy && <Dressing since={tryOn.since} pieces={tryOn.pieces} />}
      </View>
      <Err error={tryOn.error} />
      {tryOn.notShown.length > 0 && (tryOn.busy || tryOn.result) && <Txt v="footnote" color={t.text2} testID="tryon-not-shown">Not in this try-on: {tryOn.notShown.join(', ')}</Txt>}
      {res && !tryOn.busy && <>
        <TryOnVersions results={tryOn.result!.results} value={res.id} onChange={(x) => { setSel(x); setOriginal(false); }} />
        <ResultActions res={res} original={original} onToggleOriginal={() => setOriginal((x) => !x)} />
        <TryOnChangeBox resultId={res.id} onChanged={async () => { await tryOn.refresh(); setSel(undefined); setOriginal(false); }} />
      </>}
      <PersonRow value={person} onChange={(p) => { setPerson(p); tryOn.reset(); }} bleed={two ? 0 : g} pick="only" />
      {!tryOn.busy && <Btn title={res ? 'Try again with this photo' : 'Try the look on'} icon="sparkles" kind={res ? 'secondary' : 'primary'} testID="outfit-tryon-go"
        disabled={!person} onPress={() => { setOriginal(false); void tryOn.run(person!, o.items.map((x) => x.wardrobeItemId), o.id); }} />}
    </Animated.View>
  );

  const heroH = boardW * 1.22;
  const hero = o && !open && (
    <Animated.View entering={FadeIn.duration(320)} style={{ alignSelf: 'center', gap: 10 }}>
      {worn
        ? <Pressy onPress={() => router.push({ pathname: '/result/[id]', params: { id: worn.id } })} accessibilityRole="button" accessibilityLabel="You in this look" scaleTo={0.99} testID="look-worn">
          <ScatterLook id={worn.id} imageId={worn.results.at(-1)!.assetId} pieces={worn.pieces} width={boardW} ratio={1.22} />
        </Pressy>
        : <Collage pieces={o.items.map((x) => x.item)} width={boardW} seed={o.id} ratio={1.22} />}
      {worn && <Txt v="caption" color={t.text2} style={{ textAlign: 'center' }}>On you · {whenFor(worn.createdAt)}</Txt>}
    </Animated.View>
  );

  return (
    <>
      <Stack.Screen options={{
        headerRight: () => o ? <IconBtn name="pencil" label="Edit look" testID="outfit-edit" onPress={() => router.push({ pathname: '/outfit', params: { id: o.id } })} /> : null,
      }} />
      <Screen onLayout={m.onLayout} maxWidth={900} style={{ gap: space.xl }}>
        {list.isLoading && <Skeleton style={{ width: boardW, height: heroH, borderRadius: 28, alignSelf: 'center' }} />}
        {list.data && !o && <EmptyState icon="square.stack" title="Look not found" message="It may have been deleted." />}
        {o && <>
          <Animated.View entering={FadeInDown.duration(380).easing(ease).withInitialValues(rise)} style={{ gap: 6 }}>
            <Txt v="footnote" color={t.text2}>{meta}</Txt>
            <Display size={two ? 46 : 38} lines={3}>{o.name}</Display>
          </Animated.View>
          {partner && (
            <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start', padding: 14, borderRadius: 20, backgroundColor: t.goldSoft, borderCurve: 'continuous' }}>
              <Avatar name={cp.s?.partner?.name ?? 'Partner'} size={32} />
              <View style={{ flex: 1, gap: 2 }}>
                <Txt v="footnote" color={t.text2}>From {cp.linked ? cp.Name : 'your partner'}</Txt>
                {o.notes ? <Txt style={{ fontFamily: fonts.displayItalic, fontSize: 20, lineHeight: 25 }}>“{o.notes}”</Txt> : <Txt v="subhead">Styled for you</Txt>}
              </View>
            </View>)}
          {hero}
          {!open && <Btn title={worn ? 'Try on again' : 'Try it on'} icon="sparkles" testID="outfit-tryon" onPress={start} kind={worn ? 'secondary' : 'primary'} style={two ? { alignSelf: 'center', minWidth: 320 } : undefined} />}
          {stage}
          <View style={{ gap: space.m }}>
            <Txt v="headline">Pieces</Txt>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -g, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: g, gap: 12 }}>
              {o.items.map(({ item: p }) => (
                <Pressy key={p.id} onPress={() => router.push({ pathname: '/item/[id]', params: { id: p.id } })} accessibilityRole="button" accessibilityLabel={p.name} style={{ width: 108, gap: 6 }} testID={`look-piece-${p.id}`}>
                  <AuthImage assetId={p.processedAssetId ?? p.originalAssetId} w={320} bg={tileFor(t, p.id)} inset={10} style={{ width: 108, height: 130, borderRadius: 16 }} />
                  <Txt v="caption" color={t.text2} numberOfLines={1}>{p.name}</Txt>
                </Pressy>
              ))}
            </ScrollView>
          </View>
        </>}
      </Screen>
    </>
  );
}
