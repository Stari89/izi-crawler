import { ScrollView, StyleSheet } from 'react-native';

import { CrewStrip } from '@/components/CrewStrip';
import { MapPlaceholder } from '@/components/MapPlaceholder';
import type { Crawl } from '@/sample';

import { openStopsTab } from './stop-link';

type Props = { crawl: Crawl; mode: 'member' | 'observer' };

export function MapTab({ crawl, mode }: Props) {
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <CrewStrip crawl={crawl} onPress={() => openStopsTab(mode, crawl.id)} />
      <MapPlaceholder
        label={
          mode === 'member'
            ? 'Map: members who share location, the route, the stops'
            : 'Map: the route and the stops'
        }
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
});
