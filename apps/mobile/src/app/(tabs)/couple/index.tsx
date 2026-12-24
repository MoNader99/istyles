import { useQuery } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, ScrollView, Share, View } from 'react-native';
import Animated, { FadeIn, FadeInDown, LinearTransition } from 'react-native-reanimated';
import { profile } from '../../../core/services';
import type { CoupleLook, CoupleMode, CoupleStatus, PartnerSuggestion } from '../../../core/types';
import { Collage, type CollagePiece } from '../../../ui/collage';
import { Avatar, Btn, Card, Chip, ChipRow, Display, Err, Field, H, Icon, Masthead, PremiumBadge, Pressy, Screen, Segmented, Skeleton, Txt, capWidth, ease, enter, gutterFor, rise, useMeasuredWidth } from '../../../ui/kit';
import { fonts, space, useTheme } from '../../../ui/theme';
import { ProfileButton } from '../../../features/profile-button';
import { codeComplete, formatCode, useAnswer, useConnect, useCouple, useCoupleLooks } from '../../../features/couple/use-couple';

const CREAM = '#F3EBDD';
const OCCASIONS = ['Everyday', 'Dinner', 'Date night', 'Weekend', 'Wedding', 'Travel'];
const since = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

/**
 * Couple dressing (Premium). Not connected: your code to share and a field for theirs. Connected: style your partner
 * from their closet, answer the looks they sent you, and get looks made for you both (matching or coordinated).
 */
export default function Couple() {
  const cp = useCouple();
  const m = useMeasuredWidth();
  const { refetch: refetchStatus } = cp.status;
  const { refetch: refetchSuggestions } = cp.suggestions;
  useFocusEffect(useCallback(() => { void refetchStatus(); if (cp.open) void refetchSuggestions(); }, [refetchStatus, refetchSuggestions, cp.open]));
  const s = cp.s;
  const cw = capWidth(m.full, 1000) - gutterFor(m.full) * 2;
  const title = cp.linked ? `You & ${cp.Name}` : 'Dress each other';
  const kicker = cp.linked && s?.partner ? `Together since ${since(s.partner.since)}` : 'Couple';
  return (
    <Screen scrim onLayout={m.onLayout} maxWidth={1000} style={{ gap: 32 }}>
      <Masthead testID="couple-screen" kicker={kicker} title={title} right={<ProfileButton />} />
      {cp.status.isLoading && <><Skeleton style={{ height: 220, borderRadius: 28 }} /><Skeleton style={{ height: 160, borderRadius: 24 }} /></>}
      <Err error={cp.status.error} />
      {s && !cp.linked && <Connect status={s} />}
      {s && cp.linked && !cp.open && <Lapsed name={cp.Name} />}
      {s && cp.open && <Together width={cw} gutter={gutterFor(m.full)} />}
    </Screen>
  );
}

