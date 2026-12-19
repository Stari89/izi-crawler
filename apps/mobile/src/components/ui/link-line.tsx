import { colors, fonts } from '@/theme/tokens';
import * as React from 'react';
import { Pressable, Text } from 'react-native';

type LinkLineProps = {
  prefix?: string;
  label: string;
  onPress: () => void;
  muted?: boolean;
};

function LinkLine({ prefix, label, onPress, muted = false }: LinkLineProps) {
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      hitSlop={8}
      onPress={onPress}
      style={{ paddingVertical: 8 }}
    >
      <Text
        className="text-muted-foreground text-center"
        style={{
          fontFamily: fonts.body,
          fontSize: 14,
          color: colors.mutedForeground,
          textAlign: 'center',
        }}
      >
        {prefix ? `${prefix} ` : null}
        <Text
          className={muted ? 'text-muted-foreground' : 'text-orange'}
          style={{
            fontFamily: muted ? fonts.bodyMedium : fonts.bodySemibold,
            fontSize: 14,
            color: muted ? colors.mutedForeground : colors.orange,
          }}
        >
          {label}
        </Text>
      </Text>
    </Pressable>
  );
}

export { LinkLine };
export type { LinkLineProps };
