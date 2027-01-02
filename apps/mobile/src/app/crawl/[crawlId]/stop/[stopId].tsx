import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MapPinMarker } from '@/components/MapPinMarker';
import { MapPlaceholder } from '@/components/MapPlaceholder';
import { NotFound } from '@/components/NotFound';
import { RealStop } from '@/components/real-crawl/RealStop';
import { StopDetails } from '@/components/StopDetails';
import { findCrawl, findStop } from '@/sample';
import { colors } from '@/theme/tokens';

export default function StopScreen() {
  const { crawlId, stopId } = useLocalSearchParams<{ crawlId: string; stopId: string }>();
  const insets = useSafeAreaInsets();
  const crawl = findCrawl(crawlId);
  const stop = findStop(crawlId, stopId);
  // Any ID that is not a sample's is a crawl from the device's database (see the tabs layout).
  if (!crawl) return <RealStop crawlId={crawlId} stopId={stopId} />;
  if (!stop) return <NotFound what="Stop" />;
  // A finished crawl is read-only: it has no current stop. A stop not visited yet has no check-in.
  const canChange =
    stop.state !== 'ahead' && crawl.stops.some((candidate) => candidate.state === 'current');
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 18, paddingBottom: 18 + insets.bottom, gap: 12 }}
    >
      <Stack.Screen options={{ title: stop.name }} />
      <MapPlaceholder label="Small map" marker={<MapPinMarker />} height={130} />
      <StopDetails stop={stop} canChange={canChange} />
    </ScrollView>
  );
}
