// Dark-only palette. Keep in step with the @theme block in global.css
// (tokens.test.ts checks every colour).
export type ColorToken =
  | 'background'
  | 'card'
  | 'cardRaised'
  | 'border'
  | 'foreground'
  | 'mutedForeground'
  | 'orange'
  | 'pink'
  | 'violet'
  | 'sos'
  | 'sosStart'
  | 'sosEnd'
  | 'skeleton'
  | 'ownBubble'
  | 'tabBar'
  | 'white';

export const colors: Record<ColorToken, string> = {
  background: '#0C0714',
  card: '#160E24',
  cardRaised: '#1E1430',
  border: 'rgba(255, 255, 255, 0.09)',
  foreground: '#FBF1FF',
  mutedForeground: '#A99BB8',
  orange: '#FF8A4C',
  pink: '#FF4FA3',
  violet: '#9B5CFF',
  sos: '#E5173F',
  sosStart: '#FF4A3D',
  sosEnd: '#C2125C',
  skeleton: '#221833',
  ownBubble: '#2A1530',
  tabBar: '#0F0919',
  white: '#FFFFFF',
};

export const fonts = {
  display: 'Unbounded_700Bold',
  displayMedium: 'Unbounded_500Medium',
  body: 'Inter_400Regular',
  bodyMedium: 'Inter_500Medium',
  bodySemibold: 'Inter_600SemiBold',
  bodyBold: 'Inter_700Bold',
  label: 'JetBrainsMono_500Medium',
} as const;

export const sunset = {
  colors: [colors.orange, colors.pink, colors.violet],
  locations: [0, 0.5, 1],
  angle: 120,
} as const;

export const sosGradient = {
  colors: [colors.sosStart, colors.sos, colors.sosEnd],
  locations: [0, 0.55, 1],
  angle: 120,
} as const;
