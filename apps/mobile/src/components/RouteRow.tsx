import { ChevronRight, Route } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { GradientIcon } from '@/components/ui/gradient-icon';
import { Text } from '@/components/ui/text';
import { colors, fonts } from '@/theme/tokens';

// A row for CardRows: a saved route's name and details.
export function RouteRow({
  title,
  detail,
  onPress,
}: {
  title: string;
  detail: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 12,
        paddingHorizontal: 14,
      }}
    >
      <GradientIcon icon={Route} size={18} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>
          {title}
        </Text>
        <Text variant="muted" numberOfLines={1} style={{ fontSize: 12.5 }}>
          {detail}
        </Text>
      </View>
      <ChevronRight size={18} color={colors.mutedForeground} />
    </Pressable>
  );
}
