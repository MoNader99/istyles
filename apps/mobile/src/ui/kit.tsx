// I Styles UI kit, "editorial atelier": serif display type, ink actions, hairlines instead of boxes,
// product photos multiplied onto palette-tinted boards. iOS-first; every screen builds from these.
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Children, useEffect, useState, type ReactNode } from 'react';
import {Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text as RNText, TextInput as RNTextInput, View, useWindowDimensions, type LayoutChangeEvent, type PressableProps, type StyleProp, type TextInputProps, type TextProps, type TextStyle, type ViewStyle} from 'react-native';
import Animated, { Easing, FadeIn, FadeInDown, cancelAnimation, interpolate, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useQueryClient } from '@tanstack/react-query';
import { assetUrl, authHeaders } from '../core/api';
import { ANDROID_SYMBOL } from './android-symbols';
import { SKELETON, STUDIO, fonts, radius, sans, space, tileFor, type, useTheme } from './theme';

/** Every text in the kit goes through these so the bundled sans is applied per weight. */
const Text = ({ style, ...p }: TextProps) => <RNText {...p} style={sans(style)} />;
const TextInput = ({ style, ...p }: TextInputProps) => <RNTextInput {...p} style={sans(style)} />;

/** Motion: Apple-like ease-out, no overshoot. Entrances rise 10 px and fade over 420 ms. */
export const ease = Easing.bezier(0.22, 1, 0.36, 1);
export const rise = { opacity: 0, transform: [{ translateY: 10 }] as [{ translateY: number }] };
export const riseUp = { opacity: 0, transform: [{ translateY: -10 }] as [{ translateY: number }] };
export const haptic = {
  tap: () => { if (Platform.OS === 'ios') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); },
  select: () => { if (Platform.OS === 'ios') void Haptics.selectionAsync(); },
  success: () => { void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success); },
  warn: () => { void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning); },
};

export type SymbolName = SymbolViewProps['name'];
export const Icon = ({ name, size = 20, color, weight = 'regular' }: { name: SymbolName; size?: number; color?: string; weight?: 'light' | 'regular' | 'medium' | 'semibold' | 'bold' }) => {
  const t = useTheme();
  const box = { width: size, height: size };
  if (Platform.OS !== 'ios') {
    const md = typeof name === 'string' ? ANDROID_SYMBOL[name] : undefined;
    return md ? <SymbolView name={{ android: md }} size={size} tintColor={color ?? t.text} style={box} /> : <View style={box} />;
  }
  return <SymbolView name={name} size={size} tintColor={color ?? t.text} weight={weight} resizeMode="scaleAspectFit" style={box} />;
};

export const Txt = ({ v = 'body', color, style, children, ...rest }: TextProps & { v?: keyof typeof type; color?: string }) => {
  const t = useTheme();
  return <Text {...rest} style={[type[v], { color: color ?? t.text }, style]}>{children}</Text>;
};
/** Display headline: bold, tightly tracked sans. */
export const Display = ({ children, size = 40, style, color, lines }: { children: ReactNode; size?: number; style?: StyleProp<TextStyle>; color?: string; lines?: number }) => {
  const t = useTheme();
  return <Text accessibilityRole="header" numberOfLines={lines} style={[{ fontFamily: fonts.display, fontSize: size, lineHeight: Math.round(size * 1.12), color: color ?? t.text, letterSpacing: -size * 0.035 }, style]}>{children}</Text>;
};
/** Small tracked capitals: section labels, metadata. */
export const Overline = ({ children, color, style, numberOfLines }: { children: ReactNode; color?: string; style?: StyleProp<TextStyle>; numberOfLines?: number }) => {
  const t = useTheme();
  return <Text numberOfLines={numberOfLines} style={[{ fontSize: 11, fontWeight: '600', letterSpacing: 1.2, color: color ?? t.text2, textTransform: 'uppercase' }, style]}>{children}</Text>;
};
export const Hairline = ({ inset = 0, style }: { inset?: number; style?: StyleProp<ViewStyle> }) => {
  const t = useTheme();
  return <View style={[{ height: StyleSheet.hairlineWidth, backgroundColor: t.separator, marginLeft: inset }, style]} />;
};

