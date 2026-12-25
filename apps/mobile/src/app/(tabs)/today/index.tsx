import { useQuery } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { ai, outfits, profile, wardrobe } from '../../../core/services';
import type { FeedLook, FeedSection } from '../../../core/types';
import { Collage } from '../../../ui/collage';
import { Avatar, Btn, Display, Err, H, Icon, IconBtn, Masthead, Pressy, Screen, Skeleton, Spinner, Txt, capWidth, enter, gutterFor, useMeasuredWidth } from '../../../ui/kit';
import { palette, space, useTheme } from '../../../ui/theme';
import { ScatterLook } from '../../../features/tryon/scatter';
import { ProfileButton } from '../../../features/profile-button';
import { useCouple } from '../../../features/couple/use-couple';
import { LookCard, PairCard } from '../../../features/today/look-card';
import { useSaveLook, useSendMatch, useTodayFeed, wearOnMannequin } from '../../../features/today/use-feed';

const greeting = () => { const h = new Date().getHours(); return h < 5 ? 'Hello' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };
const cap = (s?: string | null) => (s ? s[0].toUpperCase() + s.slice(1) : '');
const INK = '#17160F';

/**
 * Today: everything is already there when it opens. Your look of the day (you wearing it once it has been rendered),
 * looks your partner sent, then ready-made looks from your closet: for work, the weekend, dinner, a date, with your
 * newest piece, pieces not worn yet, and matching looks with your partner. A tap puts a look on your mannequin.
 */
