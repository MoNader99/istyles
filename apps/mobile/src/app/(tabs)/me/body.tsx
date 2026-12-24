import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeOut, LinearTransition } from 'react-native-reanimated';
import { profile } from '../../../core/services';
import { useStudioMaking } from '../../../features/studio-pending';
import { Btn, Err, Icon, ListRow, PersonImage, Pressy, Screen, Section, Segmented, Skeleton, Spinner, Toggle, Txt, capWidth, gutterFor, haptic, useMeasuredWidth } from '../../../ui/kit';
import { fonts, space, type, useTheme } from '../../../ui/theme';

const FIELDS = [['heightCm', 'Height', 'cm'], ['weightKg', 'Weight', 'kg'], ['chestCm', 'Chest', 'cm'], ['waistCm', 'Waist', 'cm'], ['hipsCm', 'Hips', 'cm'], ['inseamCm', 'Inseam', 'cm'], ['shoulderCm', 'Shoulders', 'cm']] as const;

/** Your photos for try-on (add, delete) and, optionally, your measurements (they shape every picture). */
export default function Body() {
  const t = useTheme();
  const qc = useQueryClient();
  const m = useMeasuredWidth();
  const me = useQuery({ queryKey: ['me'], queryFn: profile.me });
  const photos = useQuery({ queryKey: ['bodyPhotos'], queryFn: profile.bodyPhotos });
  const making = useStudioMaking();
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<string>();
  const [savedAt, setSavedAt] = useState(0);
  const [error, setError] = useState<unknown>();
  useEffect(() => { if (me.data) setVals(Object.fromEntries(Object.entries(me.data.measurements?.values ?? {}).map(([k, v]) => [k, String(v)]))); }, [me.data]);

  const g = gutterFor(m.full);
  const cw = Math.min(capWidth(m.full) - g * 2, 680);
  const cols = cw >= 560 ? 4 : 3;
  const w = Math.floor((cw - 10 * (cols - 1)) / cols);

  const remove = (id: string) => Alert.alert('Delete this photo?', 'It is removed for good. Try-on pictures made from it stay in your history.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete photo', style: 'destructive', onPress: async () => {
      setDeleting(id); setError(undefined);
      try { await profile.deleteAsset(id); haptic.success(); await qc.invalidateQueries({ queryKey: ['bodyPhotos'] }); } catch (e) { setError(e); } finally { setDeleting(undefined); }
    } },
  ]);
  // Try-on dress rules: what the user confirmed, else the local AI's suggestion from their photo (marked as such).
  const p = me.data?.profile;
  const hint = p?.styleHints ?? undefined;
  const hijab = p?.hijab ?? hint?.hijab ?? false;
  const base: 'boxers' | 'bra_briefs' | 'none' = p?.baseLayer ?? (hint?.baseLayer || 'none');
  const hijabSuggested = p?.hijab == null && hint?.hijab != null;
  // an unconfirmed suggestion of a child is applied (fully dressed is the safe side)
  const child = p?.child ?? hint?.child ?? false;
  const childSuggested = p?.child == null && hint?.child != null;
  const baseSuggested = p?.baseLayer == null && !!hint?.baseLayer;
  const setDress = async (b: { hijab?: boolean; child?: boolean; baseLayer?: 'boxers' | 'bra_briefs' | null }) => {
    setError(undefined);
    try { await profile.update(b); haptic.success(); await qc.invalidateQueries({ queryKey: ['me'] }); } catch (e) { setError(e); }
  };

  const saveMeasurements = async () => {
    setBusy(true); setError(undefined);
    try {
      await profile.setMeasurements(Object.fromEntries(Object.entries(vals).filter(([, v]) => v.trim()).map(([k, v]) => [k, Number(v)])));
      haptic.success(); setSavedAt(Date.now()); await qc.invalidateQueries({ queryKey: ['me'] });
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <Screen onLayout={m.onLayout} maxWidth={720} style={{ gap: 36 }}>
      <View style={{ gap: space.m }}>
        <Txt v="subhead" color={t.text2}>Full-length photos for your try-ons. Each one becomes an AI studio photo of you (marked AI); your original stays private. Delete them any time.</Txt>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <Pressy onPress={() => router.push({ pathname: '/capture', params: { kind: 'person' } })} accessibilityRole="button" accessibilityLabel="Add a photo of you" testID="body-add"
            style={{ width: w, height: w * 1.4, borderRadius: 16, backgroundColor: t.fill, alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <Icon name="plus" size={20} color={t.text} />
            <Txt v="footnote">Add photo</Txt>
          </Pressy>
          {photos.isLoading && [0, 1].map((i) => <Skeleton key={i} style={{ width: w, height: w * 1.4, borderRadius: 16 }} />)}
          {photos.data?.map((p) => (
            <Animated.View key={p.id} exiting={FadeOut.duration(200)} layout={LinearTransition.duration(240)} style={{ width: w, height: w * 1.4, opacity: deleting === p.id ? 0.4 : 1 }}>
              <PersonImage assetId={p.id} fit="cover" style={{ width: w, height: w * 1.4, borderRadius: 16 }} />
              {making.has(p.id) && (
                <View accessibilityLabel="Making your studio photo" style={[StyleSheet.absoluteFill, { borderRadius: 16, overflow: 'hidden' }]}>
                  <Skeleton delay={0} style={[StyleSheet.absoluteFill, { borderRadius: 16, backgroundColor: 'rgba(239,232,220,0.55)' }]} />
                  <View style={{ position: 'absolute', left: 6, right: 6, bottom: 6, flexDirection: 'row', gap: 6, alignItems: 'center', paddingVertical: 5, paddingHorizontal: 8, borderRadius: 999, backgroundColor: 'rgba(255,250,242,0.94)' }}>
                    <Spinner size={11} color="#1C1B17" width={1.5} />
                    <Txt v="caption" color="#1C1B17" numberOfLines={1} style={{ flexShrink: 1 }}>Making studio photo</Txt>
                  </View>
                </View>)}
              {p.sourceAssetId && (
                <View accessibilityLabel="AI-generated studio photo" style={{ position: 'absolute', left: 6, bottom: 6, flexDirection: 'row', gap: 4, alignItems: 'center', paddingVertical: 4, paddingHorizontal: 8, borderRadius: 999, backgroundColor: 'rgba(255,250,242,0.94)' }}>
                  <Icon name="sparkles" size={10} color="#1C1B17" />
                  <Txt v="caption" color="#1C1B17" style={{ fontWeight: '600' }}>AI</Txt>
                </View>)}
              {p.sourceAssetId && !making.has(p.id) && (
                <View style={{ position: 'absolute', top: 6, left: 6 }}>
                  <Pressy onPress={() => { haptic.select(); router.push({ pathname: '/change', params: { kind: 'photo', id: p.id, assetId: p.id } }); }}
                    accessibilityRole="button" accessibilityLabel="Change this picture" testID={`body-change-${p.id}`} hitSlop={8} scaleTo={0.92}
                    style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(255,250,242,0.94)', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="wand.and.stars" size={14} color="#1C1B17" weight="medium" />
                  </Pressy>
                </View>)}
              <View style={{ position: 'absolute', top: 6, right: 6 }}>
                <Pressy onPress={() => remove(p.id)} accessibilityRole="button" accessibilityLabel="Delete this photo" testID={`body-delete-${p.id}`} hitSlop={8} scaleTo={0.92}
                  style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(255,250,242,0.94)', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="trash" size={14} color={t.danger} weight="medium" />
                </Pressy>
              </View>
            </Animated.View>
          ))}
        </View>
      </View>

      <Section title="How try-ons dress you" footer="A try-on never shows you less covered than this. We suggest it from your photo; your choice always wins.">
        <ListRow icon="person.crop.circle" title="Wear a hijab" subtitle={hijabSuggested ? 'Suggested from your photo' : undefined}
          right={<Toggle label="Wear a hijab in try-ons" value={hijab} onChange={(v) => setDress({ hijab: v })} testID="dress-hijab" />} />
        <ListRow icon="figure.child" title="Child's profile" subtitle={childSuggested ? 'Suggested from your photo' : 'Always fully dressed; photos stay on your Mac and PC'}
          right={<Toggle label="Child's profile" value={child} onChange={(v) => setDress({ child: v })} testID="dress-child" />} />
        <View style={{ paddingHorizontal: space.l, paddingVertical: space.m, gap: 8 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <Txt v="body">Under the clothes</Txt>
            {baseSuggested && <Txt v="footnote" color={t.text2}>Suggested from your photo</Txt>}
          </View>
          <Segmented testID="dress-base" value={base} onChange={(v) => setDress({ baseLayer: v === 'none' ? null : v })}
            options={[{ value: 'none', label: 'Not set' }, { value: 'boxers', label: 'Boxers' }, { value: 'bra_briefs', label: 'Bra & briefs' }]} />
        </View>
      </Section>

      <View style={{ gap: space.m }}>
        <Section title="Measurements · optional" footer="They shape your body in every picture we make: try-ons, poses, studio photos and changes. They stay on this Mac.">
          {FIELDS.map(([k, l, unit]) => (
            <ListRow key={k} title={l} right={<View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <TextInput value={vals[k] ?? ''} onChangeText={(v) => { setSavedAt(0); setVals({ ...vals, [k]: v.replace(/[^0-9.]/g, '') }); }} keyboardType="decimal-pad" placeholder="—" placeholderTextColor={t.text3}
                accessibilityLabel={`${l} in ${unit}`} style={[type.body, { fontFamily: fonts.text, fontWeight: undefined, color: t.text, textAlign: 'right', minWidth: 64, paddingVertical: 8 }]} />
              <Txt color={t.text2}>{unit}</Txt>
            </View>} />
          ))}
        </Section>
        <Btn kind="secondary" title={savedAt ? 'Saved' : 'Save measurements'} icon={savedAt ? 'checkmark' : undefined} busy={busy} busyTitle="Saving…" onPress={saveMeasurements} />
      </View>
      <Err error={error} />
    </Screen>
  );
}
