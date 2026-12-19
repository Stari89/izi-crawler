import { View } from 'react-native';

import { colors } from '@/theme/tokens';

const SIZE = 21;

// A QR-looking matrix: three finder patterns with a light separator, a fixed
// filler pattern elsewhere. Deterministic.
export function qrPlaceholderMatrix(): boolean[][] {
  const finder = (r: number, c: number) => {
    const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
    return ring !== 2 && ring <= 3;
  };
  return Array.from({ length: SIZE }, (_, r) =>
    Array.from({ length: SIZE }, (_, c) => {
      const corners: [number, number][] = [
        [0, 0],
        [0, SIZE - 7],
        [SIZE - 7, 0],
      ];
      for (const [r0, c0] of corners) {
        if (r >= r0 - 1 && r <= r0 + 7 && c >= c0 - 1 && c <= c0 + 7) {
          return r >= r0 && r < r0 + 7 && c >= c0 && c < c0 + 7 && finder(r - r0, c - c0);
        }
      }
      return (r * 7 + c * 13 + r * c) % 3 === 0 || (r + c) % 5 === 0;
    }),
  );
}

const MATRIX = qrPlaceholderMatrix();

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
      {MATRIX.map((row, r) => (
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
