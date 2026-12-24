import { useQuery } from '@tanstack/react-query';
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { ai } from '../../../core/services';
import { Btn, EmptyState, Err, Pressy, Screen, Skeleton, Spinner, Txt, capWidth, gutterFor, useMeasuredWidth, ease, rise } from '../../../ui/kit';
import { ACTIVE, ARCHIVED, useManageTryOn } from '../../../features/tryon/manage';
import { STUDIO, radius, space, useTheme } from '../../../ui/theme';
import { ScatterLook } from '../../../features/tryon/scatter';
import { titleFor, whenFor } from '../../../features/tryon/format';

/**
 * Every try-on, newest first: the picture with the pieces that made it pinned around it. Long-press one to archive or
 * delete it. With `?archived=1` the same screen lists the archive.
 */
export default function History() {
  const t = useTheme();
  const m = useMeasuredWidth();
  const archived = useLocalSearchParams<{ archived?: string }>().archived === '1';
  const manage = useManageTryOn();
  const list = useQuery({
    queryKey: archived ? ARCHIVED : ACTIVE, queryFn: archived ? ai.archived : ai.history,
    refetchInterval: (q) => (q.state.data?.some((e) => e.status === 'PENDING') ? 4000 : false),
  });
  const { refetch } = list;
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));
  const g = gutterFor(m.full);
  const cw = capWidth(m.full) - g * 2;
  const cols = cw >= 900 ? 4 : cw >= 600 ? 3 : 2;
  const gap = cols > 2 ? 20 : 14;
  const w = Math.floor((cw - gap * (cols - 1)) / cols);

  const archiveLink = !archived && (
    <Pressy onPress={() => router.push('/tryon/history?archived=1')} accessibilityRole="link" testID="history-archived" hitSlop={10} scaleTo={0.96}>
      <Txt v="subhead" style={{ fontWeight: '600' }}>Archived</Txt>
    </Pressy>
  );

  return (
    <Screen onLayout={m.onLayout}>
      <Stack.Screen options={{ title: archived ? 'Archived' : 'History', headerRight: archiveLink ? () => archiveLink : undefined }} />
      <Err error={list.error} />
      {list.isLoading && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap, rowGap: 24 }}>
        {Array.from({ length: cols * 2 }, (_, i) => <View key={i} style={{ gap: 10 }}><Skeleton style={{ width: w, height: w * 1.3, borderRadius: radius.l }} /><Skeleton style={{ width: w * 0.6, height: 12, borderRadius: 6 }} /></View>)}
      </View>}
      {list.data?.length === 0 && (archived
        ? <EmptyState icon="archivebox" title="Nothing archived" message="Long-press a try-on in your history to archive it." />
        : <EmptyState icon="person.crop.rectangle" title="No try-ons yet" message="Everything you try on is kept here, with the pieces you wore."
          action={<Btn title="Open the fitting room" onPress={() => router.back()} />} />)}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap, rowGap: 26 }}>
        {list.data?.map((e, n) => {
          const res = e.results[0];
          return (
            <Animated.View key={e.id} entering={n < 8 ? FadeInDown.delay(n * 40).duration(380).easing(ease).withInitialValues(rise) : undefined} style={{ width: w }}>
              <Pressy testID={`history-${e.id}`} onPress={() => router.push({ pathname: '/result/[id]', params: { id: e.id } })} onLongPress={() => manage.menu(e)} delayLongPress={350}
                accessibilityActions={[{ name: 'longpress', label: e.archivedAt ? 'Unarchive or delete' : 'Archive or delete' }]} onAccessibilityAction={() => manage.menu(e)} accessibilityRole="button" accessibilityLabel={`${titleFor(e)}, ${whenFor(e.createdAt)}`} style={{ gap: 10 }} scaleTo={0.985}>
                {res ? <ScatterLook id={e.id} imageId={res.assetId} pieces={e.pieces} width={w} ratio={1.3} />
                  : (
                    <View style={{ width: w, height: w * 1.3, borderRadius: radius.l, backgroundColor: STUDIO, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 16 }}>
                      {e.status === 'PENDING' ? <><Spinner /><Txt v="footnote" color={t.text2}>Dressing you…</Txt></> : <Txt v="footnote" color={t.text2} style={{ textAlign: 'center' }}>This one didn’t finish</Txt>}
                    </View>)}
                <View style={{ gap: 2, paddingHorizontal: 2 }}>
                  <Txt v="subhead" numberOfLines={1} style={{ fontWeight: '600' }}>{titleFor(e)}</Txt>
                  <Txt v="footnote" color={t.text2}>{whenFor(e.createdAt)}{res?.isMock ? ' · test image' : ''}</Txt>
                </View>
              </Pressy>
            </Animated.View>
          );
        })}
      </View>
      {!!list.data?.length && <Txt v="caption" color={t.text3} style={{ textAlign: 'center', marginTop: space.l }}>{archived ? 'Long-press to unarchive or delete' : 'Long-press a try-on to archive or delete it'}</Txt>}
    </Screen>
  );
}
