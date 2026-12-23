import { Redirect } from 'expo-router';
import { useSession } from '../core/session';

export default function Index() {
  const { signedIn } = useSession();
  return <Redirect href={signedIn ? '/today' : '/login'} />;
}
