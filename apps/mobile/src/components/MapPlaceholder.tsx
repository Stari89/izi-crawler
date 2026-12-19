import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui/text';
import { colors } from '@/theme/tokens';

export function MapPlaceholder({ label, fill = false }: { label: string; fill?: boolean }) {
  return (
    <View style={[styles.box, fill ? styles.fill : styles.fixed]}>
      <Text variant="muted">{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderStyle: 'dashed',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fixed: { height: 160 },
  fill: { flex: 1, borderWidth: 0, borderRadius: 0 },
});
