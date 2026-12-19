import { Plus } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView } from 'react-native';

import { CardRows } from '@/components/CardRows';
import { MapPlaceholder } from '@/components/MapPlaceholder';
import { RouteRow } from '@/components/RouteRow';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { GradientIcon } from '@/components/ui/gradient-icon';
import { GradientText } from '@/components/ui/gradient-text';
import { Text } from '@/components/ui/text';
import { routes, type SavedRoute } from '@/sample';
import { withAlpha } from '@/theme/color';
import { colors, fonts } from '@/theme/tokens';

type SubTab = 'Nearby' | 'Mine' | 'Shared';
const subTabs: readonly SubTab[] = ['Nearby', 'Mine', 'Shared'];

const visibilityLabels: Record<SavedRoute['visibility'], string> = {
  'only-me': 'only me',
  link: 'link',
  public: 'public',
};

function detailLine(route: SavedRoute): string {
  const stops = `${route.stops.length} ${route.stops.length === 1 ? 'stop' : 'stops'}`;
  if (route.list === 'public') return `${stops} · used ${route.timesUsed} times`;
  if (route.list === 'shared') {
    return `${stops} · by ${route.author} · ${route.linkEditable ? 'you can edit' : 'view only'}`;
  }
  const visibility = visibilityLabels[route.visibility];
  return `${stops} · ${route.visibility === 'link' && route.linkEditable ? 'link, editable' : visibility}`;
}

// The Routes content: the Home tab and the route picker both show it.
export function RoutesBrowser({ onPick }: { onPick: (route: SavedRoute) => void }) {
  const [tab, setTab] = useState<SubTab>('Nearby');
  const list = (kind: SavedRoute['list']) => routes.filter((route) => route.list === kind);
  const rows = (kind: SavedRoute['list']) => {
    const items = list(kind);
    if (items.length === 0) return null;
    return (
      <CardRows>
        {items.map((route) => (
          <RouteRow
            key={route.id}
            title={route.name}
            detail={detailLine(route)}
            onPress={() => onPick(route)}
          />
        ))}
      </CardRows>
    );
  };
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
      <SegmentedTabs tabs={subTabs} value={tab} onChange={setTab} />
      {tab === 'Nearby' && (
        <>
          <MapPlaceholder
            label="Map around me: public routes drawn as lines"
            routeLines
            height={170}
          />
          <Text variant="label">Popular here</Text>
          {rows('public')}
        </>
      )}
      {tab === 'Mine' && (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="New route"
            onPress={() => {}}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              borderWidth: 1,
              borderStyle: 'dashed',
              borderColor: withAlpha(colors.white, 0.2),
              borderRadius: 16,
              paddingVertical: 13,
              paddingHorizontal: 14,
            }}
          >
            <GradientIcon icon={Plus} size={18} />
            <GradientText style={{ fontFamily: fonts.bodySemibold, fontSize: 14.5 }}>
              New route
            </GradientText>
          </Pressable>
          {rows('mine')}
        </>
      )}
      {tab === 'Shared' && rows('shared')}
    </ScrollView>
  );
}
