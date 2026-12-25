import { CameraView, useCameraPermissions, type CameraType } from 'expo-camera';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Linking, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { captureResult } from '../core/capture-result';
import { pickFromGallery } from '../core/picker';
import { poses, profile, type Picked } from '../core/services';
import { faceTip, studioPending } from '../features/studio-pending';
import { StudioProgress, StudioStage } from '../features/capture/studio-stage';
import { Banner, Btn, Display, Err, Icon, IconBtn, Pressy, Spinner, Txt, ease, haptic, rise, type SymbolName } from '../ui/kit';
import { STUDIO, space, useTheme } from '../ui/theme';

const INK = '#17160F';
type Kind = 'person' | 'garment';
/** studio: the studio photo of you is being made from the upload (or has just been made, or wasn't possible). */
type Phase = 'intro' | 'camera' | 'nocamera' | 'review' | 'studio';
type Check = { state: 'idle' | 'checking' | 'done'; available?: boolean; issues: string[]; advice: string[]; assetId?: string };
/** The AI studio photo made from an upload of you (on the home PC): making, made (studioId), or not possible (the upload is used). */
type Studio = { state: 'none' | 'done' | 'failed'; studioId?: string; retake?: boolean; reason?: string } | { state: 'making'; since: number; studioId?: undefined };
const RULES: { icon: SymbolName; text: string }[] = [
  { icon: 'figure.stand', text: 'Head to shoes in the frame' },
  { icon: 'sun.max', text: 'A plain wall and soft, even light' },
  { icon: 'tshirt', text: 'Fitted clothes, arms relaxed' },
];

/** Line-up guide for a full-body photo: a realistic contour (CC0, assets/capture/CREDITS.md) between head and feet lines. */
function Silhouette({ top, bottom }: { top: number; bottom: number }) {
  const line = { position: 'absolute' as const, left: '14%' as const, right: '14%' as const, height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.4)' };
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top, bottom }}>
      <View style={[line, { top: 0 }]} />
      <View style={[line, { bottom: 0 }]} />
      <Image source={require('../../assets/capture/body-guide.png')} contentFit="contain" style={{ position: 'absolute', top: 6, bottom: 6, left: 0, right: 0 }} />
    </View>
  );
}

/** Corner brackets framing a garment. */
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

/**
 * Photo capture. A photo of you: three rules, then camera or library; once uploaded, the studio photo of you is made
 * (it can take a while, and you can leave), and shown when it is ready. A piece: straight to a framed camera (the Add
 * sheet already offered the library), then a quick check.
 */
