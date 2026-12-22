import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { View } from 'react-native';
import { ai, outfits, waitForJob, wardrobe } from '../core/services';
import type { Suggestion } from '../core/types';
import { AuthImage, Btn, Chip, Err, Field, H, Notice, P, Row, Screen } from '../ui/kit';

const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
export default function Recommendations() {
  const qc = useQueryClient();
  const items = useQuery({ queryKey: ['items', 'all'], queryFn: () => wardrobe.list() });
  const [occasion, setOccasion] = useState('');
  const [season, setSeason] = useState<string>();
  const [res, setRes] = useState<{ engine: string; suggestions: Suggestion[] }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const byId = new Map(items.data?.map((i) => [i.id, i]));
  const go = async () => {
    setBusy(true); setError(undefined); setRes(undefined);
    try {
      const { jobId } = await ai.recommend({ occasion: occasion || undefined, season, count: 5 });
      const j = await waitForJob(jobId, { deadlineMs: 70_000 });
      if (j.status !== 'SUCCEEDED') throw new Error(j.error ?? `Job ${j.status}`);
      setRes(j.result);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <Screen>
      <Field label="Occasion (e.g. work, dinner, wedding)" value={occasion} onChangeText={setOccasion} />
      <Row>{SEASONS.map((s) => <Chip key={s} label={s} on={season === s} onPress={() => setSeason(season === s ? undefined : s)} />)}</Row>
      <Btn title="Suggest outfits" onPress={go} busy={busy} />
      <Err error={error} />
      {res && <Notice>Engine: {res.engine}. Current suggestions come from transparent color and category rules, not a trained model.</Notice>}
      {res?.suggestions.length === 0 && <P muted>Not enough processed items (needs e.g. a top and a bottom, or a dress).</P>}
      {res?.suggestions.map((s, i) => (
        <View key={i} style={{ borderWidth: 1, borderColor: '#ddd', borderRadius: 8, padding: 10, gap: 6 }}>
          <Row>{s.itemIds.map((id) => <AuthImage key={id} assetId={byId.get(id)?.processedAssetId ?? byId.get(id)?.originalAssetId} size={70} />)}</Row>
          <P muted>{s.reason}</P>
          <Btn kind="secondary" title="Save as outfit" onPress={async () => { try { await outfits.create({ name: `${occasion || 'Suggested'} look ${i + 1}`, occasion: occasion || undefined, itemIds: s.itemIds }); await qc.invalidateQueries({ queryKey: ['outfits'] }); } catch (e) { setError(e); } }} />
        </View>
      ))}
      <H> </H>
    </Screen>
  );
}