export default function Today() {
  const t = useTheme();
  const m = useMeasuredWidth();
  const me = useQuery({ queryKey: ['me'], queryFn: profile.me });
  const items = useQuery({ queryKey: ['items', 'all'], queryFn: () => wardrobe.list() });
  const looks = useQuery({ queryKey: ['outfits'], queryFn: outfits.list });
  const today = useQuery({ queryKey: ['today'], queryFn: ai.today, refetchInterval: (q) => (q.state.data?.tryOn?.status === 'PENDING' ? 5000 : false) });
  const tryons = useQuery({ queryKey: ['tryons'], queryFn: ai.history, refetchInterval: today.data?.tryOn?.status === 'PENDING' ? 5000 : false });
  const feed = useTodayFeed();
  const cp = useCouple();
  const saver = useSaveLook();
  const sender = useSendMatch(cp.Name);
  const { refetch: r1 } = today; const { refetch: r2 } = tryons; const { refetch: r3 } = looks;
  useFocusEffect(useCallback(() => { void r1(); void r2(); void r3(); }, [r1, r2, r3]));

  const byId = new Map((items.data ?? []).map((i) => [i.id, i]));
  const name = me.data?.profile.displayName?.split(' ')[0];
  const date = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const done = (tryons.data ?? []).filter((e) => e.results.length > 0);
  // the server picks today's look (and renders you in it ahead of time); fall back to the newest favourite offline
  const look = looks.data?.find((o) => o.id === today.data?.outfit?.id) ?? (today.isError ? looks.data?.find((o) => o.isFavorite) ?? looks.data?.[0] : undefined);
  const worn = look ? done.find((e) => e.id === today.data?.tryOn?.id) ?? done.find((e) => e.outfitId === look.id) : undefined;
  const dressing = !worn && today.data?.tryOn?.status === 'PENDING';
  const empty = !!items.data && items.data.length === 0;
  const sections = feed.data?.sections ?? [];
  const pieces = feed.data?.pieces ?? {};
  // no saved look yet: the first ready-made look is today's look
  const firstSection = sections.find((s) => s.looks.length);
  const pick = !look && firstSection ? { section: firstSection, look: firstSection.looks[0] } : undefined;

  const g = gutterFor(m.full);
  const cw = capWidth(m.full, 1180) - g * 2;
  const wide = cw >= 640;

  /* The look of the day */
  const heroW = wide ? Math.min(cw * 0.5, 520) : cw;
  const heroH = heroW * (wide ? 1.25 : 1.18);
  const openLook = (tryIt?: boolean) => look && router.push({ pathname: '/look/[id]', params: { id: look.id, ...(tryIt ? { try: '1' } : {}) } });
  const caption = (title: string, sub: string, actions: ReactNode) => (
    <View style={{ gap: space.s, flex: wide ? 1 : undefined }}>
      <Txt v="footnote" color={t.text2}>Today’s look</Txt>
      <Display size={wide ? 42 : 32} lines={2}>{title}</Display>
      {!!sub && <Txt v="subhead" color={t.text2} numberOfLines={2}>{sub}</Txt>}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.s, marginTop: space.s }}>{actions}</View>
    </View>
  );
  const heroRow = { flexDirection: wide ? 'row' : 'column', gap: wide ? 40 : space.l, alignItems: wide ? 'center' : 'stretch' } as const;
  const hero = looks.isLoading || today.isLoading ? <Skeleton style={{ width: heroW, height: heroH, borderRadius: 28 }} /> : look ? (
    <Animated.View entering={enter(60)} style={heroRow}>
      <Pressy onPress={() => openLook()} accessibilityRole="button" accessibilityLabel={`Today's look: ${look.name}`} scaleTo={0.99} testID="today-look">
        {worn
          ? <ScatterLook id={worn.id} imageId={worn.results.at(-1)!.assetId} pieces={worn.pieces} width={heroW} ratio={heroH / heroW} />
          : <View>
            <Collage pieces={look.items.map((x) => byId.get(x.wardrobeItemId) ?? x.item)} width={heroW} seed={look.id} ratio={heroH / heroW} bg={palette.champagneSoft} />
            {dressing && <View style={{ position: 'absolute', left: 14, bottom: 14, flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 999, backgroundColor: 'rgba(255,252,246,0.94)' }}>
              <Spinner size={13} color={INK} width={1.5} /><Txt v="footnote" color={INK}>Dressing you in it…</Txt>
            </View>}
          </View>}
      </Pressy>
      {caption(look.name, [cap(look.occasion), `${look.items.length} pieces`].filter(Boolean).join(' · '), <>
        <Btn size="m" title={worn ? 'See it on you' : 'Try it on'} icon="sparkles" testID="today-try" onPress={() => openLook(!worn)} />
        <IconBtn name="figure.stand" label="Wear it on your mannequin" testID="today-mannequin"
          onPress={() => wearOnMannequin({ itemIds: look.items.map((x) => x.wardrobeItemId), reason: look.name })} />
      </>)}
    </Animated.View>
  ) : pick ? (
    <Animated.View entering={enter(60)} style={heroRow}>
      <Pressy onPress={() => wearOnMannequin(pick.look)} accessibilityRole="button" accessibilityLabel={`Today's look: ${pick.look.reason}`} scaleTo={0.99} testID="today-look">
        <Collage pieces={pick.look.itemIds.map((id) => pieces[id] ?? { id })} width={heroW} seed={pick.look.itemIds.join()} ratio={heroH / heroW} bg={palette.champagneSoft} />
      </Pressy>
      {caption(pick.section.title, pick.look.reason, <>
        <Btn size="m" title="Wear it" icon="figure.stand" testID="today-wear" onPress={() => wearOnMannequin(pick.look)} />
        <IconBtn name={saver.isSaved(pick.look) ? 'bookmark.fill' : 'bookmark'} label="Save look" testID="today-save" onPress={() => void saver.save(pick.section, pick.look)} />
      </>)}
    </Animated.View>
  ) : feed.isLoading ? <Skeleton style={{ width: heroW, height: heroH, borderRadius: 28 }} /> : (
    <Animated.View entering={enter(60)} style={{ backgroundColor: t.brand, borderRadius: 28, padding: wide ? 40 : 28, gap: 12, minHeight: wide ? 320 : 280, justifyContent: 'flex-end', borderCurve: 'continuous', overflow: 'hidden' }}>
      <Icon name="hanger" size={30} color="#F3EBDD" weight="light" />
      <Display size={wide ? 44 : 34} color="#F3EBDD">{empty ? 'Start your closet' : 'Add a few more pieces'}</Display>
      <Txt v="subhead" color="rgba(243,235,221,0.78)">{empty ? 'Add a few pieces. Looks for every day will be here.' : 'A top and a bottom, or a dress, and looks for every day will be here.'}</Txt>
      <Btn kind="light" title="Add a piece" icon="plus" onPress={() => router.push('/add')} style={{ alignSelf: 'flex-start', marginTop: 8 }} testID="today-add" />
    </Animated.View>
  );

  /* Waiting from your partner */
  const fromPartner = cp.open && cp.waiting.length > 0 && (
    <Animated.View entering={enter(100)}>
      <Pressy testID="today-partner" onPress={() => router.navigate('/couple')} accessibilityRole="button" accessibilityLabel={`${cp.Name} sent you ${cp.waiting.length} looks`}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, paddingRight: 18, borderRadius: 22, backgroundColor: t.goldSoft, borderCurve: 'continuous' }}>
        <Avatar name={cp.s?.partner?.name ?? 'Partner'} size={44} />
        <View style={{ flex: 1, gap: 2 }}>
          <Txt v="headline">{cp.Name} styled {cp.waiting.length === 1 ? 'a look' : `${cp.waiting.length} looks`} for you</Txt>
          <Txt v="footnote" color={t.text2} numberOfLines={1}>{cp.waiting[0].note ? `“${cp.waiting[0].note}”` : 'Keep it or pass'}</Txt>
        </View>
        <Icon name="chevron.right" size={13} color={t.text2} weight="semibold" />
      </Pressy>
    </Animated.View>
  );

  /* Ready-made looks, one rail per section */
  const cardW = wide ? Math.floor((cw - space.l * 3) / 4) : Math.min(208, Math.round(cw * 0.56));
  const pairW = wide ? Math.floor((cw - space.l * 2) / 3) : Math.min(320, Math.round(cw * 0.86));
  const rail = (children: ReactNode, testID: string) => (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} testID={testID} style={{ marginHorizontal: -g, flexGrow: 0 }}
      contentContainerStyle={{ paddingHorizontal: g, gap: space.l }}>{children}</ScrollView>
  );
  const section = (s: FeedSection, i: number) => {
    const ls = s.looks.filter((l) => l !== pick?.look);                  // the hero's look is not shown twice
    if (!ls.length && !s.pairs?.length) return null;
    return (
      <Animated.View key={s.id} entering={enter(120 + i * 40)} style={{ gap: space.l }} testID={`feed-${s.id}`}>
        <H size={wide ? 30 : 24}>{s.title}</H>
        {s.pairs?.length
          ? rail(s.pairs.map((p, j) => (
            <PairCard key={j} pair={p} pieces={pieces} width={pairW} partner={cp.Name} testID={`feed-${s.id}-${j}`}
              sent={sender.isSent(p)} sending={sender.busy(p)} onWear={() => wearOnMannequin(p.mine)} onSend={() => void sender.send(p)} />
          )), `feed-${s.id}-rail`)
          : rail(ls.map((l: FeedLook, j) => (
            <LookCard key={l.itemIds.join()} look={l} pieces={pieces} width={cardW} testID={`feed-${s.id}-${j}`}
              saved={saver.isSaved(l)} saving={saver.busy(l)} onWear={() => wearOnMannequin(l)} onSave={() => void saver.save(s, l)} />
          )), `feed-${s.id}-rail`)}
      </Animated.View>
    );
  };
  const feedBody = feed.isLoading && !empty ? (
    <View style={{ gap: space.l }}>
      <Skeleton style={{ width: 140, height: 26, borderRadius: 8 }} />
      {rail([0, 1, 2].map((i) => <Skeleton key={i} delay={0} style={{ width: cardW, height: cardW * 1.22, borderRadius: 20 }} />), 'feed-loading')}
    </View>
  ) : feed.isError ? <Err error={feed.error} /> : sections.map(section);

  return (
    <Screen scrim onLayout={m.onLayout} maxWidth={1180} style={{ gap: wide ? 52 : 36 }}>
      <View style={{ gap: wide ? 32 : space.xl }}>
        <Masthead testID="today-screen" kicker={date} title={`${greeting()}${name ? `, ${name}` : ''}.`} right={<ProfileButton />} />
        {hero}
      </View>
      {fromPartner}
      {feedBody}
    </Screen>
  );
}
