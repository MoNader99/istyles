import { Platform } from 'react-native';
import { fonts, type Theme } from './theme';

/** Shared iOS large-title header for each tab's stack: translucent, content scrolls beneath it. */
export function tabStackOptions(t: Theme) {
  const ios = Platform.OS === 'ios';
  return {
    headerLargeTitle: true,
    headerTransparent: ios,
    headerShadowVisible: false,
    headerLargeTitleShadowVisible: false,
    headerBackButtonDisplayMode: 'minimal' as const,
    headerTintColor: t.tint,
    headerStyle: ios ? undefined : { backgroundColor: t.bg },
    headerTitleStyle: { color: t.text, fontFamily: fonts.semibold },
    headerLargeTitleStyle: { color: t.text, fontFamily: fonts.display },
    contentStyle: { backgroundColor: t.bg },
  };
}
