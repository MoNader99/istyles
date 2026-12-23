import { useState } from 'react';
import { Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';

import Animated, { Easing, FadeInDown, FadeInUp } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSession } from '../core/session';
import { Btn, Display, Err, Field, Overline, Txt, haptic, ease, rise, riseUp } from '../ui/kit';
import { palette, space, useTheme } from '../ui/theme';

/** Brand mark: palette "arches" that rise in on launch. */
function Arches({ w }: { w: number }) {
  const t = useTheme();
  const cols = t.dark ? ['#3A3B2C', '#4A3A35', '#3E372C', '#2E2C26'] : [palette.avocado, palette.blush, palette.oat, palette.peach];
  const aw = (w - 3 * 10) / 4;
  return (
    <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-end', height: aw * 1.7 }}>
      {cols.map((c, i) => (
        <Animated.View key={c} entering={FadeInDown.delay(80 * i).duration(700).easing(Easing.out(Easing.cubic))}
          style={{ width: aw, height: aw * (1.15 + ((i * 7) % 4) * 0.18), backgroundColor: c, borderTopLeftRadius: aw / 2, borderTopRightRadius: aw / 2, borderBottomLeftRadius: 6, borderBottomRightRadius: 6 }} />
      ))}
    </View>
  );
}

export default function Login() {
  const { signIn } = useSession();
  const t = useTheme();
  const { width, height } = useWindowDimensions();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const submit = async () => {
    setBusy(true); setError(undefined);
    try { await signIn(email.trim(), password, mode === 'register'); haptic.success(); } catch (e) { haptic.warn(); setError(e); } finally { setBusy(false); }
  };
  const formW = Math.min(width - 48, 440);
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <SafeAreaView style={{ flex: 1 }}>
        {/* the centred form shrinks into the space above the keyboard and stays scrollable */}
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
          <ScrollView keyboardDismissMode="interactive" contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: 32, paddingHorizontal: 24 }} keyboardShouldPersistTaps="handled">
            <View style={{ width: formW, gap: 40 }}>
              <View style={{ gap: 28 }}>
                <Arches w={formW * (height < 750 ? 0.55 : 0.7)} />
                <Animated.View entering={FadeInDown.delay(250).duration(600)} style={{ gap: 12 }}>
                  <Overline>I Styles</Overline>
                  <Display size={width < 380 ? 34 : 40}>Dress better with what you own.</Display>
                </Animated.View>
              </View>
              <Animated.View entering={FadeInUp.delay(380).duration(420).easing(ease).withInitialValues(riseUp)} style={{ gap: space.xl }}>
                <Field label="Email" placeholder="you@example.com" testID="email" value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" textContentType="emailAddress" returnKeyType="next" />
                <Field label="Password" placeholder={mode === 'register' ? '10 characters or more' : 'Your password'} testID="password" value={password} onChangeText={setPassword} secureTextEntry
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'} textContentType={mode === 'login' ? 'password' : 'newPassword'} returnKeyType="go" onSubmitEditing={() => { if (email && password.length >= 10) void submit(); }} />
                <Err error={error} />
                <Btn testID="submit" title={mode === 'login' ? 'Sign in' : 'Create account'} onPress={submit} busy={busy} disabled={!email || password.length < 10} style={{ marginTop: 8 }} />
                <Pressable accessibilityRole="button" hitSlop={12} style={{ alignSelf: 'center' }} onPress={() => { haptic.select(); setError(undefined); setMode(mode === 'login' ? 'register' : 'login'); }}>
                  <Txt v="subhead" color={t.text2}>{mode === 'login' ? 'New here? ' : 'Already have an account? '}<Txt v="subhead" color={t.text} style={{ fontWeight: '600', textDecorationLine: 'underline' }}>{mode === 'login' ? 'Create an account' : 'Sign in'}</Txt></Txt>
                </Pressable>
              </Animated.View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}
