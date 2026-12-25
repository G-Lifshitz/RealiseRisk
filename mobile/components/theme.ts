import { StyleSheet, useWindowDimensions } from 'react-native';

export const COLORS = {
  table: '#0a0908',
  paper: '#1b1814',
  lit: '#2b251e',
  ink: '#f0ece4',
  soft: '#aaa297',
  unread: '#8f877b',
  rule: '#3a342d',
  edge: '#7a7061',
  amber: '#e8a020',
  high: '#ee6256',
  medium: '#e8a020',
  low: '#52bd84',
  unknown: '#c9c1b4',
  pressure: '#e8a020',
  ai: '#b9b0a3',
};
export const colorOf = (type: string) => COLORS[type as keyof typeof COLORS] ?? COLORS.unknown;

export const FONTS = {
  text: 'Literata_400Regular',
  title: 'Literata_500Medium',
  headline: 'Literata_600SemiBold',
  ui: 'AlegreyaSans_400Regular',
  uiMedium: 'AlegreyaSans_500Medium',
  uiBold: 'AlegreyaSans_700Bold',
};

export const PAD = 20;

/** Size and line height of the checked text. Marks are drawn for exact lines, so the system's text size is applied here. */
export function useTextSize() {
  const scale = Math.min(useWindowDimensions().fontScale || 1, 1.8);
  return { fontSize: 18 * scale, lineHeight: Math.round(34 * scale) };
}

export const type = StyleSheet.create({
  body: { fontFamily: FONTS.ui, fontSize: 16, lineHeight: 23, color: COLORS.ink },
  soft: { fontFamily: FONTS.ui, fontSize: 16, lineHeight: 23, color: COLORS.soft },
  bold: { fontFamily: FONTS.uiBold, fontSize: 16, lineHeight: 23, color: COLORS.ink },
  title: { fontFamily: FONTS.title, fontSize: 19, lineHeight: 26, color: COLORS.ink },
});
