import { Pressable, View } from 'react-native';

import { Text } from '@/components/ui/text';
import { webAriaState, webKeyActivation } from '@/theme/platform';
import { colors, fonts } from '@/theme/tokens';

// One box of equal-width tabs; the selected tab is a raised chip.
export function SegmentedTabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: readonly T[];
  value: T;
  onChange: (tab: T) => void;
}) {
  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: 'row',
        backgroundColor: colors.card,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 14,
        padding: 3,
      }}
    >
      {tabs.map((tab) => {
        const selected = tab === value;
        return (
          <Pressable
            key={tab}
            accessibilityRole="tab"
            accessibilityLabel={tab}
            accessibilityState={{ selected }}
            {...webAriaState({ selected })}
            {...webKeyActivation('tab', () => onChange(tab))}
            onPress={() => onChange(tab)}
            style={{
              flex: 1,
              alignItems: 'center',
              paddingVertical: 8,
              borderRadius: 11,
              borderWidth: 1,
              borderColor: selected ? colors.border : 'transparent',
              backgroundColor: selected ? colors.cardRaised : 'transparent',
            }}
          >
            <Text
              style={{
                fontFamily: selected ? fonts.bodySemibold : fonts.bodyMedium,
                fontSize: 13.5,
                color: selected ? colors.foreground : colors.mutedForeground,
              }}
            >
              {tab}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
