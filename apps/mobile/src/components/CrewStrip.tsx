import { ChevronRight } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { LiveDot } from '@/components/ui/pill';
import { Text } from '@/components/ui/text';
import { withAlpha } from '@/theme/color';
import { colors, fonts } from '@/theme/tokens';

// Where the crew is (`line`) and, under it, for how long and what comes next (`detail`). Tapping
// it opens the Stops tab.
export function CrewStrip({
  line,
  detail,
  onPress,
}: {
  line: string;
  detail: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${line}, ${detail}`}
      accessibilityHint="Opens the Stops tab"
      onPress={onPress}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        backgroundColor: withAlpha(colors.card, 0.92),
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 14,
        paddingVertical: 10,
        paddingHorizontal: 12,
      }}
    >
      <LiveDot />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontFamily: fonts.bodySemibold, fontSize: 12.5 }}>{line}</Text>
        <Text variant="muted" style={{ fontSize: 11.5 }}>
          {detail}
        </Text>
      </View>
      <ChevronRight size={18} color={colors.mutedForeground} />
    </Pressable>
  );
}
