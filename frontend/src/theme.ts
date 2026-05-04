export const colors = {
  bg: '#0A0A0A',
  surface: '#141414',
  surfaceElevated: '#1A1A1A',
  glass: 'rgba(20, 20, 20, 0.7)',
  gold: '#D4AF37',
  goldDark: '#AA8C2C',
  goldGlow: 'rgba(212, 175, 55, 0.35)',
  borderSubtle: 'rgba(212, 175, 55, 0.2)',
  textMain: '#FFFFFF',
  textMuted: '#A3A3A3',
  textDim: '#5C5C5C',
  danger: '#FF3B30',
  success: '#34C759',
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
};

export const radii = {
  sm: 8,
  md: 12,
  card: 16,
  pill: 9999,
};

export const fonts = {
  h1: { fontFamily: 'PlayfairDisplay_700Bold', fontSize: 36, lineHeight: 44 },
  h2: { fontFamily: 'PlayfairDisplay_700Bold', fontSize: 28, lineHeight: 36 },
  h3: { fontFamily: 'PlayfairDisplay_600SemiBold', fontSize: 22, lineHeight: 30 },
  body: { fontFamily: 'Manrope_400Regular', fontSize: 16, lineHeight: 24 },
  bodyMed: { fontFamily: 'Manrope_500Medium', fontSize: 16, lineHeight: 24 },
  bodyBold: { fontFamily: 'Manrope_700Bold', fontSize: 16, lineHeight: 24 },
  small: { fontFamily: 'Manrope_500Medium', fontSize: 13, lineHeight: 18 },
  label: {
    fontFamily: 'Manrope_600SemiBold',
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 2,
    textTransform: 'uppercase' as const,
  },
};