/** Readable content cap for a given available width (iPad / tablet). */
/** Readable content width. Phones: full width. iPad portrait: full width with wide gutters. Landscape / large: capped. */
export const capWidth = (w: number, max?: number) => Math.min(w, max ?? (w >= 1100 ? 1180 : w));
/** Side margin: iPad-class widths get the wide iPadOS margins, phones the standard 20 pt. */
export const gutterFor = (w: number) => (w >= 700 ? 44 : space.xl);
export function useGutter() { return gutterFor(useWindowDimensions().width); }
export const columnsFor = (w: number) => (w >= 1000 ? 5 : w >= 700 ? 4 : w >= 520 ? 3 : 2);
/**
 * The width a screen really has. On iPad the sidebar, Split View and Slide Over all make it narrower than the
 * window, so layouts measure themselves instead of trusting the window size. Starts from the window width.
 */
export function useMeasuredWidth() {
  const { width } = useWindowDimensions();
  const [m, setM] = useState(0);
  const full = m || width;
  return { full, onLayout: (e: LayoutChangeEvent) => { const w = Math.round(e.nativeEvent.layout.width); if (w !== m) setM(w); } };
}

/**
 * Page scaffold. Honours the leading/trailing safe area, which on iPadOS 26 includes the floating sidebar, so content
 * never sits under it. onLayout reports the width that is really available (after the sidebar, before gutters).
 */
/**
 * Pull to refresh: drag the page down past the top until it stretches, and everything on screen reloads (every query
 * that is showing). Used by Screen and by the few scroll views that are not a Screen.
 */
export function usePullRefresh() {
  const qc = useQueryClient();
  const t = useTheme();
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = async () => {
    setRefreshing(true); haptic.tap();
    try { await qc.refetchQueries({ type: 'active' }); } finally { setRefreshing(false); }
  };
  return <RefreshControl refreshing={refreshing} onRefresh={() => void onRefresh()} tintColor={t.text2} colors={[t.text]} />;
}

export const Screen = ({ children, scroll = true, grouped, padded = true, style, onLayout, maxWidth }: { children: ReactNode; scroll?: boolean; grouped?: boolean; padded?: boolean; style?: StyleProp<ViewStyle>; onLayout?: (e: LayoutChangeEvent) => void; maxWidth?: number }) => {
  const refresh = usePullRefresh();
  const t = useTheme();
  const mw = useMeasuredWidth();
  const width = mw.full;
  const inner = (
    <SafeAreaView edges={['left', 'right']} mode="padding">
      <View onLayout={(e) => { mw.onLayout(e); onLayout?.(e); }}>
        <View style={[{ width: '100%', maxWidth: capWidth(width, maxWidth), alignSelf: 'center', paddingHorizontal: padded ? gutterFor(width) : 0, gap: width >= 700 ? 36 : space.xl }, style]}>{children}</View>
      </View>
    </SafeAreaView>
  );
  const bg = grouped ? t.bgGrouped : t.bg;
  if (!scroll) return <View style={{ flex: 1, backgroundColor: bg }}>{inner}</View>;
  return (
    <KeyboardAwareScrollView refreshControl={refresh} style={{ backgroundColor: bg }} contentContainerStyle={{ paddingTop: space.s, paddingBottom: 64 }} bottomOffset={24}
      contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
      {inner}
    </KeyboardAwareScrollView>
  );
};

/** Pressable that springs down slightly when touched. Layout keys go on the touchable so it can stretch. */
export const Pressy = ({ children, style, scaleTo = 0.98, onPress, hapticOnPress = true, ...rest }: PressableProps & { scaleTo?: number; style?: StyleProp<ViewStyle>; hapticOnPress?: boolean; children: ReactNode }) => {
  const s = useSharedValue(1);
  const a = useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }));
  const flat = StyleSheet.flatten(style) ?? {};
  const { flex, flexGrow, flexShrink, flexBasis, alignSelf, width, height, margin, marginTop, marginBottom, marginLeft, marginRight, marginHorizontal, marginVertical, ...inner } = flat;
  const outer = { flex, flexGrow, flexShrink, flexBasis, alignSelf, width, height, margin, marginTop, marginBottom, marginLeft, marginRight, marginHorizontal, marginVertical };
  const stretch = flex !== undefined || flexGrow !== undefined || width !== undefined || height !== undefined;
  return (
    <Pressable {...rest} style={outer}
      onPressIn={(e) => { s.value = withTiming(scaleTo, { duration: 120, easing: Easing.out(Easing.quad) }); rest.onPressIn?.(e); }}
      onPressOut={(e) => { s.value = withTiming(1, { duration: 220, easing: ease }); rest.onPressOut?.(e); }}
      onPress={(e) => { if (hapticOnPress) haptic.tap(); onPress?.(e); }}>
      <Animated.View style={[a, inner, stretch ? { flexGrow: 1 } : null]}>{children}</Animated.View>
    </Pressable>
  );
};

