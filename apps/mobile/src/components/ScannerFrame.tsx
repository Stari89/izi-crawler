import { View, type ViewStyle } from 'react-native';

import { Text } from '@/components/ui/text';
import { colors } from '@/theme/tokens';

const SIZE = 30;
const THICK = 3;
const RADIUS = 12;

// One corner bracket: two borders meeting in the corner, the outer corner rounded.
function Corner({
  color,
  position,
  borders,
}: {
  color: string;
  position: ViewStyle;
  borders: ViewStyle;
}) {
  return (
    <View
      style={{
        position: 'absolute',
        width: SIZE,
        height: SIZE,
        borderColor: color,
        ...borders,
        ...position,
      }}
    />
  );
}

// The camera view is a dark placeholder until the scanner is built; the corner brackets are real.
export function ScannerFrame() {
  return (
    <View
      accessibilityLabel="QR scanner"
      style={{
        height: 250,
        borderRadius: 18,
        backgroundColor: colors.tabBar,
        borderWidth: 1,
        borderColor: colors.border,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      <View style={{ width: 170, height: 170 }}>
        <Corner
          color={colors.orange}
          position={{ top: 0, left: 0 }}
          borders={{ borderTopWidth: THICK, borderLeftWidth: THICK, borderTopLeftRadius: RADIUS }}
        />
        <Corner
          color={colors.pink}
          position={{ top: 0, right: 0 }}
          borders={{ borderTopWidth: THICK, borderRightWidth: THICK, borderTopRightRadius: RADIUS }}
        />
        <Corner
          color={colors.pink}
          position={{ bottom: 0, left: 0 }}
          borders={{
            borderBottomWidth: THICK,
            borderLeftWidth: THICK,
            borderBottomLeftRadius: RADIUS,
          }}
        />
        <Corner
          color={colors.violet}
          position={{ bottom: 0, right: 0 }}
          borders={{
            borderBottomWidth: THICK,
            borderRightWidth: THICK,
            borderBottomRightRadius: RADIUS,
          }}
        />
      </View>
      <View style={{ position: 'absolute', bottom: 12, left: 0, right: 0, alignItems: 'center' }}>
        <Text variant="label">Point at the crawl's QR code</Text>
      </View>
    </View>
  );
}
