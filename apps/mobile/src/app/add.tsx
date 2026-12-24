import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';

import Animated, { FadeIn, FadeInDown, FadeOut } from 'react-native-reanimated';
import { captureResult } from '../core/capture-result';
import { pickFromGallery } from '../core/picker';
import { wardrobe, type Picked } from '../core/services';
import { Btn, Chip, ChipRow, Err, Field, Icon, Pressy, SheetHeader, Txt, haptic, type SymbolName, ease, rise } from '../ui/kit';
import { space, useTheme } from '../ui/theme';

function Option({ icon, title, subtitle, onPress, testID }: { icon: SymbolName; title: string; subtitle: string; onPress: () => void; testID?: string }) {
  const t = useTheme();
  return (
    <Pressy testID={testID} onPress={onPress} accessibilityRole="button" accessibilityLabel={title}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 18, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: t.separator }}>
      <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: t.fill, alignItems: 'center', justifyContent: 'center' }}><Icon name={icon} size={20} color={t.text} /></View>
      <View style={{ flex: 1 }}>
        <Txt v="headline">{title}</Txt>
        <Txt v="footnote" color={t.text2}>{subtitle}</Txt>
      </View>
      <Icon name="chevron.right" size={13} color={t.text3} weight="semibold" />
    </Pressy>
  );
}

export default function AddPiece() {
  const t = useTheme();
  const qc = useQueryClient();
  const cats = useQuery({ queryKey: ['categories'], queryFn: wardrobe.categories });
  const [picked, setPicked] = useState<Picked | null>(null);
  const [name, setName] = useState('');
  const [cat, setCat] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  useEffect(() => captureResult.on((r) => { if (r.kind === 'garment') setPicked(r.picked); }), []);
  const pick = async (camera: boolean) => {
    setError(undefined);
    if (camera) { router.push({ pathname: '/capture', params: { kind: 'garment' } }); return; } // tips, then a framed camera
    try { const p = await pickFromGallery(); if (p) { setPicked(p); haptic.select(); } } catch (e) { setError(e); }
  };
  const save = async () => {
    if (!picked) return;
    setBusy(true); setError(undefined);
    try {
      const { item } = await wardrobe.addFromImage(picked, { name: name || undefined, categorySlug: cat });
      haptic.success();
      await qc.invalidateQueries({ queryKey: ['items'] });
      router.back();
      setTimeout(() => router.push({ pathname: '/item/[id]', params: { id: item.id } }), 350);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  return (
    <KeyboardAwareScrollView bottomOffset={24} style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: space.xl, paddingTop: 30, gap: space.xl }} keyboardShouldPersistTaps="handled">
      <SheetHeader title={picked ? 'New piece' : 'Add a piece'} onClose={() => router.back()} />
      {!picked ? (
        <Animated.View key="options" entering={FadeIn} exiting={FadeOut}>
          <Option icon="camera" title="Take a photo" subtitle="Opens the camera with a framing guide" onPress={() => pick(true)} testID="add-camera" />
          <Option icon="photo.on.rectangle" title="Choose from your photos" subtitle="Product images, screenshots, photos" onPress={() => pick(false)} testID="add-library" />
          <Option icon="link" title="Paste a shop link" subtitle="We'll fetch the product photo" onPress={() => { router.back(); setTimeout(() => router.push('/import'), 350); }} testID="add-link" />
          <Txt v="footnote" color={t.text3} style={{ marginTop: space.l }}>We make a clean product photo in the background; your original is kept.</Txt>
        </Animated.View>
      ) : (
        <Animated.View key="form" entering={FadeInDown.duration(420).easing(ease).withInitialValues(rise)} style={{ gap: space.l }}>
          <View style={{ borderRadius: 24, overflow: 'hidden', backgroundColor: t.cardAlt, height: 320, borderCurve: 'continuous' }}>
            <Image source={{ uri: picked.uri }} style={{ width: '100%', height: '100%' }} contentFit="contain" transition={200} />
          </View>
          <Btn kind="plain" size="m" icon="arrow.triangle.2.circlepath" title="Choose a different photo" onPress={() => setPicked(null)} />
          <Field label="Name" placeholder="Optional, e.g. Cream overshirt" value={name} onChangeText={setName} autoCapitalize="sentences" />
          <View style={{ gap: 8 }}>
            <Txt v="footnote" color={t.text2} style={{ marginLeft: 4, fontWeight: '500' }}>Category (optional)</Txt>
            <ChipRow inset={false}>{cats.data?.map((c) => <Chip key={c.slug} label={c.name} on={cat === c.slug} onPress={() => setCat(cat === c.slug ? undefined : c.slug)} />)}</ChipRow>
          </View>
          <Err error={error} />
          <Btn title="Add to closet" icon="checkmark" onPress={save} busy={busy} testID="add-save" />
        </Animated.View>
      )}
      {!picked && <Err error={error} />}
    </KeyboardAwareScrollView>
  );
}
