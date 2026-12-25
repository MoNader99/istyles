import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { captureResult } from '../../core/capture-result';
import { profile } from '../../core/services';
import { Icon, PersonImage, Pressy, Skeleton, Spinner, Txt, haptic } from '../../ui/kit';
import { useStudioMaking } from '../studio-pending';
import { space, useTheme } from '../../ui/theme';

/**
 * Keeps a chosen photo of the user valid: follows new captures and drops deleted ones. pick 'newest' starts on the
 * newest photo; 'only' picks one by itself only when there is just one, so the user chooses which photo is used.
 */
export function usePerson(value: string | undefined, onChange: (id: string | undefined) => void, pick: 'newest' | 'only' = 'newest') {
  const photos = useQuery({ queryKey: ['bodyPhotos'], queryFn: profile.bodyPhotos });
  useEffect(() => {
    if (!photos.data) return;
    if (value && photos.data.some((p) => p.id === value)) return;
    if (pick === 'newest' || photos.data.length === 1) onChange(photos.data[0]?.id);
    else if (value) onChange(undefined); // the chosen photo was deleted: choose again
  }, [photos.data, value, onChange, pick]);
  useEffect(() => captureResult.on((r) => { if (r.kind === 'person') onChange(r.assetId); }), [onChange]);
  return photos;
}

/** "You": your photos as small portraits, the chosen one ringed, an add tile first. Managing them lives in Me. */
export function PersonRow({ value, onChange, bleed = 0, pick = 'newest' }: { value?: string; onChange: (id: string | undefined) => void; bleed?: number; pick?: 'newest' | 'only' }) {
  const t = useTheme();
  const photos = usePerson(value, onChange, pick);
  const choosing = !value && (photos.data?.length ?? 0) > 1;
  const making = useStudioMaking();
  const w = 64;
  return (
    <View style={{ gap: space.s }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <Txt v="headline" testID={choosing ? 'person-choose' : undefined}>{choosing ? 'Choose a photo of you' : 'You'}</Txt>
        <View style={{ flexDirection: 'row', gap: space.l }}>
          {value && <Txt v="footnote" color={t.text2} onPress={() => router.push({ pathname: '/tryon/poses', params: { person: value } })} accessibilityRole="button" testID="person-new-poses" suppressHighlighting>New poses</Txt>}
          <Txt v="footnote" color={t.text2} onPress={() => router.push('/profile/photos')} accessibilityRole="button" testID="person-manage" suppressHighlighting>Manage</Txt>
        </View>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -bleed, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: bleed, gap: 10 }}>
        <Pressy onPress={() => router.push({ pathname: '/capture', params: { kind: 'person' } })} accessibilityRole="button" accessibilityLabel="Add a photo of you" testID="tryon-add-photo"
          style={{ width: w, height: w * 1.33, borderRadius: 14, backgroundColor: t.fill, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="plus" size={18} color={t.text} />
        </Pressy>
        {photos.isLoading && [0, 1].map((i) => <Skeleton key={i} style={{ width: w, height: w * 1.33, borderRadius: 14 }} />)}
        {photos.data?.map((p) => {
          const on = value === p.id;
          return (
            <Pressy key={p.id} testID={`person-${p.id}`} onPress={() => { haptic.select(); onChange(p.id); }} hapticOnPress={false} scaleTo={0.96}
              accessibilityRole="button" accessibilityLabel={p.sourceAssetId ? "Your AI studio photo" : "Your photo"} accessibilityState={{ selected: on }}>
              <View style={{ borderRadius: 17, padding: 2, borderWidth: 1.5, borderColor: on ? t.text : 'transparent' }}>
                <PersonImage assetId={p.id} fit="cover" style={{ width: w - 7, height: w * 1.33 - 7, borderRadius: 12 }} />
                {making.has(p.id) && (
                  <View accessibilityLabel="Making your studio photo" style={[StyleSheet.absoluteFill, { margin: 3.5, borderRadius: 12, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }]}>
                    <Skeleton delay={0} style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(239,232,220,0.55)' }]} />
                    <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(255,250,242,0.94)', alignItems: 'center', justifyContent: 'center' }}><Spinner size={12} color="#17160F" width={1.5} /></View>
                  </View>)}
                {p.sourceAssetId && (
                  <View style={{ position: 'absolute', right: 5, bottom: 5, width: 18, height: 18, borderRadius: 9, backgroundColor: 'rgba(255,250,242,0.94)', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="sparkles" size={10} color="#17160F" />
                  </View>)}
              </View>
            </Pressy>
          );
        })}
      </ScrollView>
    </View>
  );
}
