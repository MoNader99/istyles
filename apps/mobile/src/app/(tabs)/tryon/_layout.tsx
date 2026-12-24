import { Stack } from 'expo-router';
import { tabStackOptions } from '../../../ui/header';
import { useTheme } from '../../../ui/theme';

/** The fitting room, and the two places that belong to it: every try-on so far, and new poses of you. */
export default function Layout() {
  const t = useTheme();
  return (
    <Stack screenOptions={tabStackOptions(t)}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="history" options={{ title: 'History' }} />
      <Stack.Screen name="poses" options={{ title: 'New poses' }} />
    </Stack>
  );
}
