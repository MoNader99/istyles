import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { PRESETS, TONES, heightCm, type Base, type ShapeKey, type Tone } from '@istyles/mannequin';
import type { MannequinShape } from '../core/services';
import { MannequinView } from '../features/mannequin/mannequin-view';
import { startShape, useMannequinShape } from '../features/mannequin/use-mannequin';
import { Chip, ChipRow, Err, Screen, Segmented, SheetHeader, Txt, capWidth, gutterFor, useMeasuredWidth } from '../ui/kit';
import { Slider } from '../ui/slider';
import { space, useTheme } from '../ui/theme';

const GROUPS: { title: string; keys: ShapeKey[] }[] = [
  { title: 'Size', keys: ['height', 'weight', 'muscle'] },
  { title: 'Upper body', keys: ['shoulders', 'bust', 'arms', 'waist', 'belly'] },
  { title: 'Lower body', keys: ['hips', 'butt', 'thighs', 'calves', 'legs'] },
];
const START = startShape('feminine');
const LABEL: Record<ShapeKey, string> = {
  height: 'Height', weight: 'Weight', muscle: 'Muscle', shoulders: 'Shoulders', bust: 'Bust', arms: 'Arms', waist: 'Waist',
  belly: 'Belly', hips: 'Hips', butt: 'Butt', thighs: 'Thighs', calves: 'Calves', legs: 'Leg length',
};

/**
 * Your mannequin, like a character creator: a body to start from, then every part on a slider. It changes as you
 * slide and is saved a moment after you let go. Faceless by design; only you see it.
 */
export default function MannequinEditor() {
  const t = useTheme();
  const m = useMeasuredWidth();
  const { shape: saved, save, saveError } = useMannequinShape();
  const [edit, setEdit] = useState<MannequinShape | null>(null); // null until a change: the saved body shows as it loads
  const shape = edit ?? saved ?? START;
  const set = (patch: Partial<MannequinShape>) => setEdit((e) => ({ ...(e ?? saved ?? START), ...patch }));

  // Saved a moment after the last change, and when leaving within that moment.
  const unsaved = useRef<MannequinShape | null>(null);
  useEffect(() => {
    if (!edit) return;
    unsaved.current = edit;
    const id = setTimeout(() => { unsaved.current = null; save(edit); }, 350);
    return () => clearTimeout(id);
  }, [edit, save]);
  useEffect(() => () => { if (unsaved.current) save(unsaved.current); }, [save]);

  const slide = (k: ShapeKey) => (v: number) => set({ [k]: v, preset: undefined });
  const pickBase = (base: Base) => { if (base !== shape.base) set({ ...startShape(base), tone: shape.tone }); };

  const g = gutterFor(m.full);
  const cw = capWidth(m.full, 720) - g * 2;
  const stageH = Math.min(460, Math.max(300, cw * 1.02));

  return (
    <Screen onLayout={m.onLayout} maxWidth={720} style={{ gap: space.xl }}>
      <SheetHeader title="Your mannequin" onClose={() => router.back()} />
      <MannequinView testID="mannequin-editor-stage" shape={shape} pose="relaxed" pieces={[]} style={{ width: cw, height: stageH, borderRadius: 28, borderCurve: 'continuous' }} />
      <View style={{ gap: space.l }}>
        <Segmented testID="mannequin-base" value={shape.base} onChange={pickBase} options={[{ value: 'feminine', label: 'Feminine' }, { value: 'masculine', label: 'Masculine' }]} />
        <ChipRow inset={false}>
          {PRESETS.filter((p) => p.base === shape.base).map((p) => (
            <Chip key={p.id} label={p.label} on={shape.preset === p.id} testID={`mannequin-preset-${p.id}`} onPress={() => set({ ...p.values, preset: p.id })} />
          ))}
        </ChipRow>
        <ChipRow inset={false}>
          {(Object.keys(TONES) as Tone[]).map((k) => (
            <Chip key={k} label={TONES[k].label} swatch={TONES[k].hex} on={shape.tone === k} testID={`mannequin-tone-${k}`} onPress={() => set({ tone: k })} />
          ))}
        </ChipRow>
      </View>
      {GROUPS.map((grp) => (
        <View key={grp.title} style={{ gap: space.s }}>
          <Txt v="footnote" color={t.text3}>{grp.title}</Txt>
          {grp.keys.map((k) => (
            <Slider key={k} testID={`mannequin-${k}`} label={k === 'bust' && shape.base === 'masculine' ? 'Chest' : LABEL[k]} value={shape[k]}
              readout={k === 'height' ? `${Math.round(heightCm(shape.height, shape.base))} cm` : undefined}
              onChange={slide(k)} />
          ))}
        </View>
      ))}
      <Err error={saveError} />
    </Screen>
  );
}
