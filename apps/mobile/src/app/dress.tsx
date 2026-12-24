import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import Animated, { FadeIn, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Collage } from '../ui/collage';
import { Display, EmptyState, Err, Field, ItemTile, Skeleton, TextTabs, Txt, columnsFor, ease, haptic, useMeasuredWidth } from '../ui/kit';
import { space, useTheme } from '../ui/theme';
import { useCouple, usePartnerCloset, useSendLook } from '../features/couple/use-couple';

/** Style your partner: pick pieces from their closet, name it if you like, add a note, send. */
export default function DressPartner() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const m = useMeasuredWidth();
  const cp = useCouple();
  const closet = usePartnerCloset(cp.open);
  const look = useSendLook();
  const [sel, setSel] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [cat, setCat] = useState('all');
  const ready = useMemo(() => (closet.data ?? []).filter((i) => i.status === 'READY'), [closet.data]);
  const cats = useMemo(() => {
    const seen = new Map<string, string>();
    ready.forEach((i) => i.category && seen.set(i.category.slug, i.category.name));
    return [{ value: 'all', label: 'All' }, ...[...seen].map(([value, label]) => ({ value, label }))];
  }, [ready]);
  const shown = cat === 'all' ? ready : ready.filter((i) => i.category?.slug === cat);
  const byId = new Map(ready.map((i) => [i.id, i]));
  const toggle = (x: string) => { haptic.select(); setSel(sel.includes(x) ? sel.filter((y) => y !== x) : [...sel, x]); };
  const pad = space.xl;
  const avail = Math.min(m.full, 900) - pad * 2;
  const cols = columnsFor(avail) + 1;
  const w = Math.floor((avail - 12 * (cols - 1)) / cols);
  const board = Math.min(avail, 380);
  const can = sel.length > 0 && !look.busy;
  const send = async () => { if (can && await look.send({ itemIds: sel, name, note })) router.back(); };

  return (
    <View onLayout={m.onLayout} style={{ flex: 1, backgroundColor: t.bg }} testID="dress-screen">
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.l, paddingTop: 14, paddingBottom: 10, gap: space.m }}>
        <Pressable onPress={() => router.back()} accessibilityRole="button" hitSlop={10}><Txt color={t.text2}>Cancel</Txt></Pressable>
        <Display size={24} lines={1} style={{ flexShrink: 1 }}>Style {cp.Name}</Display>
        <Pressable testID="dress-send" onPress={() => void send()} disabled={!can} accessibilityRole="button" hitSlop={10}>
          <Txt style={{ fontWeight: '600', opacity: can ? 1 : 0.35 }}>{look.busy ? 'Sending…' : 'Send'}</Txt>
        </Pressable>
      </View>
      <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: pad, paddingTop: space.s, gap: space.l, paddingBottom: insets.bottom + 40, width: '100%', maxWidth: 900, alignSelf: 'center' }}>
        <Animated.View layout={LinearTransition.duration(260).easing(ease)} style={{ alignSelf: 'center' }}>
          {sel.length === 0
            ? <View style={{ width: board, height: board * 0.78, borderRadius: 24, backgroundColor: t.goldSoft, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 24, borderCurve: 'continuous' }}>
              <Display size={26} style={{ textAlign: 'center' }}>A look for {cp.Name}</Display>
              <Txt v="subhead" color={t.text2} style={{ textAlign: 'center' }}>Tap pieces from their closet below.</Txt>
            </View>
            : <Animated.View key={sel.join()} entering={FadeIn.duration(220)}>
              <Collage pieces={sel.map((x) => byId.get(x) ?? { id: x })} width={board} seed={sel.join()} ratio={1.05} />
            </Animated.View>}
        </Animated.View>
        <Field placeholder="Name it (optional)" value={name} onChangeText={setName} autoCapitalize="sentences" maxLength={120} testID="dress-name" />
        <Field placeholder={`A note for ${cp.Name} (optional)`} value={note} onChangeText={setNote} autoCapitalize="sentences" maxLength={280} multiline testID="dress-note" style={{ minHeight: 48 }} />
        <Err error={look.error} />
        <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
          <Txt v="headline">{cp.Name === 'your partner' ? 'Their closet' : `${cp.Name}’s closet`}</Txt>
          {sel.length > 0 && <Txt v="footnote" color={t.text2}>{sel.length} chosen</Txt>}
        </View>
        {cats.length > 2 && <TextTabs items={cats} value={cat} onChange={setCat} inset={false} />}
        <Err error={closet.error} />
        {closet.isLoading && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>{Array.from({ length: cols * 2 }, (_, i) => <Skeleton key={i} style={{ width: w, height: w * 1.25, borderRadius: 18 }} />)}</View>}
        {closet.data && ready.length === 0 && <EmptyState icon="hanger" title="Nothing to pick yet" message={`${cp.Name === 'your partner' ? 'Your partner' : cp.Name} hasn’t added pieces.`} />}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, rowGap: 12 }}>
          {shown.map((i, n) => <ItemTile key={i.id} item={i} width={w} index={n} showMeta={false} selected={sel.includes(i.id)} onPress={() => toggle(i.id)} testID={`dress-pick-${i.id}`} />)}
        </View>
      </KeyboardAwareScrollView>
    </View>
  );
}
