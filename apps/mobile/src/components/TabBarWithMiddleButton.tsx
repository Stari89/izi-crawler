import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Tabs } from 'expo-router';

type TabBar = NonNullable<ComponentProps<typeof Tabs>['tabBar']>;
export type BottomTabBarProps = Parameters<TabBar>[0];

type Props = BottomTabBarProps & {
  middleLabel: string;
  onMiddlePress: () => void;
};

// A tab bar with one extra button between the first and the second half of the tabs.
export function TabBarWithMiddleButton({
  state,
  descriptors,
  emitter,
  insets,
  navigateToTab,
  middleLabel,
  onMiddlePress,
}: Props) {
  const middleAt = Math.ceil(state.routes.length / 2);
  const items = state.routes.map((route, index) => {
    const focused = state.index === index;
    const options = descriptors[route.key]?.options;
    const onPress = () => {
      const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
      if (!focused && !event.defaultPrevented) navigateToTab(route.key);
    };
    const title = options?.title ?? route.name;
    return (
      <Pressable
        key={route.key}
        accessibilityRole="tab"
        accessibilityLabel={title}
        accessibilityState={focused ? { selected: true } : {}}
        onPress={onPress}
        style={styles.item}
      >
        <Text style={focused ? styles.focused : undefined}>{title}</Text>
      </Pressable>
    );
  });
  items.splice(
    middleAt,
    0,
    <Pressable
      key="middle"
      accessibilityRole="button"
      accessibilityLabel={middleLabel}
      onPress={onMiddlePress}
      style={styles.item}
    >
      <Text style={middleLabel.length === 1 ? styles.middleLarge : styles.middle}>
        {middleLabel}
      </Text>
    </Pressable>,
  );
  return <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 8) }]}>{items}</View>;
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth },
  item: { flex: 1, alignItems: 'center', padding: 12 },
  focused: { fontWeight: '700' },
  // A one-character label (the plus) can be large; a word has to fit between the tabs.
  middle: { fontWeight: '700' },
  middleLarge: { fontSize: 22, fontWeight: '700' },
});
