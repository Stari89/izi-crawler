import * as React from 'react';
import { Text, type TextProps, type TextStyle } from 'react-native';
import { sunset } from '@/theme/tokens';

// The browser version of gradient-text.tsx (the masked view has no web version): the sunset gradient
// is the text's own background, clipped to the letters. `angle` is the CSS angle (0 = up, 90 =
// right), the same one anglePoints() in theme/gradient.ts takes on native, so it goes in unchanged.
const stops = sunset.colors.map((c, i) => `${c} ${sunset.locations[i] * 100}%`).join(', ');

// react-native's TextStyle does not list these web-only keys; react-native-web passes them to CSS.
const gradientFill = {
  backgroundImage: `linear-gradient(${sunset.angle}deg, ${stops})`,
  backgroundClip: 'text',
  WebkitBackgroundClip: 'text',
  color: 'transparent',
} as unknown as TextStyle;

// Text filled with the sunset gradient. One element, so exactly one readable text; with
// accessible={false} it is hidden from screen readers, as on native.
function GradientText({
  children,
  style,
  accessible = true,
  ...props
}: TextProps & { children: string }) {
  return (
    <Text {...props} aria-hidden={accessible ? undefined : true} style={[style, gradientFill]}>
      {children}
    </Text>
  );
}

export { GradientText };
