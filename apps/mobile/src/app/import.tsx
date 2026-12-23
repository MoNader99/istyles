import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';

import Animated, { FadeInDown } from 'react-native-reanimated';
import { wardrobe } from '../core/services';
import type { ImportPreview } from '../core/types';
import { Overline, Display, Banner, Btn, Chip, ChipRow, Err, Field, IconBtn, Pressy, Txt, haptic, ease, rise } from '../ui/kit';
import { radius, space, useTheme } from '../ui/theme';

export default function ImportLink() {
  const t = useTheme();
  const qc = useQueryClient();
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState<ImportPreview>();
  const [variant, setVariant] = useState<string>();
  const [image, setImage] = useState<string>();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const fetchPreview = async () => {
    setBusy(true); setError(undefined); setPreview(undefined);
    try {
      const p = await wardrobe.importPreview(url.trim());
      setPreview(p); setName(p.name ?? ''); setImage(p.imageUrls?.[0]); setVariant(p.variants?.[0]?.id);
      haptic.select();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const confirm = async () => {
    if (!preview || !image) return;
    setBusy(true); setError(undefined);
    try {
      const { item } = await wardrobe.importConfirm(preview.sourceUrlId, { imageUrl: image, variantId: variant, name: name || undefined });
      haptic.success();
      await qc.invalidateQueries({ queryKey: ['items'] });
      router.back();
      setTimeout(() => router.push(`/closet/${item.id}`), 350);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const v = preview?.variants?.find((x) => x.id === variant);
  const images = [...new Set([...(v?.imageUrls ?? []), ...(preview?.imageUrls ?? [])])];

  return (
    <KeyboardAwareScrollView bottomOffset={24} style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: space.xl, paddingTop: 30, gap: space.xl }} keyboardShouldPersistTaps="handled">
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Display size={30}>From a shop link</Display>
        <IconBtn name="xmark" label="Close" color={t.text2} onPress={() => router.back()} size={32} />
      </View>
      <Field label="Product link" placeholder="https://shop.example/product" testID="import-url" value={url} onChangeText={setUrl} keyboardType="url" autoCorrect={false} returnKeyType="go" onSubmitEditing={fetchPreview} />
      <Btn title="Fetch product" icon="arrow.down.circle" testID="import-fetch" onPress={fetchPreview} busy={busy && !preview} disabled={url.length < 8} />
      <Err error={error} />
      {preview && !preview.supported && <Animated.View entering={FadeInDown.duration(420).easing(ease).withInitialValues(rise)} style={{ gap: space.m }}>
        <Banner icon="exclamationmark.triangle.fill" tone="warn">We couldn't read this page: {preview.reason}. Save a screenshot or the product photo and add it from your library instead.</Banner>
        <Btn kind="secondary" icon="photo.on.rectangle" title="Add from image instead" onPress={() => { router.back(); setTimeout(() => router.push('/add'), 350); }} />
      </Animated.View>}
      {preview?.supported && <Animated.View entering={FadeInDown.duration(420).easing(ease).withInitialValues(rise)} style={{ gap: space.l }}>
        <View style={{ gap: 2 }}>
          <Overline>{preview.brand ?? 'Product found'}</Overline>
          <Txt v="footnote" color={t.text2}>{[preview.category, preview.priceMinor ? `${(preview.priceMinor / 100).toFixed(2)} ${preview.currency ?? ''}` : null].filter(Boolean).join(' · ') || 'Check the details below'}</Txt>
        </View>
        <Field label="Name" value={name} onChangeText={setName} autoCapitalize="sentences" />
        {!!preview.variants?.length && <View style={{ gap: 8 }}>
          <Overline>Colour / size</Overline>
          <ChipRow inset={false}>{preview.variants.map((x) => <Chip key={x.id} label={[x.color, x.size].filter(Boolean).join(' / ') || x.name || 'Default'} on={variant === x.id} onPress={() => setVariant(x.id)} />)}</ChipRow>
        </View>}
        <Overline>Pick the photo that shows your piece</Overline>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
          {images.map((u) => (
            <Pressy key={u} onPress={() => setImage(u)} accessibilityRole="button" accessibilityState={{ selected: image === u }} accessibilityLabel="product photo"
              style={{ borderRadius: radius.m, borderWidth: 2, borderColor: image === u ? t.text : 'transparent', overflow: 'hidden' }}>
              <Image source={{ uri: u }} style={{ width: 110, height: 135, backgroundColor: t.cardAlt }} contentFit="contain" />
            </Pressy>
          ))}
        </ScrollView>
        <Btn title="Add to closet" icon="checkmark" onPress={confirm} busy={busy} disabled={!image} />
      </Animated.View>}
    </KeyboardAwareScrollView>
  );
}
