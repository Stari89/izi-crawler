import { View } from 'react-native';
import { Path, Svg } from 'react-native-svg';

import { isWeb } from '@/theme/platform';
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

// The dark cells as one path, one unit per cell. The browser antialiases each cell's edges, so
// separate views show hairlines between neighbours; one path paints them as one shape.
const DARK_PATH = MATRIX.flatMap((row, r) =>
  row.flatMap((dark, c) => (dark ? [`M${c} ${r}h1v1h-1z`] : [])),
).join('');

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
      {isWeb ? (
        <Svg width="100%" height="100%" viewBox={`0 0 ${SIZE} ${SIZE}`}>
          <Path d={DARK_PATH} fill={colors.background} />
        </Svg>
      ) : (
        MATRIX.map((row, r) => (
          <View key={r} style={{ flex: 1, flexDirection: 'row' }}>
            {row.map((dark, c) => (
              <View
                key={c}
                style={{ flex: 1, backgroundColor: dark ? colors.background : colors.white }}
              />
            ))}
          </View>
        ))
      )}
    </View>
  );
}
