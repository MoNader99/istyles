import { useQuery } from '@tanstack/react-query';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { outfits, wardrobe } from '../../../core/services';
import type { Outfit } from '../../../core/types';
import { ItemDetailView } from '../../../features/ItemDetail';
import { ProfileButton } from '../../../features/profile-button';
import { useCouple } from '../../../features/couple/use-couple';
import { Collage } from '../../../ui/collage';
import { Btn, Display, EmptyState, Err, Icon, IconBtn, ItemTile, Masthead, Pressy, Screen, SearchField, Segmented, TextTabs, TileSkeleton, Txt, capWidth, columnsFor, ease, gutterFor, rise, useMeasuredWidth, usePullRefresh } from '../../../ui/kit';
import { radius, space, useLayout, useTheme } from '../../../ui/theme';

type View_ = 'pieces' | 'looks';

/**
 * Everything you own and every look you made, in one place: Pieces | Looks. One search, one filter row, one grid.
 * Tablets with room show the chosen piece beside the grid.
 */
export default function Closet() {
  const t = useTheme();
  const L = useLayout();
  const m = useMeasuredWidth();
  const refresh = usePullRefresh();
  const params = useLocalSearchParams<{ view?: string }>();
  const [view, setView] = useState<View_>(params.view === 'looks' ? 'looks' : 'pieces');
  const [viewParam, setViewParam] = useState(params.view);
  if (params.view !== viewParam) { setViewParam(params.view); if (params.view === 'looks' || params.view === 'pieces') setView(params.view); }
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<string>();
  const cp = useCouple();
  const items = useQuery({
    queryKey: ['items', 'all'], queryFn: () => wardrobe.list(),
    refetchInterval: (x) => (x.state.data?.some((i) => i.status === 'PROCESSING') ? 2000 : false),
  });
  const looks = useQuery({ queryKey: ['outfits'], queryFn: outfits.list });
  const { refetch: refetchItems } = items;
  const { refetch: refetchLooks } = looks;
  useFocusEffect(useCallback(() => { void refetchItems(); void refetchLooks(); }, [refetchItems, refetchLooks]));

  // only the categories you actually have, so no filter ever leads to an empty page
  const cats = useMemo(() => {
    const seen = new Map<string, string>();
    (items.data ?? []).forEach((i) => i.category && seen.set(i.category.slug, i.category.name));
    return [...seen].map(([value, label]) => ({ value, label }));
  }, [items.data]);
  const needle = q.trim().toLowerCase();
  const pieces = (items.data ?? []).filter((i) =>
    (filter === 'all' || (filter === 'fav' ? i.isFavorite : i.category?.slug === filter)) &&
    (!needle || `${i.name} ${i.brand ?? ''} ${i.colors.join(' ')} ${i.category?.name ?? ''}`.toLowerCase().includes(needle)));
  const lookList = (looks.data ?? []).filter((o) =>
    (filter !== 'fav' || o.isFavorite) && (filter !== 'partner' || o.source === 'PARTNER') &&
    (!needle || `${o.name} ${o.occasion ?? ''} ${o.items.map((x) => x.item.name).join(' ')}`.toLowerCase().includes(needle)));
  const fromPartner = (looks.data ?? []).some((o) => o.source === 'PARTNER');

  // Tablet with room for two panes (iPad landscape, large Android tablets): grid left, detail right.
  const split = view === 'pieces' && L.tablet && m.full >= 960;
  const listW = split ? Math.floor(m.full * 0.56) : capWidth(m.full);
  const paneW = m.full - listW;
  const g = split ? space.l : gutterFor(listW);
  const cols = split ? (listW >= 700 ? 4 : 3) : columnsFor(listW);
  const gap = 14;
  const w = Math.floor((listW - g * 2 - gap * (cols - 1)) / cols);
  const current = split ? (pieces.find((i) => i.id === selected) ?? pieces[0])?.id : undefined;
  const open = (id: string) => (split ? setSelected(id) : router.push({ pathname: '/item/[id]', params: { id } }));
  const switchTo = (v: View_) => { setView(v); setFilter('all'); };

  const add = view === 'pieces'
    ? <IconBtn name="plus" label="Add a piece" testID="closet-add" onPress={() => router.push('/add')} />
    : <IconBtn name="plus" label="New look" testID="outfit-new" onPress={() => router.push('/outfit')} />;

  const top = (
    <>
      <Masthead title="Closet" right={<>{add}<ProfileButton /></>} testID="closet-screen" />
      <Segmented testID="closet-view" value={view} onChange={switchTo}
        options={[{ value: 'pieces', label: items.data ? `Pieces · ${items.data.length}` : 'Pieces' }, { value: 'looks', label: looks.data ? `Looks · ${looks.data.length}` : 'Looks' }]} />
      {((view === 'pieces' && (items.data?.length ?? 0) > 0) || (view === 'looks' && (looks.data?.length ?? 0) > 0)) && <>
        <SearchField testID="closet-search" value={q} onChangeText={setQ} placeholder={view === 'pieces' ? 'Search pieces, colours, brands' : 'Search looks'} />
        <TextTabs<string> value={filter} onChange={setFilter} inset={!split}
          items={view === 'pieces'
            ? [{ value: 'all', label: 'All' }, { value: 'fav', label: 'Favourites' }, ...cats]
            : [{ value: 'all', label: 'All' }, { value: 'fav', label: 'Favourites' }, ...(fromPartner ? [{ value: 'partner', label: `From ${cp.linked ? cp.Name : 'your partner'}` }] : [])]} />
      </>}
    </>
  );

  const pieceGrid = (
    <>
      <Err error={items.error} />
      {items.isLoading && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>{Array.from({ length: cols * 2 }, (_, i) => <TileSkeleton key={i} width={w} />)}</View>}
      {items.data && pieces.length === 0 && (items.data.length
        ? <EmptyState icon="magnifyingglass" title="Nothing here" message="Try another word or filter." />
        : <EmptyState icon="hanger" title="Your closet is empty" message="Photograph a piece, pick one from your photos or paste a shop link."
          action={<Btn title="Add your first piece" icon="plus" onPress={() => router.push('/add')} testID="closet-add-first" />} />)}
      {pieces.length > 0 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap, rowGap: 26 }}>
        {pieces.map((i, n) => <ItemTile key={i.id} item={i} width={w} index={n} testID={`item-${i.id}`} selected={current === i.id} onPress={() => open(i.id)} />)}
      </View>}
    </>
  );

  const lookCard = (o: Outfit, n: number) => (
    <Animated.View key={o.id} entering={FadeInDown.delay(Math.min(n, 10) * 30).duration(420).easing(ease).withInitialValues(rise)} style={{ width: w }}>
      <Pressy testID={`outfit-${o.id}`} accessibilityRole="button" accessibilityLabel={o.name} onPress={() => router.push({ pathname: '/look/[id]', params: { id: o.id } })} style={{ gap: 10 }}>
        <View>
          <Collage pieces={o.items.map((x) => x.item)} width={w} seed={o.id} />
          {o.isFavorite && <View style={{ position: 'absolute', top: 10, right: 10 }}><Icon name="heart.fill" size={14} color={t.accentText} /></View>}
          {o.source === 'PARTNER' && <View style={{ position: 'absolute', left: 8, bottom: 8, flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 4, paddingHorizontal: 9, borderRadius: 999, backgroundColor: 'rgba(255,252,246,0.94)' }}>
            <Icon name="person.2.fill" size={10} color="#17160F" /><Txt v="caption" color="#17160F" style={{ fontWeight: '600' }}>From {cp.linked ? cp.Name : 'partner'}</Txt>
          </View>}
        </View>
        <View style={{ gap: 2, paddingHorizontal: 2 }}>
          <Display size={20} lines={1}>{o.name}</Display>
          <Txt v="caption" color={t.text2}>{[o.occasion && o.occasion[0].toUpperCase() + o.occasion.slice(1), `${o.items.length} ${o.items.length === 1 ? 'piece' : 'pieces'}`].filter(Boolean).join(' · ')}</Txt>
        </View>
      </Pressy>
    </Animated.View>
  );
  const lookGrid = (
    <>
      <Err error={looks.error} />
      {looks.isLoading && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap, rowGap: 30 }}>{Array.from({ length: cols * 2 }, (_, i) => <TileSkeleton key={i} width={w} />)}</View>}
      {looks.data && lookList.length === 0 && (looks.data.length
        ? <EmptyState icon="magnifyingglass" title="Nothing here" message="Try another word or filter." />
        : <EmptyState icon="square.stack" title="No looks yet" message="Put pieces together, or ask the stylist on Today."
          action={<Btn title="Create a look" icon="plus" onPress={() => router.push('/outfit')} testID="closet-new-look" />} />)}
      {lookList.length > 0 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap, rowGap: 28 }}>{lookList.map(lookCard)}</View>}
    </>
  );

  if (!split) return <Screen scrim onLayout={m.onLayout} style={{ gap: space.xl }}>{top}{view === 'pieces' ? pieceGrid : lookGrid}</Screen>;
  return (
    <View onLayout={m.onLayout} style={{ flex: 1, flexDirection: 'row', backgroundColor: t.bg }}>
      <ScrollView refreshControl={refresh} style={{ width: listW, flexGrow: 0 }} contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: g, gap: space.xl, paddingBottom: 48 }}>
        {top}{pieceGrid}
      </ScrollView>
      <View style={{ width: paneW, backgroundColor: t.bgGrouped, borderTopLeftRadius: radius.xl, borderCurve: 'continuous', overflow: 'hidden' }}>
        {current
          ? <Animated.View key={current} entering={FadeIn.duration(220)} style={{ flex: 1 }}><ItemDetailView id={current} embedded paneWidth={paneW} onDeleted={() => { setSelected(undefined); void items.refetch(); }} /></Animated.View>
          : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 }}><Icon name="hanger" size={40} color={t.text3} weight="light" /><Txt color={t.text2}>Select a piece</Txt></View>}
      </View>
    </View>
  );
}
