import { useQueryClient } from '@tanstack/react-query';
import { ActionSheetIOS, Alert, Platform } from 'react-native';
import { ai } from '../../core/services';
import type { TryOnEntry } from '../../core/types';
import { haptic } from '../../ui/kit';
import { toast } from '../../ui/toast';

export const ACTIVE = ['tryons'] as const;
export const ARCHIVED = ['tryons', 'archived'] as const;

/**
 * Archive, unarchive and delete a try-on. The entry leaves its list at once; if the server refuses, the list is put
 * back and a toast says what happened.
 */
export function useManageTryOn() {
  const qc = useQueryClient();

  const run = async (e: TryOnEntry, from: readonly string[], call: () => Promise<unknown>, done: string, failed: string) => {
    await qc.cancelQueries({ queryKey: from, exact: true });
    const before = qc.getQueryData<TryOnEntry[]>(from);
    qc.setQueryData<TryOnEntry[]>(from, (l) => l?.filter((x) => x.id !== e.id));
    try {
      await call();
      haptic.success();
      toast.ok(done);
      return true;
    } catch {
      qc.setQueryData(from, before);
      toast.error(failed);
      return false;
    } finally {
      void qc.invalidateQueries({ queryKey: ACTIVE });
    }
  };

  const archive = (e: TryOnEntry) => run(e, ACTIVE, () => ai.archiveTryOn(e.id), 'Moved to Archived', 'Could not archive this try-on. Try again.');
  const unarchive = (e: TryOnEntry) => run(e, ARCHIVED, () => ai.unarchiveTryOn(e.id), 'Back in your history', 'Could not restore this try-on. Try again.');
  const remove = (e: TryOnEntry, onDone?: () => void) => Alert.alert('Delete this try-on for good?', 'The picture is removed permanently. Your photo and your pieces stay.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => {
      if (await run(e, e.archivedAt ? ARCHIVED : ACTIVE, () => ai.removeTryOn(e.id), 'Try-on deleted', 'Could not delete this try-on. Try again.')) onDone?.();
    } },
  ]);

  /** The long-press menu: Archive (or Unarchive), Delete permanently, Cancel. */
  const menu = (e: TryOnEntry) => {
    if (e.status === 'PENDING') { toast.error('Still dressing you. Try again when it’s done.'); return; }
    haptic.select();
    const first = e.archivedAt ? 'Unarchive' : 'Archive';
    const pick = (i: number) => { if (i === 0) void (e.archivedAt ? unarchive(e) : archive(e)); else if (i === 1) remove(e); };
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions({ options: [first, 'Delete permanently', 'Cancel'], destructiveButtonIndex: 1, cancelButtonIndex: 2 }, pick);
    } else {
      Alert.alert('This try-on', undefined, [
        { text: first, onPress: () => pick(0) },
        { text: 'Delete permanently', style: 'destructive', onPress: () => pick(1) },
        { text: 'Cancel', style: 'cancel' },
      ]);
    }
  };

  return { archive, unarchive, remove, menu };
}
