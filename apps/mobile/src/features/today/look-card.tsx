import { View } from 'react-native';
import type { FeedCard, FeedLook, FeedPair } from '../../core/types';
import { Collage } from '../../ui/collage';
import { Btn, Icon, IconBtn, Pressy, Spinner, Txt } from '../../ui/kit';
import { useTheme } from '../../ui/theme';

const piecesOf = (l: FeedLook, pieces: Record<string, FeedCard>) => l.itemIds.map((id) => pieces[id] ?? { id });

/** The small mark on a look that says a tap puts it on the mannequin. */
const WearMark = () => (
  <View pointerEvents="none" style={{ position: 'absolute', right: 10, bottom: 10, width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,252,246,0.92)' }}>
    <Icon name="figure.stand" size={15} color="#17160F" weight="medium" />
  </View>
);

/** A ready-made look: the pieces as a flat lay (tap: on the mannequin), one line on what it is, and save. */
export function LookCard({ look, pieces, width, saved, saving, onWear, onSave, testID }: {
  look: FeedLook; pieces: Record<string, FeedCard>; width: number; saved: boolean; saving: boolean; onWear: () => void; onSave: () => void; testID?: string;
}) {
  const t = useTheme();
  return (
    <View style={{ width, gap: 10 }}>
      <Pressy onPress={onWear} scaleTo={0.98} testID={testID} accessibilityRole="button" accessibilityLabel={`${look.reason}. Wear it on your mannequin`}>
        <Collage pieces={piecesOf(look, pieces)} width={width} seed={look.itemIds.join()} ratio={1.22} />
        <WearMark />
      </Pressy>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <Txt v="footnote" color={t.text2} numberOfLines={2} style={{ flex: 1 }}>{look.reason}</Txt>
        {saving ? <View style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}><Spinner size={14} /></View>
          : <IconBtn name={saved ? 'bookmark.fill' : 'bookmark'} size={32} label={saved ? 'Saved. Open the look' : 'Save look'} onPress={onSave}
              testID={testID ? `${testID}-save` : undefined} />}
      </View>
    </View>
  );
}

/** A look for each of you, side by side, why they match, and one tap to send it. */
export function PairCard({ pair, pieces, width, partner, sent, sending, onWear, onSend, testID }: {
  pair: FeedPair; pieces: Record<string, FeedCard>; width: number; partner: string; sent: boolean; sending: boolean; onWear: () => void; onSend: () => void; testID?: string;
}) {
  const t = useTheme();
  const half = (width - 8) / 2;
  const side = (l: FeedLook, who: string, seed: string) => (
    <View style={{ width: half, gap: 6 }}>
      <Collage pieces={piecesOf(l, pieces)} width={half} seed={seed} ratio={1.4} />
      <Txt v="caption" color={t.text2} numberOfLines={1}>{who}</Txt>
    </View>
  );
  return (
    <View style={{ width, gap: 10 }}>
      <Pressy onPress={onWear} scaleTo={0.99} testID={testID} accessibilityRole="button" accessibilityLabel={`${pair.reason} Wear your half on your mannequin`}
        style={{ flexDirection: 'row', gap: 8 }}>
        {side(pair.mine, 'You', pair.mine.itemIds.join())}
        {side(pair.theirs, partner, pair.theirs.itemIds.join())}
      </Pressy>
      <Txt v="subhead" numberOfLines={1}>{pair.reason}</Txt>
      <Btn size="m" kind="secondary" icon={sent ? 'checkmark' : 'paperplane'} title={sent ? 'Sent' : `Send to ${partner}`} busy={sending} busyTitle="Sending…"
        disabled={sent} onPress={onSend} testID={testID ? `${testID}-send` : undefined} />
    </View>
  );
}
