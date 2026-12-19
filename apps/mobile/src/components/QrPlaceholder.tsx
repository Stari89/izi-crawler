import { View } from 'react-native';

import { colors } from '@/theme/tokens';

// Fixed pattern, 6 x 6: 1 is a dark square.
const PATTERN = [
  [1, 1, 1, 0, 1, 1],
  [1, 0, 1, 1, 0, 1],
  [1, 1, 1, 0, 1, 0],
  [0, 1, 0, 1, 1, 1],
  [1, 0, 1, 1, 0, 1],
  [1, 1, 0, 1, 1, 1],
];

export function QrPlaceholder() {
  return (
    <View
      accessibilityLabel="QR code"
      style={{
        width: 168,
        height: 168,
        borderRadius: 16,
        backgroundColor: colors.white,
        padding: 12,
        alignSelf: 'center',
      }}
    >
      {PATTERN.map((row, r) => (
        <View key={r} style={{ flex: 1, flexDirection: 'row' }}>
          {row.map((dark, c) => (
            <View
              key={c}
              style={{ flex: 1, backgroundColor: dark ? colors.background : colors.white }}
            />
          ))}
        </View>
      ))}
    </View>
  );
}
