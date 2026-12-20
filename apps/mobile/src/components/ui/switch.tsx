import { useNativeDriver, webAriaState, webKeyActivation } from '@/theme/platform';
import { withAlpha } from '@/theme/color';
import { colors } from '@/theme/tokens';
import * as React from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { Sunset } from './sunset';

const TRACK = { width: 46, height: 28, radius: 14 };
const THUMB = 22;
const INSET = 3;
const TRAVEL = TRACK.width - THUMB - INSET * 2;

type SwitchProps = {
  value: boolean;
  onValueChange: (next: boolean) => void;
  accessibilityLabel: string;
  accessibilityHint?: string;
  disabled?: boolean;
};

// Our own toggle, so it looks the same on Android and iOS.
function Switch({
  value,
  onValueChange,
  accessibilityLabel,
  accessibilityHint,
  disabled = false,
}: SwitchProps) {
  const [x] = React.useState(() => new Animated.Value(value ? TRAVEL : 0));
  React.useEffect(() => {
    Animated.timing(x, {
      toValue: value ? TRAVEL : 0,
      duration: 160,
      useNativeDriver,
    }).start();
  }, [value, x]);

  // One tree for both states, so the thumb never remounts and its slide is not interrupted.
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ checked: value, disabled }}
      {...webAriaState({ checked: value, disabled })}
      {...webKeyActivation('switch', disabled ? undefined : () => onValueChange(!value))}
      disabled={disabled}
      hitSlop={8}
      onPress={disabled ? undefined : () => onValueChange(!value)}
      style={{ opacity: disabled ? 0.4 : 1 }}
    >
      <View
        style={{
          width: TRACK.width,
          height: TRACK.height,
          borderRadius: TRACK.radius,
          overflow: 'hidden',
          backgroundColor: withAlpha(colors.foreground, 0.18),
        }}
      >
        {value ? <Sunset style={StyleSheet.absoluteFill} /> : null}
        <Animated.View
          testID="switch-thumb"
          style={{
            position: 'absolute',
            top: INSET,
            left: INSET,
            width: THUMB,
            height: THUMB,
            borderRadius: THUMB / 2,
            backgroundColor: value ? colors.white : colors.mutedForeground,
            transform: [{ translateX: x }],
          }}
        />
      </View>
    </Pressable>
  );
}

export { Switch };
export type { SwitchProps };
