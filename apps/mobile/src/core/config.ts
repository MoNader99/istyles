import Constants from 'expo-constants';
import { NativeModules, Platform } from 'react-native';

/**
 * Local-only API (bound to 127.0.0.1 on the Mac).
 * Android emulator: 10.0.2.2 = the Mac's loopback. iOS simulator: localhost.
 * USB Android phone: `adb reverse tcp:3000 tcp:3000` + EXPO_PUBLIC_API_URL=http://localhost:3000.
 * Physical iPhone: EXPO_PUBLIC_API_URL=http://<mac-lan-ip>:3000 and API HOST=0.0.0.0 (see docs/DEVICES.md).
 */
// In development, the API runs on the same Mac that serves the JS bundle: reuse Metro's host (works for simulators and a
// phone on the same Wi-Fi). Release builds must set EXPO_PUBLIC_API_URL / extra.apiUrl explicitly.
const scriptURL: string | undefined = NativeModules.SourceCode?.getConstants?.().scriptURL ?? NativeModules.SourceCode?.scriptURL;
const devHost = __DEV__ ? (Constants.expoConfig?.hostUri?.split(':')[0] ?? scriptURL?.match(/^https?:\/\/([^:/]+)/)?.[1]) : undefined;

export const API_URL: string =
  process.env.EXPO_PUBLIC_API_URL ??
  (Constants.expoConfig?.extra?.apiUrl as string | undefined) ??
  (devHost && Platform.OS === 'ios' ? `http://${devHost}:3000` : undefined) ??
  (Platform.OS === 'android' ? 'http://10.0.2.2:3000' : 'http://localhost:3000');

