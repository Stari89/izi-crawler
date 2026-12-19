import { colors, fonts } from '@/theme/tokens';
import type { LucideIcon } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Badge } from './pill';
import { Sunset } from './sunset';

type TabItem = { key: string; label: string; icon: LucideIcon; badge?: number };

type TabBarCenter = { label: string; icon?: LucideIcon; onPress: () => void; wide?: boolean };

type TabBarProps = {
  tabs: TabItem[];
  activeKey: string;
  onTabPress: (key: string) => void;
  center?: TabBarCenter;
  bottomInset?: number;
};

function TabButton({
  tab,
  active,
  onPress,
}: {
  tab: TabItem;
  active: boolean;
  onPress: () => void;
}) {
  const Icon = tab.icon;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={tab.label}
      accessibilityState={{ selected: active }}
      accessibilityValue={tab.badge ? { text: `${tab.badge} unread` } : undefined}
      onPress={onPress}
      style={{ flex: 1, alignItems: 'center', gap: 4 }}
    >
      <Icon size={22} strokeWidth={1.75} color={active ? colors.orange : colors.mutedForeground} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, height: 20 }}>
        <Text
          style={{
            fontFamily: fonts.bodySemibold,
            fontSize: 11,
            color: active ? colors.foreground : colors.mutedForeground,
          }}
        >
          {tab.label}
        </Text>
        {tab.badge !== undefined ? <Badge count={tab.badge} /> : null}
      </View>
      <View style={{ height: 3 }}>
        {active ? (
          <Sunset testID="tab-active-mark" style={{ width: 18, height: 3, borderRadius: 2 }} />
        ) : null}
      </View>
    </Pressable>
  );
}

function CenterButton({ center }: { center: TabBarCenter }) {
  const Icon = center.icon;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={center.label}
      onPress={center.onPress}
      style={{ marginHorizontal: 6 }}
    >
      <Sunset
        style={{
          width: center.wide ? 92 : 64,
          height: 48,
          borderRadius: 16,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {Icon ? (
          <Icon size={24} strokeWidth={2} color={colors.white} />
        ) : (
          <Text style={{ fontFamily: fonts.bodySemibold, fontSize: 14, color: colors.white }}>
            {center.label}
          </Text>
        )}
      </Sunset>
    </Pressable>
  );
}

function TabBar({ tabs, activeKey, onTabPress, center, bottomInset = 0 }: TabBarProps) {
  const split = Math.ceil(tabs.length / 2);
  const renderTab = (tab: TabItem) => (
    <TabButton
      key={tab.key}
      tab={tab}
      active={tab.key === activeKey}
      onPress={() => onTabPress(tab.key)}
    />
  );
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: colors.tabBar,
        borderTopWidth: 1,
        borderTopColor: colors.border,
        paddingTop: 10,
        paddingBottom: Math.max(bottomInset, 22),
      }}
    >
      {tabs.slice(0, split).map(renderTab)}
      {center ? <CenterButton center={center} /> : null}
      {tabs.slice(split).map(renderTab)}
    </View>
  );
}

export { TabBar };
export type { TabItem, TabBarProps };
