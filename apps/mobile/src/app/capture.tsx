import { CameraView, useCameraPermissions, type CameraType } from 'expo-camera';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { captureResult } from '../core/capture-result';
import { pickFromGallery } from '../core/picker';
import { profile, type Picked } from '../core/services';
import { PRIVACY_NOTE, TIPS, type CaptureKind } from '../features/capture/tips';
import { Btn, Display, Err, Icon, IconBtn, Overline, Pressy, Txt, haptic, ease, rise } from '../ui/kit';
import { palette, space, useTheme } from '../ui/theme';

const INK = '#1C1B17';
type Phase = 'tips' | 'camera' | 'nocamera' | 'review';
type Check = { state: 'idle' | 'checking' | 'done'; available?: boolean; advice: string[]; assetId?: string };

/** Line-up guide for a full-body photo: head near the top line, shoes above the bottom line. */
function Silhouette({ top, bottom }: { top: number; bottom: number }) {
  const c = 'rgba(255,255,255,0.85)';
  const line = { position: 'absolute' as const, left: '12%' as const, right: '12%' as const, height: 1, backgroundColor: 'rgba(255,255,255,0.55)' };
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top, bottom, alignItems: 'center' }}>
      <View style={[line, { top: 0 }]} />
      <View style={[line, { bottom: 0 }]} />
      <View style={{ position: 'absolute', top: 10, bottom: 10, aspectRatio: 0.36, alignItems: 'center' }}>
        <View style={{ width: '30%', aspectRatio: 0.82, borderRadius: 999, borderWidth: 2, borderColor: c, borderStyle: 'dashed' }} />
        <View style={{ width: '82%', flex: 0.46, marginTop: 6, borderTopLeftRadius: 40, borderTopRightRadius: 40, borderRadius: 16, borderWidth: 2, borderColor: c, borderStyle: 'dashed' }} />
        <View style={{ flexDirection: 'row', gap: 8, flex: 0.54, width: '52%', marginTop: 4 }}>
          <View style={{ flex: 1, borderRadius: 14, borderWidth: 2, borderColor: c, borderStyle: 'dashed' }} />
          <View style={{ flex: 1, borderRadius: 14, borderWidth: 2, borderColor: c, borderStyle: 'dashed' }} />
        </View>
      </View>
    </View>
  );
}

/** Corner brackets framing a garment, with a margin on every side. */
function Frame({ top, bottom }: { top: number; bottom: number }) {
  const k = { position: 'absolute' as const, width: 34, height: 34, borderColor: 'rgba(255,255,255,0.9)' };
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top, bottom, left: '10%', right: '10%' }}>
      <View style={[k, { top: 0, left: 0, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: 14 }]} />
      <View style={[k, { top: 0, right: 0, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: 14 }]} />
      <View style={[k, { bottom: 0, left: 0, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: 14 }]} />
      <View style={[k, { bottom: 0, right: 0, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: 14 }]} />
    </View>
  );
}

