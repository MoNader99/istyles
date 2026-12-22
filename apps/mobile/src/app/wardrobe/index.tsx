import { useQuery } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { wardrobe } from '../../core/services';
import { AuthImage, Btn, Chip, Err, P, Row, Screen, useColumns } from '../../ui/kit';

export default function Wardrobe() {
  const [category, setCategory] = useState<string>();
  const [fav, setFav] = useState(false);
  const cats = useQuery({ queryKey: ['categories'], queryFn: wardrobe.categories });
  const items = useQuery({ queryKey: ['items', category, fav], queryFn: () => wardrobe.list({ category, favorite: fav }), refetchInterval: (q) => (q.state.data?.some((i) => i.status === 'PROCESSING') ? 2000 : false) });
  useFocusEffect(useCallback(() => { void items.refetch(); }, [items.refetch]));
  const cols = useColumns();
  return (
    <Screen>
      <Row><Btn title="Add item" onPress={() => router.push('/wardrobe/add')} /><Btn kind="secondary" title="Import link" onPress={() => router.push('/wardrobe/import')} /></Row>
      <Row>
        <Chip label="All" on={!category} onPress={() => setCategory(undefined)} />
        {cats.data?.map((c) => <Chip key={c.slug} label={c.name} on={category === c.slug} onPress={() => setCategory(c.slug)} />)}
        <Chip label="Favorites" on={fav} onPress={() => setFav(!fav)} />
      </Row>
      <Err error={items.error} />
      {items.data?.length === 0 && <P muted>No items yet.</P>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {items.data?.map((i) => (
          <Pressable key={i.id} testID={`item-${i.id}`} onPress={() => router.push(`/wardrobe/${i.id}`)} style={{ width: `${100 / cols - 2}%`, gap: 4 }}>
            <AuthImage assetId={i.processedAssetId ?? i.originalAssetId} size={140} />
            <Text numberOfLines={1}>{i.isFavorite ? '★ ' : ''}{i.name}</Text>
            <Text style={{ fontSize: 12, color: '#666' }}>{i.status === 'PROCESSING' ? 'Processing…' : i.status === 'FAILED' ? 'Processing failed' : i.category?.name ?? 'Uncategorized'}</Text>
          </Pressable>
        ))}
      </View>
    </Screen>
  );
}
