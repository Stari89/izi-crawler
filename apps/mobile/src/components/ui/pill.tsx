import { withAlpha } from '@/theme/color';
import { colors, fonts } from '@/theme/tokens';
import * as React from 'react';
import { Pressable, Text, View } from 'react-native';
import { SosFill } from './sunset';
import { Text as AppText } from './text';

function Pill({ label, tone = 'default' }: { label: string; tone?: 'default' | 'warn' }) {
  const warn = tone === 'warn';
  return (
    <View
      className="bg-card-raised border-border self-start border px-3 py-1"
      style={[
        { borderRadius: 999 },
        warn && {
          borderColor: withAlpha(colors.orange, 0.35),
          backgroundColor: withAlpha(colors.orange, 0.08),
        },
      ]}
    >
      <AppText variant="label" style={warn ? { color: colors.orange } : undefined}>
        {label}
      </AppText>
    </View>
  );
}

function Badge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <View
      className="bg-pink min-w-5 items-center justify-center px-1.5"
      style={{ borderRadius: 999, height: 20 }}
    >
      <Text
        className="font-body-bold text-xs text-white"
        style={{ fontFamily: fonts.bodyBold, color: colors.white, fontSize: 12 }}
      >
        {count > 99 ? '99+' : String(count)}
      </Text>
    </View>
  );
}

function SosPill({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="SOS"
      onPress={onPress}
      hitSlop={10}
      style={{ borderRadius: 999 }}
    >
      <SosFill className="px-3.5 py-1.5" style={{ borderRadius: 999 }}>
        <Text
          className="font-body-bold text-sm text-white"
          style={{ fontFamily: fonts.bodyBold, color: colors.white, fontSize: 14 }}
        >
          SOS
        </Text>
      </SosFill>
    </Pressable>
  );
}

function LiveDot() {
  return (
    <View
      testID="live-dot"
      className="bg-orange"
      style={{
        width: 8,
        height: 8,
        borderRadius: 4,
        boxShadow: `0 0 8px ${withAlpha(colors.orange, 0.9)}`,
      }}
    />
  );
}

export { Badge, LiveDot, Pill, SosPill };
