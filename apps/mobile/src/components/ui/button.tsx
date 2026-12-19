import { cn } from '@/lib/utils';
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
};

function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  icon: Icon,
  testID,
}: ButtonProps) {
  const textColor = variant === 'primary' ? colors.white : colors.foreground;
  const labelStyle = { fontFamily: fonts.bodySemibold, fontSize: 16 };
  const content = (
    <View
      testID="button-content"
      className={cn(
        'min-h-12 flex-row items-center justify-center gap-2 px-5',
        variant !== 'ghost' && 'border-border border',
      )}
      style={{
        borderRadius: 14,
        ...(variant !== 'ghost' ? { borderWidth: 1, borderColor: colors.border } : null),
      }}
    >
      {Icon ? (
        variant === 'ghost' ? (
          <GradientIcon icon={Icon} size={18} />
        ) : (
          <Icon size={18} color={textColor} />
        )
      ) : null}
      {variant === 'ghost' ? (
        <GradientText className="font-body-semibold text-base" style={labelStyle}>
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
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={disabled ? undefined : onPress}
      style={{ opacity: disabled ? 0.4 : 1, borderRadius: 14 }}
    >
      {variant === 'primary' ? <Sunset style={{ borderRadius: 14 }}>{content}</Sunset> : content}
    </Pressable>
  );
}

export { Button };
export type { ButtonProps };
