import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { pickFromGallery, takePhoto } from '../core/picker';
import { profile } from '../core/services';
import { AuthImage, Btn, Chip, Err, Field, H, Notice, P, Row, Screen } from '../ui/kit';

const FIELDS = [['heightCm', 'Height (cm)'], ['weightKg', 'Weight (kg)'], ['chestCm', 'Chest (cm)'], ['waistCm', 'Waist (cm)'], ['hipsCm', 'Hips (cm)'], ['inseamCm', 'Inseam (cm)'], ['shoulderCm', 'Shoulder (cm)']] as const;
const MODES = [['MANUAL_MEASUREMENTS', 'Enter measurements'], ['MEASUREMENT_PHOTOS', 'Guided photos (future AI estimate)'], ['TRYON_PHOTOS_ONLY', 'Photos for try-on only'], ['SKIPPED', 'Skip for now']] as const;

export default function Profile() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: profile.me });
  const photos = useQuery({ queryKey: ['bodyPhotos'], queryFn: profile.bodyPhotos });
  const [name, setName] = useState('');
  const [vals, setVals] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>();
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!me.data) return;
    setName(me.data.profile.displayName ?? '');
    setVals(Object.fromEntries(Object.entries(me.data.measurements?.values ?? {}).map(([k, v]) => [k, String(v)])));
  }, [me.data]);
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true); setError(undefined); setMsg('');
    try { await fn(); setMsg(ok); await qc.invalidateQueries(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const mode = me.data?.profile.bodySetupMode;
  const upload = (purpose: 'measurement' | 'tryon', camera: boolean) => run(async () => {
    const p = camera ? await takePhoto() : await pickFromGallery();
    if (p) await profile.uploadBodyPhoto(p, purpose);
  }, 'Photo uploaded privately (metadata removed)');

  return (
    <Screen>
      <Field label="Display name" value={name} onChangeText={setName} />
      <Btn title="Save name" onPress={() => run(() => profile.update({ displayName: name || null }), 'Saved')} busy={busy} />
      <H>Body setup (optional)</H>
      <Row>{MODES.map(([k, l]) => <Chip key={k} label={l} on={mode === k} onPress={() => run(() => profile.update({ bodySetupMode: k }), 'Saved')} />)}</Row>
      {mode === 'MANUAL_MEASUREMENTS' && <>
        {FIELDS.map(([k, l]) => <Field key={k} label={l} value={vals[k] ?? ''} keyboardType="decimal-pad" onChangeText={(v) => setVals({ ...vals, [k]: v })} />)}
        <Btn title="Save measurements" busy={busy} onPress={() => run(() => profile.setMeasurements(Object.fromEntries(Object.entries(vals).filter(([, v]) => v.trim()).map(([k, v]) => [k, Number(v)]))), 'Measurements saved (encrypted)')} />
      </>}
      {(mode === 'MEASUREMENT_PHOTOS' || mode === 'TRYON_PHOTOS_ONLY') && <>
        <Notice>Full-body photo, plain background, fitted clothing, arms slightly away from body. Photos stay on this local server and are encrypted. They are never sent to an external AI provider without your separate consent.</Notice>
        <Row>
          <Btn title="Take photo" onPress={() => upload(mode === 'TRYON_PHOTOS_ONLY' ? 'tryon' : 'measurement', true)} busy={busy} />
          <Btn kind="secondary" title="Choose from gallery" onPress={() => upload(mode === 'TRYON_PHOTOS_ONLY' ? 'tryon' : 'measurement', false)} busy={busy} />
        </Row>
        {mode === 'MEASUREMENT_PHOTOS' && <P muted>AI measurement estimation is not implemented yet; photos are stored for later.</P>}
      </>}
      <H>Try-on photos</H>
      <Row>{photos.data?.map((p) => <AuthImage key={p.id} assetId={p.id} size={90} />)}</Row>
      {!photos.data?.length && <P muted>None yet. Choose "Photos for try-on only" above to add one.</P>}
      <Err error={error} />{!!msg && <P>{msg}</P>}
    </Screen>
  );
}
