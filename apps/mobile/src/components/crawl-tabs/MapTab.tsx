import { View } from 'react-native';

import { CrewStrip } from '@/components/CrewStrip';
import { MapPlaceholder } from '@/components/MapPlaceholder';
import type { Crawl } from '@/sample';

import { openStopsTab } from './stop-link';

type Props = { crawl: Crawl; mode: 'member' | 'observer' };

export function MapTab({ crawl, mode }: Props) {
  return (
    <View style={{ flex: 1 }}>
      <MapPlaceholder
        fill
        label={
          mode === 'member'
            ? 'Map: members who share location, the route, the stops'
            : 'Map: the route and the stops'
        }
      />
      <View style={{ position: 'absolute', top: 4, left: 12, right: 12 }}>
        <CrewStrip
          line={crawl.crewLine}
          detail={crawl.nextLine}
          onPress={() => openStopsTab(mode, crawl.id)}
        />
      </View>
    </View>
  );
}