type BtnKind = 'primary' | 'secondary' | 'plain' | 'destructive';
/** primary: ink capsule · secondary: hairline outline · plain: text · destructive: red text. */
export const Btn = ({ title, onPress, disabled, busy, busyTitle, testID, kind = 'primary', icon, size = 'l', style }: {
  title: string; onPress: () => void; disabled?: boolean; busy?: boolean; busyTitle?: string; testID?: string; kind?: BtnKind; icon?: SymbolName; size?: 'l' | 'm'; style?: StyleProp<ViewStyle>;
}) => {
  const t = useTheme();
  const fg = kind === 'primary' ? t.onTint : kind === 'destructive' ? t.danger : t.text;
  const off = disabled || busy;
  const h = size === 'l' ? 54 : 40;
  return (
    <Pressy testID={testID} accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: !!off, busy: !!busy }} disabled={off} onPress={onPress}
      style={[{
        height: h, paddingHorizontal: size === 'l' ? 26 : 18, borderRadius: 999, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8,
        backgroundColor: kind === 'primary' ? t.tint : 'transparent', borderWidth: kind === 'secondary' ? 1 : 0, borderColor: t.text, opacity: disabled && !busy ? 0.35 : 1,
      }, style]}>
      {busy ? <Spinner size={size === 'l' ? 16 : 14} color={fg} /> : icon && <Icon name={icon} size={size === 'l' ? 16 : 14} color={fg} weight="medium" />}
      <Text style={{ fontSize: size === 'l' ? 16 : 14, fontWeight: '600', letterSpacing: 0.2, color: fg }}>{busy ? busyTitle ?? title : title}</Text>
    </Pressy>
  );
};

/** Round icon button: glass-like disc for headers and image overlays. */
export const IconBtn = ({ name, onPress, label, color, bg, size = 38, testID }: { name: SymbolName; onPress: () => void; label: string; color?: string; bg?: string; size?: number; testID?: string }) => {
  const t = useTheme();
  return (
    <Pressy testID={testID} onPress={onPress} accessibilityRole="button" accessibilityLabel={label} scaleTo={0.95}
      style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: bg ?? (t.dark ? 'rgba(255,255,255,0.08)' : 'rgba(28,27,23,0.05)') }}>
      <Icon name={name} size={size * 0.44} color={color ?? t.text} weight="medium" />
    </Pressy>
  );
};

/** Plain surface. Used sparingly: the editorial look relies on space and hairlines, not boxes. */
export const Card = ({ children, style, padded = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; padded?: boolean }) => {
  const t = useTheme();
  return <View style={[{ backgroundColor: t.card, borderRadius: radius.l, padding: padded ? space.xl : 0, borderCurve: 'continuous' }, style]}>{children}</View>;
};

/** Titled group of rows separated by hairlines (no box). */
export const Section = ({ title, footer, children }: { title?: string; footer?: string; children: ReactNode }) => {
  const t = useTheme();
  const rows = Children.toArray(children).filter(Boolean);
  return (
    <View>
      {title && <Overline style={{ marginBottom: 6 }}>{title}</Overline>}
      <Hairline />
      {rows.map((r, i) => <View key={i}>{r}<Hairline /></View>)}
      {footer && <Txt v="footnote" color={t.text3} style={{ marginTop: 8 }}>{footer}</Txt>}
    </View>
  );
};

