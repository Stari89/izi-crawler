import { webKeyActivation } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';
import * as React from 'react';
import { Pressable, Text, View } from 'react-native';
import { GradientText } from './gradient-text';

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
      {...webKeyActivation('link', onPress)}
      hitSlop={8}
      onPress={onPress}
      style={{ paddingVertical: 8 }}
    >
      {muted ? (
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
            className="text-muted-foreground"
            style={{
              fontFamily: fonts.bodyMedium,
              fontSize: 14,
              color: colors.mutedForeground,
            }}
          >
            {label}
          </Text>
        </Text>
      ) : (
        // A gradient label is its own view, so the prefix and the label sit in a row.
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'center',
            columnGap: 4,
          }}
        >
          {prefix ? (
            <Text
              className="text-muted-foreground text-center"
              style={{ fontFamily: fonts.body, fontSize: 14, color: colors.mutedForeground }}
            >
              {prefix}
            </Text>
          ) : null}
          <GradientText accessible={false} style={{ fontFamily: fonts.bodySemibold, fontSize: 14 }}>
            {label}
          </GradientText>
        </View>
      )}
    </Pressable>
  );
}

export { LinkLine };
export type { LinkLineProps };
