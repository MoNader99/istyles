import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, TextInput, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { profile } from '../../../core/services';
import { useSession } from '../../../core/session';
import { Display, ListRow, Screen, Section, Toggle, Txt, haptic, ease, rise } from '../../../ui/kit';
import { fonts, palette, space, type, useTheme } from '../../../ui/theme';

const MODE_LABEL: Record<string, string> = { MANUAL_MEASUREMENTS: 'Measurements', MEASUREMENT_PHOTOS: 'Guided photos', TRYON_PHOTOS_ONLY: 'Try-on photos', SKIPPED: 'Not set' };
const QUOTA_LABEL: Record<string, string> = { TRYON: 'Try-ons', TRY_ON: 'Try-ons', RECOMMENDATION: 'Stylist requests', RECOMMENDATIONS: 'Stylist requests', GARMENT_PROCESSING: 'Pieces processed', IMPORT: 'Link imports', AI_REQUEST: 'Stylist requests', GARMENT_JOB: 'Pieces processed' };
const pretty = (k: string) => QUOTA_LABEL[k] ?? k.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

function Meter({ used, limit }: { used: number; limit: number }) {
  const t = useTheme();
  const f = limit > 0 ? Math.min(1, used / limit) : 0;
  return <View style={{ height: 3, width: 90, borderRadius: 2, backgroundColor: t.fill, overflow: 'hidden' }}><View style={{ width: `${f * 100}%`, height: '100%', borderRadius: 2, backgroundColor: f > 0.85 ? t.warn : t.text }} /></View>;
}

export default function Me() {
  const t = useTheme();
  const qc = useQueryClient();
  const { signOut } = useSession();
  const me = useQuery({ queryKey: ['me'], queryFn: profile.me });
  const quota = useQuery({ queryKey: ['quota'], queryFn: profile.quota });
  const consents = useQuery({ queryKey: ['consents'], queryFn: profile.consents });
  const [name, setName] = useState('');
  useEffect(() => { if (me.data) setName(me.data.profile.displayName ?? ''); }, [me.data]);
  const display = me.data?.profile.displayName || me.data?.email?.split('@')[0] || '';
  const initials = display.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
  const saveName = async () => {
    if (!me.data || name === (me.data.profile.displayName ?? '')) return;
    await profile.update({ displayName: name.trim() || null }); haptic.success(); await qc.invalidateQueries({ queryKey: ['me'] });
  };
  const consent = (k: string) => !!consents.data?.[k]?.granted;
  const setConsent = async (k: string, v: boolean) => { await profile.setConsent(k, v); await qc.invalidateQueries({ queryKey: ['consents'] }); };

  return (
    <Screen maxWidth={680} style={{ gap: 36 }}>
      <Animated.View entering={FadeInDown.duration(420).easing(ease).withInitialValues(rise)} style={{ flexDirection: 'row', alignItems: 'center', gap: space.l }}>
        <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: t.dark ? '#3A3B2C' : palette.avocado, alignItems: 'center', justifyContent: 'center' }}>
          <Display size={26} color={t.dark ? palette.avocado : '#FFFFFF'}>{initials || '·'}</Display>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Display size={28} lines={1}>{display}</Display>
          <Txt v="subhead" color={t.text2} numberOfLines={1}>{me.data?.email}</Txt>
        </View>
      </Animated.View>

      <Section title="Profile">
        <ListRow icon="person.fill" title="Name" right={
          <TextInput value={name} onChangeText={setName} onEndEditing={saveName} placeholder="Add your name" placeholderTextColor={t.text3} autoCapitalize="words" returnKeyType="done"
            accessibilityLabel="Display name" style={[type.body, { fontFamily: fonts.text, fontWeight: undefined, color: t.text2, textAlign: 'right', minWidth: 140 }]} />} />
        <ListRow icon="figure.stand" iconBg={palette.blush} title="Your photos & fit" chevron onPress={() => router.push('/me/body')} testID="me-body" />
      </Section>

      {!!quota.data?.length && <Section title="This month" footer="Free limits for the private test.">
        {quota.data.map((q) => <ListRow key={q.kind} title={pretty(q.kind)} right={<View style={{ alignItems: 'flex-end', gap: 4 }}><Txt v="footnote" color={t.text2}>{q.used} of {q.limit}</Txt><Meter used={q.used} limit={q.limit} /></View>} />)}
      </Section>}

      <Section title="Privacy" footer="Photos of clothes may go to Claude (Anthropic) or Gemini (Google) to be recognised. Photos of you stay on your Mac and home PC unless you turn on outside AI for them. Turning a switch off withdraws consent from now on.">
        <ListRow icon="lock.shield.fill" iconBg="#5E7F4E" title="Private try-on" subtitle="Process body photos on this Mac" right={<Toggle label="Private try-on" value={consent('BODY_PHOTO_PROCESSING_LOCAL')} onChange={(v) => setConsent('BODY_PHOTO_PROCESSING_LOCAL', v)} />} />
        <ListRow icon="person.crop.square.badge.camera" iconBg={palette.sage} title="Outside AI for body photos" subtitle="Off by default" right={<Toggle label="Outside AI for body photos" value={consent('BODY_PHOTO_EXTERNAL_AI')} onChange={(v) => setConsent('BODY_PHOTO_EXTERNAL_AI', v)} />} />
        <ListRow icon="tshirt.fill" iconBg={palette.blush} title="Outside AI for pieces" subtitle="Clothing photos only" right={<Toggle label="Outside AI for pieces" value={consent('GARMENT_EXTERNAL_AI')} onChange={(v) => setConsent('GARMENT_EXTERNAL_AI', v)} />} />
      </Section>

      <Section>
        <ListRow icon="rectangle.portrait.and.arrow.right" iconBg="#8E8876" title="Sign out" testID="sign-out" onPress={() => Alert.alert('Sign out?', undefined, [{ text: 'Cancel', style: 'cancel' }, { text: 'Sign out', style: 'destructive', onPress: () => void signOut() }])} />
        <ListRow icon="trash.fill" iconBg={t.danger} title="Delete account" destructive chevron onPress={() => router.push('/me/delete')} />
      </Section>
      <Txt v="caption" color={t.text3} style={{ textAlign: 'center' }}>I Styles · private test build</Txt>
    </Screen>
  );
}
