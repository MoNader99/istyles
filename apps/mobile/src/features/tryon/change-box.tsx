import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { ApiError } from '../../core/api';
import { changes, waitForJob } from '../../core/services';
import type { TryOnResult } from '../../core/types';
import { Banner, Err, Field, IconBtn, PersonImage, Pressy, Spinner, Txt, haptic } from '../../ui/kit';
import { radius, space, useTheme } from '../../ui/theme';
import { toast } from '../../ui/toast';

/** The pictures of one try-on, oldest first: the original, then each change labelled with what was asked. */
export function TryOnVersions({ results, value, onChange }: { results: TryOnResult[]; value?: string; onChange: (id: string) => void }) {
  const t = useTheme();
  if (results.length < 2) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 10 }}>
      {results.map((r) => {
        const on = r.id === value;
        const label = r.instruction ? `“${r.instruction}”` : 'Original';
        return (
          <Pressy key={r.id} onPress={() => { haptic.select(); onChange(r.id); }} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: on }}
            testID={`tryon-version-${r.id}`} scaleTo={0.96} style={{ width: 76, gap: 5 }}>
            <PersonImage assetId={r.assetId} fit="cover" style={{ width: 76, height: 100, borderRadius: 12, borderWidth: 2, borderColor: on ? t.text : 'transparent' }} />
            <Txt v="caption" color={on ? t.text : t.text2} numberOfLines={2}>{label}</Txt>
          </Pressy>
        );
      })}
    </ScrollView>
  );
}

/** "Change this picture" for a try-on: one change at a time, added to the same try-on (the original stays). */
export function TryOnChangeBox({ resultId, onChanged }: { resultId: string; onChanged: () => Promise<void> | void }) {
  const t = useTheme();
  const qc = useQueryClient();
  const key = ['changes', 'tryon', resultId];
  const info = useQuery({ queryKey: key, queryFn: () => changes.info('tryon', resultId) });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [limit, setLimit] = useState<string>();
  const left = info.data?.remaining;
  const used = limit ?? (left === 0 ? `You've used all ${info.data!.limit} changes for this try-on. Try it on again for a fresh start.` : undefined);

  const send = async () => {
    const instruction = text.trim();
    if (instruction.length < 3 || busy) return;
    setBusy(true); setError(undefined); haptic.select();
    try {
      const r = await changes.make('tryon', resultId, instruction);
      qc.setQueryData(key, { used: r.used, limit: r.limit, remaining: r.remaining, tip: r.tip });
      const j = await waitForJob(r.jobId, { intervalMs: 2000, deadlineMs: 300_000 });
      if (j.status !== 'SUCCEEDED') throw new Error(j.error || 'This change could not be made.');
      setText('');
      await onChanged();
      void qc.invalidateQueries({ queryKey: ['tryons'] });
      haptic.success(); toast.ok('Change added to this try-on');
    } catch (e) {
      if (e instanceof ApiError && e.status === 402) setLimit(e.message);
      else setError(e);
      haptic.warn();
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ['changes', 'tryon'] });
    }
  };

  if (used) return (
    <Animated.View entering={FadeIn.duration(240)} style={{ gap: space.s, padding: space.l, borderRadius: radius.m, backgroundColor: t.cardAlt }}>
      <Txt v="subhead" testID="tryon-change-used">{used}</Txt>
    </Animated.View>
  );
  return (
    <View style={{ gap: space.s }} testID="tryon-change">
      {info.data?.tip && <Banner icon="lightbulb">{info.data.tip}</Banner>}
      <View style={{ flexDirection: 'row', gap: space.s, alignItems: 'flex-end' }}>
        <View style={{ flex: 1 }}>
          <Field placeholder="Change this picture…" value={text} onChangeText={setText} maxLength={200} multiline editable={!busy}
            returnKeyType="send" submitBehavior="submit" onSubmitEditing={send} testID="tryon-change-input" />
        </View>
        {busy
          ? <View style={{ width: 38, height: 38, alignItems: 'center', justifyContent: 'center', marginBottom: 4 }}><Spinner size={18} /></View>
          : <View style={{ marginBottom: 4, opacity: text.trim().length >= 3 && info.data ? 1 : 0.35 }}>
              <IconBtn name="arrow.up" label="Send change" bg={t.text} color={t.bg} onPress={send} testID="tryon-change-send" />
            </View>}
      </View>
      <Txt v="caption" color={t.text3}>
        {busy ? 'Your home PC is changing it. About 30 to 60 seconds.'
          : left === undefined ? 'For example “tuck the shirt in” or “make the jacket open”.'
            : `For example “tuck the shirt in”. ${left} of ${info.data!.limit} changes left for this try-on.`}
      </Txt>
      <Err error={error} />
    </View>
  );
}
