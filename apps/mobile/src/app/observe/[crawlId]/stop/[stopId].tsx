import { Stack, useLocalSearchParams } from 'expo-router';
import { ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MapPinMarker } from '@/components/MapPinMarker';
import { MapPlaceholder } from '@/components/MapPlaceholder';
import { NotFound } from '@/components/NotFound';
import { StopDetails } from '@/components/StopDetails';
import { findStop } from '@/sample';
import { colors } from '@/theme/tokens';

export default function ObserveStopScreen() {
  const { crawlId, stopId } = useLocalSearchParams<{ crawlId: string; stopId: string }>();
  const insets = useSafeAreaInsets();
  const stop = findStop(crawlId, stopId);
  if (!stop) return <NotFound what="Stop" backHref={null} />;
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ padding: 18, paddingBottom: 18 + insets.bottom, gap: 12 }}
    >
      <Stack.Screen options={{ title: stop.name }} />
      <MapPlaceholder label="Small map" marker={<MapPinMarker />} height={130} />
      <StopDetails stop={stop} canChange={false} />
    </ScrollView>
  );
}