export const ListRow = ({ icon, title, subtitle, value, onPress, chevron, right, destructive, testID }: {
  icon?: SymbolName; iconBg?: string; title: string; subtitle?: string; value?: string; onPress?: () => void; chevron?: boolean; right?: ReactNode; destructive?: boolean; testID?: string;
}) => {
  const t = useTheme();
  const body = (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingVertical: 12, gap: 14 }}>
      {icon && <Icon name={icon} size={19} color={destructive ? t.danger : t.text} weight="light" />}
      <View style={{ flex: 1, gap: 2 }}>
        <Txt v="callout" color={destructive ? t.danger : t.text}>{title}</Txt>
        {subtitle && <Txt v="footnote" color={t.text2}>{subtitle}</Txt>}
      </View>
      {value && <Txt v="callout" color={t.text2} numberOfLines={1} style={{ maxWidth: '50%' }}>{value}</Txt>}
      {right}
      {chevron && <Icon name="chevron.right" size={12} color={t.text3} weight="medium" />}
    </View>
  );
  if (!onPress) return body;
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={title} onPress={() => { haptic.tap(); onPress(); }} style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1 })}>{body}</Pressable>;
};

export const Toggle = ({ value, onChange, label, testID }: { value: boolean; onChange: (v: boolean) => void; label: string; testID?: string }) => {
  const t = useTheme();
  return <Switch testID={testID} accessibilityLabel={label} value={value} onValueChange={(v) => { haptic.select(); onChange(v); }} trackColor={{ true: t.brand, false: t.fillStrong }} ios_backgroundColor={t.fillStrong} />;
};

/** Editorial text tabs: words, the active one in ink with an underline (replaces chip clusters). */
export function TextTabs<T extends string>({ items, value, onChange, inset = true }: { items: { value: T; label: string }[]; value: T; onChange: (v: T) => void; inset?: boolean }) {
  const t = useTheme();
  const g = useGutter();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[{ flexGrow: 0 }, inset ? { marginHorizontal: -g } : null]}
      contentContainerStyle={{ gap: g > 30 ? 28 : 22, paddingHorizontal: inset ? g : 0 }}>
      {items.map((it) => {
        const on = it.value === value;
        return (
          <Pressable key={it.value} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={it.label} hitSlop={8}
            onPress={() => { haptic.select(); onChange(it.value); }} style={{ paddingVertical: 6 }}>
            <Text style={{ fontSize: 15, fontWeight: on ? '600' : '400', color: on ? t.text : t.text2, letterSpacing: 0.1 }}>{it.label}</Text>
            {on && <Animated.View entering={FadeIn.duration(180)} style={{ height: 1.5, backgroundColor: t.text, marginTop: 5, borderRadius: 1 }} />}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** Small pill (used for occasions / colours where a word tab would not fit). */
export const Chip = ({ label, on, onPress, swatch, icon, testID }: { label: string; on?: boolean; onPress: () => void; swatch?: string; icon?: SymbolName; testID?: string }) => {
  const t = useTheme();
  return (
    <Pressy testID={testID} scaleTo={0.97} hapticOnPress={false} onPress={() => { haptic.select(); onPress(); }} accessibilityRole="button" accessibilityState={{ selected: !!on }} accessibilityLabel={label}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, paddingHorizontal: 14, borderRadius: 999, backgroundColor: on ? t.tint : 'transparent', borderWidth: 1, borderColor: on ? t.tint : t.separator }}>
      {swatch && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: swatch }} />}
      {icon && <Icon name={icon} size={13} color={on ? t.onTint : t.text2} />}
      <Text style={{ fontSize: 14, fontWeight: '500', color: on ? t.onTint : t.text }}>{label}</Text>
    </Pressy>
  );
};
export const ChipRow = ({ children, inset = true }: { children: ReactNode; inset?: boolean }) => (
  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[{ flexGrow: 0 }, inset ? { marginHorizontal: -space.xl } : null]}
    contentContainerStyle={{ gap: space.s, paddingHorizontal: inset ? space.xl : 0 }}>{children}</ScrollView>
);
export const Wrap = ({ children, gap = space.s }: { children: ReactNode; gap?: number }) => <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap, alignItems: 'center' }}>{children}</View>;
export const Row = Wrap;

