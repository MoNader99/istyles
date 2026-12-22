import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { setApiToken, setUnauthorizedHandler } from './api';
import { auth } from './services';

const KEY = 'istyles.session';
interface Session { ready: boolean; signedIn: boolean; signIn: (e: string, p: string, register?: boolean) => Promise<void>; signOut: (remote?: boolean) => Promise<void> }
const Ctx = createContext<Session | null>(null);

/** Token lives only in the OS keychain/keystore (expo-secure-store), never AsyncStorage. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);

  const signOut = useCallback(async (remote = true) => {
    if (remote) await auth.logout().catch(() => undefined);
    await SecureStore.deleteItemAsync(KEY);
    setApiToken(null);
    setSignedIn(false);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => void signOut(false));
    SecureStore.getItemAsync(KEY).then((t) => {
      setApiToken(t);
      setSignedIn(!!t);
      setReady(true);
    });
  }, [signOut]);

  const signIn = useCallback(async (email: string, password: string, register = false) => {
    const { token } = await (register ? auth.register(email, password) : auth.login(email, password));
    await SecureStore.setItemAsync(KEY, token, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
    setApiToken(token);
    setSignedIn(true);
  }, []);

  const value = useMemo(() => ({ ready, signedIn, signIn, signOut }), [ready, signedIn, signIn, signOut]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export const useSession = () => {
  const s = useContext(Ctx);
  if (!s) throw new Error('useSession outside SessionProvider');
  return s;
};
