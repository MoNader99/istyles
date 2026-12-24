import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, FadeIn, FadeInDown, ZoomIn, cancelAnimation, interpolate, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { Icon, PersonImage, Txt, ease, rise } from '../../ui/kit';
import { STUDIO, useTheme } from '../../ui/theme';

const INK = '#17160F';
export const STUDIO_STEPS = ['Reading your photo', 'Setting up the studio', 'Keeping it you', 'Final touches'];
const AT = [0, 0.16, 0.42, 0.84];

/**
 * Your photo while the studio photo of you is made: a soft light passes over it again and again, like a studio
 * being lit. When the studio photo arrives it fades in over the original and gets the AI label.
 */
export function StudioStage({ uri, studioId, making, width, height }: { uri?: string; studioId?: string; making: boolean; width: number; height: number }) {
  const reduce = useReducedMotion();
  const sweep = useSharedValue(0);
  const breathe = useSharedValue(0);
  useEffect(() => {
    if (!making || reduce) return;
    sweep.value = withRepeat(withTiming(1, { duration: 2600, easing: Easing.bezier(0.45, 0, 0.25, 1) }), -1, false);
    breathe.value = withRepeat(withTiming(1, { duration: 3200, easing: Easing.inOut(Easing.quad) }), -1, true);
    return () => { cancelAnimation(sweep); cancelAnimation(breathe); };
  }, [making, reduce, sweep, breathe]);
  const band = useAnimatedStyle(() => ({ transform: [{ translateY: interpolate(sweep.value, [0, 1], [-height * 0.45, height]) }] }));
  const glow = useAnimatedStyle(() => ({ opacity: interpolate(breathe.value, [0, 1], [0.25, 0.5]) }));
  return (
    <View style={{ width, height, borderRadius: 32, backgroundColor: STUDIO, overflow: 'hidden', borderCurve: 'continuous' }} accessibilityLabel={studioId ? 'Your AI studio photo' : 'Your photo'}>
      {uri && <Image source={{ uri }} contentFit="contain" style={StyleSheet.absoluteFill} transition={200} />}
      {making && <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#F4EFE7' }, glow]} />}
      {making && !reduce && (
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, height: height * 0.45 }, band]}>
          <LinearGradient colors={['rgba(255,252,246,0)', 'rgba(255,252,246,0.85)', 'rgba(255,252,246,0)']} style={{ flex: 1 }} />
        </Animated.View>)}
      {studioId && (
        <Animated.View entering={FadeIn.duration(900)} style={StyleSheet.absoluteFill}>
          <PersonImage assetId={studioId} style={{ flex: 1, borderRadius: 0 }} />
          <Animated.View entering={ZoomIn.delay(500).duration(380)} style={{ position: 'absolute', left: 14, top: 14, flexDirection: 'row', gap: 6, alignItems: 'center', paddingVertical: 6, paddingHorizontal: 11, borderRadius: 999, backgroundColor: 'rgba(255,252,246,0.94)' }}>
            <Icon name="sparkles" size={12} color={INK} />
            <Txt v="caption" color={INK} style={{ fontWeight: '600' }}>AI studio photo</Txt>
          </Animated.View>
        </Animated.View>)}
    </View>
  );
}

/** The named step and a bar that moves honestly toward the usual time, never claiming to be done before it is. */
export function StudioProgress({ since, usualS = 45 }: { since: number; usualS?: number }) {
  const t = useTheme();
  const [now, setNow] = useState(since);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(id); }, []);
  const secs = Math.max(0, (now - since) / 1000);
  const f = Math.min(0.94, 1 - Math.exp(-secs / (usualS * 0.6)));
  const step = AT.reduce((k, a, i) => (f >= a ? i : k), 0);
  const left = Math.max(0, Math.round(usualS - secs));
  return (
    <View style={{ gap: 10 }} accessibilityLiveRegion="polite" accessibilityLabel={`${STUDIO_STEPS[step]}. ${left > 0 ? `About ${left} seconds left.` : 'Almost there.'}`}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
        <Animated.View key={step} entering={FadeInDown.duration(320).easing(ease).withInitialValues(rise)} style={{ flexShrink: 1 }}>
          <Txt v="headline" numberOfLines={1}>{STUDIO_STEPS[step]}…</Txt>
        </Animated.View>
        <Txt v="footnote" color={t.text2} style={{ fontVariant: ['tabular-nums'] }}>{left > 0 ? `about ${left}s` : 'almost there'}</Txt>
      </View>
      <View style={{ height: 3, borderRadius: 2, backgroundColor: t.fill, overflow: 'hidden' }}>
        <View style={{ height: 3, width: `${f * 100}%`, borderRadius: 2, backgroundColor: t.text }} />
      </View>
    </View>
  );
}
