import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { profile } from '../core/services';
import { Btn, H, P, Screen } from '../ui/kit';

const LINKS = [
  ['Profile & body setup', '/profile'], ['Wardrobe', '/wardrobe'], ['Add item (photo / gallery / screenshot)', '/wardrobe/add'],
  ['Import from product link', '/wardrobe/import'], ['Outfit builder', '/outfits'], ['Stylist suggestions', '/recommendations'],
  ['Virtual try-on', '/tryon'], ['Settings & account', '/settings'],
] as const;

export default function Home() {
  const me = useQuery({ queryKey: ['me'], queryFn: profile.me });
  return (
    <Screen>
      <H>Hello{me.data?.profile.displayName ? `, ${me.data.profile.displayName}` : ''}</H>
      <P muted>{me.data?.email}</P>
      {LINKS.map(([t, href]) => <Btn key={href} kind="secondary" title={t} testID={`nav-${href}`} onPress={() => router.push(href)} />)}
    </Screen>
  );
}
