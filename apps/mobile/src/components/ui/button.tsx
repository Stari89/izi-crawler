import { cn } from '@/lib/utils';
import { colors, fonts } from '@/theme/tokens';
import type { LucideIcon } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, Text, View } from 'react-native';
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
  const textColor =
    variant === 'primary' ? colors.white : variant === 'ghost' ? colors.orange : colors.foreground;
  const content = (
    <View className="min-h-12 flex-row items-center justify-center gap-2 px-5">
      {Icon ? <Icon size={18} color={textColor} /> : null}
      <Text
        className={cn(
          'font-body-semibold text-base',
          variant === 'primary'
            ? 'text-white'
            : variant === 'ghost'
              ? 'text-orange'
              : 'text-foreground',
        )}
        style={{ fontFamily: fonts.bodySemibold, color: textColor }}
      >
        {label}
      </Text>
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
      {variant === 'primary' ? (
        <Sunset style={{ borderRadius: 14 }}>{content}</Sunset>
      ) : (
        <View
          className={cn(variant === 'outline' && 'border-border border')}
          style={{ borderRadius: 14 }}
        >
          {content}
        </View>
      )}
    </Pressable>
  );
}

export { Button };
export type { ButtonProps };
