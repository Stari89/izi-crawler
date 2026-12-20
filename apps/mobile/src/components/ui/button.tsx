import { cn } from '@/lib/utils';
import { withAlpha } from '@/theme/color';
import { webAriaState } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';
import type { LucideIcon } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, Text, View } from 'react-native';
import { GradientIcon } from './gradient-icon';
import { GradientText } from './gradient-text';
import { Sunset } from './sunset';

type ButtonProps = {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'outline' | 'ghost';
  disabled?: boolean;
  icon?: LucideIcon;
  testID?: string;
  size?: 'md' | 'sm';
  // Names an icon-only button (label ''); defaults to the label.
  accessibilityLabel?: string;
  // Draws the icon with the sunset gradient (the ghost variant always does).
  gradientIcon?: boolean;
};

function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  icon: Icon,
  testID,
  size = 'md',
  accessibilityLabel,
  gradientIcon = false,
}: ButtonProps) {
  const small = size === 'sm';
  const radius = small ? 11 : 14;
  const textColor = variant === 'primary' ? colors.white : colors.foreground;
  const labelStyle = { fontFamily: fonts.bodySemibold, fontSize: small ? 13 : 16 };
  const content = (
    <View
      testID="button-content"
      className={cn(
        'flex-row items-center justify-center gap-2',
        small ? 'min-h-[34px] px-[13px]' : 'min-h-12 px-5',
        variant !== 'ghost' && 'border',
        variant === 'outline' && 'border-border',
      )}
      style={{
        borderRadius: radius,
        ...(small ? { minHeight: 34, paddingHorizontal: 13 } : null),
        ...(variant !== 'ghost'
          ? {
              borderWidth: 1,
              // The gradient needs a light rim to show; the outline keeps the quiet border.
              borderColor: variant === 'primary' ? withAlpha(colors.white, 0.32) : colors.border,
            }
          : null),
      }}
    >
      {Icon ? (
        variant === 'ghost' || gradientIcon ? (
          <GradientIcon icon={Icon} size={small ? 16 : 18} />
        ) : (
          <Icon size={small ? 16 : 18} color={textColor} />
        )
      ) : null}
      {label === '' ? null : variant === 'ghost' ? (
        <GradientText accessible={false} style={labelStyle}>
          {label}
        </GradientText>
      ) : (
        <Text
          className={cn(
            'font-body-semibold text-base',
            variant === 'primary' ? 'text-white' : 'text-foreground',
          )}
          style={{ ...labelStyle, color: textColor }}
        >
          {label}
        </Text>
      )}
    </View>
  );

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      {...webAriaState({ disabled })}
      disabled={disabled}
      onPress={disabled ? undefined : onPress}
      style={{ opacity: disabled ? 0.4 : 1, borderRadius: radius }}
    >
      {variant === 'primary' ? (
        <Sunset style={{ borderRadius: radius }}>{content}</Sunset>
      ) : (
        content
      )}
    </Pressable>
  );
}

export { Button };
export type { ButtonProps };
