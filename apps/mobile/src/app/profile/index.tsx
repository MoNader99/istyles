import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, TextInput, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { profile } from '../../core/services';
import { useSession } from '../../core/session';
import { Avatar, Display, Icon, ListRow, PremiumBadge, Pressy, Screen, Section, Toggle, Txt, enter, haptic } from '../../ui/kit';
import { fonts, space, type, useTheme } from '../../ui/theme';

const QUOTA_LABEL: Record<string, string> = { TRYON: 'Try-ons', TRY_ON: 'Try-ons', RECOMMENDATION: 'Stylist requests', RECOMMENDATIONS: 'Stylist requests', GARMENT_PROCESSING: 'Pieces processed', IMPORT: 'Link imports', AI_REQUEST: 'Stylist requests', GARMENT_JOB: 'Pieces processed' };
const pretty = (k: string) => QUOTA_LABEL[k] ?? k.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

function Meter({ used, limit }: { used: number; limit: number }) {
  const t = useTheme();
  const f = limit > 0 ? Math.min(1, used / limit) : 0;
  return <View style={{ height: 3, width: 90, borderRadius: 2, backgroundColor: t.fill, overflow: 'hidden' }}><View style={{ width: `${f * 100}%`, height: '100%', borderRadius: 2, backgroundColor: f > 0.85 ? t.warn : t.text }} /></View>;
}

/** You: name, plan, photos, this month's use, privacy, and leaving. Opens over the tab you were on. */
export default function Profile() {
  const t = useTheme();
  const qc = useQueryClient();
  const { signOut } = useSession();
  const me = useQuery({ queryKey: ['me'], queryFn: profile.me });
  const plan = useQuery({ queryKey: ['plan'], queryFn: profile.plan });
  const quota = useQuery({ queryKey: ['quota'], queryFn: profile.quota });
  const consents = useQuery({ queryKey: ['consents'], queryFn: profile.consents });
  const [name, setName] = useState('');
  const [filledFrom, setFilledFrom] = useState<typeof me.data>();
  if (me.data && me.data !== filledFrom) { setFilledFrom(me.data); setName(me.data.profile.displayName ?? ''); }
  const display = me.data?.profile.displayName || me.data?.email?.split('@')[0] || '';
  const premium = !!plan.data?.premium;
  const saveName = async () => {
    if (!me.data || name === (me.data.profile.displayName ?? '')) return;
    await profile.update({ displayName: name.trim() || null }); haptic.success();
    await Promise.all([qc.invalidateQueries({ queryKey: ['me'] }), qc.invalidateQueries({ queryKey: ['couple'] })]);
  };
  const consent = (k: string) => !!consents.data?.[k]?.granted;
  const setConsent = async (k: string, v: boolean) => { await profile.setConsent(k, v); await qc.invalidateQueries({ queryKey: ['consents'] }); };

  return (
    <Screen grouped maxWidth={640} style={{ gap: 28 }}>
      <Animated.View entering={enter()} style={{ alignItems: 'center', gap: 10, paddingTop: space.s }} testID="profile-screen">
        <Avatar name={display} id={me.data?.id} size={84} ring={premium ? t.gold : undefined} />
        <Display size={32} lines={1}>{display || ' '}</Display>
        <Txt v="subhead" color={t.text2} numberOfLines={1}>{me.data?.email}</Txt>
      </Animated.View>

      <Pressy testID="profile-plan" onPress={() => router.push('/premium')} accessibilityRole="button" accessibilityLabel={premium ? 'Premium is on' : 'See Premium'}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 18, borderRadius: 22, backgroundColor: premium ? t.brand : t.goldSoft, borderCurve: 'continuous' }}>
        <View style={{ flex: 1, gap: 6 }}>
          <PremiumBadge onDark={premium} label={premium ? (plan.data?.name ?? 'Premium') : 'Premium'} />
          <Txt v="headline" color={premium ? '#F3EBDD' : t.text}>{premium ? 'Couple dressing is on' : 'Dress each other, together'}</Txt>
          <Txt v="footnote" color={premium ? 'rgba(243,235,221,0.75)' : t.text2}>{premium ? 'It covers your partner too.' : 'Couple dressing and more changes per picture.'}</Txt>
        </View>
        <Icon name="chevron.right" size={13} color={premium ? '#F3EBDD' : t.text2} weight="semibold" />
      </Pressy>

      <Section title="You">
        <ListRow icon="person" title="Name" right={
          <TextInput value={name} onChangeText={setName} onEndEditing={saveName} placeholder="Add your name" placeholderTextColor={t.text3} autoCapitalize="words" returnKeyType="done"
            accessibilityLabel="Display name" testID="profile-name" style={[type.body, { fontFamily: fonts.text, fontWeight: undefined, color: t.text2, textAlign: 'right', minWidth: 150 }]} />} />
        <ListRow icon="figure.stand" title="Photos & fit" subtitle="The photos of you we dress" chevron onPress={() => router.push('/profile/photos')} testID="me-body" />
      </Section>

      {!!quota.data?.length && <Section title="This month">
        {quota.data.map((q) => <ListRow key={q.kind} title={pretty(q.kind)} right={<View style={{ alignItems: 'flex-end', gap: 4 }}><Txt v="footnote" color={t.text2}>{q.used} of {q.limit}</Txt><Meter used={q.used} limit={q.limit} /></View>} />)}
      </Section>}

      <Section title="Privacy" footer="Photos of you stay on your Mac and home PC unless you turn on outside AI for them. Photos of clothes may go to Claude (Anthropic) or Gemini (Google) to be recognised. Turning a switch off withdraws consent from now on.">
        <ListRow icon="lock.shield" title="Private try-on" subtitle="Process photos of you on this Mac" right={<Toggle label="Private try-on" value={consent('BODY_PHOTO_PROCESSING_LOCAL')} onChange={(v) => setConsent('BODY_PHOTO_PROCESSING_LOCAL', v)} />} />
        <ListRow icon="person.crop.square.badge.camera" title="Outside AI for photos of you" subtitle="Off by default" right={<Toggle label="Outside AI for photos of you" value={consent('BODY_PHOTO_EXTERNAL_AI')} onChange={(v) => setConsent('BODY_PHOTO_EXTERNAL_AI', v)} />} />
        <ListRow icon="tshirt" title="Outside AI for pieces" subtitle="Photos of clothes only" right={<Toggle label="Outside AI for pieces" value={consent('GARMENT_EXTERNAL_AI')} onChange={(v) => setConsent('GARMENT_EXTERNAL_AI', v)} />} />
      </Section>

      <Section>
        <ListRow icon="rectangle.portrait.and.arrow.right" title="Sign out" testID="sign-out" onPress={() => Alert.alert('Sign out?', undefined, [{ text: 'Cancel', style: 'cancel' }, { text: 'Sign out', style: 'destructive', onPress: () => void signOut() }])} />
        <ListRow icon="trash" title="Delete account" destructive chevron onPress={() => router.push('/profile/delete')} testID="profile-delete" />
      </Section>
      <Txt v="caption" color={t.text3} style={{ textAlign: 'center' }}>I Styles · private test build</Txt>
    </Screen>
  );
}