/** iOS segmented control with a sliding thumb. */
export function Segmented<T extends string>({ options, value, onChange, testID }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; testID?: string }) {
  const t = useTheme();
  const [w, setW] = useState(0);
  const idx = Math.max(0, options.findIndex((o) => o.value === value));
  const x = useSharedValue(0);
  const seg = w > 0 ? (w - 4) / options.length : 0;
  useEffect(() => { x.value = withTiming(idx * seg, { duration: 260, easing: ease }); }, [idx, seg, x]);
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  return (
    <View testID={testID} onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height: 34, borderRadius: 999, backgroundColor: t.fill, flexDirection: 'row', padding: 2 }}>
      {seg > 0 && <Animated.View style={[{ position: 'absolute', top: 2, left: 2, bottom: 2, width: seg, borderRadius: 999, backgroundColor: t.dark ? '#3A3833' : '#FFFFFF' }, thumb]} />}
      {options.map((o) => (
        <Pressable key={o.value} accessibilityRole="button" accessibilityState={{ selected: o.value === value }} accessibilityLabel={o.label}
          onPress={() => { haptic.select(); onChange(o.value); }} style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: 13, fontWeight: o.value === value ? '600' : '500', color: o.value === value ? t.text : t.text2 }}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** Underlined field (editorial forms): label in small caps above, hairline below that darkens on focus. */
export const Field = ({ label, icon, style, ...p }: TextInputProps & { label?: string; icon?: SymbolName }) => {
  const t = useTheme();
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 4 }}>
      {label && <Overline>{label}</Overline>}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, height: 48, borderBottomWidth: focus ? 1.5 : StyleSheet.hairlineWidth * 2, borderBottomColor: focus ? t.text : t.text3 }}>
        {icon && <Icon name={icon} size={17} color={t.text3} weight="light" />}
        <TextInput placeholderTextColor={t.text3} autoCapitalize="none" selectionColor={t.brand} accessibilityLabel={label ?? p.placeholder} {...p}
          onFocus={(e) => { setFocus(true); p.onFocus?.(e); }} onBlur={(e) => { setFocus(false); p.onBlur?.(e); }}
          style={[{ fontSize: 17, flex: 1, color: t.text, height: '100%' }, style]} />
      </View>
    </View>
  );
};

export const Banner = ({ children, icon = 'info.circle', tone = 'info' }: { children: ReactNode; icon?: SymbolName; tone?: 'info' | 'warn' | 'privacy' }) => {
  const t = useTheme();
  const c = tone === 'warn' ? t.warn : tone === 'privacy' ? t.success : t.text2;
  return (
    <View style={{ flexDirection: 'row', gap: 10, paddingVertical: 14, paddingHorizontal: 16, borderRadius: radius.m, backgroundColor: t.cardAlt, alignItems: 'flex-start' }}>
      <View style={{ paddingTop: 1 }}><Icon name={icon} size={16} color={c} /></View>
      <Txt v="footnote" color={t.text2} style={{ flex: 1 }}>{children}</Txt>
    </View>
  );
};
export const Notice = Banner;

export const Err = ({ error }: { error?: unknown }) => {
  const t = useTheme();
  if (!error) return null;
  return (
    <Animated.View entering={FadeIn} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
      <Icon name="exclamationmark.circle" size={15} color={t.danger} />
      <Text testID="error" style={[type.footnote, { color: t.danger, flex: 1 }]}>{error instanceof Error ? error.message : String(error)}</Text>
    </Animated.View>
  );
};

export const EmptyState = ({ icon, title, message, action }: { icon: SymbolName; title: string; message: string; action?: ReactNode }) => {
  const t = useTheme();
  return (
    <Animated.View entering={FadeInDown.duration(420).easing(ease).withInitialValues(rise)} style={{ alignItems: 'center', paddingVertical: 56, paddingHorizontal: 24, gap: 12 }}>
      <Icon name={icon} size={34} color={t.text3} weight="light" />
      <Display size={28} style={{ textAlign: 'center' }}>{title}</Display>
      <Txt v="subhead" color={t.text2} style={{ textAlign: 'center', maxWidth: 300 }}>{message}</Txt>
      {action && <View style={{ marginTop: 12 }}>{action}</View>}
    </Animated.View>
  );
};

