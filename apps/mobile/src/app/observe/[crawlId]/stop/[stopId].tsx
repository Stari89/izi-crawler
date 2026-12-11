import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView, StyleSheet } from 'react-native';

import { MapPlaceholder } from '@/components/MapPlaceholder';
import { NotFound } from '@/components/NotFound';
import { StopDetails } from '@/components/StopDetails';
import { findStop } from '@/sample';

export default function ObserveStopScreen() {
  const { crawlId, stopId } = useLocalSearchParams<{ crawlId: string; stopId: string }>();
  const stop = findStop(crawlId, stopId);
  if (!stop) return <NotFound what="Stop" backHref={null} />;
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Stack.Screen options={{ title: stop.name }} />
      <MapPlaceholder label="Small map" />
      <StopDetails stop={stop} canChange={false} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12 },
});
