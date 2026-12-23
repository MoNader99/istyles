import { router } from 'expo-router';
import { useState } from 'react';
import { Image } from 'expo-image';
import { Pressable } from 'react-native';
import { wardrobe } from '../../core/services';
import type { ImportPreview } from '../../core/types';
import { Btn, Chip, Err, Field, H, Notice, P, Row, Screen } from '../../ui/kit';

export default function ImportLink() {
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
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const confirm = async () => {
    if (!preview || !image) return;
    setBusy(true); setError(undefined);
    try {
      const { item } = await wardrobe.importConfirm(preview.sourceUrlId, { imageUrl: image, variantId: variant, name: name || undefined });
      router.replace(`/wardrobe/${item.id}`);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const v = preview?.variants?.find((x) => x.id === variant);
  const images = [...new Set([...(v?.imageUrls ?? []), ...(preview?.imageUrls ?? [])])];
  return (
    <Screen>
      <Field label="Product link (https)" testID="import-url" value={url} onChangeText={setUrl} keyboardType="url" placeholder="https://…" />
      <Btn title="Fetch product" testID="import-fetch" onPress={fetchPreview} busy={busy} disabled={url.length < 8} />
      <Err error={error} />
      {preview && !preview.supported && <>
        <Notice>Could not import from this link: {preview.reason}. Save a screenshot or product image and add it instead.</Notice>
        <Btn title="Add from image instead" onPress={() => router.replace('/wardrobe/add')} />
      </>}
      {preview?.supported && <>
        <H>Confirm garment</H>
        <P>{preview.brand ? `${preview.brand} · ` : ''}{preview.category ?? 'category unknown'}{preview.priceMinor ? ` · ${(preview.priceMinor / 100).toFixed(2)} ${preview.currency ?? ''}` : ''}</P>
        <Field label="Name" value={name} onChangeText={setName} autoCapitalize="sentences" />
        {!!preview.variants?.length && <><P muted>Variant</P><Row>{preview.variants.map((x) => <Chip key={x.id} label={[x.color, x.size].filter(Boolean).join(' / ') || x.name || 'Default'} on={variant === x.id} onPress={() => setVariant(x.id)} />)}</Row></>}
        <P muted>Choose the image showing the correct garment</P>
        <Row>{images.map((u) => (
          <Pressable key={u} onPress={() => setImage(u)} style={{ borderWidth: 2, borderColor: image === u ? '#333' : 'transparent' }}>
            <Image source={{ uri: u }} style={{ width: 90, height: 90 }} contentFit="contain" />
          </Pressable>))}
        </Row>
        <Btn title="Save to wardrobe" onPress={confirm} busy={busy} disabled={!image} />
      </>}
    </Screen>
  );
}
