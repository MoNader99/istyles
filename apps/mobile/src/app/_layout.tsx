import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack, router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useRef } from 'react';
import { useFonts, PlusJakartaSans_300Light, PlusJakartaSans_400Regular, PlusJakartaSans_500Medium, PlusJakartaSans_600SemiBold, PlusJakartaSans_700Bold, PlusJakartaSans_800ExtraBold } from '@expo-google-fonts/plus-jakarta-sans';
import { InstrumentSerif_400Regular, InstrumentSerif_400Regular_Italic } from '@expo-google-fonts/instrument-serif';
import { Appearance, Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { ToastHost } from '../ui/toast';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SessionProvider, useSession } from '../core/session';
import { fonts, useTheme } from '../ui/theme';

// The brand splash stays up until the session and fonts are ready, then fades: no blank frame, no flash of fallback fonts.
void SplashScreen.preventAutoHideAsync();
SplashScreen.setOptions({ duration: 350, fade: true });

const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 5_000 } } });

/**
 * Four tabs are the places (Today, Closet, Try on, Couple). Things open on top of them, from wherever you are, and
 * Back always returns there: a look, a piece, a try-on, your profile, Premium. Nothing jumps you to another tab.
 */
function Nav() {
  const { ready, signedIn } = useSession();
  const t = useTheme();
  const [fontsReady] = useFonts({
    PJS_300: PlusJakartaSans_300Light, PJS_400: PlusJakartaSans_400Regular, PJS_500: PlusJakartaSans_500Medium, PJS_600: PlusJakartaSans_600SemiBold,
    PJS_700: PlusJakartaSans_700Bold, PJS_800: PlusJakartaSans_800ExtraBold, IS_400: InstrumentSerif_400Regular, IS_400i: InstrumentSerif_400Regular_Italic,
  });
  useEffect(() => { void SystemUI.setBackgroundColorAsync(t.bg); }, [t.bg]);
  useEffect(() => { if (ready && fontsReady) SplashScreen.hide(); }, [ready, fontsReady]);
  // A different account must never see the previous one's cached closet, photos or try-ons.
  const was = useRef(signedIn);
  // The session changed: drop that account's cache and go to Today or Login explicitly (left to the protected
  // routes alone, iOS was left on a blank screen until the app was restarted).
  useEffect(() => {
    if (was.current === signedIn) return;
    was.current = signedIn;
    qc.clear();
    requestAnimationFrame(() => router.replace(signedIn ? '/today' : '/login'));
  }, [signedIn]);
  if (!ready || !fontsReady) return null;
  const ios = Platform.OS === 'ios';
  const sheet = { presentation: 'formSheet' as const, sheetGrabberVisible: true, sheetCornerRadius: 32, headerShown: false, contentStyle: { backgroundColor: t.bg } };
  // A pushed page: a bare back chevron over the content (iOS 26 draws it as a glass button), no title.
  const page = {
    headerShown: true, headerTransparent: ios, headerTitle: '', headerShadowVisible: false, headerBackButtonDisplayMode: 'minimal' as const,
    headerTintColor: t.text, headerStyle: ios ? undefined : { backgroundColor: t.bg }, headerTitleStyle: { fontFamily: fonts.semibold, color: t.text },
    contentStyle: { backgroundColor: t.bg },
  };
  return (
    <>
      <StatusBar style={t.statusBar} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.bg } }}>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="login" options={{ animation: 'fade' }} />
        </Stack.Protected>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="look/[id]" options={page} />
          <Stack.Screen name="item/[id]" options={page} />
          <Stack.Screen name="result/[id]" options={page} />
          <Stack.Screen name="profile" options={{ presentation: 'modal', contentStyle: { backgroundColor: t.bgGrouped } }} />
          <Stack.Screen name="premium" options={{ ...sheet, sheetAllowedDetents: [0.86, 1], contentStyle: { backgroundColor: t.brand } }} />
          <Stack.Screen name="dress" options={{ presentation: 'modal', contentStyle: { backgroundColor: t.bg } }} />
          <Stack.Screen name="mannequin" options={{ presentation: 'modal', contentStyle: { backgroundColor: t.bg } }} />
          <Stack.Screen name="add" options={{ ...sheet, sheetAllowedDetents: [0.62, 1] }} />
          <Stack.Screen name="import" options={{ ...sheet, sheetAllowedDetents: [0.7, 1] }} />
          <Stack.Screen name="change" options={{ ...sheet, sheetAllowedDetents: [0.62, 1] }} />
          <Stack.Screen name="capture" options={{ presentation: 'fullScreenModal', headerShown: false, contentStyle: { backgroundColor: t.bg } }} />
          <Stack.Screen name="outfit" options={{ presentation: 'modal', headerShown: false, contentStyle: { backgroundColor: t.bg } }} />
        </Stack.Protected>
      </Stack>
      <ToastHost />
    </>
  );
}

// Light only for now: the palette is a light theme and dark mode has not been designed or verified yet.
Appearance.setColorScheme('light');

export default function Root() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <KeyboardProvider>
        <SafeAreaProvider>
          <QueryClientProvider client={qc}>
            <SessionProvider><Nav /></SessionProvider>
          </QueryClientProvider>
        </SafeAreaProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
