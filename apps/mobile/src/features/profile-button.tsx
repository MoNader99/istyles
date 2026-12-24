import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { profile } from '../core/services';
import { Avatar, Pressy } from '../ui/kit';
import { useTheme } from '../ui/theme';

/** You, top right on every tab: opens your profile and settings. A champagne ring means Premium. */
export function ProfileButton() {
  const t = useTheme();
  const me = useQuery({ queryKey: ['me'], queryFn: profile.me });
  const plan = useQuery({ queryKey: ['plan'], queryFn: profile.plan });
  const name = me.data?.profile.displayName || me.data?.email?.split('@')[0];
  return (
    <Pressy testID="profile-open" onPress={() => router.push('/profile')} accessibilityRole="button" accessibilityLabel="Your profile and settings" scaleTo={0.94} hitSlop={6}>
      <Avatar name={name} id={me.data?.id} size={38} ring={plan.data?.premium ? t.gold : undefined} />
    </Pressy>
  );
}
