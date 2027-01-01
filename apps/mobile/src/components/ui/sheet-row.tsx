import { webAriaState } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';
import { withAlpha } from '@/theme/color';
import type { LucideIcon } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, View } from 'react-native';
import { GradientIcon } from './gradient-icon';
import { Sunset } from './sunset';
import { Text } from './text';

type SheetRowProps = {
  icon: LucideIcon;
  title: string;
  subtitle: string;
  onPress: () => void;
  primary?: boolean;
  // A muted icon in place of the gradient one: for a destructive action, which has no colour.
  plain?: boolean;
  // Dimmed, and a press does nothing. The subtitle is where the caller says why.
  disabled?: boolean;
  testID?: string;
};

function SheetRow({
  icon: Icon,
  title,
  subtitle,
  onPress,
  primary = false,
  plain = false,
  disabled = false,
  testID,
}: SheetRowProps) {
  const content = (
    <View
      className="flex-row items-center gap-3"
      style={{ paddingHorizontal: 14, paddingVertical: 13 }}
    >
      <View
        className={primary ? undefined : 'bg-background border-border border'}
        style={{
          width: 36,
          height: 36,
          borderRadius: 11,
          alignItems: 'center',
          justifyContent: 'center',
          ...(primary ? { backgroundColor: withAlpha(colors.white, 0.18) } : null),
        }}
      >
        {primary ? (
          <Icon size={18} color={colors.white} />
        ) : plain ? (
          <Icon size={18} color={colors.mutedForeground} />
        ) : (
          <GradientIcon icon={Icon} size={18} />
        )}
      </View>
      <View className="flex-1">
        <Text
          variant="body"
          style={{
            fontFamily: fonts.bodySemibold,
            fontSize: 14.5,
            color: primary ? colors.white : colors.foreground,
          }}
        >
          {title}
        </Text>
        <Text
          variant="muted"
          style={{
            fontSize: 12.5,
            marginTop: 2,
            color: primary ? withAlpha(colors.white, 0.85) : colors.mutedForeground,
          }}
        >
          {subtitle}
        </Text>
      </View>
    </View>
  );

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={subtitle}
      accessibilityState={{ disabled }}
      {...webAriaState({ disabled })}
      disabled={disabled}
      onPress={disabled ? undefined : onPress}
      style={{ borderRadius: 16, opacity: disabled ? 0.5 : 1 }}
    >
      {primary ? (
        <Sunset style={{ borderRadius: 16 }}>{content}</Sunset>
      ) : (
        <View className="bg-card-raised border-border border" style={{ borderRadius: 16 }}>
          {content}
        </View>
      )}
    </Pressable>
  );
}

export { SheetRow };
