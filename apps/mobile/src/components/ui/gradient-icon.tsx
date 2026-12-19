import { sunset } from '@/theme/tokens';
import type { LucideIcon } from 'lucide-react-native';
import * as React from 'react';
import { Defs, LinearGradient, Stop } from 'react-native-svg';

// The gradient's line across the 24 px icon box.
const GRADIENT = { x1: '2', y1: '4', x2: '22', y2: '20' };

// Draws a Lucide icon with the sunset gradient as its stroke: the icon is a react-native-svg
// component, so a gradient defined as its child can be used as the stroke paint.
function GradientIcon({
  icon: Icon,
  size = 18,
  strokeWidth,
}: {
  icon: LucideIcon;
  size?: number;
  strokeWidth?: number;
}) {
  const id = `icon-gradient-${React.useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <Icon size={size} strokeWidth={strokeWidth} color={`url(#${id})`}>
      <Defs>
        <LinearGradient id={id} gradientUnits="userSpaceOnUse" {...GRADIENT}>
          {sunset.colors.map((color, i) => (
            <Stop key={color} offset={sunset.locations[i]} stopColor={color} />
          ))}
        </LinearGradient>
      </Defs>
    </Icon>
  );
}

export { GradientIcon };
