import { colors, fonts, sunset } from '@/theme/tokens';
import type { LucideIcon } from 'lucide-react-native';
import * as React from 'react';
import { Pressable, Text, View } from 'react-native';
import { Defs, LinearGradient, Stop } from 'react-native-svg';
import { Sunset } from './sunset';

type TabItem = { key: string; label: string; icon: LucideIcon; badge?: number };

type TabBarCenter = { label: string; icon: LucideIcon; onPress: () => void };

// How far the middle circle rises above the bar's top edge.
const RISE = 20;
// Space between the bar's top edge and its icons.
const BAR_TOP_PADDING = 10;
const ICON = 22;
// The gradient's line across the 24 px icon box, and where the badge sits on the icon.
const GRADIENT = { x1: '2', y1: '4', x2: '22', y2: '20' };
const BADGE_OFFSET = { top: -8, right: -12 };

type TabBarProps = {
  tabs: TabItem[];
  activeKey: string;
  onTabPress: (key: string) => void;
  center?: TabBarCenter;
  bottomInset?: number;
};

// Draws a Lucide icon with the sunset gradient as its stroke: the icon is a react-native-svg
// component, so a gradient defined as its child can be used as the stroke paint.
function GradientIcon({ icon: Icon }: { icon: LucideIcon }) {
  const id = `tab-gradient-${React.useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <Icon size={ICON} strokeWidth={1.75} color={`url(#${id})`}>
      <Defs>
        <LinearGradient id={id} gradientUnits="userSpaceOnUse" {...GRADIENT}>
          {sunset.colors.map((color, i) => (
            <Stop key={color} offset={sunset.locations[i]} stopColor={color} />
          ))}
        </LinearGradient>
      </Defs>
    </Icon>
  );
}

function TabBadge({ count }: { count: number }) {
  return (
    <View
      style={{
        position: 'absolute',
        ...BADGE_OFFSET,
        minWidth: 16,
        height: 16,
        paddingHorizontal: 4,
        borderRadius: 8,
        backgroundColor: colors.pink,
        borderWidth: 2,
        borderColor: colors.tabBar,
        boxSizing: 'content-box',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ fontFamily: fonts.bodyBold, fontSize: 9.5, color: colors.white }}>
        {count > 99 ? '99+' : String(count)}
      </Text>
    </View>
  );
}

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
      <View style={{ width: ICON, height: ICON }}>
        {active ? (
          <GradientIcon icon={Icon} />
        ) : (
          <Icon size={ICON} strokeWidth={1.75} color={colors.mutedForeground} />
        )}
        {tab.badge ? <TabBadge count={tab.badge} /> : null}
      </View>
      <View style={{ alignItems: 'center', justifyContent: 'center', height: 20 }}>
        <Text
          style={{
            fontFamily: fonts.bodySemibold,
            fontSize: 11,
            color: active ? colors.foreground : colors.mutedForeground,
          }}
        >
          {tab.label}
        </Text>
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
      // The frame of the Pressable holds the whole circle: Android only delivers touches inside it.
      style={{ flex: 1, alignItems: 'center', gap: 2, marginTop: -(RISE + BAR_TOP_PADDING) }}
    >
      <Sunset
        style={{
          width: 46,
          height: 46,
          borderRadius: 27,
          borderWidth: 4,
          borderColor: colors.tabBar,
          boxSizing: 'content-box',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon size={24} strokeWidth={2.2} color={colors.white} />
      </Sunset>
      <View style={{ alignItems: 'center', justifyContent: 'center', height: 20 }}>
        <Text style={{ fontFamily: fonts.bodySemibold, fontSize: 11, color: colors.foreground }}>
          {center.label}
        </Text>
      </View>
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
  const rise = center ? RISE : 0;
  // The outer view is taller than the bar by the rise and pulled up by the same amount, so the
  // part of the circle above the bar's edge is inside its bounds and Android delivers touches
  // there. box-none lets touches in the empty part fall through to the screen below.
  return (
    <View
      pointerEvents="box-none"
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        marginTop: -rise,
        paddingTop: rise + BAR_TOP_PADDING,
        paddingBottom: Math.max(bottomInset, 22),
      }}
    >
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: rise,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: colors.tabBar,
          borderTopWidth: 1,
          borderTopColor: colors.border,
        }}
      />
      {tabs.slice(0, split).map(renderTab)}
      {center ? <CenterButton center={center} /> : null}
      {tabs.slice(split).map(renderTab)}
    </View>
  );
}

export { TabBar, RISE, BAR_TOP_PADDING };
export type { TabItem, TabBarProps };