/** Not connected yet. */
function Connect({ status }: { status: CoupleStatus }) {
  const t = useTheme();
  const c = useConnect();
  const [code, setCode] = useState('');
  const link = async () => {
    const r = await c.link(code);
    if (r === 'premium') router.push({ pathname: '/premium', params: { from: 'couple' } });
    if (r === 'ok') setCode('');
  };
  return (
    <>
      <Animated.View entering={enter(40)} style={{ backgroundColor: t.brand, borderRadius: 28, padding: 26, gap: 12, borderCurve: 'continuous', overflow: 'hidden' }}>
        <PremiumBadge onDark />
        <Display size={36} color={CREAM}>Style each other.{'\n'}<Display size={36} italic color={CREAM}>Match without trying.</Display></Display>
        <Txt v="subhead" color="rgba(243,235,221,0.78)">Connect to see each other’s closet, send looks, and get outfits made for you both.</Txt>
      </Animated.View>

      <Animated.View entering={enter(90)}>
        <Card style={{ gap: space.m }}>
          <Txt v="footnote" color={t.text2}>Your code</Txt>
          <Txt testID="couple-my-code" selectable style={{ fontFamily: fonts.display, fontSize: 46, lineHeight: 52, letterSpacing: 3, color: t.text }}>{status.code}</Txt>
          <View style={{ flexDirection: 'row', gap: space.s, flexWrap: 'wrap' }}>
            <Btn size="m" kind="secondary" icon="square.and.arrow.up" title="Share" testID="couple-share" onPress={() => void Share.share({ message: `Connect with me on I Styles. My code: ${status.code}` })} />
            <Btn size="m" kind="plain" title="New code" busy={c.busy === 'code'} busyTitle="Making…" testID="couple-new-code" onPress={() => void c.newCode()} />
          </View>
          <Txt v="caption" color={t.text3}>It works once. Your partner types it in their app.</Txt>
        </Card>
      </Animated.View>

      <Animated.View entering={enter(140)}>
        <Card style={{ gap: space.m }}>
          <Txt v="headline">Have their code?</Txt>
          <Field testID="couple-code" placeholder="XXXX-XXXX" value={code} onChangeText={(v) => setCode(formatCode(v))} autoCapitalize="characters" autoCorrect={false}
            returnKeyType="go" onSubmitEditing={() => { if (codeComplete(code)) void link(); }} maxLength={9} style={{ fontFamily: fonts.medium, letterSpacing: 2 }} />
          <Btn title="Connect" icon="person.2" testID="couple-connect" busy={c.busy === 'link'} busyTitle="Connecting…" disabled={!codeComplete(code)} onPress={() => void link()} />
          <Err error={c.error} />
        </Card>
      </Animated.View>

      {!status.premium.me && (
        <Pressy onPress={() => router.push('/premium')} accessibilityRole="button" testID="couple-premium-note" style={{ alignSelf: 'center' }} scaleTo={0.97}>
          <Txt v="footnote" color={t.text2} style={{ textAlign: 'center', maxWidth: 320 }}>
            Couple dressing is Premium. If your partner has it, it covers you too. <Txt v="footnote" style={{ fontWeight: '600', textDecorationLine: 'underline' }}>See Premium</Txt>
          </Txt>
        </Pressy>)}
    </>
  );
}

/** Connected, but neither of you has Premium any more. Disconnecting always works. */
function Lapsed({ name }: { name: string }) {
  const t = useTheme();
  const c = useConnect();
  return (
    <>
      <Animated.View entering={enter(40)} style={{ backgroundColor: t.brand, borderRadius: 28, padding: 26, gap: 12, borderCurve: 'continuous' }}>
        <PremiumBadge onDark />
        <Display size={34} color={CREAM}>Premium has ended</Display>
        <Txt v="subhead" color="rgba(243,235,221,0.78)">Couple dressing needs Premium for one of you. The looks you kept stay in your closet.</Txt>
        <Btn kind="light" title="See Premium" onPress={() => router.push('/premium')} style={{ alignSelf: 'flex-start', marginTop: 6 }} testID="couple-lapsed-premium" />
      </Animated.View>
      <Disconnect name={name} busy={c.busy === 'unlink'} onConfirm={() => void c.unlink()} />
    </>
  );
}

function Disconnect({ name, busy, onConfirm }: { name: string; busy: boolean; onConfirm: () => void }) {
  return (
    <Btn kind="destructive" size="m" title={`Disconnect from ${name}`} busy={busy} busyTitle="Disconnecting…" testID="couple-disconnect" style={{ alignSelf: 'center' }}
      onPress={() => Alert.alert(`Disconnect from ${name}?`, 'You stop seeing each other’s closets, and waiting looks are removed. Looks you kept stay.', [
        { text: 'Cancel', style: 'cancel' }, { text: 'Disconnect', style: 'destructive', onPress: onConfirm },
      ])} />
  );
}

