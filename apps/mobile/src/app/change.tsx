import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import Animated, { FadeIn } from 'react-native-reanimated';
import { ApiError } from '../core/api';
import { changes, waitForJob, type ChangeKind } from '../core/services';
import { AuthImage, Banner, Btn, Display, Err, Field, PersonImage, Txt, haptic } from '../ui/kit';
import { radius, space, useTheme } from '../ui/theme';
import { toast } from '../ui/toast';

/** "Change this picture": ask for one change to a piece's product photo or to an AI studio photo of you. */
export default function ChangePicture() {
  const t = useTheme();
  const qc = useQueryClient();
  const { kind, id, assetId } = useLocalSearchParams<{ kind: ChangeKind; id: string; assetId?: string }>();
  const info = useQuery({ queryKey: ['changes', kind, id], queryFn: () => changes.info(kind, id) });
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [limit, setLimit] = useState<string>();
  const n = text.trim().length;
  const left = info.data ? info.data.remaining : undefined;
  const used = limit ?? (left === 0 ? `You've used all ${info.data!.limit} changes for this picture. Take a new photo for a fresh start.` : undefined);

  const submit = async () => {
    setBusy(true); setError(undefined); haptic.select();
    try {
      const r = await changes.make(kind, id, text.trim());
      qc.setQueryData(['changes', kind, id], { used: r.used, limit: r.limit, remaining: r.remaining, tip: r.tip });
      const j = await waitForJob(r.jobId, { intervalMs: 1500, deadlineMs: 240_000 });
      if (j.status !== 'SUCCEEDED') throw new Error(j.error || 'This change could not be made.');
      await qc.invalidateQueries();
      haptic.success(); toast.ok(kind === 'item' ? 'Product photo changed' : 'Studio photo changed');
      router.back();
    } catch (e) {
      if (e instanceof ApiError && e.status === 402) setLimit(e.message);
      else setError(e);
      qc.invalidateQueries({ queryKey: ['changes', kind, id] });
      haptic.warn();
    } finally { setBusy(false); }
  };

  const retake = () => {
    router.back();
    if (kind === 'photo') router.push({ pathname: '/capture', params: { kind: 'person' } });
    else router.push('/add');
  };

  return (
    <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: space.xl, paddingTop: 30, gap: space.l }}>
      <View style={{ flexDirection: 'row', gap: space.m, alignItems: 'center' }}>
        {assetId && (kind === 'photo'
          ? <PersonImage assetId={assetId} fit="cover" style={{ width: 64, height: 90, borderRadius: 12 }} />
          : <AuthImage assetId={assetId} fit="contain" bg={t.cardAlt} style={{ width: 64, height: 90, borderRadius: 12 }} />)}
        <View style={{ flex: 1, gap: 4 }}>
          <Display size={30}>Change this picture</Display>
          <Txt v="footnote" color={t.text2} testID="change-left">
            {left === undefined ? ' ' : left === 0 ? 'No changes left for this picture' : `${left} of ${info.data!.limit} changes left`}
          </Txt>
        </View>
      </View>

      {info.data?.tip && <Banner icon="lightbulb">{info.data.tip}</Banner>}

      {used ? (
        <Animated.View entering={FadeIn.duration(240)} style={{ gap: space.m, padding: space.l, borderRadius: radius.m, backgroundColor: t.cardAlt }}>
          <Txt v="headline" testID="change-used">{used}</Txt>
          <Btn icon="camera" title="Take a new photo" onPress={retake} testID="change-retake" />
        </Animated.View>
      ) : <>
        <Field placeholder="What should be different?" value={text} onChangeText={setText} maxLength={200} multiline
          editable={!busy} testID="change-input" style={{ minHeight: 88, textAlignVertical: 'top' }} />
        <Txt v="caption" color={t.text3}>{kind === 'photo' ? 'For example “make my hair tied back” or “stand straighter”.' : 'For example “make the background plain white” or “show the whole sleeve”.'} One change at a time.</Txt>
        <Err error={error} />
        <Btn icon="wand.and.stars" title="Make change" busy={busy} busyTitle="Changing…" disabled={n < 3 || !info.data} onPress={submit} testID="change-submit" />
        {busy && <Txt v="footnote" color={t.text2} style={{ textAlign: 'center' }}>Your home PC is making it. This can take a minute.</Txt>}
      </>}
    </KeyboardAwareScrollView>
  );
}
