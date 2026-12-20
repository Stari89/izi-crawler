import * as React from 'react';
import { StyleSheet, View } from 'react-native';

import { Defs, LinearGradient, Polyline, Stop, Svg } from 'react-native-svg';

import { Text } from '@/components/ui/text';
import { hiddenFromScreenReaders } from '@/theme/platform';
import { withAlpha } from '@/theme/color';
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
const PIN_SIZE = 26;
const LINES: [number, number][][] = [
  [
    [8, 80],
    [28, 55],
    [45, 62],
    [70, 30],
    [92, 24],
  ],
  [
    [10, 25],
    [35, 40],
    [55, 70],
    [90, 78],
  ],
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
      {...hiddenFromScreenReaders}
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
    </Svg>
  );
}

function RoutePins({ pins }: { pins: number }) {
  const points = PIN_POINTS.slice(0, Math.min(pins, PIN_POINTS.length));
  return (
    <>
      {points.map(([x, y], i) => (
        <View
          key={i}
          testID={`map-pin-${i + 1}`}
          style={{
            position: 'absolute',
            left: `${x}%`,
            top: `${y}%`,
            width: PIN_SIZE,
            height: PIN_SIZE,
            marginLeft: -PIN_SIZE / 2,
            marginTop: -PIN_SIZE / 2,
            borderRadius: PIN_SIZE / 2,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.cardRaised,
            borderWidth: 1,
            borderColor: colors.border,
          }}
        >
          <Text
            style={{ fontFamily: fonts.bodyBold, fontSize: 11.5, color: colors.mutedForeground }}
          >
            {String(i + 1)}
          </Text>
        </View>
      ))}
    </>
  );
}

const SOS_PIN_SIZE = 30;

// The sender's pin: a red disc with the initial and two halos, drawn as views like the route pins.
function SosPin({ initial }: { initial: string }) {
  const ring = (out: number, alpha: number) => ({
    position: 'absolute' as const,
    left: -out,
    top: -out,
    width: SOS_PIN_SIZE + out * 2,
    height: SOS_PIN_SIZE + out * 2,
    borderRadius: SOS_PIN_SIZE / 2 + out,
    backgroundColor: withAlpha(colors.sos, alpha),
  });
  return (
    <View
      testID="map-sos-pin"
      style={{
        position: 'absolute',
        left: '46%',
        top: '42%',
        width: SOS_PIN_SIZE,
        height: SOS_PIN_SIZE,
        marginLeft: -SOS_PIN_SIZE / 2,
        marginTop: -SOS_PIN_SIZE / 2,
      }}
    >
      <View style={ring(18, 0.1)} />
      <View style={ring(8, 0.22)} />
      <View
        style={{
          width: SOS_PIN_SIZE,
          height: SOS_PIN_SIZE,
          borderRadius: SOS_PIN_SIZE / 2,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.sos,
          borderWidth: 2,
          borderColor: colors.white,
        }}
      >
        <Text style={{ fontFamily: fonts.bodyBold, fontSize: 12, color: colors.white }}>
          {initial}
        </Text>
      </View>
    </View>
  );
}

export function MapPlaceholder({
  label,
  fill = false,
  marker,
  height,
  routePins,
  routeLines = false,
  sosPin,
}: {
  label: string;
  fill?: boolean;
  marker?: React.ReactNode;
  height?: number;
  routePins?: number;
  routeLines?: boolean;
  // The initial of the person whose SOS is open: draws their red pin.
  sosPin?: string;
}) {
  if (routePins !== undefined || routeLines) {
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
        <RoutePins pins={routePins ?? 0} />
      </View>
    );
  }
  if (sosPin) {
    return (
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={label}
        style={[styles.box, styles.pinned, fill ? styles.fill : { height: height ?? 160 }]}
      >
        <SosPin initial={sosPin} />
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
