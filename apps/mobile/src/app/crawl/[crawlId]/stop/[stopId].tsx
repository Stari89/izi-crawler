import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet } from 'react-native';

import { MapPlaceholder } from '@/components/MapPlaceholder';
import { NotFound } from '@/components/NotFound';
import { StopDetails } from '@/components/StopDetails';
import { findCrawl, findStop } from '@/sample';

export default function StopScreen() {
  const { crawlId, stopId } = useLocalSearchParams<{ crawlId: string; stopId: string }>();
  const crawl = findCrawl(crawlId);
  const stop = findStop(crawlId, stopId);
  if (!crawl || !stop) return <NotFound what="Stop" />;
  // A finished crawl is read-only: it has no current stop.
  const canChange = crawl.stops.some((candidate) => candidate.state === 'current');
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: stop.name }} />
      <MapPlaceholder label="Small map" />
      <StopDetails stop={stop} canChange={canChange} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
});
