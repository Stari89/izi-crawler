import { Circle, Defs, LinearGradient, Path, Stop, Svg } from 'react-native-svg';
import * as React from 'react';

import { colors, sunset } from '@/theme/tokens';

// A filled map pin in the sunset gradient with a white dot.
export function MapPinMarker({ size = 34 }: { size?: number }) {
  const id = `pin-gradient-${React.useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <Svg
      width={size}
      height={(size * 30) / 24}
      viewBox="0 0 24 30"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Defs>
        <LinearGradient id={id} gradientUnits="userSpaceOnUse" x1="2" y1="2" x2="22" y2="29">
          {sunset.colors.map((color, i) => (
            <Stop key={color} offset={sunset.locations[i]} stopColor={color} />
          ))}
        </LinearGradient>
      </Defs>
      <Path
        d="M12 29s10-9.5 10-17A10 10 0 0 0 2 12c0 7.5 10 17 10 17z"
        fill={`url(#${id})`}
        stroke={colors.white}
        strokeOpacity={0.4}
      />
      <Circle cx="12" cy="12" r="3.6" fill={colors.white} />
    </Svg>
  );
}
