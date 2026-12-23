import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActionSheetIOS, Alert, Platform, ScrollView, View } from 'react-native';
import Animated, { Easing, FadeIn, FadeInDown, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { pickFromGallery, takePhoto } from '../../../core/picker';
import { ai, newIdempotencyKey, outfits, profile, waitForJob, wardrobe } from '../../../core/services';
import type { TryOnRequest } from '../../../core/types';
import { AuthImage, Btn, Display, Err, Hairline, Icon, Overline, Pressy, Screen, Txt, capWidth, haptic, useMeasuredWidth, ease, rise } from '../../../ui/kit';
import { radius, space, tileFor, useLayout, useTheme } from '../../../ui/theme';

function Working({ since }: { since: number }) {
  const t = useTheme();
  const [s, setS] = useState(0);
  const p = useSharedValue(1);
  useEffect(() => { p.value = withRepeat(withSequence(withTiming(0.45, { duration: 1100, easing: Easing.inOut(Easing.sin) }), withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.sin) })), -1); }, [p]);
  useEffect(() => { const i = setInterval(() => setS(Math.round((Date.now() - since) / 1000)), 1000); return () => clearInterval(i); }, [since]);
  const a = useAnimatedStyle(() => ({ opacity: p.value }));
  return (
    <Animated.View entering={FadeIn}>
      <View style={{ alignItems: 'center', gap: 10, paddingVertical: 40, borderRadius: radius.l, backgroundColor: t.cardAlt }}>
        <Animated.View style={[{ width: 64, height: 64, borderRadius: 32, backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center' }, a]}><Icon name="sparkles" size={26} color={t.text} weight="light" /></Animated.View>
        <Display size={24}>Dressing you…</Display>
        <Txt v="footnote" color={t.text2}>{s}s · usually about a minute, processed on this Mac</Txt>
      </View>
    </Animated.View>
  );
}

export default function TryOn() {
  const t = useTheme();
  const qc = useQueryClient();
  const m = useMeasuredWidth();
  const L = useLayout();
  const two = L.tablet && m.full >= 800;
  const photos = useQuery({ queryKey: ['bodyPhotos'], queryFn: profile.bodyPhotos });
  const items = useQuery({ queryKey: ['items', 'all'], queryFn: () => wardrobe.list() });
  const consents = useQuery({ queryKey: ['consents'], queryFn: profile.consents });
  const [person, setPerson] = useState<string>();
  const [garment, setGarment] = useState<string>();
  const [result, setResult] = useState<TryOnRequest>();
  const [since, setSince] = useState(0);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<unknown>();
  const key = useRef<string>(newIdempotencyKey()); // one key per user action: double taps never double-charge
  const consented = consents.data?.BODY_PHOTO_PROCESSING_LOCAL?.granted;
  const ready = (items.data ?? []).filter((i) => i.status === 'READY');

  const addPhoto = () => {
    const go = async (camera: boolean) => {
      setUploading(true); setError(undefined);
      try {
        const p = camera ? await takePhoto() : await pickFromGallery();
        if (p) { const a = await profile.uploadBodyPhoto(p, 'tryon'); await qc.invalidateQueries({ queryKey: ['bodyPhotos'] }); setPerson(a.id); haptic.success(); }
      } catch (e) { setError(e); } finally { setUploading(false); }
    };
    if (Platform.OS === 'ios') ActionSheetIOS.showActionSheetWithOptions({ options: ['Take photo', 'Choose from library', 'Cancel'], cancelButtonIndex: 2, title: 'Full-body photo', message: 'Stand straight against a plain wall, arms slightly away from your body.' }, (i) => { if (i < 2) void go(i === 0); });
    else Alert.alert('Full-body photo', 'Stand straight against a plain wall.', [{ text: 'Camera', onPress: () => void go(true) }, { text: 'Library', onPress: () => void go(false) }, { text: 'Cancel', style: 'cancel' }]);
  };
  const generate = async () => {
    if (!person || !garment) return;
    setBusy(true); setError(undefined); setResult(undefined); setSaved(false); setSince(Date.now());
    try {
      const r = await ai.tryOn({ personAssetId: person, garmentItemIds: [garment], idempotencyKey: key.current });
      const j = await waitForJob(r.jobId);
      key.current = newIdempotencyKey();
      if (j.status !== 'SUCCEEDED') throw new Error(j.error ?? 'The try-on could not finish. Please try again.');
      setResult(await ai.getTryOn(r.requestId)); haptic.success();
    } catch (e) { haptic.warn(); setError(e); } finally { setBusy(false); }
  };
  const res = result?.results[0];
  const thumbW = 112;
  const canvasW = two ? Math.min((Math.min(m.full, 1180) - space.xl * 3) * 0.55, 620) : capWidth(m.full) - space.xl * 2;
  const sel = (on: boolean) => ({ borderWidth: on ? 2 : 0, borderColor: t.text });

  const consent = consents.data && !consented ? (
    <Animated.View entering={FadeInDown.duration(420).easing(ease).withInitialValues(rise)} style={{ gap: space.m, paddingBottom: space.s }}>
      <Overline>Private by design</Overline>
      <Display size={30}>Your photos stay on this Mac.</Display>
      <Txt v="subhead" color={t.text2}>Try-on runs on your own local server. Body photos are encrypted and never sent to an outside AI service. Turn this off any time in Me › Privacy.</Txt>
      <Btn title="Allow private try-on" icon="lock.shield" testID="consent-local" style={{ alignSelf: 'flex-start' }}
        onPress={async () => { await profile.setConsent('BODY_PHOTO_PROCESSING_LOCAL', true); haptic.success(); await qc.invalidateQueries({ queryKey: ['consents'] }); }} />
      <Hairline style={{ marginTop: space.m }} />
    </Animated.View>
  ) : null;

  const step = (n: string, title: string) => (
    <View style={{ gap: 4 }}><Overline>{n}</Overline><Display size={26}>{title}</Display></View>
  );

  const pickers = (
    <>
      {step('01 · You', 'Choose your photo')}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -space.xl, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: space.xl, gap: 10 }}>
        <Pressy onPress={addPhoto} accessibilityRole="button" accessibilityLabel="Add a full-body photo" testID="tryon-add-photo"
          style={{ width: thumbW, height: thumbW * 1.4, borderRadius: radius.m, borderWidth: 1, borderColor: t.text3, alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          <Icon name={uploading ? 'hourglass' : 'plus'} size={20} color={t.text} weight="light" />
          <Txt v="caption" color={t.text2} style={{ textAlign: 'center' }}>{uploading ? 'Uploading' : 'Add photo'}</Txt>
        </Pressy>
        {photos.data?.map((p) => (
          <Pressy key={p.id} testID={`person-${p.id}`} onPress={() => { haptic.select(); setPerson(p.id); }} accessibilityRole="button" accessibilityLabel="Your photo" accessibilityState={{ selected: person === p.id }} hapticOnPress={false}>
            <AuthImage assetId={p.id} fit="cover" style={[{ width: thumbW, height: thumbW * 1.4, borderRadius: radius.m }, sel(person === p.id)]} />
          </Pressy>
        ))}
      </ScrollView>

      <View style={{ height: space.m }} />
      {step('02 · The piece', 'Pick something to try')}
      {ready.length === 0
        ? <Txt v="subhead" color={t.text2}>Add tops, bottoms or dresses to your closet to try them on.</Txt>
        : <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -space.xl, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: space.xl, gap: 10 }}>
          {ready.map((i) => (
            <Pressy key={i.id} testID={`garment-${i.id}`} onPress={() => { haptic.select(); setGarment(i.id); }} accessibilityRole="button" accessibilityLabel={i.name} accessibilityState={{ selected: garment === i.id }} hapticOnPress={false}>
              <AuthImage assetId={i.processedAssetId} bg={tileFor(t, i.id)} inset={thumbW * 0.08} style={[{ width: thumbW, height: thumbW * 1.2, borderRadius: radius.m }, sel(garment === i.id)]} />
            </Pressy>
          ))}
        </ScrollView>}

      <Btn title="Try it on" icon="sparkles" testID="tryon-go" onPress={generate} busy={busy} disabled={!consented || !person || !garment} style={{ marginTop: space.s }} />
      <Err error={error} />
      {!photos.data?.length && !res && <Txt v="footnote" color={t.text2}>Tip: a full-body photo against a plain wall gives the best results. <Txt v="footnote" color={t.text} style={{ textDecorationLine: 'underline' }} onPress={() => router.navigate('/me/body')}>Body & fit</Txt></Txt>}
    </>
  );

  const result_ = res && !busy ? (
    <Animated.View entering={FadeInDown.duration(420).easing(ease).withInitialValues(rise)} style={{ gap: space.m }}>
      <View>
        <AuthImage assetId={res.assetId} fit="contain" style={{ width: canvasW, height: canvasW * 1.5, borderRadius: radius.l }} />
        <View style={{ position: 'absolute', top: 12, left: 12, paddingVertical: 5, paddingHorizontal: 10, borderRadius: 999, backgroundColor: res.isMock ? 'rgba(168,116,42,0.92)' : 'rgba(28,27,23,0.75)' }}>
          <Txt v="caption" color="#FFFFFF" style={{ fontWeight: '600', letterSpacing: 0.6 }}>{res.isMock ? 'TEST IMAGE · not real AI' : 'AI preview'}</Txt>
        </View>
      </View>
      <Txt v="footnote" color={t.text2}>{res.disclaimer}</Txt>
      <Btn kind="secondary" icon={saved ? 'checkmark' : 'bookmark'} title={saved ? 'Saved to lookbook' : 'Save to lookbook'} disabled={saved}
        onPress={() => outfits.saveLook({ tryOnResultId: res.id }).then(() => { setSaved(true); haptic.success(); }).catch(setError)} />
    </Animated.View>
  ) : null;

  const placeholder = (
    <View style={{ width: canvasW, height: canvasW * 1.4, borderRadius: radius.l, backgroundColor: t.cardAlt, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 32 }}>
      <Display size={26} style={{ textAlign: 'center' }}>Your look appears here</Display>
      <Txt v="subhead" color={t.text2} style={{ textAlign: 'center' }}>Choose a photo of you and a piece, then tap Try it on.</Txt>
    </View>
  );

  if (two) return (
    <Screen onLayout={m.onLayout} maxWidth={1180}>
      {consent}
      <View style={{ flexDirection: 'row', gap: space.xl, alignItems: 'flex-start' }}>
        <View style={{ flex: 1, gap: space.l, minWidth: 0 }}>{pickers}</View>
        <View style={{ width: canvasW, gap: space.m }}>
          {busy && <Working since={since} />}
          {result_}
          {!busy && !res && placeholder}
        </View>
      </View>
    </Screen>
  );
  return (
    <Screen onLayout={m.onLayout}>
      {consent}
      {pickers}
      {busy && <Working since={since} />}
      {result_}
    </Screen>
  );
}
