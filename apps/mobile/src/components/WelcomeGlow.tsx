import * as React from 'react';
import { AccessibilityInfo, Animated, Easing, View, useWindowDimensions } from 'react-native';
import Svg, { Defs, Ellipse, RadialGradient, Stop } from 'react-native-svg';

import { useNativeDriver } from '@/theme/platform';
import { colors } from '@/theme/tokens';

type Blob = {
  key: string;
  color: string;
  opacity: number;
  // Centre of the blob, as a fraction of the glow's width and height.
  x: number;
  y: number;
  // Drift (px) and scale at the far end of the loop; scale at the start.
  dx: number;
  dy: number;
  scaleFrom: number;
  scaleTo: number;
  // One way, in ms.
  duration: number;
};

const BLOBS: Blob[] = [
  {
    key: 'orange',
    color: colors.orange,
    opacity: 0.62,
    x: 0.2,
    y: 0.3,
    dx: 50,
    dy: 36,
    scaleFrom: 1,
    scaleTo: 1.18,
    duration: 7000,
  },
  {
    key: 'pink',
    color: colors.pink,
    opacity: 0.52,
    x: 0.6,
    y: 0.24,
    dx: -44,
    dy: 44,
    scaleFrom: 1,
    scaleTo: 1.15,
    duration: 9000,
  },
  {
    key: 'violet',
    color: colors.violet,
    opacity: 0.5,
    x: 0.84,
    y: 0.58,
    dx: -56,
    dy: -30,
    scaleFrom: 1.08,
    scaleTo: 0.9,
    duration: 11000,
  },
];

// The glow covers this share of the screen's height.
const HEIGHT_SHARE = 0.68;
// A blob's radius, as a share of the screen's width.
const RADIUS_SHARE = 0.6;

function GlowBlob({ blob, progress }: { blob: Blob; progress: Animated.Value }) {
  const { width, height } = useWindowDimensions();
  const radius = width * RADIUS_SHARE;
  const id = `welcome-glow-${blob.key}`;
  return (
    <Animated.View
      testID="welcome-glow-blob"
      style={{
        position: 'absolute',
        left: blob.x * width - radius,
        top: blob.y * height * HEIGHT_SHARE - radius,
        width: radius * 2,
        height: radius * 2,
        transform: [
          { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [0, blob.dx] }) },
          { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [0, blob.dy] }) },
          {
            scale: progress.interpolate({
              inputRange: [0, 1],
              outputRange: [blob.scaleFrom, blob.scaleTo],
            }),
          },
        ],
      }}
    >
      <Svg width="100%" height="100%" viewBox="0 0 100 100">
        <Defs>
          <RadialGradient id={id} cx="50" cy="50" rx="50" ry="50" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={blob.color} stopOpacity={blob.opacity} />
            <Stop offset="0.45" stopColor={blob.color} stopOpacity={blob.opacity * 0.4} />
            <Stop offset="1" stopColor={blob.color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Ellipse cx="50" cy="50" rx="50" ry="50" fill={`url(#${id})`} />
      </Svg>
    </Animated.View>
  );
}

// The sunset glow behind the Welcome screen: three soft blobs that drift slowly. Only
// transforms animate, so the loops run on the native thread.
function WelcomeGlow() {
  const [progress] = React.useState(() => BLOBS.map(() => new Animated.Value(0)));

  React.useEffect(() => {
    let active = true;
    let running: Animated.CompositeAnimation[] = [];

    const stopAll = () => {
      running.forEach((loop) => loop.stop());
      running = [];
      progress.forEach((value) => value.setValue(0));
    };
    const startAll = () => {
      if (!active || running.length > 0) return;
      running = BLOBS.map((blob, i) => {
        const step = (toValue: number) =>
          Animated.timing(progress[i], {
            toValue,
            duration: blob.duration,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver,
          });
        const loop = Animated.loop(Animated.sequence([step(1), step(0)]));
        loop.start();
        return loop;
      });
    };

    // The event wins over the pending promise: once it has fired, its value is the latest.
    let heardEvent = false;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((reduced) => {
        if (active && !heardEvent && !reduced) startAll();
      })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', (reduced) => {
      heardEvent = true;
      if (reduced) stopAll();
      else startAll();
    });

    return () => {
      active = false;
      subscription.remove();
      stopAll();
    };
  }, [progress]);

  return (
    <View
      testID="welcome-glow"
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: `${HEIGHT_SHARE * 100}%`,
        // Not clipped: the big blobs fade out past this area's bottom edge, and a clip there
        // would leave a visible line. The screen itself clips them at its sides; the glow
        // sits outside the ScrollView, so nothing scrolls sideways.
        overflow: 'visible',
      }}
    >
      {BLOBS.map((blob, i) => (
        <GlowBlob key={blob.key} blob={blob} progress={progress[i]} />
      ))}
    </View>
  );
}

export { BLOBS, WelcomeGlow };
