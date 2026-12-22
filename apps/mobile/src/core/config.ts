import Constants from 'expo-constants';
import { Platform } from 'react-native';

/**
 * Local-only API (bound to 127.0.0.1 on the Mac).
 * Android emulator: 10.0.2.2 = the Mac's loopback. iOS simulator: localhost.
 * USB Android phone: `adb reverse tcp:3000 tcp:3000` + EXPO_PUBLIC_API_URL=http://localhost:3000.
 * Physical iPhone: EXPO_PUBLIC_API_URL=http://<mac-lan-ip>:3000 and API HOST=0.0.0.0 (see docs/DEVICES.md).
 */
export const API_URL: string =
  process.env.EXPO_PUBLIC_API_URL ??
  (Constants.expoConfig?.extra?.apiUrl as string | undefined) ??
  (Platform.OS === 'android' ? 'http://10.0.2.2:3000' : 'http://localhost:3000');
