import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { wardrobe } from '../../core/services';
import { AuthImage, Btn, Chip, Err, Field, H, Notice, P, Row, Screen } from '../../ui/kit';

export default function ItemDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const item = useQuery({ queryKey: ['item', id], queryFn: () => wardrobe.get(id), refetchInterval: (q) => (q.state.data?.status === 'PROCESSING' ? 1500 : false) });
  const cats = useQuery({ queryKey: ['categories'], queryFn: wardrobe.categories });
  const [name, setName] = useState('');
  const [colors, setColors] = useState('');
  const [cat, setCat] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    if (!item.data) return;
    setName(item.data.name); setColors(item.data.colors.join(', ')); setCat(item.data.category?.slug ?? null);
  }, [item.data]);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError(undefined);
    try { await fn(); await qc.invalidateQueries(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const d = item.data;
  if (!d) return <Screen><Err error={item.error} /></Screen>;
  return (
    <Screen>
      <Row><AuthImage assetId={d.originalAssetId} size={150} /><AuthImage assetId={d.processedAssetId} size={150} /></Row>
      <P muted>Left: original · Right: catalog version {d.status === 'PROCESSING' ? '(processing…)' : ''}</P>
      {d.aiLabels?.isMock && <Notice>Labels and catalog image come from the MOCK provider (simple heuristics, not real AI). Correct them below.</Notice>}
      <H>Details</H>
      <Field label="Name" value={name} onChangeText={setName} autoCapitalize="sentences" />
      <Field label="Colors (comma separated)" value={colors} onChangeText={setColors} />
      <Row>{cats.data?.map((c) => <Chip key={c.slug} label={c.name} on={cat === c.slug} onPress={() => setCat(c.slug)} />)}</Row>
      <Err error={error} />
      <Btn title="Save corrections" busy={busy} onPress={() => run(() => wardrobe.update(id, { name, categorySlug: cat, colors: colors.split(',').map((c) => c.trim()).filter(Boolean) }))} />
      <Btn kind="secondary" title={d.isFavorite ? 'Remove favorite' : 'Mark favorite'} onPress={() => run(() => wardrobe.favorite(id, !d.isFavorite))} />
      <Btn kind="danger" title="Delete item and its images" onPress={() => run(async () => { await wardrobe.remove(id); router.back(); })} />
    </Screen>
  );
}
