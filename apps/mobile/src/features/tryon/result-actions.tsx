import { useState } from 'react';
import { View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { saveToPhotos } from '../../core/media';
import type { TryOnResult } from '../../core/types';
import { Btn, Err, Txt, haptic } from '../../ui/kit';
import { space, useTheme } from '../../ui/theme';

/** Under a try-on picture: save it to Photos, compare with the photo it was made from. (Every try-on is kept in History.) */
export function ResultActions({ res, original, onToggleOriginal, width }: { res: TryOnResult; original?: boolean; onToggleOriginal?: () => void; width?: number }) {
  const t = useTheme();
  const [photos, setPhotos] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState<unknown>();
  const toPhotos = async () => {
    setPhotos('busy'); setError(undefined);
    try { await saveToPhotos(res.assetId); setPhotos('done'); haptic.success(); } catch (e) { setPhotos('idle'); setError(e); }
  };
  return (
    <Animated.View entering={FadeIn.duration(300)} style={{ gap: space.m, width }}>
      <View style={{ flexDirection: 'row', gap: space.s, flexWrap: 'wrap' }}>
        <Btn size="m" icon={photos === 'done' ? 'checkmark' : 'square.and.arrow.down'} title={photos === 'done' ? 'In your Photos' : 'Save to Photos'} busyTitle="Saving…"
          busy={photos === 'busy'} disabled={photos === 'done'} onPress={toPhotos} testID="result-photos" style={{ flexGrow: 1 }} />
        {onToggleOriginal && <Btn size="m" kind="secondary" icon="arrow.left.arrow.right" title={original ? 'After' : 'Before'} onPress={onToggleOriginal} testID="result-compare" style={{ flexGrow: 1 }} />}
      </View>
      <Err error={error} />
      <Txt v="caption" color={t.text3}>{res.disclaimer}</Txt>
    </Animated.View>
  );
}

/** The honest label on every try-on picture. */
export function ResultBadge({ isMock }: { isMock: boolean }) {
  return (
    <View style={{ position: 'absolute', bottom: 14, left: 14, paddingVertical: 6, paddingHorizontal: 11, borderRadius: 999, backgroundColor: isMock ? 'rgba(168,116,42,0.94)' : 'rgba(23,22,15,0.72)' }}>
      <Txt v="caption" color="#FFFFFF" style={{ fontWeight: '600', letterSpacing: 0.4 }}>{isMock ? 'TEST IMAGE · not real AI' : 'AI preview'}</Txt>
    </View>
  );
}
