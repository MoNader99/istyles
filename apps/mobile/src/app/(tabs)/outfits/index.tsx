import { useQuery } from '@tanstack/react-query';
import { Stack, router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { outfits } from '../../../core/services';
import { Collage } from '../../../ui/collage';
import { Btn, Display, ease, rise, EmptyState, Err, Icon, IconBtn, Overline, Pressy, Screen, Skeleton, Txt, capWidth, columnsFor, useMeasuredWidth } from '../../../ui/kit';
import { space, useTheme } from '../../../ui/theme';

export default function Outfits() {
  const t = useTheme();
  const list = useQuery({ queryKey: ['outfits'], queryFn: outfits.list });
  useFocusEffect(useCallback(() => { void list.refetch(); }, [list.refetch]));
  const m = useMeasuredWidth();
  const cw = capWidth(m.full);
  const cols = columnsFor(cw);
  const gap = 14;
  const w = Math.floor((cw - space.xl * 2 - gap * (cols - 1)) / cols);
  return (
    <>
      <Stack.Screen options={{ headerRight: () => <IconBtn name="plus" label="New outfit" testID="outfit-new" onPress={() => router.push('/outfit')} /> }} />
      <Screen onLayout={m.onLayout}>
        <Err error={list.error} />
        {list.isLoading && <View style={{ flexDirection: 'row', gap }}>{Array.from({ length: cols }, (_, i) => <Skeleton key={i} style={{ width: w, height: w * 1.15 + 40 }} />)}</View>}
        {list.data?.length === 0 && <EmptyState icon="square.stack" title="No outfits yet" message="Put pieces together yourself, or let your stylist suggest looks on Today."
          action={<Btn title="Create an outfit" icon="plus" onPress={() => router.push('/outfit')} />} />}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap, rowGap: 30 }}>
          {list.data?.map((o, n) => (
            <Animated.View key={o.id} entering={FadeInDown.delay(Math.min(n, 10) * 30).duration(420).easing(ease).withInitialValues(rise)} style={{ width: w }}>
              <Pressy testID={`outfit-${o.id}`} accessibilityRole="button" accessibilityLabel={o.name} onPress={() => router.push({ pathname: '/outfit', params: { id: o.id } })} style={{ gap: 12 }}>
                <View>
                  <Collage pieces={o.items.map((x) => x.item)} width={w} seed={o.id} />
                  {o.isFavorite && <View style={{ position: 'absolute', top: 10, right: 10, width: 26, height: 26, borderRadius: 13, backgroundColor: 'rgba(255,255,255,0.9)', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="heart.fill" size={13} color="#9A6B5E" />
                  </View>}
                </View>
                <View style={{ gap: 3 }}>
                  <Overline>{[o.occasion, `${o.items.length} ${o.items.length === 1 ? 'piece' : 'pieces'}`].filter(Boolean).join(' · ')}</Overline>
                  <Display size={21} lines={1}>{o.name}</Display>
                  <Txt v="footnote" color={t.text} style={{ textDecorationLine: 'underline', marginTop: 4 }} accessibilityRole="button" testID={`outfit-tryon-${o.id}`}
                    onPress={() => router.navigate({ pathname: '/tryon', params: { outfitId: o.id } })}>Try on</Txt>
                </View>
              </Pressy>
            </Animated.View>
          ))}
        </View>
      </Screen>
    </>
  );
}
