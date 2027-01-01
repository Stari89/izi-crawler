import { Check } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Sunset } from '@/components/ui/sunset';
import { Text } from '@/components/ui/text';
import { webAriaState, webKeyActivation } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';

type Props = {
  selected: boolean;
  onPress: () => void;
  title: string;
  // What a screen reader says, when it should say more than the title.
  accessibilityLabel?: string;
  // Under the title.
  children?: React.ReactNode;
  // On the right.
  trailing?: React.ReactNode;
  // Shown, and not to be chosen: dimmed, and a press does nothing.
  disabled?: boolean;
};

// A radio row. The selected one gets the sunset gradient border, the same way a focused text field
// does; both states have the same 1 px frame, so the row never changes size.
export function OptionRow({
  selected,
  onPress,
  title,
  accessibilityLabel,
  children,
  trailing,
  disabled = false,
}: Props) {
  const dimmed = disabled ? 0.5 : 1;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected, checked: selected, disabled }}
      {...webAriaState({ checked: selected, disabled })}
      {...webKeyActivation('radio', disabled ? undefined : onPress)}
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      onPress={disabled ? undefined : onPress}
    >
      <View
        style={{
          backgroundColor: colors.border,
          borderRadius: 16,
          padding: 1,
          overflow: 'hidden',
        }}
      >
        {selected ? (
          <Sunset
            testID="option-row-ring"
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { opacity: dimmed }]}
          />
        ) : null}
        {/* The card stays solid and only what is on it is dimmed: a row faded as a whole lets
            the selected ring's gradient show through the card on Android. */}
        <View style={{ borderRadius: 15, backgroundColor: colors.card }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              padding: 14,
              opacity: dimmed,
            }}
          >
            {selected ? (
              <Sunset
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 11,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Check size={14} color={colors.white} strokeWidth={3} />
              </Sunset>
            ) : (
              <View
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 11,
                  borderWidth: 1.5,
                  borderColor: colors.mutedForeground,
                }}
              />
            )}
            <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
              <Text numberOfLines={1} style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>
                {title}
              </Text>
              {children}
            </View>
            {trailing}
          </View>
        </View>
      </View>
    </Pressable>
  );
}
