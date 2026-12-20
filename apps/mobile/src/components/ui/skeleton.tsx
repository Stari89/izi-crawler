import { cn } from '@/lib/utils';
import { useNativeDriver } from '@/theme/platform';
import { withAlpha } from '@/theme/color';
import { anglePoints } from '@/theme/gradient';
import { colors } from '@/theme/tokens';
import { LinearGradient } from 'expo-linear-gradient';
import * as React from 'react';
import { AccessibilityInfo, Animated, Easing, View } from 'react-native';

function useReduceMotion(): boolean {
  const [reduce, setReduce] = React.useState(false);
  React.useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (active) setReduce(enabled);
    });
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => {
      active = false;
      sub.remove();
    };
  }, []);
  return reduce;
}

type Shape = 'line' | 'title' | 'button' | 'circle' | 'pill';

const SHAPES: Record<Exclude<Shape, 'circle'>, { height: number; radius: number }> = {
  line: { height: 11, radius: 6 },
  title: { height: 20, radius: 7 },
  button: { height: 46, radius: 14 },
  pill: { height: 24, radius: 999 },
};

const BAND = [
  'transparent',
  withAlpha(colors.orange, 0.1),
  withAlpha(colors.pink, 0.12),
  withAlpha(colors.violet, 0.1),
  'transparent',
];

function Shimmer({ width, height }: { width: number; height: number }) {
  const [progress] = React.useState(() => new Animated.Value(0));
  React.useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: 1600,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [progress]);
  const translateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [-width, width],
  });
  const { start, end } = anglePoints(100, width, height);
  return (
    <Animated.View
      testID="skeleton-shimmer"
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        width,
        transform: [{ translateX }],
      }}
    >
      <LinearGradient
        colors={BAND as unknown as [string, string, ...string[]]}
        start={start}
        end={end}
        style={{ flex: 1 }}
      />
    </Animated.View>
  );
}

function Skeleton({
  shape = 'line',
  width,
  height,
  className,
  testID,
}: {
  shape?: Shape;
  width?: number | `${number}%`;
  height?: number;
  className?: string;
  testID?: string;
}) {
  const reduceMotion = useReduceMotion();
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  let h: number;
  let radius: number;
  if (shape === 'circle') {
    const side = typeof width === 'number' ? width : (height ?? 40);
    h = height ?? side;
    radius = side / 2;
  } else {
    h = height ?? SHAPES[shape].height;
    radius = SHAPES[shape].radius;
  }
  const w = shape === 'circle' ? (typeof width === 'number' ? width : h) : (width ?? '100%');
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel="Loading"
      className={cn('bg-skeleton overflow-hidden', className)}
      style={{
        width: w,
        height: h,
        borderRadius: radius,
        backgroundColor: colors.skeleton,
        overflow: 'hidden',
      }}
      onLayout={(e) => setSize(e.nativeEvent.layout)}
    >
      {reduceMotion ? null : <Shimmer width={size.width} height={size.height} />}
    </View>
  );
}

export { Skeleton, useReduceMotion };
