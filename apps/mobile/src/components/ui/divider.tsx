import { colors } from '@/theme/tokens';
import * as React from 'react';
import { View } from 'react-native';

import { Text } from './text';

function Divider({ label }: { label: string }) {
  const line = { flex: 1, height: 1, backgroundColor: colors.border };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={line} />
      <Text variant="muted">{label}</Text>
      <View style={line} />
    </View>
  );
}

export { Divider };
