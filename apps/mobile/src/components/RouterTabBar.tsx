import type { ComponentProps } from 'react';
import type { LucideIcon } from 'lucide-react-native';
import type { Tabs } from 'expo-router';

import { TabBar, type TabItem } from '@/components/ui/tab-bar';

type TabBarCallback = NonNullable<ComponentProps<typeof Tabs>['tabBar']>;
export type BottomTabBarProps = Parameters<TabBarCallback>[0];

type RouterTabBarProps = BottomTabBarProps & {
  icons: Record<string, LucideIcon>;
  badges?: Record<string, number>;
  center?: { label: string; icon?: LucideIcon; onPress: () => void; wide?: boolean };
};

// Adapts Expo Router's tabBar props to the styled TabBar.
export function RouterTabBar({
  state,
  descriptors,
  emitter,
  insets,
  navigateToTab,
  icons,
  badges,
  center,
}: RouterTabBarProps) {
  const tabs: TabItem[] = state.routes.map((route) => ({
    key: route.name,
    label: descriptors[route.key]?.options.title ?? route.name,
    icon: icons[route.name]!,
    badge: badges?.[route.name] || undefined,
  }));
  const onTabPress = (name: string) => {
    const route = state.routes.find((r) => r.name === name);
    if (!route) return;
    const focused = state.routes[state.index]?.key === route.key;
    const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
    if (!focused && !event.defaultPrevented) navigateToTab(route.key);
  };
  return (
    <TabBar
      tabs={tabs}
      activeKey={state.routes[state.index]?.name ?? ''}
      onTabPress={onTabPress}
      center={center}
      bottomInset={insets.bottom}
    />
  );
}
