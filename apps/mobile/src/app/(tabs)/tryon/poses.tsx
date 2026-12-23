import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import Animated, { FadeInDown, FadeOut, LinearTransition } from 'react-native-reanimated';
import { profile } from '../../../core/services';
import { Btn, EmptyState, Err, Icon, IconBtn, PersonImage, Pressy, Screen, Skeleton, Spinner, Txt, capWidth, ease, gutterFor, haptic, rise, useMeasuredWidth } from '../../../ui/kit';
import { STUDIO, space, useTheme } from '../../../ui/theme';
import { Dressing } from '../../../features/tryon/dressing';
import { usePoses } from '../../../features/poses/use-poses';

const STEPS = ['Reading your pose', 'Posing you', 'Keeping your face and clothes', 'Checking it’s you'];

/**
 * New poses: the same you, in the same clothes, standing differently. Made on the home PC from one of your photos;
 * each one is checked (the pose, and that it is still you) before it is shown. Keep the ones you like for try-ons.
 */
export default function Poses() {
  const t = useTheme();
  const qc = useQueryClient();
  const m = useMeasuredWidth();
  const params = useLocalSearchParams<{ person?: string }>();
  const photos = useQuery({ queryKey: ['bodyPhotos'], queryFn: profile.bodyPhotos });
  const consents = useQuery({ queryKey: ['consents'], queryFn: profile.consents });
  const [picked, setPerson] = useState<string | undefined>(params.person);
  // the chosen photo while it exists, else the newest one (it may have been deleted elsewhere)
  const person = photos.data ? (photos.data.some((x) => x.id === picked) ? picked : photos.data[0]?.id) : picked;
  const p = usePoses();
  const consented = consents.data?.BODY_PHOTO_PROCESSING_LOCAL?.granted;
  const waiting = p.waiting.data ?? [];

  const g = gutterFor(m.full);
  const cw = Math.min(capWidth(m.full, 1000) - g * 2, 920);
  const cols = cw >= 720 ? 4 : cw >= 500 ? 3 : 2;
  const tile = Math.floor((cw - 12 * (cols - 1)) / cols);
  const srcW = cw >= 500 ? 132 : 96;

  const source = (
    <View style={{ flexDirection: 'row', gap: space.l, alignItems: 'center' }}>
      <View style={{ width: srcW, height: srcW * 1.33, borderRadius: 18, backgroundColor: STUDIO, overflow: 'hidden', borderCurve: 'continuous' }}>
        {person ? <PersonImage assetId={person} w={320} fit="cover" style={{ flex: 1, borderRadius: 0 }} />
          : photos.isLoading ? <Skeleton style={{ flex: 1 }} /> : null}
      </View>
      <View style={{ flex: 1, gap: space.s }}>
        <Txt v="title3">The same you, new poses</Txt>
        <Txt v="subhead" color={t.text2}>Same face and clothes, standing differently. Keep the ones you like for try-ons.</Txt>
        {(photos.data?.length ?? 0) > 1 && !p.busy && (
          <Txt v="footnote" color={t.text2} onPress={() => { haptic.select(); const ids = photos.data!.map((x) => x.id); setPerson(ids[(ids.indexOf(person ?? '') + 1) % ids.length]); }}
            accessibilityRole="button" testID="poses-next-photo" suppressHighlighting>Use another photo</Txt>)}
      </View>
    </View>
  );

  const stageW = Math.min(cw, 420);
  const stage = (
    <Animated.View entering={FadeInDown.duration(380).easing(ease).withInitialValues(rise)} exiting={FadeOut.duration(200)}
      style={{ width: stageW, height: stageW * 1.33, alignSelf: 'center', borderRadius: 28, backgroundColor: STUDIO, overflow: 'hidden', borderCurve: 'continuous' }}>
      {person && <PersonImage assetId={person} style={{ flex: 1, borderRadius: 0 }} />}
      <Dressing since={p.since} pieces={1} steps={STEPS} usualS={75} caption="On your home PC · you can leave this screen" />
    </Animated.View>
  );

  const consent = consents.data && !consented ? (
    <Animated.View entering={FadeInDown.duration(380).easing(ease).withInitialValues(rise)}
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.m, padding: space.l, borderRadius: 20, backgroundColor: t.cardAlt, borderCurve: 'continuous' }}>
      <Icon name="lock.shield" size={20} color={t.text} weight="light" />
      <Txt v="subhead" style={{ flex: 1 }}>Poses are made from your photo on your Mac and home PC only.</Txt>
      <Btn size="m" title="Allow" testID="poses-consent"
        onPress={async () => { await profile.setConsent('BODY_PHOTO_PROCESSING_LOCAL', true); haptic.success(); await qc.invalidateQueries({ queryKey: ['consents'] }); }} />
    </Animated.View>
  ) : null;

  const cta = (
    <View style={{ gap: space.s }}>
      <Btn title={waiting.length ? 'Make more poses' : 'Make poses'} busyTitle="Posing you…" icon="figure.stand" testID="poses-make"
        busy={p.busy} disabled={!consented || !person} onPress={() => person && void p.make(person)} />
      {!person && !photos.isLoading && (
        <Txt v="footnote" color={t.text3} style={{ textAlign: 'center' }}>Add a photo of you first.</Txt>)}
      <Err error={p.error} />
    </View>
  );

  const card = (id: string, index: number) => {
    const label = p.labels[id];
    const doing = p.pending[id];
    return (
      <Animated.View key={id} testID={`pose-${id}`} entering={FadeInDown.delay(index * 70).duration(420).easing(ease).withInitialValues(rise)}
        exiting={FadeOut.duration(200)} layout={LinearTransition.duration(260)} style={{ width: tile }}>
        <View style={{ gap: space.s, opacity: doing ? 0.55 : 1 }}>
        <View style={{ width: tile, height: tile * 1.4, borderRadius: 20, backgroundColor: STUDIO, overflow: 'hidden', borderCurve: 'continuous' }}>
          <PersonImage assetId={id} w={tile >= 200 ? 640 : 480} style={{ flex: 1, borderRadius: 0 }} />
          {doing && <View style={{ position: 'absolute', top: 10, right: 10 }}><Spinner size={16} /></View>}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s }}>
          <Txt v="footnote" numberOfLines={1} style={{ flex: 1 }}>{label ?? 'New pose'}</Txt>
          <IconBtn name="trash" label="Discard this pose" size={34} color={t.text2} testID={`pose-discard-${id}`} onPress={() => !doing && void p.discard(id)} />
        </View>
        <Pressy testID={`pose-keep-${id}`} disabled={!!doing} onPress={() => void p.keep(id)} accessibilityRole="button" accessibilityLabel={`Keep ${label ?? 'this pose'}`}
          style={{ height: 40, borderRadius: 999, borderWidth: 1, borderColor: t.text, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6 }}>
          <Icon name="checkmark" size={14} color={t.text} weight="medium" />
          <Txt v="subhead" style={{ fontWeight: '600' }}>Keep</Txt>
        </Pressy>
        </View>
      </Animated.View>
    );
  };

  const notPossible = p.last?.notPossible ?? [];
  const results = p.waiting.isLoading
    ? <View style={{ flexDirection: 'row', gap: 12 }}>{[0, 1].map((i) => <Skeleton key={i} style={{ width: tile, height: tile * 1.4, borderRadius: 20 }} />)}</View>
    : waiting.length
      ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, rowGap: space.xl }}>{waiting.map((w, i) => card(w.id, i))}</View>
      : !p.busy && (p.last
        ? <EmptyState icon="figure.stand" title="No poses this time" message="None of the poses passed the check that it still looks like you. Try another photo: full length, facing the camera." />
        : <EmptyState icon="figure.stand" title="See yourself in new poses" message="About a minute on your home PC. Each pose is checked before you see it." />);

  return (
    <Screen onLayout={m.onLayout} maxWidth={1000} style={{ gap: space.xl }}>
      <View style={{ width: cw, alignSelf: 'center', gap: space.xl }}>
        {consent}
        {p.busy ? stage : source}
        {cta}
        {waiting.length > 0 && (
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <Txt v="headline">Waiting for you</Txt>
            <Txt v="footnote" color={t.text2}>Removed after a day unless kept</Txt>
          </View>)}
        {results}
        {notPossible.length > 0 && !p.busy && (
          <Txt v="footnote" color={t.text2}>Couldn’t make: {notPossible.map((x) => x.label).join(', ')}. Those didn’t pass the pose or likeness check.</Txt>)}
        {(waiting.length > 0 || p.last) && <Txt v="caption" color={t.text3}>AI-generated poses of your photo. Not a fit or size preview.</Txt>}
        {waiting.length > 0 && (
          <Btn kind="plain" title="Go to the fitting room" testID="poses-done" onPress={() => router.navigate('/tryon')} />)}
      </View>
    </Screen>
  );
}
