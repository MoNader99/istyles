import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { profile } from '../core/services';
import { useSession } from '../core/session';
import { API_URL } from '../core/config';
import { Btn, Err, Field, H, Notice, P, Row, Screen, Chip } from '../ui/kit';

const CONSENTS = [['BODY_PHOTO_PROCESSING_LOCAL', 'Process my body photos locally'], ['BODY_PHOTO_EXTERNAL_AI', 'Allow external AI providers for body photos'], ['GARMENT_EXTERNAL_AI', 'Allow external AI providers for garment photos']] as const;

export default function Settings() {
  const { signOut } = useSession();
  const qc = useQueryClient();
  const quota = useQuery({ queryKey: ['quota'], queryFn: profile.quota });
  const consents = useQuery({ queryKey: ['consents'], queryFn: profile.consents });
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  return (
    <Screen>
      <H>Usage this month</H>
      {quota.data?.map((q) => <P key={q.kind}>{q.kind}: {q.used} / {q.limit}</P>)}
      <H>Privacy consents</H>
      {CONSENTS.map(([k, l]) => (
        <Row key={k}><Chip label={consents.data?.[k]?.granted ? 'On' : 'Off'} on={!!consents.data?.[k]?.granted} onPress={async () => { await profile.setConsent(k, !consents.data?.[k]?.granted); await qc.invalidateQueries({ queryKey: ['consents'] }); }} /><P>{l}</P></Row>
      ))}
      <P muted>No external AI provider is configured in this build.</P>
      <Btn kind="secondary" title="Sign out" onPress={() => signOut()} />
      <H>Delete account</H>
      <Notice>Permanently deletes your account, photos, wardrobe, outfits and measurements from this server. This cannot be undone.</Notice>
      <Field label="Confirm with your password" value={pw} onChangeText={setPw} secureTextEntry />
      <Err error={error} />
      <Btn kind="danger" title="Delete my account permanently" busy={busy} disabled={!pw} onPress={async () => {
        setBusy(true); setError(undefined);
        try { await profile.deleteAccount(pw); await signOut(false); } catch (e) { setError(e); } finally { setBusy(false); }
      }} />
      <P muted>API: {API_URL}</P>
    </Screen>
  );
}
