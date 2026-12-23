import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, FadeIn, FadeInDown, FadeOut, cancelAnimation, interpolate, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { Txt, ease, rise } from '../../ui/kit';

const INK = '#1C1B17';
const STEPS = ['Reading your photo', 'Laying out the pieces', 'Dressing you', 'Final touches'];
const AT = [0, 0.14, 0.34, 0.86];

/**
 * Shown over the person while a try-on renders. A soft light passes down the photo like fabric being laid,
 * the current step is named, and the bar moves honestly toward the usual time without ever claiming to be done.
 */
export function Dressing({ since, pieces, steps = STEPS, usualS, caption }: {
  since: number; pieces: number;
  /** Other long jobs (pose suggestions) name their own four steps, usual time and caption. */
  steps?: string[]; usualS?: number; caption?: string;
}) {
  const reduce = useReducedMotion();
  const [h, setH] = useState(0);
  const [now, setNow] = useState(Date.now());
  const sweep = useSharedValue(0);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(id); }, []);
  useEffect(() => {
    if (reduce) return;
    sweep.value = withRepeat(withTiming(1, { duration: 2600, easing: Easing.bezier(0.45, 0, 0.25, 1) }), -1, false);
    return () => cancelAnimation(sweep);
  }, [reduce, sweep]);
  const band = useAnimatedStyle(() => ({ transform: [{ translateY: interpolate(sweep.value, [0, 1], [-h * 0.45, h]) }] }));

  const secs = Math.max(0, (now - since) / 1000);
  const usual = usualS ?? (pieces > 1 ? 75 : 55);
  const f = Math.min(0.94, 1 - Math.exp(-secs / (usual * 0.6))); // approaches, never reaches, the end
  const step = AT.reduce((k, a, i) => (f >= a ? i : k), 0);
  const left = Math.max(0, Math.round(usual - secs));

  return (
    <Animated.View entering={FadeIn.duration(260)} exiting={FadeOut.duration(260)} onLayout={(e) => setH(e.nativeEvent.layout.height)}
      style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]} accessibilityLiveRegion="polite" accessibilityLabel={`${steps[step]}. About ${left} seconds left.`}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(236,231,223,0.55)' }]} />
      {!reduce && h > 0 && (
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, height: h * 0.45 }, band]}>
          <LinearGradient colors={['rgba(255,252,246,0)', 'rgba(255,252,246,0.7)', 'rgba(255,252,246,0)']} style={{ flex: 1 }} />
        </Animated.View>)}
      <View style={{ position: 'absolute', left: 14, right: 14, bottom: 14, padding: 16, gap: 12, borderRadius: 20, backgroundColor: 'rgba(255,250,242,0.94)', borderCurve: 'continuous' }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
          <Animated.View key={step} entering={FadeInDown.duration(320).easing(ease).withInitialValues(rise)} style={{ flexShrink: 1 }}>
            <Txt v="headline" color={INK} numberOfLines={1}>{steps[step]}…</Txt>
          </Animated.View>
          <Txt v="footnote" color="#6F6650" style={{ fontVariant: ['tabular-nums'] }}>{left > 0 ? `about ${left}s` : 'almost there'}</Txt>
        </View>
        <View style={{ height: 3, borderRadius: 2, backgroundColor: 'rgba(28,27,23,0.1)', overflow: 'hidden' }}>
          <View style={{ height: 3, width: `${f * 100}%`, borderRadius: 2, backgroundColor: INK }} />
        </View>
        <Txt v="caption" color="#6F6650">{caption ?? `${pieces > 1 ? `${pieces} pieces · on your home PC` : 'On your home PC'} · you can leave this screen`}</Txt>
      </View>
    </Animated.View>
  );
}
