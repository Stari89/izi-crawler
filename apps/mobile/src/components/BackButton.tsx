import { ChevronLeft } from 'lucide-react-native';
import { Pressable } from 'react-native';

import { colors } from '@/theme/tokens';

// The one back control: a chevron, shifted left so the glyph lines up with the content's edge.
export function BackButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back"
      hitSlop={10}
      onPress={onPress}
      style={{
        width: 36,
        height: 36,
        marginLeft: -8,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <ChevronLeft size={24} color={colors.foreground} />
    </Pressable>
  );
}
