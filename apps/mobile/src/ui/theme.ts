// I Styles design tokens: "quiet luxury". Warm ivory surfaces, ink for actions, the olive of the app icon as the
// brand, champagne for anything premium. Product photos are multiplied onto soft neutral boards.
// Dark mode = warm charcoal; boards stay light (kept for later, not enabled yet).
import { StyleSheet, useColorScheme, useWindowDimensions } from 'react-native';

export const palette = {
  ivory: '#F8F5EF', // page
  porcelain: '#FFFFFF', // raised surfaces
  sand: '#EFE9E0', // wells, quiet fills
  stone: '#E4DDD2',
  ink: '#17160F', // text and primary actions
  olive: '#3D481E', // the brand (app icon, splash)
  oliveSoft: '#E5E7D8',
  champagne: '#B08A56', // premium
  champagneSoft: '#F4ECDF',
  cream: '#F3EBDD', // text on olive
  // kept for older references
  honey: '#F6EAD4',
  blush: '#E9D5CC',
  sage: '#818263',
  avocado: '#C2C395',
};

export type Theme = typeof light;

/**
 * The one backdrop for every image of a person (body photos, try-on results, history). The renderer paints its
 * results on this same colour, so photos and results sit in their frames without a visible edge.
 */
export const STUDIO = '#ECE7DF';
/** Resting colour of loading placeholders: a shade of the backdrop, never grey. */
export const SKELETON = '#EEE8DF';

const light = {
  dark: false,
  bg: palette.ivory,
  bgGrouped: '#F2EEE7',
  card: palette.porcelain,
  cardAlt: palette.sand,
  fill: 'rgba(23,22,15,0.05)',
  fillStrong: 'rgba(23,22,15,0.10)',
  separator: 'rgba(23,22,15,0.08)',
  text: palette.ink,
  text2: '#6B665B',
  text3: '#A39D90',
  tint: palette.ink,
  brand: palette.olive,
  brandSoft: palette.oliveSoft,
  onTint: '#FFFFFF',
  gold: palette.champagne,
  goldSoft: palette.champagneSoft,
  accent: palette.blush,
  accentText: '#9A6B5E',
  success: '#4F6B3A',
  danger: '#B3453A',
  warn: '#A8742A',
  tiles: ['#F1ECE4', '#EDE8DF', '#F0EAE5', '#ECE9DE'],
  heroA: '#EFE6D8',
  heroB: palette.sand,
  shadow: 'rgba(40,32,16,0.10)',
  statusBar: 'dark' as 'dark' | 'light',
};

const dark: Theme = {
  dark: true,
  bg: '#141311',
  bgGrouped: '#0F0E0C',
  card: '#1E1D1A',
  cardAlt: '#262420',
  fill: 'rgba(243,237,226,0.07)',
  fillStrong: 'rgba(243,237,226,0.14)',
  separator: 'rgba(243,237,226,0.10)',
  text: '#F3EDE2',
  text2: '#B5AE9E',
  text3: '#8C8677',
  tint: '#F3EDE2',
  brand: '#A9B07E',
  brandSoft: '#2A2E1E',
  onTint: '#141311',
  gold: '#D2AE78',
  goldSoft: '#2E271C',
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

/**
 * Type: Instrument Serif for display (titles, the look of the day) and Plus Jakarta Sans for everything you read or
 * tap. Both SIL OFL 1.1, bundled via @expo-google-fonts. One family per weight: custom fonts ignore fontWeight.
 */
export const FAMILY: Record<string, string> = { '300': 'PJS_300', '400': 'PJS_400', '500': 'PJS_500', '600': 'PJS_600', '700': 'PJS_700', '800': 'PJS_800', normal: 'PJS_400', bold: 'PJS_700' };
export const fonts = { display: 'IS_400', displayItalic: 'IS_400i', text: 'PJS_400', medium: 'PJS_500', semibold: 'PJS_600', bold: 'PJS_700' };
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