/** A thin rotating arc: the only spinner in the app. Quiet, sized to the text beside it. */
export const Spinner = ({ size = 18, color, width = 1.75 }: { size?: number; color?: string; width?: number }) => {
  const t = useTheme();
  const r = useSharedValue(0);
  useEffect(() => { r.value = withRepeat(withTiming(1, { duration: 900, easing: Easing.linear }), -1, false); return () => cancelAnimation(r); }, [r]);
  const a = useAnimatedStyle(() => ({ transform: [{ rotate: `${r.value * 360}deg` }] }));
  const c = color ?? t.text;
  return <Animated.View accessibilityRole="progressbar" accessibilityLabel="Loading" style={[{ width: size, height: size, borderRadius: size / 2, borderWidth: width, borderColor: c + '33', borderTopColor: c }, a]} />;
};

/**
 * Loading placeholder in the shape of the content it stands for: a warm board with a soft light sweeping across.
 * It appears only after a short delay so fast loads never flash, and holds still when Reduce Motion is on.
 */
export const Skeleton = ({ style, delay = 160 }: { style?: StyleProp<ViewStyle>; delay?: number }) => {
  const reduce = useReducedMotion();
  const [w, setW] = useState(0);
  const [shown, setShown] = useState(delay === 0);
  const x = useSharedValue(0);
  useEffect(() => { if (shown) return; const id = setTimeout(() => setShown(true), delay); return () => clearTimeout(id); }, [delay, shown]);
  useEffect(() => {
    if (reduce || !shown) return;
    x.value = withRepeat(withTiming(1, { duration: 1500, easing: Easing.bezier(0.4, 0, 0.2, 1) }), -1, false);
    return () => cancelAnimation(x);
  }, [reduce, shown, x]);
  const a = useAnimatedStyle(() => ({ transform: [{ translateX: interpolate(x.value, [0, 1], [-w, w]) }] }));
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[{ backgroundColor: SKELETON, borderRadius: radius.m, overflow: 'hidden', borderCurve: 'continuous', opacity: shown ? 1 : 0 }, style]}>
      {w > 0 && shown && !reduce && <Animated.View style={[StyleSheet.absoluteFill, a]}>
        <LinearGradient start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} colors={['rgba(255,252,246,0)', 'rgba(255,252,246,0.75)', 'rgba(255,252,246,0)']} style={{ flex: 1 }} />
      </Animated.View>}
    </View>
  );
};
/** Skeleton of a product tile: board, then two text lines. */
export const TileSkeleton = ({ width, ratio = 1.25 }: { width: number; ratio?: number }) => (
  <View style={{ width, gap: 10 }}>
    <Skeleton style={{ width, height: width * ratio, borderRadius: radius.l }} />
    <Skeleton style={{ width: width * 0.4, height: 9, borderRadius: 5 }} />
    <Skeleton style={{ width: width * 0.75, height: 13, borderRadius: 6 }} />
  </View>
);

/** A person's photo or a try-on result, always on the studio backdrop, never cropped at the head. */
export const PersonImage = ({ assetId, style, fit = 'contain', w }: { assetId?: string | null; style?: StyleProp<ViewStyle>; fit?: 'contain' | 'cover'; w?: number }) =>
  <AuthImage assetId={assetId} bg={STUDIO} fit={fit} anchor="top" style={style} w={w} />;

/**
 * Private image fetched with the session token. `blend` multiplies a white-background product photo onto its board.
 * `w` loads a server-made thumbnail that wide; images are cached in memory and on disk (inside the app's own sandbox)
 * under the asset id + width, which never change for an asset.
 */
export const AuthImage = ({ assetId, size, style, fit = 'contain', bg, blend, inset = 0, anchor, w }: { assetId?: string | null; size?: number; style?: StyleProp<ViewStyle>; fit?: 'contain' | 'cover'; bg?: string; blend?: boolean; inset?: number; anchor?: 'top' | 'center'; w?: number }) => {
  const t = useTheme();
  const box: StyleProp<ViewStyle> = [size ? { width: size, height: size } : null, { borderRadius: radius.m, backgroundColor: bg ?? t.cardAlt, overflow: 'hidden', borderCurve: 'continuous' }, style];
  if (!assetId) return <View style={[box, { alignItems: 'center', justifyContent: 'center' }]}><Icon name="photo" size={22} color={t.text3} weight="light" /></View>;
  return (
    <View style={blend ? [box, { overflow: 'visible' }] : box}>
      <View style={[{ position: 'absolute', top: inset, left: inset, right: inset, bottom: inset }, blend ? { mixBlendMode: 'multiply' } : null]}>
        <Image source={{ uri: assetUrl(assetId, w), headers: authHeaders(), cacheKey: `${assetId}@${w ?? 'full'}` }} contentFit={fit} contentPosition={anchor ?? 'center'} transition={blend ? 0 : 200} cachePolicy="memory-disk" accessibilityLabel="private image" style={{ flex: 1 }} />
      </View>
    </View>
  );
};

