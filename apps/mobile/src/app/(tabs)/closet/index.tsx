import { useQuery } from '@tanstack/react-query';
import { Stack, router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { wardrobe } from '../../../core/services';
import { ItemDetailView } from '../../../features/ItemDetail';
import { Btn, EmptyState, Err, Icon, IconBtn, ItemTile, Overline, Screen, TextTabs, TileSkeleton, Txt, capWidth, columnsFor, useMeasuredWidth, usePullRefresh } from '../../../ui/kit';
import { radius, space, useLayout, useTheme } from '../../../ui/theme';

export default function Closet() {
  const t = useTheme();
  const L = useLayout();
  const m = useMeasuredWidth();
  const refresh = usePullRefresh();
  const [category, setCategory] = useState<string>();
  const [fav, setFav] = useState(false);
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<string>();
  const cats = useQuery({ queryKey: ['categories'], queryFn: wardrobe.categories });
  const items = useQuery({
    queryKey: ['items', category, fav], queryFn: () => wardrobe.list({ category, favorite: fav }),
    refetchInterval: (x) => (x.state.data?.some((i) => i.status === 'PROCESSING') ? 2000 : false),
  });
  useFocusEffect(useCallback(() => { void items.refetch(); }, [items.refetch]));

  // Tablet with room for two panes (iPad landscape, large Android tablets): grid left, detail right.
  const split = L.tablet && m.full >= 960;
  const listW = split ? Math.floor(m.full * 0.56) : capWidth(m.full);
  const paneW = m.full - listW;
  const cols = split ? (listW >= 700 ? 4 : 3) : columnsFor(listW);
  const gap = 14;
  const pad = split ? space.l : space.xl;
  const w = Math.floor((listW - pad * 2 - gap * (cols - 1)) / cols);
  const list = (items.data ?? []).filter((i) => !q || `${i.name} ${i.brand ?? ''} ${i.colors.join(' ')}`.toLowerCase().includes(q.toLowerCase()));
  const filtered = !!category || fav || !!q;
  const current = split ? (list.find((i) => i.id === selected) ?? list[0])?.id : undefined;
  const open = (id: string) => (split ? setSelected(id) : router.push(`/closet/${id}`));

  const grid = (
    <>
      <TextTabs<string> value={fav ? 'fav' : category ?? 'all'}
        onChange={(v) => { setFav(v === 'fav'); setCategory(v === 'all' || v === 'fav' ? undefined : v); }}
        items={[{ value: 'all', label: 'All' }, { value: 'fav', label: 'Favourites' }, ...(cats.data ?? []).map((c) => ({ value: c.slug, label: c.name }))]} />
      <Err error={items.error} />
      {items.isLoading && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>
        {Array.from({ length: cols * 2 }, (_, i) => <TileSkeleton key={i} width={w} />)}
      </View>}
      {items.data && list.length === 0 && (filtered
        ? <EmptyState icon="magnifyingglass" title="Nothing here" message="No pieces match. Try another filter or search." />
        : <EmptyState icon="hanger" title="Your closet is empty" message="Photograph a piece, pick one from your library or paste a shop link."
          action={<Btn title="Add your first piece" icon="plus" onPress={() => router.push('/add')} />} />)}
      {list.length > 0 && <>
        <Overline>{list.length} {list.length === 1 ? 'piece' : 'pieces'}</Overline>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap, rowGap: 28 }}>
          {list.map((i, n) => <ItemTile key={i.id} item={i} width={w} index={n} testID={`item-${i.id}`} selected={current === i.id} onPress={() => open(i.id)} />)}
        </View>
      </>}
    </>
  );

  return (
    <>
      <Stack.Screen options={{
        headerRight: () => <IconBtn name="plus" label="Add piece" testID="closet-add" onPress={() => router.push('/add')} />,
        headerSearchBarOptions: { placeholder: 'Search your closet', onChangeText: (e) => setQ(e.nativeEvent.text), hideWhenScrolling: !split, tintColor: t.tint },
      }} />
      {!split ? <Screen onLayout={m.onLayout}>{grid}</Screen> : (
        <View onLayout={m.onLayout} style={{ flex: 1, flexDirection: 'row', backgroundColor: t.bg }}>
          <ScrollView refreshControl={refresh} style={{ width: listW, flexGrow: 0 }} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ padding: space.l, gap: space.l, paddingBottom: 48 }}>
            {grid}
          </ScrollView>
          <View style={{ width: paneW, backgroundColor: t.bgGrouped, borderTopLeftRadius: radius.xl, borderCurve: 'continuous', overflow: 'hidden' }}>
            {current
              ? <ItemDetailView key={current} id={current} embedded paneWidth={paneW} onDeleted={() => { setSelected(undefined); void items.refetch(); }} />
              : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10 }}><Icon name="hanger" size={40} color={t.text3} /><Txt color={t.text2}>Select a piece</Txt></View>}
          </View>
        </View>
      )}
    </>
  );
}
