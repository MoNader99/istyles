/**
 * The mannequin's body: a handful of sliders (0..1, 0.5 = as the base body) on a feminine or masculine base. Weight and
 * muscle reshape the whole body (MakeHuman's macro shapes); the others are local changes on top. The viewer turns each
 * slider into a pair of morph targets: below 0.5 the "-" target, above it the "+" target.
 */

import { CALIBRATION } from './calibration';

export type Base = 'feminine' | 'masculine';
export type Tone = 'porcelain' | 'sand' | 'stone' | 'cocoa' | 'graphite';
export const SHAPE_KEYS = ['height', 'weight', 'muscle', 'shoulders', 'bust', 'waist', 'belly', 'hips', 'butt', 'thighs', 'calves', 'arms', 'legs'] as const;
export type ShapeKey = (typeof SHAPE_KEYS)[number];
export type Shape = { base: Base; tone: Tone } & Record<ShapeKey, number>;

/** Mannequin finishes, from ivory to graphite. sRGB hex. */
export const TONES: Record<Tone, { label: string; hex: string }> = {
  porcelain: { label: 'Porcelain', hex: '#E4DDD2' },
  sand: { label: 'Sand', hex: '#CDB79C' },
  stone: { label: 'Stone', hex: '#A39486' },
  cocoa: { label: 'Cocoa', hex: '#6E4E3D' },
  graphite: { label: 'Graphite', hex: '#3C3A38' },
};
export const TONE_KEYS = Object.keys(TONES) as Tone[];

/** Slider labels: the bust slider reads "Chest" on the masculine base. */
export function shapeLabel(k: ShapeKey, base: Base) {
  const L: Record<ShapeKey, string> = {
    height: 'Height', weight: 'Weight', muscle: 'Muscle', shoulders: 'Shoulders', bust: base === 'masculine' ? 'Chest' : 'Bust', waist: 'Waist', belly: 'Belly',
    hips: 'Hips', butt: 'Butt', thighs: 'Thighs', calves: 'Calves', arms: 'Arms', legs: 'Leg length',
  };
  return L[k];
}

type Values = Record<ShapeKey, number>;
/** A preset: only what differs from the base body (every other slider 0.5). */
const v = (o: Partial<Values>): Values => ({ ...Object.fromEntries(SHAPE_KEYS.map((k) => [k, 0.5])) as Values, ...o });

export type Preset = { id: string; label: string; base: Base; values: Values };
/** Body types to start from, like a character creator; every slider stays editable after. */
export const PRESETS: Preset[] = [
  { id: 'f-average', label: 'Average', base: 'feminine', values: v({ height: 0.44 }) },
  { id: 'f-slim', label: 'Slim', base: 'feminine', values: v({ height: 0.46, weight: 0.28, muscle: 0.42, bust: 0.42, hips: 0.45, butt: 0.45, thighs: 0.42, legs: 0.55 }) },
  { id: 'f-hourglass', label: 'Hourglass', base: 'feminine', values: v({ height: 0.44, bust: 0.72, waist: 0.3, hips: 0.7, butt: 0.66, shoulders: 0.52 }) },
  { id: 'f-pear', label: 'Pear', base: 'feminine', values: v({ height: 0.42, weight: 0.55, shoulders: 0.38, bust: 0.42, hips: 0.82, butt: 0.72, thighs: 0.72, calves: 0.56, legs: 0.46 }) },
  { id: 'f-athletic', label: 'Athletic', base: 'feminine', values: v({ height: 0.5, weight: 0.45, muscle: 0.82, shoulders: 0.62, waist: 0.42, belly: 0.3, butt: 0.62, thighs: 0.58, calves: 0.6, legs: 0.54 }) },
  { id: 'f-curvy', label: 'Curvy', base: 'feminine', values: v({ height: 0.42, weight: 0.66, bust: 0.78, hips: 0.76, butt: 0.74, thighs: 0.66, legs: 0.46 }) },
  { id: 'f-plus', label: 'Plus', base: 'feminine', values: v({ height: 0.42, weight: 0.9, muscle: 0.4, bust: 0.7, belly: 0.66, hips: 0.66, thighs: 0.62, arms: 0.62, legs: 0.44 }) },
  { id: 'm-slim', label: 'Slim', base: 'masculine', values: v({ height: 0.62, weight: 0.26, muscle: 0.42, shoulders: 0.42, legs: 0.55 }) },
  { id: 'm-athletic', label: 'Athletic', base: 'masculine', values: v({ height: 0.64, muscle: 0.85, shoulders: 0.68, waist: 0.4, belly: 0.3 }) },
  { id: 'm-broad', label: 'Broad', base: 'masculine', values: v({ height: 0.66, weight: 0.66, muscle: 0.72, shoulders: 0.82, bust: 0.62, arms: 0.66, waist: 0.55, legs: 0.48 }) },
  { id: 'm-average', label: 'Average', base: 'masculine', values: v({ height: 0.6, muscle: 0.55 }) },
  { id: 'm-plus', label: 'Plus', base: 'masculine', values: v({ height: 0.6, weight: 0.9, muscle: 0.42, belly: 0.74, waist: 0.62, legs: 0.46 }) },
];