export type TileItem = { id: string; name: string; brand?: string | null; isFavorite?: boolean; status?: string; processedAssetId?: string | null; originalAssetId?: string | null; category?: { name: string } | null };
/** Product card: board with the piece, then name and small-caps category, like a boutique listing. */
export const ItemTile = ({ item, width, onPress, selected, index = 0, testID, showMeta = true }: { item: TileItem; width: number; onPress: () => void; selected?: boolean; index?: number; testID?: string; showMeta?: boolean }) => {
  const t = useTheme();
  const processing = item.status === 'PROCESSING';
  return (
    <Animated.View entering={FadeInDown.delay(Math.min(index, 12) * 30).duration(420).easing(ease).withInitialValues(rise)} style={{ width }}>
      <Pressy testID={testID} onPress={onPress} accessibilityRole="button" accessibilityLabel={item.name} accessibilityState={{ selected: !!selected }} style={{ gap: 10 }} scaleTo={0.985}>
        <View>
          <AuthImage assetId={item.processedAssetId ?? item.originalAssetId} w={width > 200 ? 480 : 320} bg={tileFor(t, item.id)} inset={width * 0.07}
            style={{ width, height: width * 1.25, borderRadius: radius.l }} />
          {selected && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius.l, borderWidth: 2, borderColor: t.text }]} />}
          {processing && <View style={[StyleSheet.absoluteFill, { borderRadius: radius.l, overflow: 'hidden' }]}>
            <Skeleton delay={0} style={[StyleSheet.absoluteFill, { borderRadius: radius.l, backgroundColor: 'rgba(239,232,220,0.55)' }]} />
            <View style={{ position: 'absolute', left: 10, bottom: 10, flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 5, paddingHorizontal: 9, borderRadius: 999, backgroundColor: 'rgba(255,250,242,0.92)' }}>
              <Spinner size={11} color="#1C1B17" width={1.5} /><Txt v="caption" color="#1C1B17" numberOfLines={1} style={{ flexShrink: 1 }}>Making product photo</Txt>
            </View>
          </View>}
          {item.isFavorite && <View style={{ position: 'absolute', top: 10, right: 10 }}><Icon name="heart.fill" size={15} color="#9A6B5E" /></View>}
          {selected && <View style={{ position: 'absolute', top: 10, left: 10, width: 24, height: 24, borderRadius: 12, backgroundColor: '#1C1B17', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="checkmark" size={12} color="#FFFFFF" weight="bold" />
          </View>}
        </View>
        {showMeta && <View style={{ gap: 3, paddingHorizontal: 2 }}>
          <Overline numberOfLines={1}>{[item.brand, item.category?.name].filter(Boolean).join(' · ') || 'Uncategorised'}</Overline>
          <Txt v="subhead" numberOfLines={1}>{item.name}</Txt>
        </View>}
      </Pressy>
    </Animated.View>
  );
};

/** Editorial section heading: serif title with an optional underlined action. */
export const H = ({ children, action, onAction, size = 26 }: { children: ReactNode; action?: string; onAction?: () => void; size?: number }) => {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
      <Display size={size}>{children}</Display>
      {action && <Pressable onPress={onAction} accessibilityRole="button" hitSlop={10}>
        <Text style={{ fontSize: 13, fontWeight: '500', color: t.text, textDecorationLine: 'underline', marginBottom: 4 }}>{action}</Text>
      </Pressable>}
    </View>
  );
};
export const P = ({ children, muted }: { children: ReactNode; muted?: boolean }) => {
  const t = useTheme();
  return <Txt v={muted ? 'footnote' : 'body'} color={muted ? t.text2 : t.text}>{children}</Txt>;
};
