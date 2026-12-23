import { useEffect, useState } from 'react';
import { View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, Txt } from './kit';
const INK = '#1C1B17';

type Toast = { id: number; text: string; kind: 'ok' | 'error' };
let listener: ((t: Toast) => void) | null = null;
let seq = 0;

/** Show a short message at the top of the screen for a moment. */
export const toast = {
  ok: (text: string) => listener?.({ id: ++seq, text, kind: 'ok' }),
  error: (text: string) => listener?.({ id: ++seq, text, kind: 'error' }),
};

/** Render once, near the root. Shows one toast at a time; a new one replaces the old. */
export function ToastHost() {
  const [cur, setCur] = useState<Toast | null>(null);
  const top = useSafeAreaInsets().top;
  const reduce = useReducedMotion();
  useEffect(() => { listener = setCur; return () => { listener = null; }; }, []);
  useEffect(() => {
    if (!cur) return;
    const h = setTimeout(() => setCur((c) => (c?.id === cur.id ? null : c)), cur.kind === 'error' ? 4000 : 2400);
    return () => clearTimeout(h);
  }, [cur]);
  if (!cur) return null;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: top + 8, left: 0, right: 0, alignItems: 'center', zIndex: 1000 }}>
      <Animated.View key={cur.id} entering={reduce ? undefined : FadeInUp.duration(220)} exiting={reduce ? undefined : FadeOutUp.duration(180)}
        accessibilityLiveRegion="polite" accessibilityRole="alert"
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: 420, marginHorizontal: 20, paddingVertical: 11, paddingHorizontal: 16, borderRadius: 999, backgroundColor: INK, boxShadow: '0 8px 24px rgba(28,27,23,0.22)' }}>
        <Icon name={cur.kind === 'ok' ? 'checkmark.circle.fill' : 'exclamationmark.circle.fill'} size={16} color={cur.kind === 'ok' ? '#C2C395' : '#EFB3A3'} />
        <Txt v="subhead" color="#FFFAF2" numberOfLines={2} style={{ flexShrink: 1 }}>{cur.text}</Txt>
      </Animated.View>
    </View>
  );
}
