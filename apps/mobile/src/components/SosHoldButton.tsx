import * as React from 'react';
import { Animated, Pressable, View } from 'react-native';
import { Circle, Svg } from 'react-native-svg';

import { SosFill } from '@/components/ui/sunset';
import { Text } from '@/components/ui/text';
import { withAlpha } from '@/theme/color';
import { isWeb } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';

const SIZE = 196;
const OUTSET = 14;
const BOX = SIZE + OUTSET * 2;
const STROKE = 6;
const RADIUS = BOX / 2 - STROKE / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const HOLD_MS = 2000;

// Web only: Animated passes `collapsable`, which the browser reports as a bad attribute on the circle.
const WebCircle = (props: React.ComponentProps<typeof Circle>) => {
  const rest: Record<string, unknown> = { ...props };
  delete rest.collapsable;
  return <Circle {...(rest as React.ComponentProps<typeof Circle>)} />;
};
const AnimatedCircle = Animated.createAnimatedComponent(isWeb ? WebCircle : Circle);

// The round alarm button: hold it for 2 seconds. A white ring runs round it while held and
// empties at once when the finger lifts early.
export function SosHoldButton({ onSend }: { onSend: () => void }) {
  const [holding, setHolding] = React.useState(false);
  const [progress] = React.useState(() => new Animated.Value(0));

  const start = () => {
    setHolding(true);
    progress.setValue(0);
    Animated.timing(progress, { toValue: 1, duration: HOLD_MS, useNativeDriver: false }).start();
  };
  const stop = () => {
    setHolding(false);
    progress.stopAnimation();
    progress.setValue(0);
  };

  React.useEffect(() => () => progress.stopAnimation(), [progress]);

  const offset = progress.interpolate({ inputRange: [0, 1], outputRange: [CIRCUMFERENCE, 0] });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Hold to send SOS"
      accessibilityHint="Double-tap and hold for 2 seconds"
      delayLongPress={HOLD_MS}
      onPressIn={start}
      onPressOut={stop}
      onLongPress={onSend}
      style={{
        width: SIZE,
        height: SIZE,
        borderRadius: SIZE / 2,
        alignSelf: 'center',
        boxShadow: `0 0 44px ${withAlpha(colors.sos, 0.45)}`,
      }}
    >
      <SosFill
        style={{
          width: SIZE,
          height: SIZE,
          borderRadius: SIZE / 2,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ fontFamily: fonts.display, fontSize: 34, color: colors.white }}>SOS</Text>
        <Text
          style={{
            marginTop: 4,
            fontFamily: fonts.bodySemibold,
            fontSize: 12.5,
            color: colors.white,
          }}
        >
          {holding ? 'Keep holding…' : 'Hold to send SOS'}
        </Text>
      </SosFill>
      <View
        pointerEvents="none"
        testID="sos-hold-ring"
        style={{ position: 'absolute', left: -OUTSET, top: -OUTSET, width: BOX, height: BOX }}
      >
        <Svg width={BOX} height={BOX} viewBox={`0 0 ${BOX} ${BOX}`}>
          <Circle
            cx={BOX / 2}
            cy={BOX / 2}
            r={RADIUS}
            fill="none"
            stroke={withAlpha(colors.sos, 0.28)}
            strokeWidth={STROKE}
          />
          <AnimatedCircle
            cx={BOX / 2}
            cy={BOX / 2}
            r={RADIUS}
            fill="none"
            stroke={colors.white}
            strokeWidth={STROKE}
            strokeLinecap="round"
            strokeOpacity={holding ? 1 : 0}
            strokeDasharray={`${CIRCUMFERENCE} ${CIRCUMFERENCE}`}
            strokeDashoffset={offset}
            transform={`rotate(-90 ${BOX / 2} ${BOX / 2})`}
          />
        </Svg>
      </View>
    </Pressable>
  );
}
