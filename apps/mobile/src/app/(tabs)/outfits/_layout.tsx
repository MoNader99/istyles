import { Stack } from 'expo-router';
import { tabStackOptions } from '../../../ui/header';
import { useTheme } from '../../../ui/theme';

export default function Layout() {
  const t = useTheme();
  return (
    <Stack screenOptions={tabStackOptions(t)}>
      <Stack.Screen name="index" options={{ title: 'Outfits' }} />
      <Stack.Screen name="[id]" options={{ title: '' }} />
    </Stack>
  );
}
