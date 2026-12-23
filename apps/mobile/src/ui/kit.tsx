// Neutral, replaceable test UI. No branding by design: the founder will design the real UI.
import { Image } from 'expo-image';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions, type TextInputProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { assetUrl, authHeaders } from '../core/api';

export const Screen = ({ children, scroll = true }: { children: ReactNode; scroll?: boolean }) => {
  const { width } = useWindowDimensions();
  const inner = <View style={[s.inner, { maxWidth: width > 700 ? 900 : undefined }]}>{children}</View>;
  return <SafeAreaView style={s.screen} edges={['bottom']}>{scroll ? <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled" contentInsetAdjustmentBehavior="automatic">{inner}</ScrollView> : inner}</SafeAreaView>;
};
export const H = ({ children }: { children: ReactNode }) => <Text style={s.h} accessibilityRole="header">{children}</Text>;
export const P = ({ children, muted }: { children: ReactNode; muted?: boolean }) => <Text style={[s.p, muted && s.muted]}>{children}</Text>;
export const Err = ({ error }: { error?: unknown }) => (error ? <Text style={s.err} testID="error">{error instanceof Error ? error.message : String(error)}</Text> : null);
export const Notice = ({ children }: { children: ReactNode }) => <View style={s.notice}><Text style={s.noticeText}>{children}</Text></View>;
export const Btn = ({ title, onPress, disabled, busy, testID, kind = 'primary' }: { title: string; onPress: () => void; disabled?: boolean; busy?: boolean; testID?: string; kind?: 'primary' | 'secondary' | 'danger' }) => (
  <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={title} onPress={onPress} disabled={disabled || busy}
    style={({ pressed }) => [s.btn, kind === 'secondary' && s.btn2, kind === 'danger' && s.btnDanger, (disabled || busy) && s.disabled, pressed && s.pressed]}>
    {busy ? <ActivityIndicator color={kind === 'secondary' ? '#222' : '#fff'} /> : <Text style={[s.btnText, kind === 'secondary' && s.btnText2]}>{title}</Text>}
  </Pressable>
);
export const Field = (p: TextInputProps & { label: string }) => (
  <View style={s.field}><Text style={s.label}>{p.label}</Text><TextInput placeholderTextColor="#888" autoCapitalize="none" {...p} accessibilityLabel={p.label} style={[s.input, p.style]} /></View>
);
export const Row = ({ children }: { children: ReactNode }) => <View style={s.row}>{children}</View>;
export const Chip = ({ label, on, onPress }: { label: string; on?: boolean; onPress: () => void }) => (
  <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: !!on }} style={[s.chip, on && s.chipOn]}><Text style={[s.chipText, on && s.chipTextOn]}>{label}</Text></Pressable>
);
export const AuthImage = ({ assetId, size = 120 }: { assetId?: string | null; size?: number }) =>
  assetId ? <Image source={{ uri: assetUrl(assetId), headers: authHeaders() }} style={{ width: size, height: size, borderRadius: 6, backgroundColor: '#eee' }} contentFit="contain" cachePolicy="none" accessibilityLabel="private image" />
    : <View style={{ width: size, height: size, borderRadius: 6, backgroundColor: '#eee' }} />;
/** Grid that adapts to phone (2 cols) vs tablet (4 cols). */
export function useColumns() {
  const { width } = useWindowDimensions();
  return width >= 900 ? 5 : width >= 600 ? 4 : 2;
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#fff' },
  scroll: { padding: 16, alignItems: 'center' },
  inner: { width: '100%', gap: 12 },
  h: { fontSize: 20, fontWeight: '600', color: '#111' },
  p: { fontSize: 15, color: '#222' },
  muted: { color: '#666', fontSize: 13 },
  err: { color: '#b00020', fontSize: 14 },
  notice: { borderWidth: 1, borderColor: '#999', padding: 10, borderRadius: 6, backgroundColor: '#f6f6f6' },
  noticeText: { fontSize: 13, color: '#333' },
  btn: { backgroundColor: '#333', paddingVertical: 12, paddingHorizontal: 14, borderRadius: 6, alignItems: 'center' },
  btn2: { backgroundColor: '#e8e8e8' },
  btnDanger: { backgroundColor: '#a11' },
  btnText: { color: '#fff', fontSize: 15, fontWeight: '500' },
  btnText2: { color: '#222' },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.8 },
  field: { gap: 4 },
  label: { fontSize: 13, color: '#444' },
  input: { borderWidth: 1, borderColor: '#bbb', borderRadius: 6, padding: 10, fontSize: 15, color: '#111' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  chip: { borderWidth: 1, borderColor: '#999', borderRadius: 14, paddingVertical: 5, paddingHorizontal: 10 },
  chipOn: { backgroundColor: '#333', borderColor: '#333' },
  chipText: { color: '#222', fontSize: 13 },
  chipTextOn: { color: '#fff' },
});
