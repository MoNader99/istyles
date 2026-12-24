import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { ScrollView, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { ai } from '../../core/services';
import { AuthImage, Display, EmptyState, IconBtn, PersonImage, Pressy, Screen, Skeleton, Txt, capWidth, gutterFor, useMeasuredWidth } from '../../ui/kit';
import { STUDIO, space, tileFor, useTheme } from '../../ui/theme';
import { ResultActions, ResultBadge } from '../../features/tryon/result-actions';
import { titleFor, whenFor } from '../../features/tryon/format';
import { ACTIVE, ARCHIVED, useManageTryOn } from '../../features/tryon/manage';
import { TryOnChangeBox, TryOnVersions } from '../../features/tryon/change-box';

/** One try-on, opened from anywhere: the picture large, what was worn, then save, change, archive or delete. */
export default function TryOnDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useTheme();
  const m = useMeasuredWidth();
  const manage = useManageTryOn();
  const list = useQuery({ queryKey: ACTIVE, queryFn: ai.history });
  const inActive = list.data?.find((x) => x.id === id);
  // not in the history: it may be archived
  const arch = useQuery({ queryKey: ARCHIVED, queryFn: ai.archived, enabled: !!list.data && !inActive });
  const e = inActive ?? arch.data?.find((x) => x.id === id);
  const loading = list.isLoading || (arch.isLoading && arch.fetchStatus !== 'idle');
  const qc = useQueryClient();
  const [sel, setSel] = useState<string>();
  const res = e?.results.find((r) => r.id === sel) ?? e?.results.at(-1);
  const g = gutterFor(m.full);
  const cw = Math.min(capWidth(m.full) - g * 2, 620);

  return (
    <>
      <Stack.Screen options={{ headerRight: () => e && e.status !== 'PENDING' ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <IconBtn name={e.archivedAt ? 'tray.and.arrow.up' : 'archivebox'} label={e.archivedAt ? 'Unarchive try-on' : 'Archive try-on'} testID="tryon-archive"
            onPress={async () => { if (await (e.archivedAt ? manage.unarchive(e) : manage.archive(e))) router.back(); }} />
          <IconBtn name="trash" label="Delete try-on for good" testID="tryon-delete" onPress={() => manage.remove(e, () => router.back())} />
        </View>) : null }} />
      <Screen onLayout={m.onLayout} style={{ alignItems: 'center' }}>
        <View style={{ width: cw, gap: space.xl }}>
          {loading && <Skeleton style={{ width: cw, height: cw * 1.33, borderRadius: 28 }} />}
          {!loading && list.data && !e && <EmptyState icon="questionmark" title="Not found" message="This try-on was deleted." />}
          {e && <>
            <View style={{ gap: 4 }}>
              <Txt v="footnote" color={t.text2}>{whenFor(e.createdAt)} · {e.pieces.length} {e.pieces.length === 1 ? 'piece' : 'pieces'}</Txt>
              <Display size={36} lines={2}>{titleFor(e)}</Display>
            </View>
            <Animated.View entering={FadeIn.duration(300)} style={{ width: cw, height: cw * 1.33, borderRadius: 28, backgroundColor: STUDIO, overflow: 'hidden', borderCurve: 'continuous' }}>
              {res ? <><PersonImage assetId={res.assetId} style={{ flex: 1, borderRadius: 0 }} /><ResultBadge isMock={res.isMock} /></>
                : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><Txt color={t.text2}>{e.status === 'PENDING' ? 'Still dressing you…' : 'This try-on didn’t finish.'}</Txt></View>}
            </Animated.View>
            {res && <>
              <TryOnVersions results={e.results} value={res.id} onChange={setSel} />
              <ResultActions res={res} />
            </>}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -g, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: g, gap: 12 }}>
              {e.pieces.map((p) => (
                <Pressy key={p.id} onPress={() => router.push({ pathname: '/item/[id]', params: { id: p.id } })} accessibilityRole="button" accessibilityLabel={p.name} style={{ width: 104, gap: 6 }}>
                  <AuthImage assetId={p.processedAssetId ?? p.originalAssetId} w={320} bg={tileFor(t, p.id)} inset={10} style={{ width: 104, height: 124, borderRadius: 16 }} />
                  <Txt v="caption" color={t.text2} numberOfLines={1}>{p.name}</Txt>
                </Pressy>
              ))}
            </ScrollView>
            {res && !e.archivedAt && <TryOnChangeBox resultId={res.id} onChanged={async () => { await qc.refetchQueries({ queryKey: ACTIVE }); setSel(undefined); }} />}
          </>}
        </View>
      </Screen>
    </>
  );
}
