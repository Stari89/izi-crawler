import { LinearGradient } from 'expo-linear-gradient';
import * as React from 'react';
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { anglePoints } from '@/theme/gradient';
import { sosGradient, sunset } from '@/theme/tokens';

const CORNERS = [
  'borderRadius',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomLeftRadius',
  'borderBottomRightRadius',
] as const;

// iOS does not clip the gradient to a rounded, bordered parent, so the gradient gets the radius of
// the padding box itself: each radius minus the border width.
function innerRadius(style: StyleProp<ViewStyle>): ViewStyle {
  const flat = StyleSheet.flatten(style) ?? {};
  const border = typeof flat.borderWidth === 'number' ? flat.borderWidth : 0;
  const out: Record<string, number> = {};
  for (const key of CORNERS) {
    const value = flat[key];
    if (typeof value === 'number') out[key] = Math.max(0, value - border);
  }
  return out as ViewStyle;
}

type GradientSpec = typeof sunset | typeof sosGradient;
type FillProps = ViewProps & { className?: string };

function GradientFill({
  gradient,
  children,
  onLayout,
  style,
  ...props
}: FillProps & { gradient: GradientSpec }) {
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  const { start, end } = anglePoints(gradient.angle, size.width, size.height);
  const inner = innerRadius(style);

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    onLayout?.(e);
  };

  return (
    <View {...props} style={[styles.clip, style]} onLayout={handleLayout}>
      <LinearGradient
        colors={gradient.colors}
        locations={gradient.locations}
        start={start}
        end={end}
        style={[StyleSheet.absoluteFill, inner]}
      />
      {children}
    </View>
  );
}

function Sunset(props: FillProps) {
  return <GradientFill gradient={sunset} {...props} />;
}

function SosFill(props: FillProps) {
  return <GradientFill gradient={sosGradient} {...props} />;
}

const styles = StyleSheet.create({ clip: { overflow: 'hidden' } });

export { SosFill, Sunset };
