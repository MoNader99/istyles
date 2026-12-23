// I Styles design tokens: "editorial atelier". Founder's palette as the backdrop, near-black ink for actions,
// product boards in palette tints (product photos are multiplied onto them). Dark mode = warm charcoal, boards stay light.
import { Platform, StyleSheet, useColorScheme, useWindowDimensions } from 'react-native';

export const palette = {
  sage: '#818263', // savory sage
  sageDeep: '#6B6C4F', // sage darkened for text/buttons (WCAG AA 5.4:1 with white)
  avocado: '#C2C395', // avocado smoothie
  blush: '#DDBAAE', // blush beet
  peach: '#EFD7CF', // peach protein
  oat: '#DCD4C1', // oat latte
  honey: '#F6EAD4', // honey oatmilk
  coconut: '#FFFAF2', // coconut cream
};

export type Theme = typeof light;

/**
 * The one backdrop for every image of a person (body photos, try-on results, history). The renderer paints its
 * results on this same colour, so photos and results sit in their frames without a visible edge.
 */
export const STUDIO = '#ECE7DF';
/** Resting colour of loading placeholders: a shade of the backdrop, never grey. */
export const SKELETON = '#EFE8DC';

const light = {
  dark: false,
  bg: palette.coconut,
  bgGrouped: '#F7F0E5',
  card: '#FFFFFF',
  cardAlt: palette.honey,
  fill: 'rgba(129,130,99,0.12)',
  fillStrong: 'rgba(129,130,99,0.2)',
  separator: 'rgba(28,27,23,0.10)',
  text: '#1C1B17',
  text2: '#6F6A5B',
  text3: '#9A9483',
  tint: '#1C1B17',
  brand: palette.sage,
  onTint: '#FFFFFF',
  accent: palette.blush,
  accentText: '#9A6B5E',
  success: '#5E7F4E',
  danger: '#B3453A',
  warn: '#A8742A',
  tiles: [palette.honey, '#F3E3DC', '#ECE6D9', '#E9EAD9'],
  heroA: palette.peach,
  heroB: palette.honey,
  shadow: 'rgba(76,64,40,0.10)',
  statusBar: 'dark' as 'dark' | 'light',
};

const dark: Theme = {
  dark: true,
  bg: '#141311',
  bgGrouped: '#0F0E0C',
  card: '#1E1D1A',
  cardAlt: '#262420',
  fill: 'rgba(194,195,149,0.12)',
  fillStrong: 'rgba(194,195,149,0.2)',
  separator: 'rgba(243,237,226,0.10)',
  text: '#F3EDE2',
  text2: '#B5AE9E',
  text3: '#8C8677',
  tint: '#F3EDE2',
  brand: '#A9AA86',
  onTint: '#141311',
  accent: '#C9A397',
  accentText: '#DDBAAE',
  success: '#9DBB86',
  danger: '#F07A6E',
  warn: '#E2B266',
  tiles: ['#E9E0CF', '#E8D9D2', '#E2DCCF', '#DFE0CF'],
  heroA: '#2E2723',
  heroB: '#24221D',
  shadow: 'rgba(0,0,0,0.4)',
  statusBar: 'light',
};

/** Light only until dark mode is designed and verified (the dark tokens are kept for that work). */
export const DARK_MODE_ENABLED = false;
export function useTheme(): Theme {
  const scheme = useColorScheme();
  return DARK_MODE_ENABLED && scheme === 'dark' ? dark : light;
}

/** Tile colour picked from a stable id so an item keeps its colour everywhere. */
export function tileFor(t: Theme, id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return t.tiles[Math.abs(h) % t.tiles.length];
}

/** Plus Jakarta Sans (SIL OFL 1.1, bundled via @expo-google-fonts). One family per weight: custom fonts ignore fontWeight. */
export const FAMILY: Record<string, string> = { '300': 'PJS_300', '400': 'PJS_400', '500': 'PJS_500', '600': 'PJS_600', '700': 'PJS_700', '800': 'PJS_800', normal: 'PJS_400', bold: 'PJS_700' };
export const fonts = { display: 'PJS_700', text: 'PJS_400', medium: 'PJS_500', semibold: 'PJS_600', bold: 'PJS_700' };
/** Map a style's fontWeight to the matching bundled family. */
export function sans<S>(style: S): S {
  const flat = (StyleSheet.flatten(style as never) ?? {}) as Record<string, unknown>;
  const w = String(flat.fontWeight ?? '400');
  const { fontWeight: _w, ...rest } = flat;
  return { ...rest, fontFamily: (flat.fontFamily as string) ?? FAMILY[w] ?? FAMILY['400'] } as S;
}

// Apple HIG text styles (default Dynamic Type sizes).
export const type = {
  largeTitle: { fontSize: 34, lineHeight: 41, fontWeight: '700' as const, letterSpacing: 0.37 },
  title1: { fontSize: 28, lineHeight: 34, fontWeight: '700' as const, letterSpacing: -0.6 },
  title2: { fontSize: 22, lineHeight: 28, fontWeight: '700' as const, letterSpacing: -0.4 },
  title3: { fontSize: 19, lineHeight: 25, fontWeight: '600' as const, letterSpacing: -0.3 },
  headline: { fontSize: 16, lineHeight: 22, fontWeight: '600' as const, letterSpacing: -0.2 },
  body: { fontSize: 16, lineHeight: 23, fontWeight: '400' as const, letterSpacing: -0.1 },
  callout: { fontSize: 15, lineHeight: 21, fontWeight: '400' as const, letterSpacing: -0.1 },
  subhead: { fontSize: 14.5, lineHeight: 21, fontWeight: '400' as const, letterSpacing: -0.05 },
  footnote: { fontSize: 13, lineHeight: 18, fontWeight: '400' as const, letterSpacing: 0 },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '400' as const, letterSpacing: 0 },
};

export const radius = { s: 10, m: 14, l: 20, xl: 28 };
export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 20, xxl: 28 };

/** Size classes. tablet: iPad / Android tablet in any orientation. split: room for list + detail side by side. */
export function useLayout() {
  const { width, height } = useWindowDimensions();
  const tablet = Math.min(width, height) >= 600;
  return { width, height, tablet, split: tablet && width >= 1000, twoCol: width >= 700 };
}
