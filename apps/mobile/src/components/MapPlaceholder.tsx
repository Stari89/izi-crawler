import * as React from 'react';
import { StyleSheet, View } from 'react-native';

import { Circle, Defs, LinearGradient, Polyline, Stop, Svg, Text as SvgText } from 'react-native-svg';

import { Text } from '@/components/ui/text';
import { colors, fonts, sunset } from '@/theme/tokens';

// Fixed pin positions on a 100 x 100 map, joined in order.
const PIN_POINTS: [number, number][] = [
  [14, 72],
  [30, 38],
  [47, 62],
  [62, 28],
  [78, 52],
  [88, 22],
];
const LINES: [number, number][][] = [
  [[8, 80], [28, 55], [45, 62], [70, 30], [92, 24]],
  [[10, 25], [35, 40], [55, 70], [90, 78]],
];

function RouteDrawing({ pins, lines }: { pins: number; lines: boolean }) {
  const id = `map-gradient-${React.useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const points = PIN_POINTS.slice(0, Math.min(pins, PIN_POINTS.length));
  const toString = (pts: [number, number][]) => pts.map(([x, y]) => `${x},${y}`).join(' ');
  return (
    <Svg
      width="100%"
      height="100%"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      style={StyleSheet.absoluteFill}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Defs>
        <LinearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="100" y2="100">
          {sunset.colors.map((color, i) => (
            <Stop key={color} offset={sunset.locations[i]} stopColor={color} />
          ))}
        </LinearGradient>
      </Defs>
      {lines
        ? LINES.map((line, i) => (
            <Polyline
              key={i}
              points={toString(line)}
              fill="none"
              stroke={`url(#${id})`}
              strokeWidth={1.6}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))
        : null}
      {points.length > 1 ? (
        <Polyline
          points={toString(points)}
          fill="none"
          stroke={`url(#${id})`}
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : null}
      {points.map(([x, y], i) => (
        <React.Fragment key={i}>
          <Circle cx={x} cy={y} r={4.2} fill={`url(#${id})`} />
          <SvgText
            x={x}
            y={y + 1.8}
            fontSize={5}
            fontFamily={fonts.bodyBold}
            fill={colors.white}
            textAnchor="middle"
          >
            {i + 1}
          </SvgText>
        </React.Fragment>
      ))}
    </Svg>
  );
}

export function MapPlaceholder({
  label,
  fill = false,
  marker,
  height,
  routePins,
  routeLines = false,
}: {
  label: string;
  fill?: boolean;
  marker?: React.ReactNode;
  height?: number;
  routePins?: number;
  routeLines?: boolean;
}) {
  if (routePins || routeLines) {
    return (
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={label}
        style={[
          styles.box,
          styles.pinned,
          styles.clip,
          fill ? styles.fill : { height: height ?? 160 },
        ]}
      >
        <RouteDrawing pins={routePins ?? 0} lines={routeLines} />
      </View>
    );
  }
  if (marker) {
    return (
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={label}
        style={[styles.box, styles.pinned, fill ? styles.fill : { height: height ?? 160 }]}
      >
        {marker}
      </View>
    );
  }
  return (
    <View style={[styles.box, styles.dashed, fill ? styles.fill : { height: height ?? 160 }]}>
      <Text variant="muted">{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dashed: { borderStyle: 'dashed' },
  pinned: { borderStyle: 'solid', borderRadius: 16 },
  clip: { overflow: 'hidden' },
  fill: { flex: 1, borderWidth: 0, borderRadius: 0 },
});
