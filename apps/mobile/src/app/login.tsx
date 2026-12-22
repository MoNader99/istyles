import { useState } from 'react';
import { useSession } from '../core/session';
import { Btn, Err, Field, H, P, Screen } from '../ui/kit';

export default function Login() {
  const { signIn } = useSession();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const submit = async () => {
    setBusy(true); setError(undefined);
    try { await signIn(email, password, mode === 'register'); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <Screen>
      <H>{mode === 'login' ? 'Sign in' : 'Create account'}</H>
      <P muted>Functional test screen. Final UI will replace it.</P>
      <Field label="Email" testID="email" value={email} onChangeText={setEmail} keyboardType="email-address" autoComplete="email" />
      <Field label="Password (min 10 characters)" testID="password" value={password} onChangeText={setPassword} secureTextEntry autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
      <Err error={error} />
      <Btn testID="submit" title={mode === 'login' ? 'Sign in' : 'Create account'} onPress={submit} busy={busy} disabled={!email || password.length < 10} />
      <Btn kind="secondary" title={mode === 'login' ? 'Need an account? Register' : 'Have an account? Sign in'} onPress={() => setMode(mode === 'login' ? 'register' : 'login')} />
    </Screen>
  );
}
