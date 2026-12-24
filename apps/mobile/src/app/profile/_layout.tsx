import { Stack, router } from 'expo-router';
import { Pressable, Text } from 'react-native';
import { fonts, useTheme } from '../../ui/theme';

/** Profile opens over whatever you were doing (from your avatar, top right) and closes back to it. */
export default function Layout() {
  const t = useTheme();
  const done = () => (
    <Pressable onPress={() => router.dismiss()} accessibilityRole="button" hitSlop={10} testID="profile-done">
      <Text style={{ fontFamily: fonts.semibold, fontSize: 16, color: t.text }}>Done</Text>
    </Pressable>
  );
  return (
    <Stack screenOptions={{
      headerShadowVisible: false, headerBackButtonDisplayMode: 'minimal', headerTintColor: t.text,
      headerStyle: { backgroundColor: t.bgGrouped }, headerTitleStyle: { fontFamily: fonts.semibold, color: t.text },
      contentStyle: { backgroundColor: t.bgGrouped },
    }}>
      <Stack.Screen name="index" options={{ title: '', headerRight: done }} />
      <Stack.Screen name="photos" options={{ title: 'Your photos' }} />
      <Stack.Screen name="delete" options={{ title: 'Delete account' }} />
    </Stack>
  );
}
