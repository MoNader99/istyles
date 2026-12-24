import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import Animated, { FadeIn, FadeInDown, LinearTransition } from 'react-native-reanimated';
import { outfits, profile } from '../../../core/services';
import { Collage } from '../../../ui/collage';
import { Btn, EmptyState, Err, IconBtn, PersonImage, Screen, Skeleton, Txt, capWidth, gutterFor, haptic, useMeasuredWidth, ease, rise } from '../../../ui/kit';
import { STUDIO, radius, space, useTheme } from '../../../ui/theme';
import { Dressing } from '../../../features/tryon/dressing';
import { PersonRow } from '../../../features/tryon/person-row';
import { ResultActions, ResultBadge } from '../../../features/tryon/result-actions';
import { useTryOn } from '../../../features/tryon/use-try-on';
import { TryOnChangeBox, TryOnVersions } from '../../../features/tryon/change-box';

const cap = (s?: string | null) => (s ? s[0].toUpperCase() + s.slice(1) : '');

/** An outfit, laid out the way it is worn, large enough to see each piece. Try it on without leaving the page. */
export default function OutfitDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useTheme();
  const qc = useQueryClient();
  const m = useMeasuredWidth();
  const list = useQuery({ queryKey: ['outfits'], queryFn: outfits.list });
  const consents = useQuery({ queryKey: ['consents'], queryFn: profile.consents });
  const o = list.data?.find((x) => x.id === id);
  const had = useRef(false);
  useEffect(() => { if (o) had.current = true; else if (had.current && list.data) router.back(); }, [o, list.data]); // deleted from the editor
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState<string>();
  const [original, setOriginal] = useState(false);
  const [want, setWant] = useState(false); // "Try it on" was tapped before a photo was chosen
  const tryOn = useTryOn();
  useEffect(() => {
    if (want && person && o) { setWant(false); void tryOn.run(person, o.items.map((x) => x.wardrobeItemId), o.id); }
  }, [want, person, o]); // eslint-disable-line react-hooks/exhaustive-deps
  const [sel, setSel] = useState<string>();
  const res = tryOn.result?.results.find((r) => r.id === sel) ?? tryOn.result?.results.at(-1);
  const consented = !!consents.data?.BODY_PHOTO_PROCESSING_LOCAL?.granted;

  const g = gutterFor(m.full);
  const cw = capWidth(m.full) - g * 2;
  const two = cw >= 640;
  const boardW = Math.min(cw, two ? 640 : cw);
  const stageW = Math.min(cw, two ? 460 : cw);

  const start = async () => {
    if (!o) return;
    haptic.tap();
    if (!consented) { await profile.setConsent('BODY_PHOTO_PROCESSING_LOCAL', true); await qc.invalidateQueries({ queryKey: ['consents'] }); }
    setOpen(true); setOriginal(false); setWant(true);
  };

  const meta = o ? [cap(o.occasion), `${o.items.length} ${o.items.length === 1 ? 'piece' : 'pieces'}`].filter(Boolean).join(' · ') : '';

  return (
    <>
      <Stack.Screen options={{
        title: o?.name ?? '',
        headerRight: () => o ? <IconBtn name="pencil" label="Edit outfit" testID="outfit-edit" onPress={() => router.push({ pathname: '/outfit', params: { id: o.id } })} /> : null,
      }} />
      <Screen onLayout={m.onLayout} style={{ gap: space.xl }}>
        {list.isLoading && <Skeleton style={{ width: boardW, height: boardW * 1.5, borderRadius: radius.xl, alignSelf: 'center' }} />}
        {list.data && !o && <EmptyState icon="square.stack" title="Outfit not found" message="It may have been deleted." />}
        {o && <>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.l }}>
            <Txt v="subhead" color={t.text2} style={{ flexShrink: 1 }}>{meta}</Txt>
            {!open && <Btn size="m" title="Try it on" icon="sparkles" testID="outfit-tryon" onPress={start} />}
          </View>

          {open && (
            <Animated.View entering={FadeInDown.duration(380).easing(ease).withInitialValues(rise)} layout={LinearTransition.duration(260)} style={{ gap: space.l, alignSelf: 'center', width: stageW }}>
              <View style={{ width: stageW, height: stageW * 1.3, borderRadius: 28, backgroundColor: STUDIO, overflow: 'hidden', borderCurve: 'continuous' }}>
                {res && !original
                  ? <Animated.View key={res.id} entering={FadeIn.duration(500)} style={{ flex: 1 }}><PersonImage assetId={res.assetId} style={{ flex: 1, borderRadius: 0 }} /></Animated.View>
                  : person ? <PersonImage assetId={person} style={{ flex: 1, borderRadius: 0 }} />
                    : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}><Txt color={t.text2} style={{ textAlign: 'center' }}>Add a photo of you below to try this on.</Txt></View>}
                {res && !original && <ResultBadge isMock={res.isMock} />}
                {tryOn.busy && <Dressing since={tryOn.since} pieces={tryOn.pieces} />}
              </View>
              <Err error={tryOn.error} />
              {tryOn.notShown.length > 0 && (tryOn.busy || tryOn.result) && <Txt v="footnote" color={t.text2} testID="tryon-not-shown">Not in this try-on: {tryOn.notShown.join(', ')}</Txt>}
              {res && !tryOn.busy && <>
                <TryOnVersions results={tryOn.result!.results} value={res.id} onChange={(id) => { setSel(id); setOriginal(false); }} />
                <TryOnChangeBox resultId={res.id} onChanged={async () => { await tryOn.refresh(); setSel(undefined); setOriginal(false); }} />
              </>}
              {res && !tryOn.busy && <ResultActions res={res} original={original} onToggleOriginal={() => setOriginal((x) => !x)} />}
              <PersonRow value={person} onChange={(p) => { setPerson(p); tryOn.reset(); }} bleed={two ? 0 : g} />
              {!tryOn.busy && <Btn title={res ? 'Try again with this photo' : 'Try the outfit on'} icon="sparkles" kind={res ? 'secondary' : 'primary'} testID="outfit-tryon-go"
                disabled={!person} onPress={() => { setOriginal(false); void tryOn.run(person!, o.items.map((x) => x.wardrobeItemId), o.id); }} />}
            </Animated.View>)}

          <View style={{ alignSelf: 'center' }}>
            <Collage pieces={o.items.map((x) => x.item)} width={boardW} seed={o.id} />
          </View>
        </>}
      </Screen>
    </>
  );
}
