import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { pickFromGallery, takePhoto } from '../../core/picker';
import { wardrobe, type Picked } from '../../core/services';
import { Btn, Chip, Err, Field, P, Row, Screen } from '../../ui/kit';
import { Image } from 'expo-image';

export default function AddItem() {
  const cats = useQuery({ queryKey: ['categories'], queryFn: wardrobe.categories });
  const [picked, setPicked] = useState<Picked | null>(null);
  const [name, setName] = useState('');
  const [cat, setCat] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const pick = async (camera: boolean) => { setError(undefined); try { setPicked(camera ? await takePhoto() : await pickFromGallery()); } catch (e) { setError(e); } };
  const save = async () => {
    if (!picked) return;
    setBusy(true); setError(undefined);
    try {
      const { item } = await wardrobe.addFromImage(picked, { name: name || undefined, categorySlug: cat });
      router.replace(`/wardrobe/${item.id}`);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <Screen>
      <P muted>Use a photo, gallery image, saved product image or screenshot. The original is kept; a catalog-style copy is generated in the background.</P>
      <Row><Btn title="Take photo" onPress={() => pick(true)} /><Btn kind="secondary" title="Choose image / screenshot" onPress={() => pick(false)} /></Row>
      {picked && <Image source={{ uri: picked.uri }} style={{ width: 200, height: 200 }} contentFit="contain" />}
      <Field label="Name (optional)" value={name} onChangeText={setName} autoCapitalize="sentences" />
      <P muted>Category (optional; AI will guess if blank)</P>
      <Row>{cats.data?.map((c) => <Chip key={c.slug} label={c.name} on={cat === c.slug} onPress={() => setCat(cat === c.slug ? undefined : c.slug)} />)}</Row>
      <Err error={error} />
      <Btn title="Save to wardrobe" onPress={save} busy={busy} disabled={!picked} />
    </Screen>
  );
}
