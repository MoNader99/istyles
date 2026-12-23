import { Stack } from 'expo-router';
import { tabStackOptions } from '../../../ui/header';
import { useTheme } from '../../../ui/theme';

export default function Layout() {
  const t = useTheme();
  return (
    <Stack screenOptions={tabStackOptions(t)}>
      <Stack.Screen name="index" options={{ title: 'Try On', headerShown: false }} />
      <Stack.Screen name="history" options={{ title: 'History' }} />
      <Stack.Screen name="poses" options={{ title: 'New poses' }} />
      <Stack.Screen name="[id]" options={{ title: '', headerLargeTitle: false }} />
    </Stack>
  );
}
