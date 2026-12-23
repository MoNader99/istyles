import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Alert, Pressable, TextInput, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { pickFromGallery, takePhoto } from '../../../core/picker';
import { profile } from '../../../core/services';
import { AuthImage, Banner, Btn, Err, Icon, ListRow, Overline, Screen, Section, Txt, haptic, ease, rise } from '../../../ui/kit';
import { fonts, radius, space, type, useTheme } from '../../../ui/theme';

const MODES = [
  ['MANUAL_MEASUREMENTS', 'Enter measurements', 'Most accurate for fit notes', 'ruler'],
  ['MEASUREMENT_PHOTOS', 'Guided photos', 'Estimates come in a later update', 'camera.viewfinder'],
  ['TRYON_PHOTOS_ONLY', 'Photos for try-on only', 'No measurements kept', 'person.crop.rectangle'],
  ['SKIPPED', 'Skip for now', 'You can set this up any time', 'forward'],
] as const;
const FIELDS = [['heightCm', 'Height', 'cm'], ['weightKg', 'Weight', 'kg'], ['chestCm', 'Chest', 'cm'], ['waistCm', 'Waist', 'cm'], ['hipsCm', 'Hips', 'cm'], ['inseamCm', 'Inseam', 'cm'], ['shoulderCm', 'Shoulders', 'cm']] as const;

export default function Body() {
  const t = useTheme();
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: profile.me });
  const photos = useQuery({ queryKey: ['bodyPhotos'], queryFn: profile.bodyPhotos });
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  useEffect(() => { if (me.data) setVals(Object.fromEntries(Object.entries(me.data.measurements?.values ?? {}).map(([k, v]) => [k, String(v)]))); }, [me.data]);
  const mode = me.data?.profile.bodySetupMode;
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(undefined);
    try { await fn(); haptic.success(); await qc.invalidateQueries(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const upload = (camera: boolean) => run(async () => {
    const p = camera ? await takePhoto() : await pickFromGallery();
    if (p) await profile.uploadBodyPhoto(p, mode === 'MEASUREMENT_PHOTOS' ? 'measurement' : 'tryon');
  });
  const removePhoto = (id: string) => Alert.alert('Delete this photo?', 'It is removed from this server permanently.', [
    { text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => run(() => profile.deleteAsset(id)) },
  ]);

  return (
    <Screen maxWidth={680} style={{ gap: 36 }}>
      <Section title="How should we learn your fit?" footer="Everything here is optional and encrypted on this Mac's server.">
        {MODES.map(([k, title, sub, icon]) => (
          <ListRow key={k} icon={icon} iconBg={mode === k ? t.brand : '#B5AE9E'} title={title} subtitle={sub} testID={`mode-${k}`}
            right={mode === k ? <Icon name="checkmark" size={16} color={t.tint} weight="bold" /> : undefined}
            onPress={() => void run(() => profile.update({ bodySetupMode: k }))} />
        ))}
      </Section>

      {mode === 'MANUAL_MEASUREMENTS' && <Animated.View entering={FadeInDown.duration(420).easing(ease).withInitialValues(rise)} style={{ gap: space.m }}>
        <Section title="Measurements">
          {FIELDS.map(([k, l, unit]) => (
            <ListRow key={k} title={l} right={<View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <TextInput value={vals[k] ?? ''} onChangeText={(v) => setVals({ ...vals, [k]: v.replace(/[^0-9.]/g, '') })} keyboardType="decimal-pad" placeholder="—" placeholderTextColor={t.text3}
                accessibilityLabel={`${l} in ${unit}`} style={[type.body, { fontFamily: fonts.text, fontWeight: undefined, color: t.text, textAlign: 'right', minWidth: 60 }]} />
              <Txt color={t.text2}>{unit}</Txt>
            </View>} />
          ))}
        </Section>
        <Btn title="Save measurements" busy={busy} onPress={() => run(() => profile.setMeasurements(Object.fromEntries(Object.entries(vals).filter(([, v]) => v.trim()).map(([k, v]) => [k, Number(v)]))))} />
      </Animated.View>}

      {(mode === 'MEASUREMENT_PHOTOS' || mode === 'TRYON_PHOTOS_ONLY') && <Animated.View entering={FadeInDown.duration(420).easing(ease).withInitialValues(rise)} style={{ gap: space.m }}>
        <Banner icon="figure.stand" tone="privacy">Full body, plain wall, fitted clothes, arms slightly away from your body. Photos never leave this Mac without your separate consent.</Banner>
        <View style={{ flexDirection: 'row', gap: space.m }}>
          <Btn style={{ flex: 1 }} icon="camera" title="Camera" onPress={() => upload(true)} busy={busy} />
          <Btn style={{ flex: 1 }} kind="secondary" icon="photo.on.rectangle" title="Library" onPress={() => upload(false)} disabled={busy} />
        </View>
      </Animated.View>}

      {!!photos.data?.length && <View style={{ gap: 14 }}>
        <Overline>Try-on photos · press and hold to delete</Overline>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {photos.data.map((p) => (
            <Pressable key={p.id} onLongPress={() => { haptic.warn(); removePhoto(p.id); }} accessibilityLabel="Try-on photo. Press and hold to delete"
              style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}>
              <AuthImage assetId={p.id} fit="cover" style={{ width: 120, height: 168, borderRadius: radius.m }} />
            </Pressable>
          ))}
        </View>
      </View>}
      <Err error={error} />
    </Screen>
  );
}
