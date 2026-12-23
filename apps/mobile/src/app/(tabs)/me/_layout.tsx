import { Stack } from 'expo-router';
import { tabStackOptions } from '../../../ui/header';
import { useTheme } from '../../../ui/theme';

export default function Layout() {
  const t = useTheme();
  return (
    <Stack screenOptions={tabStackOptions(t)}>
      <Stack.Screen name="index" options={{ title: 'Me' }} />
      <Stack.Screen name="body" options={{ title: "Body & fit", headerLargeTitle: false }} />
      <Stack.Screen name="delete" options={{ title: "Delete account", headerLargeTitle: false }} />
    </Stack>
  );
}