export default function Capture() {
  const t = useTheme();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { kind: k } = useLocalSearchParams<{ kind?: string }>();
  const kind: Kind = k === 'garment' ? 'garment' : 'person';
  const consents = useQuery({ queryKey: ['consents'], queryFn: profile.consents, enabled: kind === 'person' });
  const consented = !!consents.data?.BODY_PHOTO_PROCESSING_LOCAL?.granted;
  const [phase_, setPhase] = useState<Phase>(kind === 'person' ? 'intro' : 'camera');
  const [perm, requestPerm] = useCameraPermissions();
  const [facing, setFacing] = useState<CameraType>('back');
  const [timer, setTimer] = useState<0 | 3 | 10>(kind === 'person' ? 3 : 0);
  const [count, setCount] = useState(0);
  const [shot, setShot] = useState<Picked>();
  const [check, setCheck] = useState<Check>({ state: 'idle', issues: [], advice: [] });
  const [error, setError] = useState<unknown>();
  const [studio, setStudio] = useState<Studio>({ state: 'none' });
  const live = useRef(true);
  const studioJob = useRef<string>(undefined);
  const upload = useRef<string>(undefined);   // the photo as taken (kept private; usable instead of the studio photo)
  const [uploadId, setUploadId] = useState<string>(); // the same id, for what the screen shows
  useEffect(() => () => { live.current = false; }, []);
  const cam = useRef<CameraView>(null);
  const tick = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => () => clearInterval(tick.current), []);
  const narrow = Math.min(width, 560);
  // While this screen shows the studio photo being made, no message is needed when it is done.
  const watched = studio.state === 'making' ? uploadId : undefined;
  useEffect(() => (watched ? studioPending.watch(watched) : undefined), [watched]);

  // A piece goes straight to the camera: ask for access once, in context.
  useEffect(() => {
    if (kind !== 'garment' || phase_ !== 'camera' || !perm || perm.granted || !perm.canAskAgain) return;
    void requestPerm().then((p) => { if (!p.granted) setPhase('nocamera'); });
  }, [kind, phase_, perm, requestPerm]);
  // camera access was refused for good: say so instead of showing a black camera
  const phase: Phase = kind === 'garment' && phase_ === 'camera' && perm && !perm.granted && !perm.canAskAgain ? 'nocamera' : phase_;

  /** A photo of you is only processed (checked, made into a studio photo) with consent; the button says so. */
  const allow = async () => {
    if (kind !== 'person' || consented) return;
    await profile.setConsent('BODY_PHOTO_PROCESSING_LOCAL', true);
    await qc.invalidateQueries({ queryKey: ['consents'] });
  };
  const openCamera = async () => {
    setError(undefined);
    try { await allow(); } catch (e) { setError(e); return; }
    const p = perm?.granted ? perm : await requestPerm();
    if (!p.granted) { setPhase('nocamera'); return; }
    setPhase('camera');
  };
  const fromLibrary = async () => {
    setError(undefined);
    try { await allow(); const p = await pickFromGallery(); if (p) await review(p); } catch (e) { setError(e); }
  };

  /** Photos of you are stored encrypted and checked on this machine; photos of a piece go back to Add as they are. */
  const review = async (p: Picked) => {
    setShot(p); setPhase('review'); haptic.select();
    setCheck({ state: 'checking', issues: [], advice: [] });
    if (kind === 'garment') {
      let r: { available: boolean; issues: string[]; advice: string[] } = { available: false, issues: [], advice: [] };
      try { r = await profile.checkGarmentPhoto(p); } catch { /* checker offline */ }
      setCheck({ state: 'done', available: r.available, issues: r.issues, advice: r.advice });
      if (r.available) (r.advice.length ? haptic.warn : haptic.success)();
      return;
    }
    setStudio({ state: 'none' });
    try {
      const a = await profile.uploadBodyPhoto(p, 'tryon');
      await qc.invalidateQueries({ queryKey: ['bodyPhotos'] });
      upload.current = a.id; setUploadId(a.id);
      if (a.studioJobId) void makeStudio(a.id, a.studioJobId);
      let r: { available: boolean; issues: string[]; advice: string[] } = { available: false, issues: [], advice: [] };
      try { r = await profile.checkPhoto(a.id); } catch { /* not consented yet, or checker offline */ }
      setCheck((c) => ({ state: 'done', available: r.available, issues: r.issues, advice: r.advice, assetId: c.assetId ?? a.id }));
      if (r.available && !a.studioJobId) (r.advice.length ? haptic.warn : haptic.success)();
    } catch (e) { setCheck({ state: 'idle', issues: [], advice: [] }); setError(e); }
  };

  /** The server turns the upload into a studio photo. If none passes its checks, the upload itself is the photo. */
  const makeStudio = async (uploadId: string, jobId: string) => {
    studioJob.current = jobId; setStudio({ state: 'making', since: Date.now() }); setPhase('studio');
    const out = await studioPending.start(qc, uploadId, jobId);   // keeps going (and shows in the photo lists) if this screen closes
    if (!live.current || studioJob.current !== jobId) return;
    const id = out.studioId;
    if (id) { setStudio({ state: 'done', studioId: id }); setCheck((c) => ({ ...c, assetId: id })); haptic.success(); }
    else { setStudio({ state: 'failed', retake: out.retake, reason: out.reason }); haptic.warn(); }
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

  /** Throw this photo away (and its studio photo, made or still coming) and take another. */
  const retake = async () => {
    const ids = [...new Set([check.assetId, upload.current, studio.studioId].filter(Boolean) as string[])];
    if (upload.current) studioPending.abandon(upload.current);
    setShot(undefined); setCheck({ state: 'idle', issues: [], advice: [] }); setError(undefined); setStudio({ state: 'none' }); studioJob.current = undefined; upload.current = undefined; setUploadId(undefined);
    setPhase(kind === 'person' && !perm?.granted ? 'intro' : 'camera');
    if (ids.length) { await Promise.all(ids.map((id) => profile.deleteAsset(id).catch(() => undefined))); await qc.invalidateQueries({ queryKey: ['bodyPhotos'] }); }
  };
  /** Ask the home PC for a studio photo again (none was started, or the last one wasn't possible). */
  const restudio = async () => {
    if (!upload.current) return;
    setError(undefined);
    try { const r = await poses.studio(upload.current); void makeStudio(upload.current, r.jobId); } catch (e) { setError(e); }
  };
  const use = (original?: boolean) => {
    const id = original ? upload.current : check.assetId;
    if (kind === 'person' && id) captureResult.emit({ kind: 'person', assetId: id });
    if (kind === 'garment' && shot) captureResult.emit({ kind: 'garment', picked: shot });
    haptic.success(); router.back();
  };

  /* A photo of you: everything on one screen */
  if (phase === 'intro') {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + 24, flexGrow: 1 }}>
        <View style={{ width: '100%', maxWidth: narrow, alignSelf: 'center', paddingHorizontal: space.xl, gap: space.xl, flex: 1 }}>
          <IconBtn name="xmark" label="Close" color={t.text2} onPress={() => router.back()} size={34} />
          <Animated.View entering={FadeInDown.duration(420).easing(ease).withInitialValues(rise)} style={{ gap: 28, flex: 1 }}>
            <View style={{ flexDirection: 'row', gap: space.xl, alignItems: 'center' }}>
              <View style={{ width: 108, height: 160, borderRadius: 22, backgroundColor: STUDIO, alignItems: 'center', justifyContent: 'center', borderCurve: 'continuous' }}>
                <Image source={require('../../assets/capture/body-guide.png')} contentFit="contain" tintColor="rgba(23,22,15,0.55)" style={{ width: 70, height: 136 }} />
              </View>
              <View style={{ flex: 1, gap: 6 }}>
                <Display size={34}>A photo of you</Display>
                <Txt v="subhead" color={t.text2}>We turn it into a studio photo of you to dress.</Txt>
              </View>
            </View>
            <View style={{ gap: 14 }}>
              {RULES.map((r) => (
                <View key={r.text} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                  <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: t.fill, alignItems: 'center', justifyContent: 'center' }}><Icon name={r.icon} size={16} color={t.text} /></View>
                  <Txt v="callout" style={{ flex: 1 }}>{r.text}</Txt>
                </View>))}
            </View>
            <Txt v="footnote" color={t.text2}>Tip: prop your phone at chest height, 2–3 m away, and use the 3-second timer.</Txt>
          </Animated.View>
          {consents.data && !consented && <Banner icon="lock.shield" tone="privacy">Your photo is processed only on your Mac and home PC. Continuing allows that; you can turn it off in your profile.</Banner>}
          <Err error={error} />
          <View style={{ gap: space.s }}>
            <Btn title={consents.data && !consented ? 'Allow & take photo' : 'Take photo'} icon="camera" onPress={openCamera} testID="capture-camera" />
            <Btn kind="secondary" title={consents.data && !consented ? 'Allow & choose a photo' : 'Choose from library'} icon="photo.on.rectangle" onPress={fromLibrary} testID="capture-library" />
          </View>
        </View>
      </ScrollView>
    );
  }

  /* Camera (or the honest fallback when there is none, or access is off) */
  if (phase === 'camera' || phase === 'nocamera') {
    const denied = phase === 'nocamera' && perm && !perm.granted;
    return (
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        {phase === 'camera' && perm?.granted
          ? <CameraView ref={cam} style={{ flex: 1 }} facing={facing} mode="picture" onMountError={() => setPhase('nocamera')} />
          : phase === 'nocamera' ? (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 12 }}>
              <Icon name="camera" size={34} color="#FFFFFF" weight="light" />
              <Display size={28} color="#FFFFFF" style={{ textAlign: 'center' }}>{denied ? 'Camera access is off' : 'No camera here'}</Display>
              <Txt v="subhead" color="rgba(255,255,255,0.7)" style={{ textAlign: 'center' }}>{denied ? 'Allow it in Settings, or use a photo you already have.' : 'Use a photo you already have instead.'}</Txt>
              <View style={{ gap: 10, marginTop: 8, alignSelf: 'stretch', maxWidth: 340, width: '100%', alignItems: 'stretch' }}>
                {denied && <Btn kind="light" title="Open Settings" icon="gear" onPress={() => void Linking.openSettings()} />}
                <Btn kind={denied ? 'secondary' : 'light'} title="Choose from library" icon="photo.on.rectangle" onPress={fromLibrary} style={denied ? { backgroundColor: 'rgba(255,255,255,0.14)' } : undefined} testID="capture-nocamera-library" />
              </View>
            </View>) : <View style={{ flex: 1 }} />}
        {phase === 'camera' && perm?.granted && (kind === 'person' ? <Silhouette top={insets.top + 70} bottom={insets.bottom + 190} /> : <Frame top={insets.top + 80} bottom={insets.bottom + 150} />)}

        <View style={{ position: 'absolute', top: insets.top + 10, left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <IconBtn name="xmark" label="Close" color="#FFFFFF" bg="rgba(0,0,0,0.35)"
            onPress={() => { clearInterval(tick.current); setCount(0); if (kind === 'person') setPhase('intro'); else router.back(); }} />
          {phase === 'camera' && (
            <View style={{ paddingVertical: 7, paddingHorizontal: 12, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.35)', flexShrink: 1, marginHorizontal: 8 }}>
              <Txt v="footnote" color="#FFFFFF" numberOfLines={1}>{kind === 'person' ? 'Head below the top line, shoes above the bottom' : 'The whole piece inside the corners'}</Txt>
            </View>)}
          <View style={{ width: 40 }} />
        </View>

        {count > 0 && (
          <Animated.View key={count} entering={FadeIn.duration(200)} pointerEvents="none" style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}>
            <Display size={150} color="#FFFFFF">{count}</Display>
          </Animated.View>)}

        {phase === 'camera' && perm?.granted && (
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
            {/* shutter centred; flip on the right; the left is left empty on purpose (no second way to the library) */}
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', width: 260 }}>
              <View style={{ width: 46 }} />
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

  /* The studio photo of you: being made (it can take a while), ready, or not possible */
  if (phase === 'studio') {
    const stageW = Math.min(narrow - space.xl * 2, (height - insets.top - insets.bottom) * 0.5);
    const making = studio.state === 'making';
    const tip = check.state === 'done' && check.available && check.advice.length > 0 ? check.advice[0] : undefined;
    return (
      <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + 28, flexGrow: 1 }} testID="capture-studio-phase">
        <View style={{ width: '100%', maxWidth: narrow, alignSelf: 'center', paddingHorizontal: space.xl, gap: space.xl, flex: 1 }}>
          <IconBtn name="xmark" label={making ? 'Close. Your studio photo keeps being made.' : 'Close'} color={t.text2} onPress={() => router.back()} size={34} testID="capture-close" />
          <View style={{ alignSelf: 'center' }}>
            <StudioStage uri={shot?.uri} studioId={studio.studioId} making={making} width={stageW} height={stageW * 1.42} />
          </View>
          {making && (
            <Animated.View key="making" entering={FadeInDown.duration(420).easing(ease).withInitialValues(rise)} style={{ gap: space.l }}>
              <View style={{ gap: 8 }}>
                <Display size={34} testID="studio-making-title">Creating your studio self</Display>
                <Txt v="subhead" color={t.text2}>This may take a while. It’s the photo of you we’ll dress from now on.</Txt>
              </View>
              {studio.state === 'making' && <StudioProgress since={studio.since} />}
              {tip && (
                <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center', padding: 14, borderRadius: 18, backgroundColor: t.cardAlt, borderCurve: 'continuous' }}>
                  <Icon name="exclamationmark.circle" size={17} color={t.warn} />
                  <Txt v="footnote" style={{ flex: 1 }}>{tip}</Txt>
                  <Btn size="m" kind="secondary" title="Retake" onPress={retake} testID="capture-retake" />
                </View>)}
              <Btn kind="secondary" title="Continue in the background" onPress={() => router.back()} testID="capture-background" />
              <Txt v="caption" color={t.text3} style={{ textAlign: 'center' }}>You can leave. We’ll let you know when it’s ready.</Txt>
            </Animated.View>)}
          {studio.state === 'done' && (
            <Animated.View key="done" entering={FadeInDown.delay(400).duration(480).easing(ease).withInitialValues(rise)} style={{ gap: space.l }}>
              <View style={{ gap: 8 }}>
                <Display size={34} testID="studio-done-title">Meet your studio self</Display>
                <Txt v="subhead" color={t.text2}>Every try-on starts from this photo. Your original stays private.</Txt>
              </View>
              <View style={{ gap: space.s }}>
                <Btn title="Use this photo" icon="checkmark" onPress={() => use()} testID="capture-use" />
                <Btn kind="secondary" title="Retake" icon="arrow.counterclockwise" onPress={retake} testID="capture-retake" />
                <Btn kind="plain" size="m" title="Use my original instead" onPress={() => use(true)} testID="capture-original" />
              </View>
            </Animated.View>)}
          {studio.state === 'failed' && (
            <Animated.View key="failed" entering={FadeInDown.duration(420).easing(ease).withInitialValues(rise)} style={{ gap: space.l }}>
              {studio.retake ? <>
                {/* the face didn't match: a better photo is the fix, not another try with this one */}
                <View style={{ gap: 8 }}>
                  <Display size={32} testID="studio-failed-title">We couldn’t get your face right</Display>
                  <Txt v="subhead" color={t.text2} testID="studio-failed-tip">{faceTip(studio.reason)}</Txt>
                </View>
                <Err error={error} />
                <View style={{ gap: space.s }}>
                  <Btn title="Retake" icon="arrow.counterclockwise" onPress={retake} testID="capture-retake" />
                  <Btn kind="secondary" title="Use my photo as it is" onPress={() => use(true)} testID="capture-original" />
                </View>
              </> : <>
                <View style={{ gap: 8 }}>
                  <Display size={32} testID="studio-failed-title">We couldn’t make it this time</Display>
                  <Txt v="subhead" color={t.text2}>Use your photo as it is, or try again.</Txt>
                </View>
                <Err error={error} />
                <View style={{ gap: space.s }}>
                  <Btn title="Use my photo as it is" icon="checkmark" onPress={() => use(true)} testID="capture-original" />
                  <Btn kind="secondary" title="Try again" icon="arrow.clockwise" onPress={restudio} testID="capture-studio" />
                  <Btn kind="plain" size="m" title="Retake" onPress={retake} testID="capture-retake" />
                </View>
              </>}
            </Animated.View>)}
        </View>
      </ScrollView>
    );
  }

  /* Review: the photo, then the check (a piece; or a photo of you when no studio photo is being made) */
  const checking = check.state === 'checking';
  const blocked = kind === 'garment' && check.issues.includes('no_item');
  const good = check.state === 'done' && check.available && check.advice.length === 0;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: insets.bottom + 28 }}>
      <View style={{ width: '100%', maxWidth: narrow, alignSelf: 'center', paddingHorizontal: space.xl, gap: space.l }}>
        <IconBtn name="xmark" label="Close" color={t.text2} onPress={() => router.back()} size={34} />
        <View style={{ borderRadius: 28, overflow: 'hidden', backgroundColor: STUDIO, height: Math.min(narrow * 1.15, 520), borderCurve: 'continuous' }}>
          {shot && <Image source={{ uri: shot.uri }} style={{ flex: 1 }} contentFit="contain" transition={200} />}
          {checking && (
            <Animated.View entering={FadeIn} style={{ position: 'absolute', left: 14, bottom: 14, flexDirection: 'row', gap: 8, alignItems: 'center', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 999, backgroundColor: 'rgba(255,252,246,0.94)' }}>
              <Spinner size={13} color={INK} width={1.5} />
              <Txt v="footnote" color={INK}>{kind === 'person' ? 'Saving and checking your photo…' : 'Checking the photo…'}</Txt>
            </Animated.View>)}
        </View>

        {check.state === 'done' && (
          <Animated.View entering={FadeInDown.duration(380).easing(ease).withInitialValues(rise)} style={{ gap: space.m }}>
            {good && <><Display size={28}>Looks great.</Display><Txt v="subhead" color={t.text2}>{kind === 'person' ? 'Clear, well lit and full length.' : 'The whole piece is clear and in frame.'}</Txt></>}
            {check.available && check.advice.length > 0 && (
              <>
                <Display size={28}>{blocked ? 'We can’t see a piece here' : 'Retake for a better result'}</Display>
                <View style={{ gap: 8 }}>
                  {check.advice.map((a, i) => (
                    <View key={i} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
                      <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: t.text, marginTop: 9 }} />
                      <Txt v="body" style={{ flex: 1 }}>{a}</Txt>
                    </View>))}
                </View>
                {!blocked && <Txt v="footnote" color={t.text2}>You can still use it; the result just won’t be as good.</Txt>}
              </>)}
            {!check.available && <Txt v="subhead" color={t.text2}>The photo check is offline right now. If you followed the tips, you’re good to go.</Txt>}
            {kind === 'person' && uploadId && !checking && (
              <Btn size="m" kind="secondary" icon="sparkles" title="Make a studio photo of me" onPress={restudio} testID="capture-studio" style={{ alignSelf: 'flex-start' }} />)}
          </Animated.View>)}

        <Err error={error} />
        <View style={{ flexDirection: 'row', gap: space.s }}>
          <Btn kind="secondary" title="Retake" icon="arrow.counterclockwise" onPress={retake} style={{ flex: 1 }} testID="capture-retake" />
          <Btn title={check.advice.length ? 'Use anyway' : 'Use photo'} icon="checkmark" onPress={() => use()}
            disabled={checking || blocked || (kind === 'person' && !check.assetId)} style={{ flex: 1.4 }} testID="capture-use" />
        </View>
      </View>
    </ScrollView>
  );
}