export const presetById = (id: string) => PRESETS.find((p) => p.id === id);
export const DEFAULT_SHAPE: Record<Base, Shape> = {
  feminine: { base: 'feminine', tone: 'stone', ...PRESETS.find((p) => p.id === 'f-average')!.values },
  masculine: { base: 'masculine', tone: 'stone', ...PRESETS.find((p) => p.id === 'm-average')!.values },
};

export const clamp01 = (x: number) => {
  'worklet';
  return x < 0 ? 0 : x > 1 ? 1 : x;
};

/** Measured heights (cm) of the built bodies at the height slider's ends and middle (see calibration.ts). */
const HEIGHTS: Record<Base, [number, number, number]> = {
  feminine: [CALIBRATION.feminine['height-'].height * 100, CALIBRATION.feminine['0'].height * 100, CALIBRATION.feminine['height+'].height * 100],
  masculine: [CALIBRATION.masculine['height-'].height * 100, CALIBRATION.masculine['0'].height * 100, CALIBRATION.masculine['height+'].height * 100],
};
/** Height in centimetres for a height slider value. */
export const heightCm = (s: number, base: Base = 'feminine') => {
  'worklet';
  const [lo, mid, hi] = HEIGHTS[base];
  const x = clamp01(s);
  return Math.round(x < 0.5 ? lo + (mid - lo) * x * 2 : mid + (hi - mid) * (x - 0.5) * 2);
};
/** The height slider value for a height in centimetres. */
export const heightSlider = (cm: number, base: Base = 'feminine') => {
  const [lo, mid, hi] = HEIGHTS[base];
  return clamp01(cm < mid ? ((cm - lo) / (mid - lo)) * 0.5 : 0.5 + ((cm - mid) / (hi - mid)) * 0.5);
};

/** A valid shape from anything (stored JSON, an old version): unknown keys dropped, values clamped, defaults filled. */
export function normalizeShape(x: unknown): Shape {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  const base: Base = o.base === 'masculine' ? 'masculine' : 'feminine';
  const tone = (TONE_KEYS as string[]).includes(o.tone as string) ? (o.tone as Tone) : DEFAULT_SHAPE[base].tone;
  const s = { ...DEFAULT_SHAPE[base], base, tone };
  for (const k of SHAPE_KEYS) if (typeof o[k] === 'number' && Number.isFinite(o[k])) s[k] = clamp01(o[k] as number);
  return s;
}

/** The closest sliders for real measurements (cm), so the mannequin can start from the user's own numbers. */
export function shapeFromMeasurements(base: Base, m: { heightCm?: number; chestCm?: number; waistCm?: number; hipsCm?: number; shoulderCm?: number; inseamCm?: number }): Shape {
  const s: Shape = { ...DEFAULT_SHAPE[base] };
  const H = m.heightCm ?? heightCm(s.height, base);
  if (m.heightCm) s.height = heightSlider(m.heightCm, base);
  const f = base === 'feminine';
  // average circumference / height ratios and each slider's range (rough until the build's calibration replaces them)
  const ratio = (cm: number | undefined, avg: number, lo: number, hi: number, k: ShapeKey) => {
    if (!cm) return;
    s[k] = clamp01(((cm / H) / avg - lo) / (hi - lo));
  };
  ratio(m.waistCm, f ? 0.42 : 0.47, 0.8, 1.45, 'waist');
  ratio(m.hipsCm, f ? 0.57 : 0.55, 0.84, 1.24, 'hips');
  ratio(m.chestCm, f ? 0.54 : 0.56, 0.86, 1.22, 'bust');
  ratio(m.shoulderCm, f ? 0.215 : 0.232, 0.88, 1.14, 'shoulders');
  if (m.inseamCm) s.legs = clamp01(0.5 + ((m.inseamCm / H) - 0.45) / 0.06);
  return s;
}
