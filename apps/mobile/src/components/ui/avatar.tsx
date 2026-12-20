import { hiddenFromScreenReaders } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';
import * as React from 'react';
import { Text, View } from 'react-native';

const sizes = {
  md: { box: 34, font: 12 },
  sm: { box: 26, font: 10.5 },
} as const;

// A circle with the first letter of a name. Hidden from screen readers: the name is always next to it.
function Avatar({
  name,
  size = 'md',
  dimmed = false,
  testID,
}: {
  name: string;
  size?: 'sm' | 'md';
  dimmed?: boolean;
  testID?: string;
}) {
  const { box, font } = sizes[size];
  return (
    <View
      testID={testID}
      {...hiddenFromScreenReaders}
      className="bg-card-raised border-border items-center justify-center border"
      style={{
        width: box,
        height: box,
        borderRadius: box / 2,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.cardRaised,
        opacity: dimmed ? 0.55 : 1,
      }}
    >
      <Text
        className="font-body-bold text-foreground"
        style={{ fontFamily: fonts.bodyBold, fontSize: font, color: colors.foreground }}
      >
        {name.charAt(0).toUpperCase()}
      </Text>
    </View>
  );
}

export { Avatar };
