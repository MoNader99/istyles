import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { profile } from '../core/services';
import { Btn, Display, Icon, IconBtn, PremiumBadge, Txt, enter, type SymbolName } from '../ui/kit';
import { space, useTheme } from '../ui/theme';

const CREAM = '#F3EBDD';
const SOFT = 'rgba(243,235,221,0.72)';
const PERKS: { icon: SymbolName; title: string; body: string }[] = [
  { icon: 'person.2', title: 'Couple dressing', body: 'Connect with your partner, style each other, and get looks made for you both.' },
  { icon: 'wand.and.stars', title: 'More changes per picture', body: 'Up to 10 changes to a picture instead of 2.' },
  { icon: 'heart', title: 'One for two', body: 'When one of you has Premium, couple dressing is on for you both.' },
];

/** What Premium adds, said plainly. Payments are not live in this build, so nothing here can be bought yet. */
export default function Premium() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const plan = useQuery({ queryKey: ['plan'], queryFn: profile.plan });
  const premium = !!plan.data?.premium;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.brand }} contentContainerStyle={{ padding: 28, paddingTop: 30, gap: 26, paddingBottom: insets.bottom + 32, width: '100%', maxWidth: 560, alignSelf: 'center' }} testID="premium-screen">
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <PremiumBadge onDark label={premium ? plan.data?.name ?? 'Premium' : 'Premium'} />
        <IconBtn name="xmark" label="Close" color={CREAM} bg="rgba(243,235,221,0.12)" size={34} onPress={() => router.back()} testID="premium-close" />
      </View>
      <Animated.View entering={enter(40)} style={{ gap: 12 }}>
        <Display size={46} color={CREAM}>{premium ? 'You have Premium.' : 'Dress better,'}{!premium && <>{'\n'}<Display size={46} italic color={CREAM}>together.</Display></>}</Display>
        {from === 'couple' && !premium && <Txt v="subhead" color={SOFT}>Neither of you has Premium yet. Once one of you does, couple dressing is on for you both.</Txt>}
      </Animated.View>
      <View style={{ gap: 20 }}>
        {PERKS.map((p, i) => (
          <Animated.View key={p.title} entering={enter(90 + i * 50)} style={{ flexDirection: 'row', gap: 14, alignItems: 'flex-start' }}>
            <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(243,235,221,0.12)', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={p.icon} size={17} color={CREAM} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Txt v="headline" color={CREAM}>{p.title}</Txt>
              <Txt v="footnote" color={SOFT}>{p.body}</Txt>
            </View>
          </Animated.View>
        ))}
      </View>
      <View style={{ height: 0.5, backgroundColor: 'rgba(243,235,221,0.18)' }} />
      {premium
        ? <Btn kind="light" title="Done" onPress={() => router.back()} testID="premium-done" />
        : <View style={{ gap: space.m }}>
          <Btn kind="light" title="Coming soon" disabled onPress={() => undefined} testID="premium-buy" />
          <Txt v="caption" color="rgba(243,235,221,0.6)" style={{ textAlign: 'center' }}>Premium can’t be bought in this test build yet.</Txt>
        </View>}
    </ScrollView>
  );
}
