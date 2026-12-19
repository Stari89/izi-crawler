import type * as React from 'react';
import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui/text';
import { colors } from '@/theme/tokens';

export function MapPlaceholder({
  label,
  fill = false,
  marker,
  height,
}: {
  label: string;
  fill?: boolean;
  marker?: React.ReactNode;
  height?: number;
}) {
  if (marker) {
    return (
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={label}
        style={[styles.box, styles.pinned, fill ? styles.fill : { height: height ?? 160 }]}
      >
        {marker}
      </View>
    );
  }
  return (
    <View style={[styles.box, styles.dashed, fill ? styles.fill : { height: height ?? 160 }]}>
      <Text variant="muted">{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dashed: { borderStyle: 'dashed' },
  pinned: { borderStyle: 'solid', borderRadius: 16 },
  fill: { flex: 1, borderWidth: 0, borderRadius: 0 },
});
