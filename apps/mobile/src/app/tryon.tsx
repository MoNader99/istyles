import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Pressable } from 'react-native';
import { ai, newIdempotencyKey, outfits, profile, waitForJob, wardrobe } from '../core/services';
import type { TryOnRequest } from '../core/types';
import { AuthImage, Btn, Err, H, Notice, P, Row, Screen } from '../ui/kit';

export default function TryOn() {
  const qc = useQueryClient();
  const photos = useQuery({ queryKey: ['bodyPhotos'], queryFn: profile.bodyPhotos });
  const items = useQuery({ queryKey: ['items', 'ready'], queryFn: () => wardrobe.list() });
  const consents = useQuery({ queryKey: ['consents'], queryFn: profile.consents });
  const [person, setPerson] = useState<string>();
  const [garment, setGarment] = useState<string>();
  const [result, setResult] = useState<TryOnRequest>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const key = useRef<string>(newIdempotencyKey()); // one key per user action: double taps never double-charge
  const consented = consents.data?.BODY_PHOTO_PROCESSING_LOCAL?.granted;

  const go = async () => {
    if (!person || !garment) return;
    setBusy(true); setError(undefined); setResult(undefined);
    try {
      const r = await ai.tryOn({ personAssetId: person, garmentItemIds: [garment], idempotencyKey: key.current });
      const j = await waitForJob(r.jobId);
      key.current = newIdempotencyKey();
      if (j.status !== 'SUCCEEDED') throw new Error(j.error ?? `Try-on ${j.status}`);
      setResult(await ai.getTryOn(r.requestId));
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <Screen>
      {!consented && <>
        <Notice>Try-on processes your body photo on this local server only. Nothing is sent to an external AI provider. You can withdraw consent in Settings.</Notice>
        <Btn title="I consent to local processing of my photos" testID="consent-local" onPress={async () => { await profile.setConsent('BODY_PHOTO_PROCESSING_LOCAL', true); await qc.invalidateQueries({ queryKey: ['consents'] }); }} />
      </>}
      <H>1. Your photo</H>
      {!photos.data?.length && <P muted>Add a try-on photo in Profile first.</P>}
      <Row>{photos.data?.map((p) => <Pressable key={p.id} testID={`person-${p.id}`} onPress={() => setPerson(p.id)} style={{ borderWidth: 3, borderColor: person === p.id ? '#333' : 'transparent' }}><AuthImage assetId={p.id} size={80} /></Pressable>)}</Row>
      <H>2. One garment (MVP)</H>
      <Row>{items.data?.filter((i) => i.status === 'READY').map((i) => <Pressable key={i.id} testID={`garment-${i.id}`} onPress={() => setGarment(i.id)} style={{ borderWidth: 3, borderColor: garment === i.id ? '#333' : 'transparent' }}><AuthImage assetId={i.processedAssetId} size={80} /></Pressable>)}</Row>
      <Btn title="Generate preview" testID="tryon-go" onPress={go} busy={busy} disabled={!consented || !person || !garment} />
      <Err error={error} />
      {result?.results.map((r) => <Notice key={r.id}>{r.disclaimer}</Notice>)}
      {result?.results.map((r) => <AuthImage key={r.assetId} assetId={r.assetId} size={300} />)}
      {result?.results[0] && <Btn kind="secondary" title="Save look" onPress={() => outfits.saveLook({ tryOnResultId: result.results[0].id }).catch(setError)} />}
    </Screen>
  );
}
