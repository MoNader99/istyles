import { Image } from 'expo-image';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Keyboard, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import Animated, { Easing, FadeIn, FadeInDown, FadeInUp, LinearTransition, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '../core/session';
import { Btn, Err, Field, Txt, haptic, ease, riseUp } from '../ui/kit';
import { fonts, space, useTheme } from '../ui/theme';

/** The brand: the ivory hanger on olive, exactly as the app icon and the splash screen show it. */
const OLIVE = '#3D481E';
const IVORY = '#F3EBDD';

/**
 * Sign in / create an account. It continues the splash screen: the olive field with the hanger mark, then the form
 * on a cream card that rises from the bottom (centred on iPad).
 */
export default function Login() {
  const { signIn } = useSession();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  // While typing, the brand steps back so the whole form (and its button) stays above the keyboard.
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const a = Keyboard.addListener('keyboardWillShow', () => setTyping(true));
    const b = Keyboard.addListener('keyboardWillHide', () => setTyping(false));
    return () => { a.remove(); b.remove(); };
  }, []);
  const submit = async () => {
    setBusy(true); setError(undefined);
    try { await signIn(email.trim(), password, mode === 'register'); haptic.success(); } catch (e) { haptic.warn(); setError(e); } finally { setBusy(false); }
  };
  const wide = width >= 700;
  const short = height < 760;
  const mark = typing && !wide ? 44 : wide ? 132 : short ? 84 : 104;
  const cardW = wide ? 480 : width;

  return (
    <View style={{ flex: 1, backgroundColor: OLIVE }}>
      <StatusBar style="light" />
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled" bounces={false}
          contentContainerStyle={{ flexGrow: 1, justifyContent: wide ? 'center' : 'space-between', paddingTop: insets.top + (typing ? 8 : short ? 20 : 48), paddingBottom: wide ? 48 : 0 }}>
          {/* Brand */}
          <Animated.View layout={LinearTransition.duration(250)} style={{ alignItems: 'center', gap: typing ? 6 : short ? 14 : 20, paddingHorizontal: 32, paddingBottom: wide ? 40 : typing ? 16 : short ? 24 : 36 }}>
            <Animated.View entering={ZoomIn.duration(700).easing(Easing.out(Easing.cubic))} layout={LinearTransition.duration(250)}>
              <Image source={require('../../assets/splash-icon.png')} contentFit="contain" style={{ width: mark * 1.22, height: mark }} accessibilityIgnoresInvertColors />
            </Animated.View>
            {!(typing && !wide) && <Animated.View entering={FadeIn.delay(250).duration(600)} style={{ alignItems: 'center', gap: 8 }}>
              <Text accessibilityRole="header" style={{ fontFamily: fonts.display, fontSize: wide ? 56 : 48, lineHeight: wide ? 60 : 52, letterSpacing: -0.5, color: IVORY }}>I Styles</Text>
              <Text style={{ fontFamily: fonts.text, fontSize: 16, lineHeight: 22, color: IVORY, opacity: 0.72, textAlign: 'center' }}>Dress better with what you own.</Text>
            </Animated.View>}
          </Animated.View>

          {/* Form */}
          <Animated.View entering={FadeInUp.delay(320).duration(520).easing(ease).withInitialValues(riseUp)}
            style={{ width: cardW, alignSelf: 'center', backgroundColor: t.bg, borderTopLeftRadius: 32, borderTopRightRadius: 32, borderBottomLeftRadius: wide ? 32 : 0, borderBottomRightRadius: wide ? 32 : 0,
              borderCurve: 'continuous', paddingHorizontal: wide ? 40 : 28, paddingTop: 32, paddingBottom: wide ? 36 : insets.bottom + 24, gap: space.xl,
              boxShadow: '0 -12px 40px rgba(20,24,8,0.25)' }}>
            <Animated.View key={mode} entering={FadeInDown.duration(260)} style={{ gap: 6 }}>
              <Txt v="title2" style={{ fontFamily: fonts.display, fontSize: 32, lineHeight: 36, fontWeight: undefined }}>{mode === 'login' ? 'Welcome back' : 'Create your account'}</Txt>
              <Txt v="subhead" color={t.text2}>{mode === 'login' ? 'Sign in to your closet.' : 'Your closet and photos stay private to you.'}</Txt>
            </Animated.View>
            <Field label="Email" placeholder="you@example.com" testID="email" value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" textContentType="emailAddress" returnKeyType="next" />
            <Field label="Password" placeholder={mode === 'register' ? '10 characters or more' : 'Your password'} testID="password" value={password} onChangeText={setPassword} secureTextEntry
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'} textContentType={mode === 'login' ? 'password' : 'newPassword'} returnKeyType="go"
              onSubmitEditing={() => { if (email && password.length >= 10) void submit(); }} />
            <Err error={error} />
            <Btn testID="submit" title={mode === 'login' ? 'Sign in' : 'Create account'} onPress={submit} busy={busy} busyTitle={mode === 'login' ? 'Signing in…' : 'Creating…'}
              disabled={!email || password.length < 10} style={{ marginTop: 4, backgroundColor: OLIVE }} />
            <Pressable accessibilityRole="button" hitSlop={12} style={{ alignSelf: 'center' }} onPress={() => { haptic.select(); setError(undefined); setMode(mode === 'login' ? 'register' : 'login'); }}>
              <Txt v="subhead" color={t.text2}>{mode === 'login' ? 'New here? ' : 'Already have an account? '}<Txt v="subhead" color={t.text} style={{ fontWeight: '600', textDecorationLine: 'underline' }}>{mode === 'login' ? 'Create an account' : 'Sign in'}</Txt></Txt>
            </Pressable>
          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
