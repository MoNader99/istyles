import { useState } from 'react';
import { View } from 'react-native';
import { profile } from '../../../core/services';
import { useSession } from '../../../core/session';
import { Btn, Err, Field, Icon, Screen, Txt, haptic } from '../../../ui/kit';
import { space, useTheme } from '../../../ui/theme';

export default function DeleteAccount() {
  const t = useTheme();
  const { signOut } = useSession();
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  return (
    <Screen maxWidth={520}>
      <View style={{ alignItems: 'center', gap: 10, paddingVertical: space.l }}>
        <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: t.dark ? 'rgba(240,122,110,0.14)' : 'rgba(179,69,58,0.10)', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="exclamationmark.triangle.fill" size={30} color={t.danger} />
        </View>
        <Txt v="title2" style={{ textAlign: 'center' }}>Delete your account?</Txt>
        <Txt v="subhead" color={t.text2} style={{ textAlign: 'center', maxWidth: 320 }}>
          Your account, photos, closet, outfits and measurements are permanently deleted from this server. This cannot be undone.
        </Txt>
      </View>
      <Field icon="lock" placeholder="Enter your password to confirm" value={pw} onChangeText={setPw} secureTextEntry textContentType="password" />
      <Err error={error} />
      <Btn kind="destructive" icon="trash" title="Delete my account permanently" busy={busy} disabled={!pw} onPress={async () => {
        setBusy(true); setError(undefined);
        try { await profile.deleteAccount(pw); haptic.success(); await signOut(false); } catch (e) { haptic.warn(); setError(e); } finally { setBusy(false); }
      }} />
    </Screen>
  );
}