export default function Capture() {
  const t = useTheme();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { kind: k } = useLocalSearchParams<{ kind?: string }>();
  const kind: CaptureKind = k === 'garment' ? 'garment' : 'person';
  const tips = TIPS[kind];
  const [phase, setPhase] = useState<Phase>('tips');
  const [step, setStep] = useState(0);
  const [perm, requestPerm] = useCameraPermissions();
  const [facing, setFacing] = useState<CameraType>('back');
  const [timer, setTimer] = useState<0 | 3 | 10>(kind === 'person' ? 3 : 0);
  const [count, setCount] = useState(0);
  const [shot, setShot] = useState<Picked>();
  const [check, setCheck] = useState<Check>({ state: 'idle', advice: [] });
  const [error, setError] = useState<unknown>();
  const cam = useRef<CameraView>(null);
  const tick = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => () => clearInterval(tick.current), []);
  const narrow = Math.min(width, 560);

  const openCamera = async () => {
    setError(undefined);
    const p = perm?.granted ? perm : await requestPerm();
    if (!p.granted) { setError(new Error('Camera access is off. You can allow it in Settings, or choose a photo from your library.')); return; }
    setPhase('camera');
  };
  const fromLibrary = async () => {
    setError(undefined);
    try { const p = await pickFromGallery(); if (p) await review(p); } catch (e) { setError(e); }
  };

  /** Person photos are uploaded (encrypted) and checked on this machine; garment photos go back to Add as they are. */
  const review = async (p: Picked) => {
    setShot(p); setPhase('review'); haptic.select();
    setCheck({ state: 'checking', advice: [] });
    if (kind === 'garment') {
      let r: { available: boolean; advice: string[] } = { available: false, advice: [] };
      try { r = await profile.checkGarmentPhoto(p); } catch { /* checker offline: tips only */ }
      setCheck({ state: 'done', available: r.available, advice: r.advice });
      if (r.available) (r.advice.length ? haptic.warn : haptic.success)();
      return;
    }
    try {
      const a = await profile.uploadBodyPhoto(p, 'tryon');
      await qc.invalidateQueries({ queryKey: ['bodyPhotos'] });
      let r: { available: boolean; advice: string[] } = { available: false, advice: [] };
      try { r = await profile.checkPhoto(a.id); } catch { /* consent not given yet or checker offline: tips only */ }
      setCheck({ state: 'done', available: r.available, advice: r.advice, assetId: a.id });
      if (r.available) (r.advice.length ? haptic.warn : haptic.success)();
    } catch (e) { setCheck({ state: 'idle', advice: [] }); setError(e); }
  };

  const shoot = async () => {
    const snap = async () => {
      try {
        const pic = await cam.current?.takePictureAsync({ quality: 0.9, exif: false });
        if (pic) await review({ uri: pic.uri, mimeType: 'image/jpeg', fileName: 'capture.jpg' });
      } catch (e) { setError(e); }
    };
    if (!timer) { haptic.tap(); return void snap(); }
    setCount(timer);
    clearInterval(tick.current);
    tick.current = setInterval(() => setCount((c) => {
      if (c <= 1) { clearInterval(tick.current); void snap(); return 0; }
      haptic.select(); return c - 1;
    }), 1000);
  };

  const retake = async () => {
    const id = check.assetId;
    setShot(undefined); setCheck({ state: 'idle', advice: [] }); setError(undefined);
    setPhase(perm?.granted ? 'camera' : 'tips');
    if (id) { await profile.deleteAsset(id).catch(() => undefined); await qc.invalidateQueries({ queryKey: ['bodyPhotos'] }); }
  };
  const use = () => {
    if (kind === 'person' && check.assetId) captureResult.emit({ kind: 'person', assetId: check.assetId });
    if (kind === 'garment' && shot) captureResult.emit({ kind: 'garment', picked: shot });
    haptic.success(); router.back();
  };

  /* Tips, one at a time */
  if (phase === 'tips') {
    const tip = tips[step];
    const last = step === tips.length - 1;
    return (
      <View style={{ flex: 1, backgroundColor: t.bg, paddingTop: insets.top + 12, paddingBottom: insets.bottom + 20 }}>
        <View style={{ width: '100%', maxWidth: narrow, alignSelf: 'center', paddingHorizontal: space.xl, flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <IconBtn name="xmark" label="Close" color={t.text2} onPress={() => router.back()} size={34} />
            {!last && <Txt v="subhead" color={t.text2} onPress={() => setStep(tips.length - 1)} accessibilityRole="button" testID="capture-skip">Skip tips</Txt>}
          </View>
          <View style={{ flexDirection: 'row', gap: 4, marginTop: space.l }}>
            {tips.map((_, i) => <View key={i} style={{ flex: 1, height: 3, borderRadius: 2, backgroundColor: i <= step ? t.text : t.separator }} />)}
          </View>

          <Animated.View key={step} entering={FadeInDown.duration(380).easing(ease).withInitialValues(rise)} exiting={FadeOut.duration(120)} style={{ flex: 1, justifyContent: 'center', gap: 14 }}>
            <View style={{ width: 88, height: 88, borderRadius: 44, backgroundColor: kind === 'person' ? palette.peach : '#E9EAD9', alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}>
              <Icon name={tip.icon} size={36} color={INK} weight="light" />
            </View>
            <Overline>{kind === 'person' ? 'Your try-on photo' : 'Photographing a piece'} · {step + 1} of {tips.length}</Overline>
            <Display size={34}>{tip.title}</Display>
            <Txt v="body" color={t.text2}>{tip.body}</Txt>
            {last && kind === 'person' && (
              <View style={{ flexDirection: 'row', gap: 10, marginTop: space.l, padding: 16, borderRadius: 18, backgroundColor: t.cardAlt }}>
                <Icon name="lock.shield" size={18} color={t.text} weight="light" />
                <Txt v="footnote" color={t.text2} style={{ flex: 1 }}>{PRIVACY_NOTE}</Txt>
              </View>)}
          </Animated.View>

          <Err error={error} />
          {last ? (
            <View style={{ gap: space.s, marginTop: space.m }}>
              <Btn title="Open camera" icon="camera" onPress={openCamera} testID="capture-camera" />
              <Btn kind="secondary" title="Choose from library" icon="photo.on.rectangle" onPress={fromLibrary} testID="capture-library" />
              {step > 0 && <Btn kind="plain" size="m" title="Back" onPress={() => setStep(step - 1)} />}
            </View>
          ) : (
            <View style={{ flexDirection: 'row', gap: space.s, marginTop: space.m }}>
              {step > 0 && <Btn kind="secondary" title="Back" onPress={() => setStep(step - 1)} style={{ flex: 1 }} />}
              <Btn title="Next" onPress={() => { haptic.select(); setStep(step + 1); }} testID="capture-next" style={{ flex: 2 }} />
            </View>
          )}
        </View>
      </View>
    );
  }

  /* Live camera with a line-up guide and a self-timer */
  if (phase === 'camera' || phase === 'nocamera') {
    return (
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        {phase === 'camera'
          ? <CameraView ref={cam} style={{ flex: 1 }} facing={facing} mode="picture" onMountError={() => setPhase('nocamera')} />
          : (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12 }}>
              <Icon name="camera" size={34} color="#FFFFFF" weight="light" />
              <Display size={26} color="#FFFFFF" style={{ textAlign: 'center' }}>The camera isn’t available here</Display>
              <Txt v="subhead" color="rgba(255,255,255,0.7)" style={{ textAlign: 'center' }}>Choose a photo from your library instead.</Txt>
              <Btn title="Choose from library" icon="photo.on.rectangle" onPress={fromLibrary} style={{ marginTop: 8, backgroundColor: '#FFFFFF' }} />
            </View>)}
        {phase === 'camera' && (kind === 'person' ? <Silhouette top={insets.top + 70} bottom={insets.bottom + 190} /> : <Frame top={insets.top + 80} bottom={insets.bottom + 150} />)}

        <View style={{ position: 'absolute', top: insets.top + 10, left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <IconBtn name="xmark" label="Close" color="#FFFFFF" bg="rgba(0,0,0,0.35)" onPress={() => { clearInterval(tick.current); setCount(0); setPhase('tips'); }} />
          {phase === 'camera' && (
            <View style={{ paddingVertical: 7, paddingHorizontal: 12, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.35)' }}>
              <Txt v="footnote" color="#FFFFFF">{kind === 'person' ? 'Head below the top line, shoes above the bottom one' : 'Fit the whole piece inside the corners'}</Txt>
            </View>)}
          <View style={{ width: 38 }} />
        </View>

        {count > 0 && (
          <Animated.View key={count} entering={FadeIn.duration(200)} pointerEvents="none" style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}>
            <Display size={140} color="#FFFFFF">{count}</Display>
          </Animated.View>)}

        {phase === 'camera' && (
          <View style={{ position: 'absolute', left: 0, right: 0, bottom: insets.bottom + 18, alignItems: 'center', gap: 18 }}>
            {kind === 'person' && (
              <View style={{ flexDirection: 'row', gap: 6, padding: 4, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.35)' }}>
                {([0, 3, 10] as const).map((s) => (
                  <Pressy key={s} onPress={() => setTimer(s)} accessibilityRole="button" accessibilityLabel={s ? `${s} second timer` : 'No timer'} accessibilityState={{ selected: timer === s }}
                    style={{ paddingVertical: 7, paddingHorizontal: 14, borderRadius: 999, backgroundColor: timer === s ? '#FFFFFF' : 'transparent' }}>
                    <Txt v="footnote" color={timer === s ? INK : '#FFFFFF'} style={{ fontWeight: '600' }}>{s ? `${s}s` : 'Off'}</Txt>
                  </Pressy>
                ))}
              </View>)}
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', width: 260 }}>
              <IconBtn name="photo.on.rectangle" label="Choose from library" color="#FFFFFF" bg="rgba(0,0,0,0.35)" size={46} onPress={fromLibrary} />
              <Pressy onPress={shoot} disabled={count > 0} accessibilityRole="button" accessibilityLabel={timer ? `Take photo in ${timer} seconds` : 'Take photo'} testID="capture-shutter" scaleTo={0.94}
                style={{ width: 78, height: 78, borderRadius: 39, borderWidth: 4, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }}>
                <View style={{ width: 62, height: 62, borderRadius: 31, backgroundColor: count > 0 ? 'rgba(255,255,255,0.5)' : '#FFFFFF' }} />
              </Pressy>
              <IconBtn name="camera.rotate" label="Switch camera" color="#FFFFFF" bg="rgba(0,0,0,0.35)" size={46} onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))} />
            </View>
          </View>)}
        {!!error && <View style={{ position: 'absolute', left: 16, right: 16, bottom: insets.bottom + 150 }}><Err error={error} /></View>}
      </View>
    );
  }

  /* Review: the photo, then the check's advice (person) or a short recap (garment) */
  const checking = check.state === 'checking';
  const advice = check.advice;
  const good = check.state === 'done' && check.available && advice.length === 0;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + 28 }}>
      <View style={{ width: '100%', maxWidth: narrow, alignSelf: 'center', paddingHorizontal: space.xl, gap: space.l }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <IconBtn name="xmark" label="Close" color={t.text2} onPress={() => router.back()} size={34} />
        </View>
        <View style={{ borderRadius: 24, overflow: 'hidden', backgroundColor: palette.honey, height: Math.min(narrow * 1.15, 520) }}>
          {shot && <Image source={{ uri: shot.uri }} style={{ flex: 1 }} contentFit="contain" transition={200} />}
          {checking && (
            <Animated.View entering={FadeIn} style={{ position: 'absolute', left: 14, bottom: 14, flexDirection: 'row', gap: 8, alignItems: 'center', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 999, backgroundColor: 'rgba(28,27,23,0.78)' }}>
              <Icon name="sparkles" size={14} color="#FFFFFF" />
              <Txt v="footnote" color="#FFFFFF">Checking the photo…</Txt>
            </Animated.View>)}
        </View>

        {check.state === 'done' && (
          <Animated.View entering={FadeInDown.duration(380).easing(ease).withInitialValues(rise)} style={{ gap: space.m }}>
            {good && <><Overline>Photo check</Overline><Display size={28}>Looks great.</Display><Txt v="subhead" color={t.text2}>{kind === 'person' ? 'Clear, well lit and full length. This should give a good result.' : 'The whole piece is clear and in frame.'}</Txt></>}
            {check.available && advice.length > 0 && (
              <>
                <Overline>Photo check</Overline>
                <Display size={28}>Retake for a better result</Display>
                <View style={{ gap: 10 }}>
                  {advice.map((a, i) => (
                    <View key={i} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
                      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: t.text, marginTop: 8 }} />
                      <Txt v="body" style={{ flex: 1 }}>{a}</Txt>
                    </View>))}
                </View>
                <Txt v="footnote" color={t.text2}>{kind === 'person' ? 'You can still use this photo. Try-on works with it, the result just won’t be as good.' : 'You can still use this photo. The catalogue image just won’t be as clean.'}</Txt>
              </>)}
            {!check.available && <Txt v="subhead" color={t.text2}>The photo check isn’t available right now. If you followed the tips, you’re good to go.</Txt>}
          </Animated.View>)}

        <Err error={error} />
        <View style={{ flexDirection: 'row', gap: space.s }}>
          <Btn kind="secondary" title="Retake" icon="arrow.counterclockwise" onPress={retake} style={{ flex: 1 }} testID="capture-retake" />
          <Btn title={advice.length ? 'Use anyway' : 'Use photo'} icon="checkmark" onPress={use} disabled={checking || (kind === 'person' && !check.assetId)} style={{ flex: 1.4 }} testID="capture-use" />
        </View>
      </View>
    </ScrollView>
  );
}
