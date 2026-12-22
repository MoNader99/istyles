import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { outfits, wardrobe } from '../core/services';
import { AuthImage, Btn, Err, Field, H, P, Row, Screen } from '../ui/kit';

export default function Outfits() {
  const qc = useQueryClient();
  const items = useQuery({ queryKey: ['items', 'all'], queryFn: () => wardrobe.list() });
  const list = useQuery({ queryKey: ['outfits'], queryFn: outfits.list });
  const [sel, setSel] = useState<string[]>([]);
  const [editing, setEditing] = useState<string>();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const toggle = (id: string) => setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(undefined);
    try { await fn(); await qc.invalidateQueries({ queryKey: ['outfits'] }); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const save = () => run(async () => {
    if (editing) await outfits.update(editing, { name, itemIds: sel }); else await outfits.create({ name, itemIds: sel });
    setSel([]); setName(''); setEditing(undefined);
  });
  return (
    <Screen>
      <H>{editing ? 'Edit outfit' : 'New outfit'}</H>
      <P muted>Tap items to add or remove them.</P>
      <Row>{items.data?.map((i) => (
        <Pressable key={i.id} onPress={() => toggle(i.id)} accessibilityState={{ selected: sel.includes(i.id) }} style={{ borderWidth: 3, borderColor: sel.includes(i.id) ? '#333' : 'transparent', borderRadius: 8 }}>
          <AuthImage assetId={i.processedAssetId ?? i.originalAssetId} size={80} />
        </Pressable>))}
      </Row>
      <Field label="Outfit name" value={name} onChangeText={setName} autoCapitalize="sentences" />
      <Err error={error} />
      <Row>
        <Btn title={editing ? 'Update outfit' : 'Save outfit'} onPress={save} busy={busy} disabled={!name || sel.length === 0} />
        {editing && <Btn kind="secondary" title="Cancel" onPress={() => { setEditing(undefined); setSel([]); setName(''); }} />}
      </Row>
      <H>Saved outfits</H>
      {list.data?.length === 0 && <P muted>None yet.</P>}
      {list.data?.map((o) => (
        <View key={o.id} style={{ borderWidth: 1, borderColor: '#ddd', borderRadius: 8, padding: 10, gap: 8 }}>
          <P>{o.isFavorite ? '★ ' : ''}{o.name}</P>
          <Row>{o.items.map((x) => <AuthImage key={x.wardrobeItemId} assetId={x.item.processedAssetId ?? x.item.originalAssetId} size={60} />)}</Row>
          <Row>
            <Btn kind="secondary" title="Edit" onPress={() => { setEditing(o.id); setName(o.name); setSel(o.items.map((x) => x.wardrobeItemId)); }} />
            <Btn kind="secondary" title={o.isFavorite ? 'Unfavorite' : 'Favorite'} onPress={() => run(() => outfits.update(o.id, { isFavorite: !o.isFavorite }))} />
            <Btn kind="secondary" title="Save look" onPress={() => run(() => outfits.saveLook({ outfitId: o.id }))} />
            <Btn kind="danger" title="Delete" onPress={() => run(() => outfits.remove(o.id))} />
          </Row>
        </View>
      ))}
    </Screen>
  );
}
