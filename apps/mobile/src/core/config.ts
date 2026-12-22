import Constants from 'expo-constants';
import { Platform } from 'react-native';

/**
 * Local-only API. Android (emulator or USB phone) reaches the Mac via `adb reverse tcp:3000 tcp:3000`,
 * iOS simulator via localhost. Physical iPhone: set EXPO_PUBLIC_API_URL to the Mac's LAN IP (see docs/DEVICES.md).
 */
export const API_URL: string =
  process.env.EXPO_PUBLIC_API_URL ??
  (Constants.expoConfig?.extra?.apiUrl as string | undefined) ??
  (Platform.OS === 'android' ? 'http://localhost:3000' : 'http://localhost:3000');