/** Connected with Premium on. */
function Together({ width, gutter: g }: { width: number; gutter: number }) {
  const t = useTheme();
  const cp = useCouple();
  const c = useConnect();
  const answer = useAnswer();
  const me = useQuery({ queryKey: ['me'], queryFn: profile.me });
  const myName = me.data?.profile.displayName || me.data?.email?.split('@')[0];
  const [mode, setMode] = useState<CoupleMode>('matching');
  const [occasion, setOccasion] = useState('Everyday');
  const looks = useCoupleLooks(true);
  const wide = width >= 640;
  const cardW = wide ? Math.floor((width - space.l * 2) / 3) : 236;
  const half = Math.floor((width - 12) / 2);

  const styleThem = (
    <Animated.View entering={enter(40)}>
      <Pressy testID="couple-style" onPress={() => router.push('/dress')} accessibilityRole="button" accessibilityLabel={`Style ${cp.Name}`}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 16, padding: 18, borderRadius: 26, backgroundColor: t.brand, borderCurve: 'continuous' }}>
        <View style={{ flexDirection: 'row' }}>
          <Avatar name={myName} id={me.data?.id} size={50} ring={t.brand} />
          <View style={{ marginLeft: -14 }}><Avatar name={cp.s?.partner?.name ?? 'Partner'} size={50} ring={t.brand} /></View>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Display size={26} color={CREAM}>Style {cp.Name}</Display>
          <Txt v="footnote" color="rgba(243,235,221,0.75)">Pick from their closet and send a look.</Txt>
        </View>
        <Icon name="chevron.right" size={14} color={CREAM} weight="semibold" />
      </Pressy>
    </Animated.View>
  );

  const suggestionCard = (x: PartnerSuggestion, i: number) => {
    const doing = answer.busy[x.id];
    return (
      <Animated.View key={x.id} entering={FadeInDown.delay(i * 60).duration(380).easing(ease).withInitialValues(rise)} layout={LinearTransition.duration(240)} style={{ width: cardW, gap: 10 }} testID={`couple-received-${x.id}`}>
        <View>
          <Collage pieces={x.pieces} width={cardW} seed={x.id} ratio={1.12} />
          {x.withPieces.length > 0 && <View style={{ position: 'absolute', right: 8, bottom: 8, width: cardW * 0.34, borderRadius: 14, padding: 3, backgroundColor: '#FFFCF6', boxShadow: '0 6px 16px rgba(40,32,16,0.16)' }}>
            <Collage pieces={x.withPieces} width={cardW * 0.34 - 6} seed={x.id + 'w'} ratio={1.15} />
          </View>}
        </View>
        <View style={{ gap: 2 }}>
          <Display size={21} lines={1}>{x.name}</Display>
          {x.note ? <Txt style={{ fontFamily: fonts.displayItalic, fontSize: 17, lineHeight: 22, color: t.text2 }} numberOfLines={2}>“{x.note}”</Txt>
            : x.withPieces.length > 0 && <Txt v="caption" color={t.text2}>Matching: the small one is what {cp.Name} wears</Txt>}
        </View>
        <View style={{ flexDirection: 'row', gap: space.s }}>
          <Btn size="m" title="Keep" icon="checkmark" busy={doing === 'accept'} disabled={!!doing} testID={`couple-keep-${x.id}`} style={{ flex: 1.2 }}
            onPress={() => void answer.accept(x, (outfitId) => outfitId && router.push({ pathname: '/look/[id]', params: { id: outfitId } }))} />
          <Btn size="m" kind="secondary" title="Pass" busy={doing === 'decline'} disabled={!!doing} testID={`couple-pass-${x.id}`} style={{ flex: 1 }} onPress={() => void answer.decline(x)} />
        </View>
      </Animated.View>
    );
  };
  const forYou = cp.waiting.length > 0 && (
    <Animated.View entering={enter(80)} style={{ gap: space.l }}>
      <H size={wide ? 32 : 28}>From {cp.Name}</H>
      {wide
        ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.l, rowGap: space.xl }}>{cp.waiting.map(suggestionCard)}</View>
        : <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -g, flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: g, gap: space.l }}>{cp.waiting.map(suggestionCard)}</ScrollView>}
    </Animated.View>
  );

  const pair = (l: CoupleLook, i: number) => {
    const state = looks.sent[i];
    const sides: { who: string; pieces: CollagePiece[] }[] = [
      { who: 'You', pieces: l.mine.map((id) => looks.myById.get(id) ?? { id }) },
      { who: cp.Name, pieces: l.theirs.map((id) => looks.theirById.get(id) ?? { id }) },
    ];
    return (
      <Animated.View key={l.mine.join() + l.theirs.join()} entering={FadeInDown.delay(i * 70).duration(400).easing(ease).withInitialValues(rise)} style={{ gap: 10 }} testID={`couple-pair-${i}`}>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          {sides.map((x) => (
            <View key={x.who} style={{ gap: 6 }}>
              <Collage pieces={x.pieces} width={half} seed={x.pieces.map((p) => p.id).join()} ratio={1.3} />
              <Txt v="caption" color={t.text2} style={{ paddingHorizontal: 2 }}>{x.who}</Txt>
            </View>
          ))}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.m }}>
          <Txt v="subhead" style={{ flex: 1 }}>{l.reason}</Txt>
          {state === 'sent'
            ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Icon name="checkmark" size={13} color={t.success} weight="bold" /><Txt v="footnote" color={t.success} style={{ fontWeight: '600' }}>Sent</Txt></View>
            : <Btn size="m" kind="secondary" icon="paperplane" title={`Send to ${cp.Name}`} busy={state === 'sending'} busyTitle="Sending…" testID={`couple-send-${i}`}
              onPress={() => void looks.send(i, l, mode === 'matching' ? 'Matching look' : 'Our look', occasion)} />}
        </View>
      </Animated.View>
    );
  };
  const forBoth = (
    <Animated.View entering={enter(120)} style={{ gap: space.l }}>
      <H size={wide ? 32 : 28}>Looks for you both</H>
      <Segmented testID="couple-mode" value={mode} onChange={setMode} options={[{ value: 'matching', label: 'Matching' }, { value: 'coordinated', label: 'Coordinated' }]} />
      <ChipRow inset={!wide}>{OCCASIONS.map((o) => <Chip key={o} label={o} on={occasion === o} onPress={() => setOccasion(o)} />)}</ChipRow>
      <Btn title="Make looks for us" busyTitle="Pairing your closets…" icon="sparkles" busy={looks.busy} testID="couple-make" onPress={() => void looks.make(mode, occasion)} />
      <Err error={looks.error} />
      {looks.busy && <View style={{ flexDirection: 'row', gap: 12 }}><Skeleton delay={0} style={{ width: half, height: half * 1.3, borderRadius: 20 }} /><Skeleton delay={0} style={{ width: half, height: half * 1.3, borderRadius: 20 }} /></View>}
      {looks.res && (looks.res.looks.length
        ? <View style={{ gap: space.xxl }}>{looks.res.looks.map(pair)}</View>
        : <Animated.View entering={FadeIn}><Txt v="subhead" color={t.text2} testID="couple-no-pairs">
          {looks.res.missing.includes('theirs') && looks.res.missing.includes('mine') ? 'You both need a top and a bottom (or a dress) first.'
            : looks.res.missing.includes('theirs') ? `${cp.Name} needs a few more pieces first: a top and a bottom, or a dress.`
              : looks.res.missing.includes('mine') ? 'Add a few more pieces of your own first: a top and a bottom, or a dress.'
                : mode === 'matching' ? 'No colours in common yet. Try Coordinated.' : 'Nothing goes together just yet. Try Matching.'}
        </Txt></Animated.View>)}
    </Animated.View>
  );

  const status = (x: PartnerSuggestion) => x.status === 'PENDING' ? 'Waiting' : x.status === 'ACCEPTED' ? 'Kept' : 'Passed';
  const sent = cp.sent.length > 0 && (
    <Animated.View entering={enter(160)} style={{ gap: space.m }}>
      <Txt v="headline">Sent</Txt>
      <View style={{ backgroundColor: t.card, borderRadius: 22, paddingHorizontal: space.l, borderCurve: 'continuous' }}>
        {cp.sent.slice(0, 12).map((x, i) => (
          <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderTopWidth: i ? 0.5 : 0, borderColor: t.separator }} testID={`couple-sent-${x.id}`}>
            <Collage pieces={x.pieces} width={44} seed={x.id} ratio={1.2} />
            <View style={{ flex: 1, gap: 1 }}>
              <Txt v="callout" numberOfLines={1}>{x.name}</Txt>
              <Txt v="caption" color={x.status === 'ACCEPTED' ? t.success : t.text2}>{status(x)}</Txt>
            </View>
            {x.status === 'PENDING' && <Btn size="m" kind="plain" title="Take back" busy={answer.busy[x.id] === 'withdraw'} onPress={() => void answer.withdraw(x)} testID={`couple-withdraw-${x.id}`} />}
          </View>
        ))}
      </View>
    </Animated.View>
  );

  return (
    <>
      {styleThem}
      {forYou}
      {forBoth}
      {sent}
      <Err error={cp.suggestions.error} />
      <Disconnect name={cp.Name} busy={c.busy === 'unlink'} onConfirm={() => void c.unlink()} />
    </>
  );
}
