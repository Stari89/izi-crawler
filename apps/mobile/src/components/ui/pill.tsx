import { colors, fonts } from '@/theme/tokens';
import * as React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Text as AppText } from './text';

function Pill({ label }: { label: string }) {
  return (
    <View
      className="bg-card-raised border-border self-start border px-3 py-1"
      style={{ borderRadius: 999 }}
    >
      <AppText variant="label">{label}</AppText>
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
        className="font-body-semibold text-xs font-bold text-white"
        style={{
          fontFamily: fonts.bodySemibold,
          fontWeight: 'bold',
          color: '#FFFFFF',
          fontSize: 12,
        }}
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
      className="bg-sos px-3.5 py-1.5"
      style={{ borderRadius: 999 }}
    >
      <Text
        className="font-body-semibold text-sm font-bold text-white"
        style={{
          fontFamily: fonts.bodySemibold,
          fontWeight: 'bold',
          color: '#FFFFFF',
          fontSize: 14,
        }}
      >
        SOS
      </Text>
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
        shadowColor: colors.orange,
        shadowOpacity: 0.9,
        shadowRadius: 6,
        shadowOffset: { width: 0, height: 0 },
        elevation: 4,
      }}
    />
  );
}

export { Badge, LiveDot, Pill, SosPill };
