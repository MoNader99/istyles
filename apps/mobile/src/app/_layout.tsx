import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SessionProvider, useSession } from '../core/session';

const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 5_000 } } });

function Nav() {
  const { ready, signedIn } = useSession();
  if (!ready) return null;
  return (
    <Stack screenOptions={{ headerBackButtonDisplayMode: 'minimal' }}>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="login" options={{ title: 'Sign in' }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="index" options={{ title: 'I Styles (test build)' }} />
        <Stack.Screen name="profile" options={{ title: 'Profile & body setup' }} />
        <Stack.Screen name="wardrobe/index" options={{ title: 'Wardrobe' }} />
        <Stack.Screen name="wardrobe/add" options={{ title: 'Add item' }} />
        <Stack.Screen name="wardrobe/import" options={{ title: 'Import from link' }} />
        <Stack.Screen name="wardrobe/[id]" options={{ title: 'Item' }} />
        <Stack.Screen name="outfits" options={{ title: 'Outfits' }} />
        <Stack.Screen name="recommendations" options={{ title: 'Stylist suggestions' }} />
        <Stack.Screen name="tryon" options={{ title: 'Virtual try-on' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function Root() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={qc}>
        <SessionProvider><Nav /></SessionProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
